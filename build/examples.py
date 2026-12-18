"""Procedural demo signals only. No recordings, case labels or input files."""

import argparse
import json
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt


def create(n, seed):
    rng = np.random.default_rng(seed)
    # The schedule is a scripted reference for the review interaction, not ground truth.
    labels = np.array(
        (
            ["W"] * 12
            + ["N1"] * 5
            + ["N2"] * 26
            + ["N3"] * 17
            + ["N2"] * 20
            + ["R"] * 12
            + ["W"] * 4
            + ["N2"] * 18
            + ["W"] * 6
        )[:n],
        dtype="<U3",
    )
    x = np.zeros(n * 3000)
    t = np.arange(x.size) / 100

    def noise(lo, hi):
        v = sosfilt(
            butter(3, (lo, hi), btype="bandpass", fs=100, output="sos"),
            rng.normal(size=x.size),
        )
        return v / v.std()

    for band, amplitudes in [
        ((0.5, 3.5), (5, 9, 15, 32, 8)),
        ((4, 7.5), (4, 8, 8, 10, 6)),
        ((8, 11), (9, 3, 4, 4, 4)),
        ((12, 15), (2, 2, 3, 3, 2)),
        ((16, 29), (4, 2, 2, 2, 3)),
    ]:
        scale = dict(zip(["W", "N1", "N2", "N3", "R"], amplitudes))
        values = np.repeat([scale[key] * rng.uniform(0.7, 1.3) for key in labels], 30)
        x += noise(*band) * np.interp(t, np.arange(n * 30), values)
    for i in np.flatnonzero(labels == "N2"):
        u = np.arange(3000) / 100
        centre = rng.uniform(5, 25)
        x[i * 3000 : (i + 1) * 3000] += (
            20 * np.exp(-(((u - centre) / 0.55) ** 2)) * np.sin(2 * np.pi * 13 * u)
        )
    x[10 * 3000 + 360 : 10 * 3000 + 397] += 180
    x[23 * 3000 + 640 : 23 * 3000 + 790] = 0
    labels[6] = "BAD"
    return np.around(x, 3).astype("<f4").reshape(n, 3000), labels


def main(root):
    root.mkdir(exist_ok=True, parents=True)
    x, y = create(120, 924)
    z, _ = create(30, 619)
    np.savez_compressed(root / "synthetic.npz", nd_uv=x, fs=100, device=y)
    np.savetxt(
        root / "signal.csv", z.reshape(-1), fmt="%.3f", header="eeg_uv", comments=""
    )
    preview = {
        kind: a[0, :200].round(2).tolist()
        for kind, a in (("synthetic", x), ("signal", z))
    }
    (root / "previews.json").write_text(json.dumps(preview, separators=(",", ":")))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    main(parser.parse_args().output)
