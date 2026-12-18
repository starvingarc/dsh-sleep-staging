"""Check event onsets and offsets against default, unmasked YASA on the same 100 Hz EEG."""

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
import yasa
from examples import create

ROOT = Path(__file__).resolve().parents[1]
NODE = """
import {detect} from "./engine/events.js"
const buf = []
for await (const c of process.stdin) buf.push(c)
const b=Buffer.concat(buf)
const x=new Float32Array(b.buffer,b.byteOffset,b.length/4)
const results={}
for(const name of ["slow_waves","spindles"])
    results[name]=detect(x,[],name).events.map(e=>[e.start_s,e.end_s])
console.log(JSON.stringify(results))
"""


def run(wave):
    x = wave.ravel().astype("<f4")
    js = json.loads(
        subprocess.run(
            ["node", "--input-type=module", "-e", NODE],
            input=x.tobytes(),
            cwd=ROOT,
            stdout=subprocess.PIPE,
            check=True,
        ).stdout
    )
    result = {}
    for key, func in (
        ("spindles", yasa.spindles_detect),
        ("slow_waves", yasa.sw_detect),
    ):
        truth = func(x.astype(float), sf=100, verbose=False)
        intervals = (
            set()
            if truth is None
            else set(map(tuple, truth.summary()[["Start", "End"]].values))
        )
        port = set(map(tuple, js[key]))
        result[key] = {
            "python": len(intervals),
            "js": len(port),
            "exact": len(intervals & port),
        }
        if port != intervals:
            print(
                key,
                "only in Python",
                sorted(intervals - port)[:4],
                "only in JS",
                sorted(port - intervals)[:4],
            )
    return result


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("inputs", nargs="*", type=Path)
    cli.add_argument("--output", type=Path, required=True)
    args = cli.parse_args()
    tables = [run(create(120, 924)[0])]
    print("synthetic", tables[0], flush=True)
    for file in args.inputs:
        with np.load(file, allow_pickle=False) as data:
            x = data["nd_uv"]
            if x.shape[1] != 3000 or ("fs" in data and data["fs"].item() != 100):
                raise ValueError("Expected 100 Hz and 30 s epochs")
            starts = data["start"] if "start" in data else np.arange(len(x)) * 3000
            for run_x in np.split(x, np.flatnonzero(np.diff(starts) != 3000) + 1):
                if len(run_x) >= 10:
                    tables.append(run(run_x))
                    print("run", len(tables), tables[-1], flush=True)
    args.output.write_text(json.dumps(tables, indent=2) + "\n")
    if any(r["exact"] != max(r["js"], r["python"]) for t in tables for r in t.values()):
        raise SystemExit(1)
