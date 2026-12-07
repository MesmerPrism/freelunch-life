#!/usr/bin/env python3
"""Independent numeric and integrity readback for the fixed 859-cell graph.

This intentionally consumes edge lists; it does not optimise or reconstruct a
graph.  The model is the passive RC graph used by the conference receipt.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix, diags
from scipy.sparse.linalg import expm_multiply


TOL = 3e-8


def fail(message: str) -> None:
    raise SystemExit("FAIL: " + message)


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def canonical_edge_hash(edges) -> str:
    canonical = [sorted((int(edge[0]), int(edge[1]))) for edge in edges]
    return hashlib.sha256(json.dumps(canonical, separators=(",", ":")).encode()).hexdigest()


def check_close(actual, expected, label: str) -> None:
    if not np.isclose(actual, expected, rtol=0.0, atol=TOL):
        fail(f"{label}: {actual:.12g} != {expected:.12g}")


def validate_edges(edges, n: int, whitelist: set[tuple[int, int]] | None = None):
    seen = set()
    normal = []
    for edge in edges:
        if not isinstance(edge, list) or len(edge) != 2:
            fail("edge is not a two-item list")
        if any(type(endpoint) is not int for endpoint in edge):
            fail(f"edge endpoints must be JSON integers: {edge!r}")
        a, b = edge
        if a == b or not (0 <= a < n and 0 <= b < n) or a > b:
            fail(f"invalid edge [{a}, {b}]")
        pair = (a, b)
        if pair in seen:
            fail(f"duplicate edge {pair}")
        if whitelist is not None and pair not in whitelist:
            fail(f"edge outside full candidate whitelist: {pair}")
        seen.add(pair)
        normal.append(pair)
    return normal


def degrees(edges, n: int) -> np.ndarray:
    a = np.asarray(edges, dtype=int)
    if len(a) == 0:
        return np.zeros(n, dtype=int)
    return np.bincount(a.ravel(), minlength=n)


def cross_depth(edges, xyz: np.ndarray, tolerance: float) -> int:
    return sum(abs(float(xyz[a, 2]) - float(xyz[b, 2])) > tolerance for a, b in edges)


def simulate(edges, initial, core, times, model, n):
    a = np.asarray(edges, dtype=int)
    rows = np.r_[a[:, 0], a[:, 1]]
    cols = np.r_[a[:, 1], a[:, 0]]
    adjacency = coo_matrix((np.ones(len(rows)), (rows, cols)), shape=(n, n)).tocsr()
    laplacian = diags(np.asarray(adjacency.sum(axis=1)).ravel()) - adjacency
    system = -(model["leakS"] * diags(np.ones(n)) + model["coupledS"] * laplacian) / model["capacitanceF"]
    initial_delta = np.zeros(n)
    initial_delta[np.asarray(initial, dtype=int)] = model["startMv"] - model["restMv"]
    trajectory = expm_multiply(system, initial_delta, start=0.0, stop=float(times[-1]), num=len(times))
    core_mean = trajectory[:, np.asarray(core, dtype=int)].mean(axis=1)
    peak_index = int(np.argmax(core_mean))
    # The homogeneous passive system should settle back to rest; this is also
    # a useful guard against accidentally reporting a non-core or shifted trace.
    terminal_delta = float(np.max(np.abs(trajectory[-1])))
    return {
        "peak_mv": float(core_mean[peak_index]),
        "time_s": float(times[peak_index]),
        "core_reached": int(np.count_nonzero(np.max(np.abs(trajectory[:, np.asarray(core, dtype=int)]), axis=0) > 1e-12)),
        "terminal_max_abs_delta_mv": terminal_delta,
    }


def check_result(actual, expected, label: str) -> None:
    check_close(actual["peak_mv"], expected["peak_mv"], label + ".peak_mv")
    check_close(actual["time_s"], expected["time_s"], label + ".time_s")
    if int(actual["core_reached"]) != int(expected["core_reached"]):
        fail(f"{label}.core_reached: {actual['core_reached']} != {expected['core_reached']}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--replay", type=Path, required=True)
    parser.add_argument("--edge-lists", type=Path, required=True)
    parser.add_argument("--qa", type=Path, required=True, help="INDEPENDENT-GRADED-GRAPH-QA.json")
    parser.add_argument("--eight-qa", type=Path, required=True, help="INDEPENDENT-EIGHT-SEEDS-QA.json")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    replay_bytes = args.replay.read_bytes()
    replay = json.loads(replay_bytes)
    graded = json.loads(args.edge_lists.read_text(encoding="utf-8"))
    qa = json.loads(args.qa.read_text(encoding="utf-8"))
    eight_qa = json.loads(args.eight_qa.read_text(encoding="utf-8"))
    n = len(replay["cells"])
    if n != 859:
        fail(f"expected 859 cells, got {n}")
    replay_sha = hashlib.sha256(replay_bytes).hexdigest()
    if replay_sha != graded["source_replay_sha256"] or replay_sha != eight_qa["replay_source_sha256"]:
        fail("raw replay SHA256 does not match all receipts")
    if len(replay["timeSeconds"]) != 101 or not np.isclose(replay["timeSeconds"][-1], 0.8):
        fail("replay is not the 101-sample 0--0.8 s trace")

    xyz = np.asarray([cell["xyz"] for cell in replay["cells"]], dtype=float)
    if not np.isfinite(xyz).all():
        fail("non-finite cell coordinate")
    core = [int(x) for x in graded["core_indices"]]
    side = [int(x) for x in graded["side_initial_indices"]]
    pole = [int(x) for x in graded["pole_initial_indices"]]
    if len(core) != 14 or len(side) != 42 or len(pole) != 42:
        fail("core/seed cardinality changed")
    if core != list(replay["topology"]["coreIndices"]):
        fail("core indices changed from pinned replay")
    if len(set(pole)) != len(pole) or set(pole) & set(core):
        fail("pole indices must be unique and disjoint from core")
    if side != list(replay["seeded"]):
        fail("fixed side seed changed from replay")
    non_pole_z = np.delete(xyz[:, 2], pole)
    if np.min(xyz[pole, 2]) < np.max(non_pole_z) - 1e-9:
        fail("pole seed is not the +Z pole")

    full = validate_edges(replay["edges"], n)
    layer = validate_edges(replay["topology"]["layerLimited"]["edges"], n, set(full))
    if len(full) != 3680 or len(layer) != 2218:
        fail(f"base edge counts changed: full={len(full)}, layer={len(layer)}")
    candidate = set(full)
    case_targets = [case.get("cross_layer_edges") for case in graded["cases"]]
    if (len(case_targets) != 4
            or any(type(target) is not int for target in case_targets)
            or case_targets != [200, 400, 800, 1200]):
        fail("graded cases must contain exactly integer targets [200, 400, 800, 1200]")
    qa_targets = [row.get("target") for row in qa["rows"]]
    if qa_targets != [0, 200, 400, 800, 1200]:
        fail("graded QA targets must be exactly [0, 200, 400, 800, 1200]")
    expected_qa = {row["target"]: row for row in qa["rows"]}
    model = replay["model"]
    times = np.asarray(replay["timeSeconds"], dtype=float)
    results = {"full_side": simulate(full, side, core, times, model, n),
               "layer_side": simulate(layer, side, core, times, model, n),
               "layer_pole_control": simulate(layer, pole, core, times, model, n)}
    check_close(results["full_side"]["peak_mv"], replay["topology"]["fullCore"]["peakMeanMv"], "full_side")
    check_close(results["layer_side"]["peak_mv"], expected_qa[0]["side"]["peak_mv"], "layer_side")
    if abs(results["layer_pole_control"]["peak_mv"]) > TOL:
        fail("+Z pole control is not zero on within-layer graph")

    case_rows = []
    reference_degree = degrees(layer, n)
    for case in graded["cases"]:
        target = int(case["cross_layer_edges"])
        edges = validate_edges(case["edges"], n, candidate)
        if len(edges) != len(layer):
            fail(f"target {target}: edge count changed")
        if canonical_edge_hash(edges) != case["edge_sha256"]:
            fail(f"target {target}: graph hash changed")
        if not np.array_equal(degrees(edges, n), reference_degree):
            fail(f"target {target}: per-cell degree sequence changed")
        if cross_depth(edges, xyz, float(replay["topology"].get("layerToleranceUm", 0.01))) != target:
            fail(f"target {target}: cross-depth count changed")
        actual_side = simulate(edges, side, core, times, model, n)
        actual_pole = simulate(edges, pole, core, times, model, n)
        row = expected_qa[target]
        check_result(actual_side, row["side"], f"target {target} side")
        check_result(actual_pole, row["pole"], f"target {target} pole")
        case_rows.append({"target": target, "edge_count": len(edges), "edge_sha256": case["edge_sha256"],
                          "side": actual_side, "pole": actual_pole})

    equal_rows = []
    sorted_candidates = sorted(candidate)
    seeds = [row.get("seed") for row in eight_qa["rows"]]
    if seeds != list(range(713, 721)) or len(set(seeds)) != 8:
        fail("equal-edge QA seeds must be exactly eight distinct seeds 713-720")
    for expected in eight_qa["rows"]:
        seed = int(expected["seed"])
        selected = np.random.default_rng(seed).choice(len(sorted_candidates), size=len(layer), replace=False)
        equal_edges = [sorted_candidates[i] for i in sorted(selected)]
        actual = simulate(equal_edges, side, core, times, model, n)
        check_result(actual, {"peak_mv": expected["peak_mv"], "time_s": expected["time_s"], "core_reached": 14},
                     f"equal seed {seed}")
        equal_rows.append({"seed": seed, "edge_count": len(equal_edges), "peak_mv": actual["peak_mv"], "time_s": actual["time_s"]})

    report = {"schema": "fixed-graph-readback/v1", "status": "PASS", "replay_sha256": replay_sha,
              "cell_count": n, "time_samples": len(times), "time_range_s": [float(times[0]), float(times[-1])],
              "core_count": len(core), "side_seed_count": len(side), "pole_seed_count": len(pole),
              "full_edge_count": len(full), "layer_edge_count": len(layer), "layer_degree_sum": int(reference_degree.sum()),
              "full_side": results["full_side"], "layer_side": results["layer_side"],
              "layer_pole_control": results["layer_pole_control"], "degree_matched_cases": case_rows,
              "equal_edge_seed_checks": equal_rows}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", encoding="utf-8", newline="\n") as output:
        output.write(json.dumps(report, indent=2, sort_keys=True) + "\n")
    print(json.dumps({"status": "PASS", "out": str(args.out), "replay_sha256": replay_sha,
                      "cases": len(case_rows), "equal_seed_checks": len(equal_rows)}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
