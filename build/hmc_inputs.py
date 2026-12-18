"""Recompute HMC 1.1 weights using local development files only.

Use a local PhysioNet directory containing SHA256SUMS.txt and recordings/.
Only the first 24 records in a fixed, content-independent order are opened.
"""

import argparse
import hashlib
import json
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import mne
from calibration import LABELS, MODEL, export

MANIFEST = "8089d591e654e8a312012c173a12173251929d522d7955064fa4cae223715db7"
INFERENCE = """
import {readFileSync} from "node:fs"
import {Analysis} from "./engine/analysis.js"
import {inspect,plan,read} from "./engine/recording.js"
const b=readFileSync(process.argv[1])
const info=inspect(b,"edf")
const a=new Analysis(read(b,info,plan(b,info)))
a.stage()
if (a.method || a.comparator) throw Error("Expected primary model only")
console.log(JSON.stringify(a.p))
"""


def digest(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def inputs(directory, workers):
    listing = directory / "SHA256SUMS.txt"
    if digest(listing) != MANIFEST:
        raise ValueError("Expected the official HMC version 1.1 manifest")
    files = {
        k: v for v, k in (l.split(maxsplit=1) for l in listing.read_text().splitlines())
    }
    inventory = [
        Path(name).stem
        for name in files
        if re.fullmatch(r"recordings/SN\d{3}\.edf", name)
    ]
    if len(set(inventory)) != 151:
        raise ValueError("Unexpected HMC inventory")
    selected = sorted(
        inventory, key=lambda k: hashlib.sha256(("eeg-03/" + k).encode()).hexdigest()
    )[:24]

    def checked(name):
        path = directory / name
        if digest(path) != files[name]:
            raise ValueError("Unexpected HMC bytes")
        return path

    def load(subject):
        signal = checked("recordings/" + subject + ".edf")
        ref = checked("recordings/" + subject + "_sleepscoring.edf")
        with signal.open("rb") as x, ref.open("rb") as y:
            if x.read(184)[168:184] != y.read(184)[168:184]:
                raise ValueError("HMC clock alignment changed")
        probabilities = json.loads(
            subprocess.check_output(
                ["node", "--input-type=module", "-e", INFERENCE, str(signal.resolve())],
                cwd=MODEL.parents[1],
                timeout=300,
            )
        )
        y = [None] * len(probabilities)
        for a in mne.read_annotations(ref):
            text = str(a["description"])
            if not text.startswith("Sleep stage "):
                continue
            stage = text.removeprefix("Sleep stage ")
            i = round(float(a["onset"]) / 30)
            if (
                stage not in LABELS
                or abs(a["onset"] - 30 * i) > 1e-4
                or a["duration"] != 30
                or i < 0
                or i >= len(y)
                or y[i] is not None
            ):
                raise ValueError("Invalid or overlapping development label")
            y[i] = stage
        if None in y:
            raise ValueError("Incomplete development scoring")
        return {"p": probabilities, "y": y}

    with ThreadPoolExecutor(max_workers=workers) as pool:
        return list(pool.map(load, selected))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("directory", type=Path)
    cli.add_argument("--workers", type=int, choices=range(1, 5), default=2)
    cli.add_argument("--output", type=Path, default=MODEL)
    args = cli.parse_args()
    export(inputs(args.directory, args.workers), args.output)
