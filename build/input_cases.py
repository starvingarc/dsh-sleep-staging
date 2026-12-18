"""Generate deterministic small numeric fixtures for the plugin input tests only."""

import json
import sys
from pathlib import Path

import numpy as np
from scipy.signal import resample_poly, welch


def produce(directory):
    random = np.random.default_rng(41)
    epochs = random.normal(0, 7, (10, 3000))
    labels = ["W", "N1", "N2", "N3", "REM", "BAD", "R", "W", "N2", "N3"]
    starts = np.arange(10) * 3000 + 500
    np.savez(
        directory / "plain.npz",
        nd_uv=np.asfortranarray(epochs, dtype=">f8"),
        fs=np.array(100, dtype=">i4"),
        device=np.asarray(labels, dtype="S3"),
        start=starts,
    )
    np.savez_compressed(
        directory / "other.npz",
        nd_uv=epochs.astype("<f4"),
        fs=100,
        device=np.asarray(labels, dtype=">U3"),
    )
    np.savez(
        directory / "gaps.npz",
        nd_uv=epochs,
        fs=100,
        start=starts + (starts > 15000) * 3000,
    )
    np.savez(directory / "objects.npz", nd_uv=np.array([None], dtype=object), fs=100)
    np.savez(
        directory / "bad_labels.npz", nd_uv=epochs, fs=100, device=["UNKNOWN"] * 10
    )
    np.savez(directory / "nonfinite.npz", nd_uv=epochs + np.inf, fs=100)
    np.savez(directory / "flat.npz", nd_uv=epochs * 0 + 2, fs=100)
    np.savez(directory / "length.npz", nd_uv=epochs[:, :1500], fs=100)
    np.savez(directory / "rate.npz", nd_uv=epochs, fs=128)
    np.savez(directory / "short.npz", nd_uv=epochs[:9], fs=100)
    f, p = welch(
        epochs[0].astype("f4").astype(float),
        fs=100,
        window="hann",
        nperseg=400,
        noverlap=200,
    )
    bands = np.array(
        [
            p[(f >= a) & (f < b)].sum()
            for a, b in [(0.5, 4), (4, 8), (8, 12), (12, 16), (16, 30)]
        ]
    )
    data = {
        "uv2": (bands * 0.25).tolist(),
        "power": (bands / bands.sum()).tolist(),
        "resampled": {},
    }
    for fs in (64, 100, 128, 200, 250, 256, 441, 512, 1000, 1024):
        x = random.normal(0, 11, (fs * 4,))
        y = resample_poly(x, 100, fs).astype("f4")
        data["resampled"][fs] = [x.tolist(), y.tolist()]
    (directory / "references.json").write_text(json.dumps(data))


if __name__ == "__main__":
    produce(Path(sys.argv[1]))
