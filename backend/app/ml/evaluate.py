"""Evaluation utilities for the occurrence prediction model."""

from __future__ import annotations

from typing import Any

import numpy as np
from sklearn.calibration import calibration_curve
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)


def evaluate_probabilities(
    y_true: Any,
    probabilities: Any,
    threshold: float = 0.5,
) -> dict[str, Any]:
    """Compute discrimination, threshold and calibration metrics.

    AUC values are omitted (not zero-filled) when a split has one class so
    downstream users cannot mistake undefined metrics for poor performance.
    """
    y = np.asarray(y_true, dtype=int)
    p = np.clip(np.asarray(probabilities, dtype=float), 0.0, 1.0)
    prediction = (p >= threshold).astype(int)

    metrics: dict[str, Any] = {
        "precision": float(precision_score(y, prediction, zero_division=0)),
        "recall": float(recall_score(y, prediction, zero_division=0)),
        "f1": float(f1_score(y, prediction, zero_division=0)),
        "accuracy": float(accuracy_score(y, prediction)),
        "brier_score": float(brier_score_loss(y, p)),
        "threshold": threshold,
        "samples": int(len(y)),
        "positive_rate": float(y.mean()) if len(y) else 0.0,
    }

    if len(np.unique(y)) == 2:
        metrics["pr_auc"] = float(average_precision_score(y, p))
        metrics["roc_auc"] = float(roc_auc_score(y, p))
        try:
            fraction_of_positives, mean_predicted = calibration_curve(y, p, n_bins=5)
            metrics["calibration"] = [
                {"bin_predicted": float(a), "bin_observed": float(b)}
                for a, b in zip(mean_predicted, fraction_of_positives)
            ]
        except ValueError:
            metrics["calibration"] = []
    else:
        metrics["pr_auc"] = None
        metrics["roc_auc"] = None
        metrics["calibration"] = []
        metrics["note"] = "AUC/calibration undefined: test split contains one class"

    return metrics


def bootstrap_confidence_intervals(
    y_true: Any,
    probabilities: Any,
    threshold: float = 0.5,
    n_boot: int = 100,
    seed: int = 42,
    confidence: float = 0.95,
) -> dict[str, Any] | None:
    """Deterministic bootstrap percentile intervals for the main metrics.

    Returns ``None`` when there are too few rows or only one class. Intervals
    describe sampling variability of the held-out split only; they are not an
    external-validation claim.
    """
    y = np.asarray(y_true, dtype=int)
    p = np.clip(np.asarray(probabilities, dtype=float), 0.0, 1.0)
    if len(y) < 20 or len(np.unique(y)) < 2:
        return None
    rng = np.random.default_rng(seed)
    samples: dict[str, list[float]] = {
        "pr_auc": [],
        "roc_auc": [],
        "brier_score": [],
        "f1": [],
        "precision": [],
        "recall": [],
    }
    n = len(y)
    for _ in range(max(10, int(n_boot))):
        indices = rng.integers(0, n, n)
        y_sample = y[indices]
        p_sample = p[indices]
        if len(np.unique(y_sample)) < 2:
            continue
        pred = (p_sample >= threshold).astype(int)
        samples["pr_auc"].append(float(average_precision_score(y_sample, p_sample)))
        samples["roc_auc"].append(float(roc_auc_score(y_sample, p_sample)))
        samples["brier_score"].append(float(brier_score_loss(y_sample, p_sample)))
        samples["f1"].append(float(f1_score(y_sample, pred, zero_division=0)))
        samples["precision"].append(float(precision_score(y_sample, pred, zero_division=0)))
        samples["recall"].append(float(recall_score(y_sample, pred, zero_division=0)))
    if not samples["pr_auc"]:
        return None
    alpha = (1.0 - confidence) / 2.0
    intervals = {
        name: [
            round(float(np.quantile(values, alpha)), 4),
            round(float(np.quantile(values, 1.0 - alpha)), 4),
        ]
        for name, values in samples.items()
        if values
    }
    return {
        "method": "bootstrap_percentile",
        "n_resamples_valid": len(samples["pr_auc"]),
        "n_resamples_requested": int(n_boot),
        "confidence": confidence,
        "seed": seed,
        "intervals": intervals,
        "note": "Internal held-out split variability only; not external validation.",
    }
