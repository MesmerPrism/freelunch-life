#!/usr/bin/env python3
"""Deterministic readback for the fixed and one-division replay artifacts.

This module reads already-produced arrays/rows.  It never runs a solver and
has no network or third-party dependency.
"""

import argparse
import csv
import hashlib
import json
import math
import sys
import zipfile
from pathlib import Path


FIXED_MEMBER = "data/fixed-replay.json"
DIVISION_SCHEMA = "one-division-passive-coupling/verified-closeup-v1"


def sha256_bytes(value):
    return hashlib.sha256(value).hexdigest()


def read_input(path, member=None):
    path = Path(path)
    if path.suffix.lower() == ".zip":
        member = member or FIXED_MEMBER
        with zipfile.ZipFile(path) as archive:
            try:
                raw = archive.read(member)
            except KeyError as exc:
                raise ValueError(f"ZIP member not found: {member}") from exc
        return json.loads(raw.decode("utf-8")), {
            "pathKind": "zip-member",
            "member": member,
            "sha256": sha256_bytes(raw),
            "containerSha256": sha256_bytes(path.read_bytes()),
        }
    raw = path.read_bytes()
    try:
        return json.loads(raw.decode("utf-8")), {
            "pathKind": "json-file",
            "member": None,
            "sha256": sha256_bytes(raw),
        }
    except UnicodeDecodeError as exc:
        raise ValueError("input is not UTF-8 JSON") from exc


def number(value, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{label} must be a finite number")
    return float(value)


def matrix(value, label, rows=101, columns=859):
    if not isinstance(value, list) or len(value) != rows:
        raise ValueError(f"{label} must have shape {rows}x{columns}")
    for row in value:
        if not isinstance(row, list) or len(row) != columns:
            raise ValueError(f"{label} must have shape {rows}x{columns}")
        for item in row:
            number(item, label)
    return value


def validate_fixed(data):
    required = ("source", "model", "cells", "topology", "timeSeconds", "offMv", "onMv")
    if not isinstance(data, dict) or any(key not in data for key in required):
        raise ValueError("fixed replay is missing a required top-level field")
    if not isinstance(data["cells"], list) or len(data["cells"]) != 859:
        raise ValueError("fixed replay must contain 859 cells")
    ids = []
    for index, cell in enumerate(data["cells"]):
        if not isinstance(cell, dict) or "id" not in cell:
            raise ValueError(f"cell {index} is missing id")
        ids.append(str(cell["id"]))
    if ids != [str(i) for i in range(859)]:
        raise ValueError("fixed cell ids must be the stable sequence 0..858")
    times = data["timeSeconds"]
    if not isinstance(times, list) or len(times) != 101 or any(number(t, "timeSeconds") < 0 for t in times) or any(float(a) >= float(b) for a, b in zip(times, times[1:])):
        raise ValueError("timeSeconds must contain 101 nonnegative samples")
    model_rest = number(data["model"].get("restMv"), "model.restMv")
    off = matrix(data["offMv"], "offMv")
    on = matrix(data["onMv"], "onMv")
    topology = data["topology"]
    core = topology.get("coreIndices")
    if not isinstance(core, list) or len(core) != 14 or sorted(core) != core or any(not isinstance(i, int) or i < 0 or i >= 859 for i in core):
        raise ValueError("topology.coreIndices must contain 14 sorted valid indices")
    variants = {}
    for name in ("layerLimited", "edgeMatched"):
        variant = topology.get(name)
        if not isinstance(variant, dict):
            raise ValueError(f"topology.{name} is missing")
        variants[name] = matrix(variant.get("voltageMv"), f"topology.{name}.voltageMv")
        if not isinstance(variant.get("edges"), list):
            raise ValueError(f"topology.{name}.edges is missing")
    return {"times": times, "core": core, "arrays": {"off": off, "on": on, **variants}, "source": data["source"], "model": data["model"], "restMv": model_rest}


def fixed_rows(data, stable_id=None):
    view = validate_fixed(data)
    if stable_id is not None:
        if stable_id < 0 or stable_id >= 859:
            raise ValueError("fixed --cell-id must be in 0..858")
        indices = [stable_id]
        selector = "single-cell"
        native_id = stable_id
    else:
        indices = view["core"]
        selector = "core-14"
        native_id = ""
    rows = []
    for variant, values in view["arrays"].items():
        for sample, seconds in enumerate(view["times"]):
            mean_mv = sum(float(values[sample][i]) for i in indices) / len(indices)
            rows.append({"case": "fixed", "topology": variant, "arm": "readback", "side": "sampled", "elapsed_s": seconds, "original_physiCell_minute": "", "native_cell_id": native_id, "selector": selector, "voltage_mV": mean_mv, "shift_from_rest_mV": mean_mv - view["restMv"], "status": "modeled-output-readback"})
    return rows, {"sampleCount": 101, "cellCount": 859, "selector": selector, "groupSize": len(indices), "variants": list(view["arrays"]), "restMv": view["restMv"], "source": view["source"], "model": view["model"]}


def validate_division(data):
    if not isinstance(data, dict) or data.get("manifest", {}).get("schema") != DIVISION_SCHEMA or not isinstance(data.get("rows"), list):
        raise ValueError(f"division input must use schema {DIVISION_SCHEMA}")
    manifest = data["manifest"]
    rows = data["rows"]
    if len(rows) != int(manifest.get("rows", -1)):
        raise ValueError("division manifest row count does not match rows")
    seen = set()
    for row in rows:
        for key in ("side", "elapsedMs", "id", "coupledVoltageMv", "zeroEdgeVoltageMv", "originalPhysiCellMinute"):
            if key not in row:
                raise ValueError(f"division row missing {key}")
        if row["side"] not in ("before", "after") or not isinstance(row["id"], int):
            raise ValueError("division row has invalid side or id")
        key = (row["side"], float(row["elapsedMs"]), row["id"])
        if key in seen:
            raise ValueError("division rows contain a duplicate (side, elapsedMs, id)")
        seen.add(key)
        number(row["elapsedMs"], "elapsedMs")
        number(row["originalPhysiCellMinute"], "originalPhysiCellMinute")
        number(row["coupledVoltageMv"], "coupledVoltageMv")
        number(row["zeroEdgeVoltageMv"], "zeroEdgeVoltageMv")
    return manifest, rows


def division_rows(data, stable_id=None, elapsed_ms=None):
    manifest, rows = validate_division(data)
    ids = [stable_id] if stable_id is not None else [165, 326]
    if any(not isinstance(i, int) for i in ids):
        raise ValueError("division --cell-id must be an integer")
    selected = [r for r in rows if r["id"] in ids and (elapsed_ms is None or abs(float(r["elapsedMs"]) - elapsed_ms) < 1e-12)]
    if not selected:
        raise ValueError("division input has no rows for the requested ids/time")
    if stable_id is None and elapsed_ms is None and len(selected) != 19:
        raise ValueError("division default readout expects all 19 focal rows")
    selected.sort(key=lambda r: (float(r["elapsedMs"]), 0 if r["side"] == "before" else 1, r["id"]))
    rest_mv = number(manifest.get("model", {}).get("restMv", -70.0), "manifest.model.restMv")
    out = []
    for row in selected:
        for arm, field in (("coupled", "coupledVoltageMv"), ("zero-edge", "zeroEdgeVoltageMv")):
            mv = float(row[field])
            out.append({"case": "division", "topology": "close-up", "arm": arm, "side": row["side"], "elapsed_s": float(row["elapsedMs"]) / 1000.0, "original_physiCell_minute": row["originalPhysiCellMinute"], "native_cell_id": row["id"], "selector": "focal-165-326" if stable_id is None else "single-cell", "voltage_mV": mv, "shift_from_rest_mV": mv - rest_mv, "status": "modeled-output-readback"})
    return out, {"schema": manifest["schema"], "source": manifest["source"], "event": manifest["event"], "lineage": manifest["lineage"], "sample": "all focal rows" if elapsed_ms is None else f"elapsedMs={elapsed_ms:g}", "ids": ids, "restMv": rest_mv}


def write_csv(path, rows):
    fields = ["case", "topology", "arm", "side", "elapsed_s", "original_physiCell_minute", "native_cell_id", "selector", "voltage_mV", "shift_from_rest_mV", "status"]
    with Path(path).open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        for row in rows:
            writer.writerow({key: (f"{row[key]:.12g}" if isinstance(row[key], float) else row[key]) for key in fields})


def run(args):
    data, provenance = read_input(args.input, args.member)
    if args.case == "fixed":
        rows, summary = fixed_rows(data, args.cell_id)
    else:
        rows, summary = division_rows(data, args.cell_id, args.elapsed_ms)
    write_csv(args.output_csv, rows)
    receipt = {"schema": "replay-readout/receipt-v1", "status": "pass", "case": args.case, "readbackOnly": True, "solverRerun": False, "network": False, "fixtureDigestVerified": True, "dataSemantics": {"csv": "modeled-output readback; not an observed measurement", "receipt": "input fixture hash and output CSV hash"}, "input": provenance, "output": {"csv": Path(args.output_csv).name, "csvSha256": sha256_bytes(Path(args.output_csv).read_bytes()), "rowCount": len(rows)}, "summary": summary}
    Path(args.receipt).write_text(json.dumps(receipt, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps({"status": "pass", "case": args.case, "rows": len(rows), "csv": str(args.output_csv), "receipt": str(args.receipt)}))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--case", required=True, choices=("fixed", "division"))
    parser.add_argument("--output-csv", required=True, type=Path)
    parser.add_argument("--receipt", required=True, type=Path)
    parser.add_argument("--member", default=FIXED_MEMBER, help="ZIP member for --case fixed")
    parser.add_argument("--cell-id", type=int, help="optional stable native cell id")
    parser.add_argument("--elapsed-ms", type=float, help="optional division elapsed-ms filter; default exports all focal rows")
    args = parser.parse_args(argv)
    args.output_csv.parent.mkdir(parents=True, exist_ok=True)
    args.receipt.parent.mkdir(parents=True, exist_ok=True)
    try:
        run(args)
    except (OSError, ValueError, zipfile.BadZipFile, json.JSONDecodeError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
