import { passiveReplay } from "../lab/fixed/passive-replay.mjs";

const PALETTE = [[35, 84, 149], [245, 241, 233], [215, 97, 45]];
const WIRING_END_SECONDS = .24;
export const WIRING_COLORS = [
  { accent: "#a3e4ff", link: "#668fa7", ink: "#126186" },
  { accent: "#ffd29d", link: "#c99862", ink: "#97571e" },
];

export function voltageColor(value, [low, high]) {
  const fraction = Math.max(0, Math.min(1, (value - low) / (high - low || 1)));
  const index = fraction < 0.5 ? 0 : 1;
  const amount = (fraction - index * 0.5) * 2;
  return "rgb(" + PALETTE[index].map((component, i) =>
    Math.round(component + (PALETTE[index + 1][i] - component) * amount)).join(",") + ")";
}

function wiringReplay(replay, cases, seedIndices, metadata) {
  const cells = replay.cells.map(({ id, xyz, radius }) => [Number(id), ...xyz, radius]);
  const ids = cells.map(([id]) => id);
  const depth = "XYZ".indexOf(replay.topology.depthAxis);
  const conditions = cases.map(({ id, label, edges, core }) => {
    const linked = new Set(edges.flat());
    return { id, label, corePeak: core.peakMeanMv, corePeakMs: Math.round(core.peakSeconds * 1000),
      crossDepth: edges.map(([a, b]) => Math.abs(replay.cells[a].xyz[depth] - replay.cells[b].xyz[depth]) > replay.topology.layerToleranceUm),
      unlinked: new Set(ids.filter((_, offset) => !linked.has(offset))) };
  });
  const samples = replay.timeSeconds.filter((time) => time <= WIRING_END_SECONDS).map((time, index) => ({
    time: time * 1000, geometry: 0,
    voltage: Object.fromEntries(cases.map(({ id, voltageMv }) => [id, voltageMv[index]])),
  }));
  const core = replay.topology.coreIndices;
  const stimulated = seedIndices.map((index) => ids[index]);
  const coreTraces = conditions.map(({ id }) => samples.map(({ time, voltage }) => [
    time, core.reduce((sum, offset) => sum + (voltage[id][offset] - replay.model.restMv), 0) / core.length, false,
  ]));
  return {
    ...metadata,
    clockUnit: "ms", focusId: ids[replay.coreIndex], voltageRange: [-70, -64], conditions,
    geometries: [{ cells, edges: Object.fromEntries(cases.map(({ id, edges }) =>
      [id, edges.map(([a, b]) => [ids[a], ids[b]])])) }],
    seedIds: Object.fromEntries(cases.map(({ id }) => [id, stimulated])),
    coreIds: new Set(core.map((index) => ids[index])),
    samples, coreTraces,
    defaultIndex: 0,
  };
}

export function fixedComparison(replay) {
  return wiringReplay(replay, [
    { id: "matched", label: "Mixed depths", ...replay.topology.edgeMatched },
    { id: "layers", label: "Within layers", ...replay.topology.layerLimited },
  ], replay.seeded, {
    wiringPreset: "submitted", title: "Submitted equal-link-count comparison",
    description: "Both graphs have 2,218 links. The mixed-depth sample leaves three cells unlinked. Individual cells can have different numbers of links.",
    source: "Submitted results · 859 simulated PhysiCell cells · same surface pulse and total link count",
    sourceHref: "../data/fixed-replay.json",
  });
}

export function fullWiringComparison(replay) {
  return wiringReplay(replay, [
    { id: "full", label: "All 3D contacts", edges: replay.edges, voltageMv: replay.onMv, core: replay.topology.fullCore },
    { id: "layers", label: "Within layers", ...replay.topology.layerLimited },
  ], replay.seeded, {
    wiringPreset: "full", title: "All 3D contacts vs within layers",
    description: "Start with all 3,680 distance-based links between nearby cells. Remove the 1,462 cross-depth links to get the within-layer case. Both cases use the same cells and surface pulse. Every cell keeps at least one link.",
    source: "Fixed PhysiCell snapshot · inferred distance-based contacts · modeled passive voltage",
    sourceHref: "../data/fixed-replay.json",
  });
}

export function candidateComparison(replay) {
  return wiringReplay(replay, [{ id: "full", label: "All 3D candidate links", edges: replay.edges,
    voltageMv: replay.onMv, core: replay.topology.fullCore }], replay.seeded, {
    wiringPreset: "contacts", title: "Start with the candidate network",
    description: "The 859 simulated cell positions and radii define 3,680 possible links between nearby cells. The surface pulse starts at the 42 mint-marked cells.",
    source: "Fixed PhysiCell snapshot · distance-based candidate links · modeled passive voltage",
    sourceHref: "../data/fixed-replay.json",
  });
}

export function degreeMatchedComparison(replay, graphs, results, pulse) {
  const rewired = graphs.cases.find(({ cross_layer_edges }) => cross_layer_edges === 1200);
  const reference = results.rows.find(({ cross_depth }) => cross_depth === 0);
  const comparison = results.rows.find(({ cross_depth }) => cross_depth === 1200);
  if (!rewired || !reference || !comparison) throw new Error("The audited wiring graphs are unavailable.");
  const seeds = graphs[pulse + "_initial_indices"];
  const window = { ...replay, timeSeconds: replay.timeSeconds.filter((time) => time <= WIRING_END_SECONDS) };
  const buildCase = (id, label, edges, { peak_mv, time_s }) => ({
    id, label, edges, core: { peakMeanMv: peak_mv, peakSeconds: time_s }, voltageMv: passiveReplay(window, edges, seeds),
  });
  return wiringReplay(window, [
    buildCase("matched", "Cross-depth wiring", rewired.edges, comparison[pulse]),
    buildCase("layers", "Within layers", replay.topology.layerLimited.edges, reference[pulse]),
  ], seeds, {
    wiringPreset: pulse, title: "Which connections carry the pulse to the core?",
    description: "Both graphs give each cell the same number of links. The links go to different neighbors. Move the initial pulse from the side to the pole and compare how the core responds.",
    source: "859 simulated PhysiCell cells · per-cell degree held fixed · same passive circuit · verified core peaks",
    sourceHref: "../data/degree-matched-side-pole.json",
  });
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
