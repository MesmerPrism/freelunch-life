const REST_MV = -70;
const DRIVE_MV = -38;
// In nS / pF × 1000, converting each conductance to a rate in s⁻¹.
const CAPACITANCE_PF = 10;
const LEAK_RATE = 0.02 * 1000 / CAPACITANCE_PF;
const COUPLING_RATE = 0.75 * 1000 / CAPACITANCE_PF;
const DRIVE_RATE = 1.0 * 1000 / CAPACITANCE_PF;
const MAX_STEP_MS = 0.5;

function cellIndices(ids) {
  const result = new Map();
  for (const [index, id] of ids.entries()) {
    if (!Number.isSafeInteger(id) || id < 0) throw new RangeError("Invalid cell ID");
    if (result.has(id)) throw new RangeError("Duplicate cell ID");
    result.set(id, index);
  }
  return result;
}

function readIds(cells) {
  if (!Array.isArray(cells)) throw new TypeError("Expected Growth cell rows");
  return cells.map((row) => {
    if (!Array.isArray(row) || row.length !== 5) throw new TypeError("Expected [id, x, y, z, radius]");
    const [id, x, y, z, radius] = row;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)
        || !Number.isFinite(radius) || radius <= 0) throw new RangeError("Invalid cell geometry");
    return id;
  });
}

function readEdges(edges, indices) {
  if (!Array.isArray(edges)) throw new TypeError("Expected electrical edge pairs");
  const left = new Uint32Array(edges.length), right = new Uint32Array(edges.length);
  const degree = new Uint32Array(indices.size);
  const seen = new Set();
  let maxDegree = 0;
  for (const [index, edge] of edges.entries()) {
    if (!Array.isArray(edge) || edge.length !== 2) throw new TypeError("Expected an electrical edge pair");
    const a = indices.get(edge[0]), b = indices.get(edge[1]);
    if (a === undefined || b === undefined || a === b) throw new RangeError("Invalid electrical edge");
    const key = Math.min(a, b) * indices.size + Math.max(a, b);
    if (seen.has(key)) throw new RangeError("Duplicate edge");
    seen.add(key);
    left[index] = a;
    right[index] = b;
    maxDegree = Math.max(maxDegree, ++degree[a], ++degree[b]);
  }
  return { left, right, maxDegree };
}

function remap(target, ids, oldValues, oldIndices) {
  target.fill(REST_MV);
  for (const [index, id] of ids.entries()) {
    const previous = oldIndices.get(id);
    if (previous !== undefined) target[index] = oldValues[previous];
  }
}

/** Two passive RC runs on the same roster, with equal applied drive and optional gap coupling. */
export function createPassiveGrowth() {
  let ids = [], indices = new Map();
  let { left, right, maxDegree } = readEdges([], indices);
  let coupled = new Float64Array(0), off = new Float64Array(0);
  let drive = new Uint8Array(0), first, second, predicted;
  let timeMs = 0;

  function setGraph(cells, edges) {
    const incoming = readIds(cells);
    const sameRoster = incoming.length === ids.length && incoming.every((id, i) => id === ids[i]);
    const incomingIndices = sameRoster ? indices : cellIndices(incoming);
    ({ left, right, maxDegree } = readEdges(edges, incomingIndices));
    if (sameRoster) return;
    const nextCoupled = new Float64Array(incoming.length), nextOff = new Float64Array(incoming.length);
    remap(nextCoupled, incoming, coupled, indices);
    remap(nextOff, incoming, off, indices);
    ids = incoming;
    indices = incomingIndices;
    coupled = nextCoupled;
    off = nextOff;
    drive = new Uint8Array(ids.length);
    first = new Float64Array(ids.length);
    second = new Float64Array(ids.length);
    predicted = new Float64Array(ids.length);
  }

  function derivative(values, out, link) {
    for (let i = 0; i < ids.length; i++) {
      const v = values[i];
      out[i] = LEAK_RATE * (REST_MV - v) + drive[i] * DRIVE_RATE * (DRIVE_MV - v);
    }
    if (!link) return;
    for (let edge = 0; edge < left.length; edge++) {
      const a = left[edge], b = right[edge];
      const flow = COUPLING_RATE * (values[b] - values[a]);
      out[a] += flow;
      out[b] -= flow;
    }
  }

  function step(values, dt, link) {
    derivative(values, first, link);
    for (let i = 0; i < ids.length; i++) predicted[i] = values[i] + dt * first[i];
    derivative(predicted, second, link);
    for (let i = 0; i < ids.length; i++) values[i] += dt * (first[i] + second[i]) / 2;
  }

  function advance(elapsedMs, driveIds = []) {
    if (!Number.isFinite(elapsedMs) || elapsedMs < 0) throw new RangeError("Elapsed time must be finite and nonnegative");
    if (!elapsedMs) return;

    drive.fill(0);
    let driven = false;
    for (const id of driveIds) {
      const i = indices.get(id);
      if (i !== undefined) {
        drive[i] = 1;
        driven = true;
      }
    }

    // Heun averages two forward Euler steps. Bound each step so every row
    // remains a convex combination of itself, its neighbors, rest, and drive.
    const maxRate = LEAK_RATE + COUPLING_RATE * maxDegree + (driven ? DRIVE_RATE : 0);
    const steps = Math.max(1, Math.ceil(elapsedMs / Math.min(MAX_STEP_MS, 1000 / maxRate)));
    const dt = elapsedMs / (1000 * steps);
    for (let i = 0; i < steps; i++) {
      step(coupled, dt, true);
      step(off, dt, false);
    }
    timeMs += elapsedMs;
  }

  // The returned arrays are valid until the roster changes. Treat them as read-only.
  function values(conditionId) {
    if (conditionId === "coupled") return coupled;
    if (conditionId === "zero_edge") return off;
    throw new RangeError("Unknown Growth voltage condition");
  }

  function voltage(conditionId, id) {
    return values(conditionId)[indices.get(id)];
  }

  function reset() {
    coupled.fill(REST_MV);
    off.fill(REST_MV);
    timeMs = 0;
  }

  function initialize(seedIds, value = DRIVE_MV) {
    if (!Number.isFinite(value)) throw new RangeError("Initial voltage must be finite");
    const targets = Array.from(seedIds, (id) => indices.get(id));
    if (targets.includes(undefined)) throw new RangeError("Initial voltage target must exist in the roster");
    for (const i of targets) coupled[i] = off[i] = value;
  }

  function snapshot() {
    return Object.freeze({
      timeMs,
      ids: Object.freeze([...ids]),
      coupled: Object.freeze(Array.from(coupled)),
      zero_edge: Object.freeze(Array.from(off)),
    });
  }

  function restore(saved) {
    if (!saved || !Array.isArray(saved.ids) || !Number.isFinite(saved.timeMs) || saved.timeMs < 0) {
      throw new TypeError("Invalid Growth voltage checkpoint");
    }
    for (const condition of ["coupled", "zero_edge"]) {
      const row = saved[condition];
      if (!Array.isArray(row) || row.length !== saved.ids.length || !Array.from(row).every(Number.isFinite)) {
        throw new RangeError("Invalid voltage in Growth checkpoint");
      }
    }
    const previous = cellIndices(saved.ids);
    remap(coupled, ids, saved.coupled, previous);
    remap(off, ids, saved.zero_edge, previous);
    timeMs = saved.timeMs;
  }

  return { setGraph, advance, values, voltage, reset, initialize, snapshot, restore,
    get timeMs() { return timeMs; } };
}
