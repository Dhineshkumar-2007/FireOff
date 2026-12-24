#!/usr/bin/env python3
"""
Offline training pipeline for the VanRakshak Nilgiri fire predictor.

Trains a compact MLP on the exact eight features consumed by the browser:

    elevation_diff, slope_deg, wind_alignment, wind_speed,
    fuel_eucalyptus, fuel_shola, fuel_grassland, time_step

Targets:
    burnProbability, emberSpotProbability

The script prefers TensorFlow + scikit-learn when available. Because the
training laptop used for the Ooty hackathon may not have a Python TF wheel for
its interpreter, a deterministic NumPy trainer is included as a fallback. Both
paths export the same dependency-free JSON consumed by src/ai/fireSpreadModel.js:

    public/models/fire_predictor/model.json

Usage:
    python scripts/train_fire_model.py
    python scripts/train_fire_model.py --samples 20000 --epochs 120
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

import numpy as np

FEATURES = [
    "elevation_diff",
    "slope_deg",
    "wind_alignment",
    "wind_speed",
    "fuel_eucalyptus",
    "fuel_shola",
    "fuel_grassland",
    "time_step",
]
OUTPUTS = ["burnProbability", "emberSpotProbability"]
INPUT_UNITS = len(FEATURES)
HIDDEN_UNITS = 12
OUTPUT_UNITS = len(OUTPUTS)
MODEL_PATH = Path(__file__).resolve().parents[1] / "public" / "models" / "fire_predictor" / "model.json"


def sigmoid(values: np.ndarray) -> np.ndarray:
    stable = np.clip(values, -30.0, 30.0)
    return 1.0 / (1.0 + np.exp(-stable))


def generate_dataset(samples: int, seed: int = 20260321) -> tuple[np.ndarray, np.ndarray]:
    """Generate a physics-informed synthetic Nilgiri training set deterministically."""
    rng = np.random.default_rng(seed)

    elevation = rng.uniform(-2.0, 2.0, samples)
    slope = rng.uniform(0.0, 1.0, samples)
    alignment = rng.uniform(-1.0, 1.0, samples)
    wind = rng.uniform(0.0, 1.0, samples)
    time_step = rng.uniform(0.0, 1.0, samples)

    fuel = rng.choice(3, samples, p=[0.38, 0.24, 0.38])
    eucalyptus = (fuel == 0).astype(float)
    shola = (fuel == 1).astype(float)
    grassland = (fuel == 2).astype(float)

    x = np.column_stack(
        [elevation, slope, alignment, wind, eucalyptus, shola, grassland, time_step]
    ).astype(np.float32)

    # Rothermel-inspired label generation. Noise represents field observation error.
    downwind = np.maximum(alignment, 0.0)
    terrain = 0.65 * elevation + 0.85 * slope
    weather = 1.15 * downwind + 1.35 * wind + 0.55 * downwind * wind
    fuel_burn = 0.95 * eucalyptus + 0.55 * grassland - 1.85 * shola
    exposure = 0.75 * time_step + 0.35 * wind * time_step

    burn_logit = -2.15 + terrain + weather + fuel_burn + exposure + rng.normal(0, 0.23, samples)
    ember_logit = (
        -2.85 + 1.55 * downwind + 1.75 * wind + 0.8 * eucalyptus
        + 0.45 * grassland - 2.15 * shola + 0.6 * time_step
        + rng.normal(0, 0.18, samples)
    )
    y = np.column_stack([sigmoid(burn_logit), sigmoid(ember_logit)]).astype(np.float32)
    return x, y


def train_test_split(
    x: np.ndarray, y: np.ndarray, test_size: float = 0.15
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    try:
        from sklearn.model_selection import train_test_split as sklearn_split

        return sklearn_split(x, y, test_size=test_size, random_state=42, shuffle=True)
    except ImportError:
        rng = np.random.default_rng(42)
        indices = rng.permutation(len(x))
        cutoff = int(len(x) * (1.0 - test_size))
        return x[indices[:cutoff]], x[indices[cutoff:]], y[indices[:cutoff]], y[indices[cutoff:]]


def train_with_tensorflow(x: np.ndarray, y: np.ndarray, epochs: int) -> tuple[np.ndarray, ...]:
    import tensorflow as tf
    from tensorflow import keras

    tf.random.set_seed(42)
    np.random.seed(42)

    model = keras.Sequential(
        [
            keras.layers.Input(shape=(INPUT_UNITS,), name="features"),
            keras.layers.Dense(HIDDEN_UNITS, activation="relu", name="hidden"),
            keras.layers.Dense(OUTPUT_UNITS, activation="sigmoid", name="outputs"),
        ]
    )
    model.compile(
        optimizer=keras.optimizers.Adam(learning_rate=0.004),
        loss="binary_crossentropy",
        metrics=["mae"],
    )
    model.fit(x, y, epochs=epochs, batch_size=256, verbose=0)
    hidden_w, hidden_b = model.get_layer("hidden").get_weights()
    output_w, output_b = model.get_layer("outputs").get_weights()
    return hidden_w.T, hidden_b, output_w.T, output_b


def train_with_numpy(
    x: np.ndarray, y: np.ndarray, epochs: int, learning_rate: float = 0.035
) -> tuple[np.ndarray, ...]:
    """Deterministic 8->12->2 MLP trainer with Adam, used when TF is unavailable."""
    rng = np.random.default_rng(42)
    w1 = rng.normal(0, math.sqrt(2.0 / INPUT_UNITS), (INPUT_UNITS, HIDDEN_UNITS)).astype(np.float64)
    b1 = np.zeros(HIDDEN_UNITS, dtype=np.float64)
    w2 = rng.normal(0, math.sqrt(2.0 / HIDDEN_UNITS), (HIDDEN_UNITS, OUTPUT_UNITS)).astype(np.float64)
    b2 = np.zeros(OUTPUT_UNITS, dtype=np.float64)

    params = [w1, b1, w2, b2]
    moments = [np.zeros_like(p) for p in params]
    variances = [np.zeros_like(p) for p in params]
    beta1, beta2, epsilon = 0.9, 0.999, 1e-8
    batch_size = min(512, len(x))

    for epoch in range(1, epochs + 1):
        indices = rng.permutation(len(x))
        for start in range(0, len(x), batch_size):
            batch = indices[start : start + batch_size]
            xb, yb = x[batch].astype(np.float64), y[batch].astype(np.float64)
            m = len(xb)

            z1 = xb @ w1 + b1
            a1 = np.maximum(z1, 0.0)
            z2 = a1 @ w2 + b2
            predictions = sigmoid(z2)

            dz2 = (predictions - yb) / m
            dw2 = a1.T @ dz2
            db2 = np.sum(dz2, axis=0)
            dz1 = (dz2 @ w2.T) * (z1 > 0)
            dw1 = xb.T @ dz1
            db1 = np.sum(dz1, axis=0)

            gradients = [dw1, db1, dw2, db2]
            for i, (param, grad) in enumerate(zip(params, gradients)):
                # Grad clipping keeps the tiny MLP stable on volatile fuel samples.
                grad = np.clip(grad, -5.0, 5.0)
                moments[i] = beta1 * moments[i] + (1 - beta1) * grad
                variances[i] = beta2 * variances[i] + (1 - beta2) * grad * grad
                m_hat = moments[i] / (1 - beta1**epoch)
                v_hat = variances[i] / (1 - beta2**epoch)
                param -= learning_rate * m_hat / (np.sqrt(v_hat) + epsilon)

    return w1, b1, w2, b2


def evaluate(x: np.ndarray, y: np.ndarray, weights: tuple[np.ndarray, ...]) -> dict[str, float]:
    w1, b1, w2, b2 = weights
    hidden = np.maximum(x.astype(np.float64) @ w1 + b1, 0.0)
    predictions = sigmoid(hidden @ w2 + b2)
    mae = float(np.mean(np.abs(predictions - y)))
    bce = float(
        np.mean(
            -(
                y * np.log(predictions + 1e-9)
                + (1 - y) * np.log(1 - predictions + 1e-9)
            )
        )
    )
    return {
        "mae": round(mae, 5),
        "binaryCrossEntropy": round(bce, 5),
        "confidence": round(max(0.7, min(0.97, 1.0 - mae)), 4),
    }


def rounded(matrix: np.ndarray) -> list[Any]:
    return [[round(float(value), 6) for value in row] for row in np.asarray(matrix)]


def export_model(
    weights: tuple[np.ndarray, ...],
    metrics: dict[str, float],
    backend: str,
    samples: int,
    epochs: int,
) -> dict[str, Any]:
    w1, b1, w2, b2 = weights
    return {
        "format": "vr-fire-mlp-v1",
        "name": "nilgiri_fire_predictor_trained",
        "version": 1,
        "confidence": metrics["confidence"],
        "features": FEATURES,
        "outputs": OUTPUTS,
        "hiddenActivation": "relu",
        "outputActivation": "sigmoid",
        "training": {
            "backend": backend,
            "samples": samples,
            "epochs": epochs,
            "mae": metrics["mae"],
            "binaryCrossEntropy": metrics["binaryCrossEntropy"],
        },
        "hidden": [
            {
                "weights": rounded(w1.reshape(HIDDEN_UNITS, INPUT_UNITS)),
                "biases": [round(float(v), 6) for v in np.asarray(b1).reshape(-1)],
            }
        ],
        "output": [
            {
                "weights": rounded(w2.reshape(OUTPUT_UNITS, HIDDEN_UNITS)),
                "biases": [round(float(v), 6) for v in np.asarray(b2).reshape(-1)],
            }
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=int, default=12000)
    parser.add_argument("--epochs", type=int, default=180)
    parser.add_argument("--seed", type=int, default=20260321)
    args = parser.parse_args()

    x, y = generate_dataset(args.samples, args.seed)
    x_train, x_test, y_train, y_test = train_test_split(x, y)

    backend = "numpy-adam-fallback"
    try:
        weights = train_with_tensorflow(x_train, y_train, args.epochs)
        backend = "tensorflow-keras"
    except (ImportError, RuntimeError, AttributeError) as exc:
        print(f"TensorFlow unavailable ({exc}); using deterministic NumPy trainer.")
        weights = train_with_numpy(x_train, y_train, args.epochs)

    metrics = evaluate(x_test, y_test, weights)
    model = export_model(weights, metrics, backend, len(x_train), args.epochs)

    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    MODEL_PATH.write_text(json.dumps(model, indent=2) + "\n", encoding="utf-8")
    print(f"Backend: {backend}")
    print(f"Validation MAE: {metrics['mae']} | BCE: {metrics['binaryCrossEntropy']}")
    print(f"Exported: {MODEL_PATH}")


if __name__ == "__main__":
    main()
