"""Compare every supported montage on identical 100 Hz signals without reading any stages."""

import argparse
import json
import subprocess
from pathlib import Path

import mne
import numpy as np
from check_parity import ROOT, pair

LEADS = {"eeg": "EEG Fpz-Cz", "eog": "EOG horizontal", "emg": "EMG submental"}


HMC = """import {readFileSync} from 'node:fs'
import {inspect, read, plan} from './engine/recording.js'
const b=readFileSync(process.argv[1])
const info=inspect(b,"edf")
const rec=read(b,info,plan(b,info))
for(const v of [rec.wave,rec.aux.eog,rec.aux.emg]) {
 if(!v || v.length!==rec.wave.length) throw Error("Expected paired EEG, EOG and EMG")
 process.stdout.write(Buffer.from(v.buffer,v.byteOffset,v.byteLength))
}
"""


def matched(path, profile):
    if profile == "hmc":
        # Feed the exact same aligned, resampled data to both libraries.
        # The end-to-end comparison with MNE's own resampling is independent.
        data = subprocess.run(
            ["node", "--input-type=module", "-e", HMC, path.resolve()],
            cwd=ROOT,
            stdout=subprocess.PIPE,
            check=True,
        ).stdout
        return np.frombuffer(data, dtype="<f4").reshape(3, -1)
    raw = mne.io.read_raw_edf(
        path, include=list(LEADS.values()), preload=True, verbose=False
    )
    if raw.info["sfreq"] != 100:
        raise ValueError("Expected Sleep Telemetry signals at 100 Hz")
    return raw.get_data(picks=list(LEADS.values())) * 1e6


def compare(files, profile="st"):

    rows = {}
    for path in files:
        x = matched(path, profile)
        n = x.shape[-1] // 3000
        x = x[:, : n * 3000].reshape(3, n, 3000)
        keep = np.all(np.ptp(x, axis=-1) > 0, axis=0)
        for montage in ([[]] if profile == "hmc" else []) + [
            ["eog"],
            ["emg"],
            ["eog", "emg"],
        ]:
            name = "-".join(["eeg", *montage])
            r = rows.setdefault(
                name,
                {
                    "epochs": 0,
                    "skipped": 0,
                    "unavailable": 0,
                    "mismatches": 0,
                    "max_abs": 0.0,
                    "files": 0,
                    "compliant": 0,
                    "compliant_mismatches": 0,
                    "compliant_max_abs": 0.0,
                },
            )
            r["files"] += 1
            r["skipped"] += int((~keep).sum())
            for run in np.split(x, np.flatnonzero(np.diff(keep)) + 1, axis=1):
                if not (np.ptp(run[:, 0], axis=-1) > 0).all():
                    continue
                if run.shape[1] < 10:
                    r["skipped"] += run.shape[1]
                    continue
                aux = {k: run[list(LEADS).index(k)] for k in montage}
                _, _, py, js = pair(run[0], **aux)
                r["epochs"] += len(py)
                missing = js.sum(1) == 0
                r["unavailable"] += int(missing.sum())
                mismatch = (py.argmax(1) != js.argmax(1)) | missing
                r["mismatches"] += int(mismatch.sum())
                error = np.abs(py - js).max(1)
                r["max_abs"] = max(r["max_abs"], float(error[~missing].max(initial=0)))
                # Separately show intact runs. A plateau in one channel can change
                # both rolling features and whole-record normalization.
                intact = True
                for signal in (run[0], *aux.values()):
                    flat = signal.ravel()
                    if (
                        np.diff(
                            np.r_[-1, np.flatnonzero(np.diff(flat)), len(flat) - 1]
                        ).max()
                        > 100
                    ):
                        intact = False
                if intact:
                    r["compliant"] += len(js)
                    r["compliant_mismatches"] += int(mismatch.sum())
                    r["compliant_max_abs"] = max(
                        r["compliant_max_abs"], float(error.max())
                    )
        print(r["files"], {k: v["mismatches"] for k, v in rows.items()}, flush=True)
    return rows


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("files", nargs="+", type=Path)
    cli.add_argument("--output", type=Path, required=True)
    cli.add_argument("--profile", choices=("st", "hmc"), default="st")
    args = cli.parse_args()
    results = compare(args.files, args.profile)
    args.output.write_text(json.dumps(results, indent=2) + "\n")
    if any(
        r["mismatches"] or r["max_abs"] > 0.05 or r["epochs"] == 0
        for r in results.values()
    ):
        raise SystemExit(1)
