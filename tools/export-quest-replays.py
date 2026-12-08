"""Export WebXR fixtures from verified replay or publication sources."""

import argparse
import base64
import csv
from decimal import Decimal
from hashlib import sha256
import json
import math
from pathlib import Path
import struct
from xml.etree import ElementTree


GROWTH_READOUT_SECONDS = 0.16
CONDITIONS = [
    {"id": "coupled", "label": "Full 3D"},
    {"id": "zero_edge", "label": "GJ off"},
]


def read_json(path):
    return json.loads(path.read_bytes())


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def voltage_range(samples):
    values = [value for sample in samples for row in sample["voltage"].values() for value in row]
    return [min(values), max(values)]


def growth_data(source):
    replay_path = source / "growth-replay.json"
    replay = read_json(replay_path)
    if replay["kind"] != "physicell-growth-replay":
        raise ValueError("unexpected Growth replay format")
    coupled = read_json(source / "growth-coupled-receipt.json")
    control = read_json(source / "growth-uncoupled-receipt.json")
    replay_hash = digest(replay_path)
    if coupled["replay"]["sha256"] != replay_hash or control["input"]["sha256"] != replay_hash:
        raise ValueError("Growth receipt hashes do not identify the source replay")
    if not (coupled["summary"]["rc1_all_hold"] and coupled["summary"]["rc2_all_hold"]
            and all(control["summary"][f"RC{i}_stages_passed"] == len(replay["stages"])
                    for i in (1, 2, 3))):
        raise ValueError("Growth source receipts do not pass their scoped checks")

    readout = replay["timeSeconds"].index(GROWTH_READOUT_SECONDS)
    rest = Decimal(str(replay["model"]["restMv"]))
    precision = Decimal(str(replay["model"]["voltagePrecisionMv"]))
    off_seed = replay["offSeedMv"][readout]
    geometries, samples = [], []
    for stage in replay["stages"]:
        cells = [[int(cell["id"]), *cell["xyz"], cell["radius"]] for cell in stage["cells"]]
        ids = [cell[0] for cell in cells]
        count = len(cells)
        encoded = base64.b64decode(stage["onMvQ"], validate=True)
        if len(encoded) != len(replay["timeSeconds"]) * count * 2:
            raise ValueError("Growth voltage data does not match the sample and cell counts")
        dense = struct.unpack_from(f"<{count}H", encoded, readout * count * 2)
        on = [float(rest + code * precision) for code in dense]
        off = [float(rest)] * count
        for index in stage["seeded"]:
            off[index] = off_seed
        geometries.append({
            "cells": cells,
            "edges": {"coupled": [[ids[a], ids[b]] for a, b in stage["edges"]], "zero_edge": []},
        })
        if stage["source"]["timeUnits"] != "min" or stage["source"]["spaceUnits"] != "microns":
            raise ValueError("unexpected Growth snapshot units")
        samples.append({
            "time": stage["source"]["time"] / 60,
            "geometry": len(geometries) - 1,
            "voltage": {"coupled": on, "zero_edge": off},
        })
    first = replay["stages"][0]
    return {
        "title": "Growth",
        "description": "Nine stages of a separate prescribed-geometry simulation over 24 hours. "
                       "Colors compare passive voltage at 0.16 s after each stage is initialized. "
                       "Both conditions share the same simulated growth.",
        "source": "PhysiCell cancer-immune sample and stage-local passive RC replay",
        "clockUnit": "h",
        "conditions": CONDITIONS,
        "focusId": int(first["cells"][first["seedIndex"]]["id"]),
        "voltageRange": voltage_range(samples),
        "geometries": geometries,
        "samples": samples,
    }


def division_data(source):
    manifest = read_json(source / "manifest.json")
    if manifest["checkStatus"] != "pass":
        raise ValueError("Division source bundle has not passed verification")
    for name in ("replay.json", "geometry.json", "checks.json"):
        path = source / name
        record = manifest["files"][name]
        if record["sha256"] != digest(path) or record["size"] != path.stat().st_size:
            raise ValueError(f"Division manifest does not match {name}")
    replay = read_json(source / "replay.json")
    geometry = read_json(source / "geometry.json")
    checks = read_json(source / "checks.json")
    if (replay["schema"] != "anatomical-compiler.continuous-replay.v1"
            or checks["status"] != "pass"
            or checks["replaySha256"] != digest(source / "replay.json")
            or replay["geometrySha256"] != digest(source / "geometry.json")
            or replay["frames"] != geometry["frames"]):
        raise ValueError("Division replay, geometry and checker inputs disagree")

    geometries, samples, event_samples = [], [], {}
    parent = daughter = None
    for index, (frame, segment) in enumerate(zip(replay["frames"], replay["segments"], strict=True)):
        if segment["frameIndex"] != index or [cell[0] for cell in frame["cells"]] != segment["ids"]:
            raise ValueError(f"Division frame {index} and its segment use different cell ordering")
        geometries.append({
            "cells": frame["cells"],
            "edges": {"coupled": segment["edges"], "zero_edge": []},
        })
        clocks = segment["times_ms"]
        rows = segment["native"]
        if any(len(rows[c["id"]]) != len(clocks) for c in CONDITIONS):
            raise ValueError(f"Division segment {index} has inconsistent voltage sample counts")
        for step, relative_ms in enumerate(clocks):
            # At a shared boundary use the new geometry, retaining the exact 0-before birth state.
            if (index + 1 < len(replay["segments"]) and step == len(clocks) - 1
                    and frame["side"] != "before"
                    and segment["start_ms"] + relative_ms == replay["segments"][index + 1]["start_ms"]):
                continue
            sample = {
                "time": (segment["start_ms"] + relative_ms) / 1000,
                "geometry": index,
                "voltage": {c["id"]: rows[c["id"]][step] for c in CONDITIONS},
            }
            if step == 0 and frame["side"] in ("before", "after"):
                event_samples[frame["side"]] = len(samples)
                sample["label"] = "Before division" if frame["side"] == "before" else "After division"
            samples.append(sample)
        if frame["births"]:
            (parent, daughter), = frame["births"]

    before, after = event_samples["before"], event_samples["after"]
    if parent is None or after != before + 1 or samples[before]["time"] != samples[after]["time"]:
        raise ValueError("Division must retain an adjacent same-clock birth pair")
    return {
        "title": "Parent–daughter",
        "description": "One simulated division at 12 s on this 24 s replay. "
                       "Passive voltage follows the captured geometry and inferred contacts. "
                       "At the event, the daughter copies the parent's voltage.",
        "source": "Verified PhysiCell division 210 → 327 and PhysiVolt passive RC replay",
        "clockUnit": "s",
        "conditions": CONDITIONS,
        "focusId": replay["focusCell"],
        "voltageRange": voltage_range(samples),
        "geometries": geometries,
        "samples": samples,
        "birth": {"parent": parent, "daughter": daughter, "before": before, "after": after},
    }


def physicelldfba_data(source):
    from scipy.io import loadmat

    manifest = read_json(source / "SOURCE-MANIFEST.json")
    if manifest["doi"] != "10.5281/zenodo.24093301" or manifest["license"] != "CC BY 4.0":
        raise ValueError("unexpected PhysiCelldFBA source manifest or license")
    members = {Path(record["member"]).name: record for record in manifest["members"]}
    if len(members) != 6:
        raise ValueError("expected three verified PhysiCelldFBA XML/MAT pairs")
    for name, record in members.items():
        path = source / name
        if digest(path) != record["sha256"] or path.stat().st_size != record["size"]:
            raise ValueError(f"PhysiCelldFBA source member does not match {name}")

    geometries, samples = [], []
    for name in sorted(name for name in members if name.endswith(".xml")):
        tree = ElementTree.parse(source / name)
        roster = tree.find(".//simplified_data")
        clock = tree.find(".//metadata/current_time")
        fields = {label.text: label for label in roster.findall("./labels/label")}
        xyz = int(fields["position"].attrib["index"])
        cell_id = int(fields["ID"].attrib["index"])
        volume = int(fields["total_volume"].attrib["index"])
        if (clock.attrib["units"] != "min" or fields["position"].attrib["units"] != "microns"
                or fields["total_volume"].attrib["units"] != "cubic microns"):
            raise ValueError("unexpected PhysiCelldFBA snapshot units")
        matrix_name = Path(roster.findtext("filename")).name
        if matrix_name not in members:
            raise ValueError("PhysiCelldFBA XML points outside the verified member list")
        matrix = loadmat(source / matrix_name)["cells"]
        cells = []
        for column in matrix.T:
            ident = int(column[cell_id])
            if ident != column[cell_id] or column[volume] <= 0:
                raise ValueError("invalid native PhysiCelldFBA ID or volume")
            radius = (float(column[volume]) * 3 / (4 * math.pi)) ** (1 / 3)
            cells.append([ident, *map(float, column[xyz:xyz + 3]), radius])
        if len({cell[3] for cell in cells}) < 2:
            raise ValueError("expected 3D PhysiCelldFBA positions")
        geometries.append({"cells": cells, "edges": {"morphology": []}})
        samples.append({
            "time": float(clock.text),
            "geometry": len(geometries) - 1,
            "voltage": {"morphology": [0] * len(cells)},
        })

    common = set.intersection(*({cell[0] for cell in frame["cells"]} for frame in geometries))
    return {
        "title": "PhysiCelldFBA tumour",
        "description": "Three saved 3D snapshots of one tumour-metabolism simulation. "
                       "Positions and cell IDs come from the native export. Sphere radii are derived from cell volumes.",
        "source": "Ponce de León, Ruscone, Hayoun Mya & Valencia · Zenodo 24093301 · CC BY 4.0",
        "clockUnit": "min",
        "conditions": [{"id": "morphology", "label": "Cell morphology"}],
        "focusId": min(common),
        "voltageRange": [0, 1],
        "hasVoltage": False,
        "geometries": geometries,
        "samples": samples,
    }


def evo_nano_data(source):
    attribution = read_json(source / "ATTRIBUTION.json")
    if attribution["doi"] != "10.5281/zenodo.3385401" or attribution["license"] != "CC BY 4.0":
        raise ValueError("unexpected EVO-NANO archive attribution or license")
    raw = (source / attribution["saved_name"]).read_bytes()
    if len(raw) != attribution["saved_bytes"] or sha256(raw).hexdigest() != attribution["saved_sha256"]:
        raise ValueError("EVO-NANO excerpt does not match the retained archive bytes")
    block, = (frame for frame in attribution["frames"] if frame["minutes"] == 720)
    start, end = block["start_byte"], block["end_byte_inclusive"]
    lines = [line.strip() for line in raw[start:end + 1].decode("utf-8").splitlines() if line.strip()]
    count = block["declared_and_parsed_cell_rows"]
    if "Time: 720" not in lines or f"Total amount of cells: {count}" not in lines:
        raise ValueError("EVO-NANO block clock or declared roster does not match its provenance")

    header = "Cell, type, volume, cycle model, cycle phase, x, y, z"
    records = csv.reader(lines[lines.index(header) + 1:])
    glyph_radius = 4
    cells = []
    for cell, _type, _volume, _model, _phase, x, y, z in records:
        cells.append([int(cell), float(x), float(y), float(z), glyph_radius])
    if len(cells) != count or any(len({cell[axis] for cell in cells}) < 2 for axis in (1, 2, 3)):
        raise ValueError("expected a complete 3D EVO-NANO archive snapshot")
    return {
        "title": "EVO-NANO tumour vasculature",
        "description": "One 3D snapshot at 720 min with 5,004 cells. Spatial units are unspecified in the archive. "
                       "Uniform spheres are illustrative. Cell numbers apply to this snapshot.",
        "source": "Balaz Igor · Zenodo 3385401 · CC BY 4.0",
        "clockUnit": "min",
        "conditions": [{"id": "morphology", "label": "Cell morphology"}],
        "focusId": cells[0][0],
        "voltageRange": [0, 1],
        "hasVoltage": False,
        "geometries": [{"cells": cells, "edges": {"morphology": []}}],
        "samples": [{"time": 720, "geometry": 0, "voltage": {"morphology": [0] * count}}],
    }


def validate(replay):
    conditions = {condition["id"] for condition in replay["conditions"]}
    focus = replay["focusId"]
    for geometry in replay["geometries"]:
        cells = geometry["cells"]
        ids = {row[0] for row in cells}
        if len(cells) != len(ids) or focus not in ids or any(
            len(row) != 5 or type(row[0]) is not int or row[-1] <= 0
            or any(not math.isfinite(value) for value in row[1:]) for row in cells
        ):
            raise ValueError("A geometry has missing IDs, invalid cells or nonfinite coordinates")
        if set(geometry["edges"]) != conditions or any(
            a == b or a not in ids or b not in ids for edges in geometry["edges"].values() for a, b in edges
        ):
            raise ValueError("A geometry edge does not join two cells on its roster")

    previous_time = -math.inf
    for sample in replay["samples"]:
        cells = replay["geometries"][sample["geometry"]]["cells"]
        if (sample["time"] < previous_time or set(sample["voltage"]) != conditions
                or any(len(row) != len(cells) or any(not math.isfinite(value) for value in row)
                       for row in sample["voltage"].values())):
            raise ValueError("A sample has invalid time, voltage values or cell ordering")
        previous_time = sample["time"]
    if birth := replay.get("birth"):
        pre, post = (replay["samples"][birth[side]] for side in ("before", "after"))
        pre_ids, post_ids = ([row[0] for row in replay["geometries"][s["geometry"]]["cells"]] for s in (pre, post))
        if (set(post_ids) != set(pre_ids) | {birth["daughter"]}
                or birth["daughter"] in pre_ids or birth["parent"] not in pre_ids):
            raise ValueError("The exact Division cell roster transition is invalid")
        for condition in conditions:
            before = dict(zip(pre_ids, pre["voltage"][condition], strict=True))
            after = dict(zip(post_ids, post["voltage"][condition], strict=True))
            if after.pop(birth["daughter"]) != before[birth["parent"]] or before != after:
                raise ValueError("Division voltages do not preserve the exact birth handoff")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--growth-input-dir", type=Path)
    parser.add_argument("--division-bundle-dir", type=Path)
    parser.add_argument("--physicelldfba-input-dir", type=Path, help="optional verified native XML/MAT excerpt")
    parser.add_argument("--evo-nano-input-dir", type=Path, help="optional verified raw archive excerpt and attribution")
    parser.add_argument("--output-dir", type=Path, default=Path(__file__).resolve().parents[1] / "quest" / "data")
    args = parser.parse_args()
    sources = (
        ("growth", args.growth_input_dir, growth_data),
        ("division", args.division_bundle_dir, division_data),
        ("publication-physicelldfba", args.physicelldfba_input_dir, physicelldfba_data),
        ("publication-evo-nano", args.evo_nano_input_dir, evo_nano_data),
    )
    replays = {name: load(source) for name, source, load in sources if source is not None}
    if not replays:
        parser.error("supply at least one source directory")
    for replay in replays.values():
        validate(replay)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for name, replay in replays.items():
        path = args.output_dir / f"{name}.json"
        path.write_text(
            json.dumps(replay, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n",
            encoding="utf-8",
        )
        print(f"{path.name}: {len(replay['geometries'])} geometries, {len(replay['samples'])} samples, {path.stat().st_size} bytes")


if __name__ == "__main__":
    main()
