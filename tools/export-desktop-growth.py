"""Export saved geometry and exact-time passive control voltages from the public Growth archive."""

import argparse
import base64
from decimal import Decimal
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import struct
import subprocess


ROOT = Path(__file__).resolve().parents[1]
ARCHIVE_COMMIT = "d1e58e31287e8ef0290fd08631449cc0df57ce74"
ARCHIVE_PATH = "lab/tools/growth/index.html"
ARCHIVE_SHA256 = "21dcd604b7bbc7fbbe1782e00f6c1a96de94792aabb36a635bba5b2000e9f989"
TICK_SECONDS = Decimal("0.004")
GROWTH_MINUTES_PER_SECOND = 15
CEIL_TOLERANCE = Decimal("0.00000001")
SOURCE_OFFSET_MV = 32


def decode_archive(raw):
    if sha256(raw).hexdigest() != ARCHIVE_SHA256:
        raise ValueError("Growth archive bytes do not match the pinned public version")
    match = re.search(
        rb"""<script\b[^>]*\bid\s*=\s*(?:"replay"|'replay'|replay(?=\s|>))[^>]*>(.*?)</script>""",
        raw, re.DOTALL | re.IGNORECASE,
    )
    if match is None:
        raise ValueError("Growth archive has no embedded replay")
    return json.loads(match[1])


def cache_index(seek):
    """Keep offsets into the archived signed little-endian centimillivolt rows."""
    cache = {}
    for block in seek["blocks"]:
        ids = block["ids"]
        rows = base64.b64decode(block["samples"], validate=True)
        stride = 2 * len(ids)
        if not stride or not rows or len(rows) % stride:
            raise ValueError("Invalid archived passive voltage block length")
        for offset in range(0, len(rows), stride):
            tick = block["firstTick"] + offset // stride * seek["sampleTicks"]
            if tick in cache:
                raise ValueError(f"Duplicate archived passive sample at tick {tick}")
            cache[tick] = (ids, rows, offset)
    return cache


def export_growth(layout):
    growth = layout["growth"]
    seek = growth["seek"]["passive"]
    cache = cache_index(seek)
    terminal = seek["checkpoints"][-1]
    archive_frames = growth["frames"]
    minutes = [Decimal(str(frame["minute"])) for frame in archive_frames]
    ticks = [math.ceil((minute - minutes[0]) / (TICK_SECONDS * GROWTH_MINUTES_PER_SECOND)
                       - CEIL_TOLERANCE) for minute in minutes]
    terminal_tick = ticks[-1]
    frames = []
    exact_cache_frames = 0
    terminal_frames = 0
    for frame, tick in zip(archive_frames, ticks, strict=True):
        cells = [cell[:5] for cell in frame["cells"]]
        ids = [cell[0] for cell in cells]
        if len(set(ids)) != len(ids):
            raise ValueError(f"Duplicate cell ID at growth minute {frame['minute']}")
        if tick in cache:
            block_ids, rows, offset = cache[tick]
            if block_ids != ids:
                raise ValueError(f"Geometry and voltage cell order differs at tick {tick}")
            voltage = [code / 100 for code in struct.unpack_from(f"<{len(ids)}h", rows, offset)]
            exact_cache_frames += 1
        elif tick == terminal_tick:
            state = terminal["controlState"]
            if (terminal["tick"] != tick or terminal["geometryTick"] != tick
                    or terminal["coupled"] is not True or terminal["offsets"] or len(state) != 2 * len(ids)):
                raise ValueError("Terminal checkpoint does not match the final unedited geometry tick")
            # At the final tick, original GrowthMotion returns the final frame in stored cell order.
            # The passive LiveNetwork reads voltage from the first half of the stored control state.
            voltage = state[:len(ids)]
            terminal_frames += 1
        else:
            raise ValueError(f"No exact archived passive sample at tick {tick}")
        if any(not math.isfinite(value) for value in voltage):
            raise ValueError(f"Nonfinite archived voltage at tick {tick}")
        frames.append({"minute": frame["minute"], "cells": cells, "voltage": voltage})

    baseline = layout["oscillator"]
    rest_mv = layout["restMv"]
    focus = growth["sourceId"]
    if (len(frames), len(growth["divisions"]), focus, exact_cache_frames, terminal_frames) != (98, 363, 48, 97, 1):
        raise ValueError("Unexpected frame, division or sampling coverage for the pinned archive")
    return {
        "schema": "desktop-growth.v1",
        "source": {
            "label": "Public PhysiCell growth archive and unedited passive LiveComparison control",
            "archiveCommit": ARCHIVE_COMMIT,
            "archivePath": ARCHIVE_PATH,
            "archiveSha256": ARCHIVE_SHA256,
            "geometryVersion": growth["source"]["version"],
            "geometryCommit": growth["source"]["commit"],
            "geometryConfigSha256": growth["source"]["configSha256"],
            "geometrySeed": growth["source"]["randomSeed"],
            "coordinates": "µm",
            "scope": "Simulated geometry with inferred proximity contacts and passive modeled voltage. "
                     "The growth trajectory is prescribed independently of voltage.",
            "voltageModel": {
                "coupled": True,
                "sourceId": focus,
                "restMv": rest_mv,
                "capacitancePf": baseline["capacitancePf"],
                "leakNs": baseline["leakNs"],
                "couplingNs": baseline["couplingNs"],
                "contactFactor": baseline["contactFactor"],
                "currentPa": layout["drive"]["currentPa"],
                "sourceOffsetMv": SOURCE_OFFSET_MV,
                "sourceReversalMv": rest_mv + SOURCE_OFFSET_MV,
                "drive": "Finite reversal source with conductance currentPa / sourceOffsetMv.",
            },
            "voltageSampling": {
                "exactCacheFrames": exact_cache_frames,
                "exactTerminalCheckpointFrames": terminal_frames,
                "nearestFrames": 0,
                "cachePrecisionMv": 0.01,
                "terminalTick": terminal_tick,
                "terminalCheckpointPrecision": "Archived full-precision values",
                "electricalTickSeconds": float(TICK_SECONDS),
                "growthMinutesPerElectricalSecond": GROWTH_MINUTES_PER_SECOND,
                "clockPolicy": "Original growth frame tick, with exact archived geometry and voltage ordering.",
            },
        },
        "focusId": focus,
        "voltageRange": [rest_mv, rest_mv + SOURCE_OFFSET_MV],
        "frames": frames,
        "divisions": [{key: event[key] for key in ("minute", "parent", "child")} for event in growth["divisions"]],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="byte-identical public Growth archive in place of git show")
    parser.add_argument("--output", type=Path, default=ROOT / "lab/tools/growth/replay.json")
    args = parser.parse_args()
    if args.archive is not None and args.archive.resolve() == args.output.resolve():
        parser.error("--output must be separate from the archived HTML")
    raw = args.archive.read_bytes() if args.archive else subprocess.check_output(
        ["git", "show", f"{ARCHIVE_COMMIT}:{ARCHIVE_PATH}"], cwd=ROOT,
    )
    result = export_growth(decode_archive(raw))
    encoded = (json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(encoded)
    print(f"{len(result['frames'])} frames, {len(result['divisions'])} divisions, SHA-256 {sha256(encoded).hexdigest()}")


if __name__ == "__main__":
    main()
