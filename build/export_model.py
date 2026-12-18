"""Build the plugin's data-only decision trees from the pinned YASA distribution.

Run with the research environment. Never load pickles supplied by a user. A SHA-256
check against the released models precedes deserialization.
"""

import gzip
import hashlib
import json
from importlib.metadata import distribution, version
from pathlib import Path
from warnings import catch_warnings, simplefilter

import joblib
import mne
import numpy as np
from sklearn.exceptions import InconsistentVersionWarning

EXPECTED = {
    "eeg": "330c1afdc86396e0b6d9f1294d4c4796beb5f7e7cd38be424c10feae98867e31",
    "eeg+eog": "86d726a3e6aa6195197ffbc9765f5e194c74358295ef331998c21f8badcebcc3",
    "eeg+emg": "9771995bcf7d1c90456986fbf9f991a5b5e8fe68cf0a8c410ec38ad3615a3c78",
    "eeg+eog+emg": "3d27d440c94c61d8013c81c91693ad88810af2ddae85b62f4bc797f6e2464beb",
}
ROOT = Path(__file__).resolve().parents[1]


def flatten(node, rows):
    # Depth-first traversal. Left child follows parent, right offset is absolute.
    if "leaf_value" in node:
        rows.append([-1, 0, node["leaf_value"]])
        return
    if node["decision_type"] != "<=" or node["missing_type"] == "Zero":
        raise ValueError("Only numeric splits without zero-as-missing are supported")
    branch = [node["split_feature"], None, node["threshold"]]
    rows.append(branch)
    flatten(node["left_child"], rows)
    branch[1] = len(rows)
    flatten(node["right_child"], rows)


def export(channels, sha):
    filename = f"clf_{channels}_lgb_0.5.0.joblib"
    for pkg, expected in (("yasa", "0.7.0"), ("mne", "1.13.2"), ("lightgbm", "4.7.0")):
        if version(pkg) != expected:
            raise ValueError(f"Expected {pkg}=={expected}")
    source = distribution("yasa").locate_file("yasa/classifiers/" + filename)
    with source.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != sha:
            raise ValueError("Unexpected YASA model. Nothing has been loaded.")
        f.seek(0)
        with catch_warnings():
            simplefilter("ignore", InconsistentVersionWarning)
            clf = joblib.load(f)
    model = clf.booster_.dump_model()
    if model["objective"] != "multiclass num_class:5" or model["average_output"]:
        raise ValueError("Unexpected LightGBM objective")
    trees = []
    for obj in model["tree_info"]:
        rows = []
        flatten(obj["tree_structure"], rows)
        trees.append(rows)
    assert len(trees) == 2000 and len(model["feature_names"]) == (
        65 + 51 * ("eog" in channels) + 33 * ("emg" in channels)
    )
    kernel = mne.filter.create_filter(None, 100, 0.4, 30, verbose=False)
    assert len(kernel) == 825 and np.allclose(kernel, kernel[::-1])
    result = {
        "source": filename,
        "sha256": sha,
        "labels": clf.classes_.tolist(),
        "features": model["feature_names"],
        "fir": kernel.tolist(),
        "trees": trees,
    }
    data = json.dumps(result, separators=(",", ":"), allow_nan=False).encode()
    model_path = ROOT / "model" / (channels.replace("+", "-") + ".json.gz")
    model_path.parent.mkdir(exist_ok=True)
    with (
        model_path.open("wb") as f,
        gzip.GzipFile(
            filename="", fileobj=f, mode="wb", mtime=0, compresslevel=9
        ) as stream,
    ):
        stream.write(data)
    print(f"{len(trees)} trees, {len(data)} bytes before compression")
    print(hashlib.sha256(model_path.read_bytes()).hexdigest(), model_path.name)


if __name__ == "__main__":
    taps = {}
    for kind, low, high, transition in [
        ("broad", 1, 30, "auto"),
        ("sigma", 12, 15, 1.5),
        ("slow", 0.3, 1.5, 0.2),
    ]:
        taps[kind] = mne.filter.create_filter(
            None,
            100,
            low,
            high,
            l_trans_bandwidth=transition,
            h_trans_bandwidth=transition,
            verbose=False,
        ).tolist()
    (ROOT / "model" / "events.json").write_text(
        json.dumps(taps, separators=(",", ":")) + "\n"
    )
    for combo, expected in EXPECTED.items():
        export(combo, expected)
