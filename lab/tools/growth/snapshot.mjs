const CONTACT_FACTOR = 1.06;
const CAPACITANCE_F = 10e-12;
const LEAK_RATE = 0.02e-9 / CAPACITANCE_F;
const COUPLING_RATE = 0.75e-9 / CAPACITANCE_F;
const REST_MV = -70;
const PULSE_MV = 32;
const SAMPLE_MS = 8;
const DURATION_MS = 800;
const MAX_STEP_MS = 0.5;

function indexCells(cells) {
  if (!Array.isArray(cells)) throw new TypeError('Expected an array of cells');
  const indices = new Map();
  for (const [index, cell] of cells.entries()) {
    if (!Array.isArray(cell) || cell.length !== 5) throw new TypeError('Expected cells as [id, x, y, z, r]');
    const [id, x, y, z, radius] = cell;
    if (!Number.isSafeInteger(id) || id < 0) throw new RangeError('Expected a nonnegative safe integer ID');
    if (indices.has(id)) throw new RangeError(`Duplicate cell ID ${id}`);
    if (![x, y, z].every(Number.isFinite)) throw new RangeError(`Cell ${id} must have finite coordinates`);
    if (typeof radius !== 'number' || !(radius > 0) || !Number.isFinite(2 * CONTACT_FACTOR * radius)) {
      throw new RangeError(`Cell ${id} must have a finite positive radius`);
    }
    indices.set(id, index);
  }
  return indices;
}

function edgesFor(cells) {
  const edges = [];
  for (let i = 0; i < cells.length; i += 1) {
    const [id, x, y, z, radius] = cells[i];
    for (let j = i + 1; j < cells.length; j += 1) {
      const [other, xx, yy, zz, otherRadius] = cells[j];
      const cutoff = CONTACT_FACTOR * (radius + otherRadius);
      const dx = x - xx;
      const dy = y - yy;
      const dz = z - zz;
      if (Math.abs(dx) > cutoff || Math.abs(dy) > cutoff || Math.abs(dz) > cutoff) continue;
      if (Math.hypot(dx, dy, dz) <= cutoff) {
        edges.push([Math.min(id, other), Math.max(id, other)]);
      }
    }
  }
  return edges.sort(([a, b], [c, d]) => a - c || b - d);
}

/** Infer undirected contacts and return pairs of actual cell IDs in ascending order. */
export function contactGraph(cells) {
  indexCells(cells);
  return edgesFor(cells);
}

function solve(edges, indices, targetId, sampleCount) {
  const degree = new Uint32Array(indices.size);
  const left = new Uint32Array(edges.length);
  const right = new Uint32Array(edges.length);
  let largestDegree = 0;
  for (let edge = 0; edge < edges.length; edge += 1) {
    const [a, b] = edges[edge];
    left[edge] = indices.get(a);
    right[edge] = indices.get(b);
    degree[left[edge]] += 1;
    degree[right[edge]] += 1;
    largestDegree = Math.max(largestDegree, degree[left[edge]], degree[right[edge]]);
  }
  const intervalSeconds = SAMPLE_MS / 1000;
  // Keep the predictor and corrector within the passive voltage envelope.
  const maximumOutgoingRate = LEAK_RATE + COUPLING_RATE * largestDegree;
  const substeps = Math.max(SAMPLE_MS / MAX_STEP_MS, Math.ceil(intervalSeconds * maximumOutgoingRate));
  const dt = intervalSeconds / substeps;
  const voltage = new Float64Array(indices.size);
  const k1 = new Float64Array(indices.size);
  const k2 = new Float64Array(indices.size);
  const predicted = new Float64Array(indices.size);
  voltage[indices.get(targetId)] = PULSE_MV;

  function derivative(values, out) {
    for (let i = 0; i < values.length; i += 1) out[i] = -LEAK_RATE * values[i];
    for (let edge = 0; edge < left.length; edge += 1) {
      const i = left[edge];
      const j = right[edge];
      const flow = COUPLING_RATE * (values[j] - values[i]);
      out[i] += flow;
      out[j] -= flow;
    }
  }

  const history = [Array.from(voltage, (offset) => REST_MV + offset)];
  for (let sample = 1; sample < sampleCount; sample += 1) {
    for (let step = 0; step < substeps; step += 1) {
      derivative(voltage, k1);
      for (let i = 0; i < voltage.length; i += 1) predicted[i] = voltage[i] + dt * k1[i];
      derivative(predicted, k2);
      for (let i = 0; i < voltage.length; i += 1) voltage[i] += dt * (k1[i] + k2[i]) / 2;
    }
    history.push(Array.from(voltage, (offset) => REST_MV + offset));
  }
  return history;
}

function neighborsOf(edges, id) {
  const neighbors = [];
  for (const [a, b] of edges) {
    if (a === id) neighbors.push(b);
    if (b === id) neighbors.push(a);
  }
  return neighbors.sort((a, b) => a - b);
}

/** Compare two held layouts with the same initial pulse. Voltage columns follow each input's row order. */
export function snapshotComparison(originalCells, editedCells, targetId) {
  const originalIndex = indexCells(originalCells);
  const editedIndex = indexCells(editedCells);
  if (originalIndex.size !== editedIndex.size || [...originalIndex.keys()].some((id) => !editedIndex.has(id))) {
    throw new RangeError('Both snapshots must have the same cell IDs');
  }
  if (!originalIndex.has(targetId)) throw new RangeError('Target ID must exist in both snapshots');
  for (const [id, i] of originalIndex) {
    if (originalCells[i][4] !== editedCells[editedIndex.get(id)][4]) {
      throw new RangeError(`Cell ${id} radius must be the same in both snapshots`);
    }
  }

  const timesMs = Array.from({ length: DURATION_MS / SAMPLE_MS + 1 }, (_, index) => index * SAMPLE_MS);
  const originalEdges = edgesFor(originalCells);
  const editedEdges = edgesFor(editedCells);
  const original = neighborsOf(originalEdges, targetId);
  const edited = neighborsOf(editedEdges, targetId);
  const originalSet = new Set(original);
  const editedSet = new Set(edited);
  return {
    timesMs,
    original: { edges: originalEdges, voltage: solve(originalEdges, originalIndex, targetId, timesMs.length) },
    edited: { edges: editedEdges, voltage: solve(editedEdges, editedIndex, targetId, timesMs.length) },
    neighbors: {
      original, edited,
      gained: edited.filter((id) => !originalSet.has(id)),
      lost: original.filter((id) => !editedSet.has(id)),
    },
  };
}
