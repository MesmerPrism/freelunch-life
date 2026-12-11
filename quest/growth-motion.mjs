const lerp = (a, b, fraction) => a + (b - a) * fraction;

function endpoint(data, sample, condition) {
  const { cells, edges } = data.geometries[sample.geometry];
  return { cells, voltages: sample.voltage[condition], edges: edges[condition],
    time: sample.time, cellMap: data.cellMaps[sample.geometry] };
}

/**
 * Sample a visual interpolation between two archived growth snapshots.
 * Intermediate rows and voltages are scratch buffers valid until the next sample.
 * The outer cell array changes to invalidate the renderer's geometry identity cache.
 */
export function prepareGrowthTransition(data, leftIndex, condition) {
  const left = endpoint(data, data.samples[leftIndex], condition);
  const right = endpoint(data, data.samples[leftIndex + 1], condition);
  const starts = left.cells.map((row) => row);
  const ends = left.cells.map(([id]) => right.cells[right.cellMap.get(id)]);
  for (const cell of right.cells) {
    if (left.cellMap.has(cell[0])) continue;
    starts.push(undefined);
    ends.push(cell);
  }

  const cells = starts.map((row, i) => (row ?? ends[i]).slice());
  const cellMap = new Map(cells.map(([id], index) => [id, index]));
  const voltages = new Float64Array(cells.length);
  const startVoltage = cells.map(([id]) => left.voltages[left.cellMap.get(id)]);
  const endVoltage = cells.map(([id]) => right.voltages[right.cellMap.get(id)]);

  return (fraction) => {
    if (fraction <= 0) return left;
    if (fraction >= 1) return right;
    // Fade geometry at roster boundaries. This does not infer a birth time or trajectory.
    const fade = fraction * fraction * (3 - 2 * fraction);
    for (let i = 0; i < cells.length; i++) {
      const row = cells[i], a = starts[i], b = ends[i];
      if (a && b) {
        for (let axis = 1; axis <= 4; axis++) row[axis] = lerp(a[axis], b[axis], fraction);
        voltages[i] = lerp(startVoltage[i], endVoltage[i], fraction);
      } else {
        const radius = a ? a[4] * (1 - fade) : b[4] * fade;
        row[4] = Math.max(Number.EPSILON, radius);
        voltages[i] = a ? startVoltage[i] : endVoltage[i];
      }
    }
    return { cells: cells.slice(), voltages, edges: left.edges,
      time: lerp(left.time, right.time, fraction), cellMap };
  };
}

// Draw arrivals using retained neighbor colors, including through other entrants
// when necessary. These references only affect the display.
export function growthEntryNeighbors(prior, next, edges) {
  const neighbors = new Map();
  function add(incoming, active) {
    if (prior.has(incoming) || !prior.has(active) || !next.has(active)) return;
    if (!neighbors.has(incoming)) neighbors.set(incoming, []);
    neighbors.get(incoming).push(active);
  }
  const adjoiningEntrants = new Map();
  function connect(a, b) {
    if (!adjoiningEntrants.has(a)) adjoiningEntrants.set(a, []);
    adjoiningEntrants.get(a).push(b);
  }
  for (const [a, b] of edges) {
    add(a, b);
    add(b, a);
    if (!prior.has(a) && !prior.has(b) && next.has(a) && next.has(b)) {
      connect(a, b);
      connect(b, a);
    }
  }

  // Visit unpainted arrivals outward from those with a direct retained contact.
  const queue = [...neighbors.keys()];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    for (const adjacent of adjoiningEntrants.get(id) ?? []) {
      if (neighbors.has(adjacent)) continue;
      neighbors.set(adjacent, neighbors.get(id));
      queue.push(adjacent);
    }
  }
  return neighbors;
}

const ARRIVAL_BLEND_MS = 160;

export function projectGrowthColors(out, cells, {
  cellMap, voltages, entries, delayedEntries, arrivals, arrivalAgeMs,
}) {
  const age = Math.max(0, Math.min(1, (arrivalAgeMs ?? ARRIVAL_BLEND_MS) / ARRIVAL_BLEND_MS));
  const settled = age * age * (3 - 2 * age);
  for (let row = 0; row < cells.length; row++) {
    const id = cells[row][0];
    const index = cellMap?.get(id);
    const neighbors = index === undefined ? entries?.get(id) ?? delayedEntries?.get(id)
      : settled < 1 ? arrivals?.get(id) : null;
    const simulated = index === undefined ? -70 : voltages[index];
    if (!neighbors) {
      out[row] = simulated;
      continue;
    }
    let sum = 0, count = 0;
    for (const neighbor of neighbors) {
      const offset = cellMap?.get(neighbor);
      if (offset === undefined) continue;
      sum += voltages[offset];
      count++;
    }
    const borrowed = count ? sum / count : simulated;
    out[row] = index === undefined ? borrowed : lerp(borrowed, simulated, settled);
  }
  return out;
}
