"""Synthetic EDF demonstration of automatic channel selection. No human data.

Run as python build/multilead.py file.edf.
Three correlated EEG traces combine one common simulated signal with two
independently generated signals under the same scripted schedule. No stage
tags are written. These are UI test fixtures, not physiological validation.
"""

import argparse
from pathlib import Path

import numpy as np

from examples import create


def build():
    common, left, front = [create(120, seed)[0].ravel() for seed in (924, 703, 420)]
    signals = np.stack(
        [common, 0.68 * common + 0.57 * left, 0.8 * common + 0.68 * front]
    )
    names = ("EEG C4-M1", "EEG C3-M2", "EEG F4-M1")
    channels = len(names)
    seconds = signals.shape[1] // 100
    header = bytearray()

    def put(value, width):
        data = str(value).encode("ascii")
        if len(data) > width:
            raise ValueError("EDF field too long")
        header.extend(data.ljust(width))

    put(0, 8)
    put("SYNTHETIC X X X", 80)
    put("Synthetic teaching signal - no participant", 80)
    put("01.01.01", 8)
    put("00.00.00", 8)
    put(256 * (1 + channels), 8)
    put("", 44)
    put(seconds, 8)
    put(1, 8)
    put(channels, 4)
    for width, content in (
        (16, None),
        (80, ""),
        (8, "uV"),
        (8, -327.68),
        (8, 327.67),
        (8, -32768),
        (8, 32767),
        (80, ""),
        (8, 100),
        (32, ""),
    ):
        for name in names:
            put(name if content is None else content, width)
    data = np.rint(signals * 100)
    if data.max() > 32767 or data.min() < -32768:
        raise ValueError("Synthetic signal would clip")
    if len(header) != 256 * (1 + channels):
        raise ValueError("Incorrect header")
    return (
        bytes(header)
        + data.reshape(channels, seconds, 100)
        .transpose(1, 0, 2)
        .astype("<i2")
        .tobytes()
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    args = parser.parse_args()
    args.file.write_bytes(build())
