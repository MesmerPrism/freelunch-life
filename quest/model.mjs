const PALETTE = [[35, 84, 149], [245, 241, 233], [215, 97, 45]];

export function voltageColor(value, [low, high]) {
  const fraction = Math.max(0, Math.min(1, (value - low) / (high - low || 1)));
  const index = fraction < 0.5 ? 0 : 1;
  const amount = (fraction - index * 0.5) * 2;
  return "rgb(" + PALETTE[index].map((component, i) =>
    Math.round(component + (PALETTE[index + 1][i] - component) * amount)).join(",") + ")";
}

export function fixedComparison(replay) {
  const matched = replay.topology.edgeMatched;
  const layers = replay.topology.layerLimited;
  const cells = replay.cells.map(({ id, xyz, radius }) => [Number(id), ...xyz, radius]);
  const ids = cells.map(([id]) => id);
  const mapEdges = (edges) => edges.map(([a, b]) => [ids[a], ids[b]]);
  const conditions = [
    { id: "matched", label: "Mixed depths", info: "Equal-edge reference · seed 713", corePeak: matched.core.peakMeanMv },
    { id: "layers", label: "Within layers", info: "Equal-edge comparison", corePeak: layers.core.peakMeanMv },
  ];
  return {
    title: "Same edge count, different voltage spread",
    description: "The same surface pulse reaches the core differently when we change which cells are connected.",
    source: "859 simulated PhysiCell cells · 42 stimulated surface cells · 14-cell core · 2,218 assumed links in each condition",
    sourceHref: "../data/fixed-replay.json",
    clockUnit: "ms", focusId: ids[replay.coreIndex], voltageRange: [-70, -38], conditions,
    geometries: [{ cells, edges: { matched: mapEdges(matched.edges), layers: mapEdges(layers.edges) } }],
    samples: replay.timeSeconds.map((time, index) => ({
      time: time * 1000, geometry: 0, voltage: { matched: matched.voltageMv[index], layers: layers.voltageMv[index] },
    })),
    defaultIndex: replay.timeSeconds.findIndex((time) => Math.abs(time - matched.core.peakSeconds) < 1e-10),
  };
}

export function prepare(data) {
  if (!data.samples?.length || !data.geometries?.length || !data.conditions?.length) {
    throw new Error("Missing geometry, conditions or samples.");
  }
  const conditions = data.conditions.map(({ id }) => id);
  const maps = data.geometries.map(({ cells, edges }) => {
    if (!cells?.length || !edges) throw new Error("Missing geometry or contacts.");
    const index = new Map(cells.map(([id], offset) => [id, offset]));
    if (index.size !== cells.length || cells.some(([id, ...dimensions]) => !Number.isSafeInteger(id)
      || dimensions.length !== 4 || !dimensions.every(Number.isFinite) || dimensions[3] <= 0)) {
      throw new Error("Invalid cell coordinates or IDs.");
    }
    for (const id of conditions) {
      if (!Array.isArray(edges[id]) || edges[id].some(([a, b]) => !index.has(a) || !index.has(b))) {
        throw new Error("Contact IDs do not match the geometry.");
      }
    }
    return index;
  });
  let time = -Infinity;
  for (const sample of data.samples) {
    const index = maps[sample.geometry];
    if (!index || !Number.isFinite(sample.time) || sample.time < time) throw new Error("Invalid replay clock.");
    for (const id of conditions) {
      const voltages = sample.voltage?.[id];
      if (!voltages || voltages.length !== index.size || !voltages.every(Number.isFinite)) {
        throw new Error("Voltage samples do not align with the stable cell IDs.");
      }
    }
    time = sample.time;
  }
  Object.defineProperty(data, "cellMaps", { value: maps });
  return data;
}

export function seriesFor(data, id, condition) {
  return data.samples.flatMap((sample, sampleIndex) => {
    const parentContext = id === data.birth?.daughter && sampleIndex < data.birth.after;
    const cell = parentContext ? data.birth.parent : id;
    const offset = data.cellMaps
      ? data.cellMaps[sample.geometry].get(cell)
      : data.geometries[sample.geometry].cells.findIndex(([identity]) => identity === cell);
    if (offset === undefined || offset < 0) return [];
    return [[sample.time, sample.voltage[condition][offset], parentContext]];
  });
}
