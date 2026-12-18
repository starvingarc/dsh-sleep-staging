"""Rebuild the optional HMC temporal adjustment from 24 development records.

Each input row contains 5-way primary YASA probabilities and an independently
aligned reference. The order is W, N1, N2, N3, R. A null row is a hard gap.
See DEVELOPMENT.md. No participant signals, identifiers or labels are shipped.
"""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

LABELS = ["W", "N1", "N2", "N3", "R"]
MODEL = Path(__file__).resolve().parents[1] / "model/hmc.json"


def features(p):
    valid = p.sum(1) > 0

    def side(i, step, count):
        rows = []
        for lag in range(1, count + 1):
            j = i + step * lag
            if j < 0 or j >= len(p) or not valid[j]:
                break
            rows.append(p[j])
        return np.mean(rows, axis=0) if rows else p[i]

    return np.log(
        0.001
        + np.array(
            [
                np.r_[
                    p[i], side(i, -1, 1), side(i, 1, 1), side(i, -1, 5), side(i, 1, 5)
                ]
                for i in range(len(p))
            ]
        )
    )


def design(records):
    x, y, group = [], [], []
    for i, row in enumerate(records):
        p = np.array([v if v is not None else [0.0] * 5 for v in row["p"]], float)
        if p.shape != (len(row["y"]), 5) or not np.isfinite(p).all() or (p < 0).any():
            raise ValueError("Expected finite, aligned probabilities.")
        keep = p.sum(1) > 0
        if not np.allclose(p.sum(1)[keep], 1.0, atol=1e-6, rtol=0):
            raise ValueError("Expected 5-way probabilities.")
        x.append(features(p))
        y.extend(LABELS.index(v) for v in row["y"])
        group.extend([i] * len(p))
    return np.vstack(x), np.array(y), np.array(group)


def fit(X, y, group, take):
    sizes = np.bincount(group)
    weight = sizes.mean() / sizes[group]
    clf = LogisticRegression(C=0.5, solver="lbfgs", max_iter=1000)
    with threadpool_limits(limits=1):
        clf.fit(X[take], y[take], sample_weight=weight[take])
    if not np.array_equal(clf.classes_, np.arange(5)):
        raise ValueError("Expected all five stages.")
    return clf


def export(records, path):
    x, y, group = design(records)
    keep = np.array([v is not None for row in records for v in row["p"]])
    if len(records) != 24 or len(y) != 22160 or keep.sum() != 22159:
        raise ValueError("Expected the 24 HMC development nights only.")
    model = fit(x, y, group, keep)
    obj = {
        "version": "hmc-1",
        "source": "PhysioNet HMC 1.1, doi:10.13026/t79q-fr32",
        "train_recordings": 24,
        "train_epochs": int(keep.sum()),
        "labels": LABELS,
        "offset": model.intercept_.round(10).tolist(),
        "weights": model.coef_.round(10).tolist(),
    }
    path.write_text(
        json.dumps(obj, ensure_ascii=True, allow_nan=False, indent=2) + "\n"
    )
    print(hashlib.sha256(path.read_bytes()).hexdigest(), path.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("development", type=Path)
    parser.add_argument("--output", type=Path, default=MODEL)
    args = parser.parse_args()
    export(json.loads(args.development.read_text()), args.output)
