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
