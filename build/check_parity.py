"""Compare the Node engine against fresh YASA on identical, continuous float32 EEG.

Pass one or more local NPZ records containing nd_uv [N, 3000] and optionally start
(sample offsets at 100 Hz). Neither annotations nor precomputed stages are used.
"""

import argparse
import json
import subprocess
import warnings
from importlib.metadata import version
from pathlib import Path

import mne
import numpy as np
import yasa
from sklearn.exceptions import InconsistentVersionWarning

ROOT = Path(__file__).resolve().parents[1]
JS = """
import {readFileSync} from "node:fs"
import {gunzipSync} from "node:zlib"
import {extract,predict} from './engine/model.js'
const buffers=[]
for await (const part of process.stdin) buffers.push(part)
const buf = Buffer.concat(buffers)
const wave = new Float32Array(buf.buffer,buf.byteOffset,buf.length/4)
const kinds = process.argv[1].split("-")
const length = wave.length/kinds.length
const aux = Object.fromEntries(kinds.slice(1).map((k,i)=>[k,wave.subarray((i+1)*length,(i+2)*length)]))
const rows = extract(wave.subarray(0,length),undefined,aux)
const width = rows[0].length+5
const result = new Float64Array(rows.length*width)
const keys=JSON.parse(gunzipSync(readFileSync("./model/"+rows.model+".json.gz"))).features
const indices=[...keys].sort().map(k=>keys.indexOf(k))
rows.forEach((r,i)=>{
  result.set(indices.map(j=>r[j]),width*i)
  result.set(r.every(Number.isFinite)?predict(r,rows.model):[0,0,0,0,0],width*i+r.length)
})
process.stdout.write(new Uint8Array(result.buffer))
"""
STAGES = ["W", "N1", "N2", "N3", "R"]


def pair(epochs, **aux):
    kinds = ["eeg", *aux]
    wave = np.stack([epochs, *aux.values()]).astype("<f4").reshape(len(kinds), -1)
    raw = mne.io.RawArray(
        wave.astype(float) * 1e-6,
        mne.create_info([k.upper() for k in kinds], 100, kinds),
        verbose=False,
    )
    sleep = yasa.SleepStaging(raw, "EEG", **{k + "_name": k.upper() for k in aux})
    features = sleep.get_features()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", InconsistentVersionWarning)
        y = (
            sleep.predict()
            .proba.rename(columns={"WAKE": "W", "REM": "R"})[STAGES]
            .to_numpy()
        )
    payload = subprocess.run(
        ["node", "--input-type=module", "-e", JS, "-".join(kinds)],
        cwd=ROOT,
        check=True,
        input=wave.tobytes(),
        stdout=subprocess.PIPE,
    ).stdout
    node = np.frombuffer(payload, dtype="<f8").reshape(
        len(epochs), len(features.columns) + 5
    )
    if (not aux and not np.isfinite(node).all()) or not np.isfinite(y).all():
        raise RuntimeError("Non-finite result")
    return features, node[:, :-5], y, node[:, -5:]


def compare(files):
    features_changed, errors, votes = {}, [], np.zeros((5, 5), dtype=int)
    runs = skipped = count = 0
    for index, path in enumerate(files, 1):
        with np.load(path, allow_pickle=False) as z:
            x = z["nd_uv"]
            if (
                x.ndim != 2
                or x.shape[1] != 3000
                or ("fs" in z and z["fs"].item() != 100)
            ):
                raise ValueError("Expected 100 Hz and 30 s epochs")
            starts = z["start"] if "start" in z else np.arange(len(x)) * 3000
        used = 0
        for contiguous in np.split(x, np.flatnonzero(np.diff(starts) != 3000) + 1):
            if len(contiguous) < 10:
                skipped += len(contiguous)
                continue
            df, js, a, b = pair(contiguous)
            for key, n in zip(df.columns, (df.to_numpy() != js).sum(axis=0)):
                if n:
                    features_changed[key] = features_changed.get(key, 0) + int(n)
            np.add.at(votes, (a.argmax(1), b.argmax(1)), 1)
            errors.append(np.abs(a - b).max(axis=1))
            runs += 1
            used += len(a)
        count += int(used > 0)
        print(
            f"{index}/{len(files)}  {used} epochs  cumulative mismatches {votes.sum() - votes.trace()}",
            flush=True,
        )
    e = np.concatenate(errors)
    return {
        "yasa": version("yasa"),
        "mne": version("mne"),
        "files": count,
        "contiguous_runs": runs,
        "skipped_short_epochs": skipped,
        "epochs": int(votes.sum()),
        "stages": STAGES,
        "counts_python_by_node": votes.tolist(),
        "mismatches": int(votes.sum() - votes.trace()),
        "differing_features": features_changed,
        "prob_abs_max": float(e.max()),
        "prob_abs_p99": float(np.percentile(e, 99)),
        "epochs_with_delta_gt_1e_6": int((e > 1e-6).sum()),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", type=Path, nargs="+")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    report = compare(args.files)
    content = json.dumps(report, indent=2) + "\n"
    if args.output:
        args.output.write_text(content)
    print(content)
    if report["mismatches"] or report["prob_abs_max"] > 0.05:
        raise SystemExit(1)
