import { candidateComparison, degreeMatchedComparison, fixedComparison, fullWiringComparison, prepare } from "./model.mjs";
import { ionicGrowthReplay } from "./ionic-growth-replay.mjs";
import { passiveReplay } from "../lab/fixed/passive-replay.mjs";

export const CHAPTERS = [
  {
    id: "topology", label: "Wiring", group: "Wiring and stimulation",
    summary: "Compare all nearby-cell contacts with the within-layer subset.",
    prompt: "Show links or slice the models to see what changes when cross-depth contacts are removed.",
    evidence: "Simulated 3D geometry · passive voltage model · same surface pulse",
  },
  {
    id: "stimulus", label: "Move the stimulus", group: "Wiring and stimulation",
    summary: "Move the pulse from the side to the pole on the same graph.",
    prompt: "At time zero, press Compare to move the highlighted pulse from side to pole. Then press Play.",
    evidence: "Fixed simulated graph · 42 starting cells per pulse · modeled voltage",
  },
  {
    id: "bistability", label: "Bistability", group: "Wiring and stimulation",
    summary: "Explore what changes when voltage has two stable states.",
    prompt: "Compare how coupling changes the example voltage trace and the pattern across the spheroid.",
    evidence: "Modeled voltage · fixed geometry · mixed-condition replay with a −42 mV threshold",
  },
  {
    id: "growth", label: "Growth", group: "Growth and division",
    summary: "Watch growth across nine saved PhysiCell snapshots.",
    prompt: "Play the 24-hour run, then pause and compare coupling on and off at the same saved time.",
    evidence: "Saved frames every 3 h · interpolated motion · 0.16 s modeled voltage per frame",
    description: "Nine PhysiCell snapshots span 24 simulated hours. Live mode carries passive voltage by cell ID, updates inferred contacts on interpolated geometry and periodically drives the surface. Saved mode compares independent voltage readouts at 0.16 s. Both use the same growth geometry.",
    sourceHref: "./data/README.md",
  },
  {
    id: "growth-ionic", label: "Ion-resolved Growth", group: "Growth and division",
    summary: "Follow ion-resolved voltage across 24 hours of simulated growth.",
    prompt: "Watch how voltage spreads through changing contacts as the spheroid grows.",
    evidence: "Modeled voltage · assumed ions · state carries across stages",
    sourceHref: "./data/README.md#ion-resolved-growth",
  },
  {
    id: "division", label: "Parent to daughter", group: "Growth and division",
    summary: "Follow modeled voltage through one captured division.",
    prompt: "Press Play to follow the trace from parent 210 to daughter 327 at 12 s.",
    evidence: "Simulated division · modeled voltage · distinct before and after frames at 12 s",
    description: "This 24-second replay follows one division captured in PhysiCell. The viewer preserves distinct geometry frames immediately before and after the event at 12 s. The passive model copies the parent’s voltage to the daughter, then evolves it on the new inferred graph.",
    sourceHref: "./data/README.md",
  },
  {
    id: "betse", label: "Native BETSE", group: "Data and methods",
    summary: "Inspect voltage traces from a separate planar simulation.",
    prompt: "Follow an example cell’s mean membrane voltage through the BETSE run.",
    evidence: "BETSE 1.5.1 default simulation · native per-cell voltage and neighbor IDs",
  },
  {
    id: "microscopy", label: "Microscopy", group: "Data and methods",
    summary: "See what observed morphology looks like alongside simulations.",
    prompt: "Inspect the sampled plane and look for the fluorescence features used to track cell shape.",
    evidence: "Observed microscopy and computational tracks · Liu, Zhu et al. · Zenodo 8401378",
  },
  {
    id: "physicelldfba", label: "PhysiCelldFBA", group: "Data and methods",
    summary: "Compare three archived stages of a tumor-metabolism run.",
    prompt: "Press Play to step through the 540, 600, and 900 min snapshots and inspect their shapes.",
    evidence: "Published simulated morphology · sphere radii derived from archived cell volumes",
  },
  {
    id: "evo-nano", label: "EVO-NANO", group: "Data and methods",
    summary: "Inspect an archived tumor and vasculature model.",
    prompt: "Slice through the 5,004-cell snapshot to inspect how the cell positions are arranged.",
    evidence: "Published simulated morphology at 720 min · display sphere sizes are illustrative",
  },
  {
    id: "methods", label: "Methods and sources", group: "Data and methods",
    summary: "Connect each claim to the data or model that supports it.",
    prompt: "Use the sources to check which inputs, measurement units, and model rules support a result.",
    evidence: "Public provenance · rerun instructions · scoped model checks",
  },
];
const conferenceChapters = CHAPTERS.filter(({ id }) => id === "topology" || id === "growth")
  .map((chapter) => ({ ...chapter, group: "Conference",
    prompt: chapter.id === "topology"
      ? "Compare all 3D contacts and within-layer contacts on the same spheroid. Show links or slice to inspect the core."
      : "Play the saved growth trajectory and slice in to see how voltage spreads as inferred contacts change.",
  }));

export function chaptersFor(params) {
  return params.get("conference") === "1" ? conferenceChapters : CHAPTERS;
}

export function startChapter(params) {
  const id = params.get("model") || params.get("chapter") || params.get("mode");
  return chaptersFor(params).some((chapter) => chapter.id === id) ? id : "topology";
}

export function wiringPreset(params) {
  const preset = params.get("wiring");
  if (["full", "side", "pole", "submitted", "contacts"].includes(preset)) return preset;
  return params.get("case") === "matched" && params.get("conference") !== "1" ? "side" : "full";
}

const DATA = {
  growth: "./data/growth.json", division: "./data/division.json",
  physicelldfba: "./data/publication-physicelldfba.json",
  "evo-nano": "./data/publication-evo-nano.json",
};

export const PANELS = {
  microscopy: {
    title: "Observed microscopy",
    description: "These images are fluorescence and morphology observations from two selected tracks. Track labels are computational inferences.",
    text: ["Observed fluorescence and morphology", "Track IDs come from image analysis",
      "Frame time and depth come from the microscopy dataset"],
    image: "../lab/tools/observed/frames/track-1-t061-z009.png",
    source: "Liu, Zhu et al. · Zenodo 8401378 · CC BY 4.0",
    links: [["Explore tracks", "../lab/tools/observed/"], ["Read provenance", "../lab/tools/observed/provenance.md"]],
  },
  methods: {
    title: "Methods and sources",
    description: "The comparison asks what changes when wiring, stimulation, or geometry changes under a declared voltage model.",
    text: ["The 3D voltage demos pair simulated geometry with modeled voltage.",
      "BETSE shows a separate planar simulation. Microscopy shows observed morphology.",
      "The receipts cover specified equations, inputs, and the division handoff."],
    source: "freelunch.life · public project provenance",
    links: [["Public provenance", "../PROVENANCE.txt"], ["Rerun the comparison", "../RERUN.md"],
      ["Project methods", "../#methods"], ["PhysiCell model library", "./library.html"]],
  },
};

async function read(path, responseType = "json") {
  const response = await fetch(path);
  if (!response.ok) throw new Error("The requested chapter could not be loaded.");
  return response[responseType]();
}

async function embedded(path, id) {
  const document = new DOMParser().parseFromString(await read(path, "text"), "text/html");
  const block = document.getElementById(id);
  if (block?.type !== "application/json") throw new Error("The chapter data block is missing.");
  return JSON.parse(block.textContent);
}

let wiringSources;
function loadWiringSources() {
  return wiringSources ??= Promise.all([
    read("../data/fixed-replay.json"), read("../data/degree-matched-edge-lists.json"),
    read("../data/degree-matched-side-pole.json"),
  ]).catch((error) => { wiringSources = null; throw error; });
}

const loaders = {
  topology: async (preset) => {
    const [replay, graphs, results] = await loadWiringSources();
    if (preset === "full") return fullWiringComparison(replay);
    if (preset === "contacts") return candidateComparison(replay);
    if (preset === "submitted") return fixedComparison(replay);
    return degreeMatchedComparison(replay, graphs, results, preset);
  },
  stimulus: async () => stimulusComparison(...await loadWiringSources()),
  bistability: async () => bistableComparison(await embedded("../children/bistable.html", "replay")),
  "growth-ionic": async () => ionicGrowthReplay(...await Promise.all([read("./data/growth-ionic.json"), read("./data/growth.json")])),
  betse: async () => nativeBetse(await embedded("../lab/tools/betse/index.html", "betse-data")),
};

export async function loadChapter(id, preset = "side") {
  if (PANELS[id]) return { panel: PANELS[id] };
  const loader = loaders[id] ?? (() => read(DATA[id]));
  const data = await loader(preset);
  const chapter = CHAPTERS.find((entry) => entry.id === id);
  if (chapter?.description) data.description = chapter.description;
  if (chapter?.sourceHref) data.sourceHref = chapter.sourceHref;
  return { data: prepare(data) };
}

function cellsAndIds(replay) {
  const cells = replay.cells.map(({ id, xyz, radius }) => [Number(id), ...xyz, radius]);
  return { cells, ids: cells.map(([id]) => id) };
}

export function stimulusComparison(replay, matched, results) {
  const { cells, ids } = cellsAndIds(replay);
  const graph = matched.cases.find(({ cross_layer_edges }) => cross_layer_edges === 1200);
  const peaks = results.rows.find(({ cross_depth }) => cross_depth === 1200);
  if (!graph || !peaks) throw new Error("The audited stimulus graph is unavailable.");
  const edges = graph.edges.map(([a, b]) => [ids[a], ids[b]]);
  const side = passiveReplay(replay, graph.edges, matched.side_initial_indices);
  const pole = passiveReplay(replay, graph.edges, matched.pole_initial_indices);
  const conditions = [
    { id: "side", label: "Side −X", corePeak: peaks.side.peak_mv },
    { id: "pole", label: "Pole +Z", corePeak: peaks.pole.peak_mv },
  ];
  return {
    title: "Move the stimulus",
    description: "Compare the same passive model on the same 2,218-link graph. Only the location of the 42-cell pulse changes.",
    source: "Modeled voltage · degree-matched graph with 1,200 cross-depth links · fixed PhysiCell geometry",
    sourceHref: "../data/degree-matched-side-pole.json", clockUnit: "ms", focusId: ids[replay.coreIndex],
    voltageRange: [-70, -38], conditions,
    geometries: [{ cells, edges: { side: edges, pole: edges } }],
    seedIds: { side: matched.side_initial_indices.map((idx) => ids[idx]), pole: matched.pole_initial_indices.map((idx) => ids[idx]) },
    samples: replay.timeSeconds.map((time, index) => ({ time: time * 1000, geometry: 0,
      voltage: { side: side[index], pole: pole[index] } })),
    defaultIndex: 0,
  };
}

function voltageRows(encoded, count, cells, minimum, step) {
  const data = Uint8Array.from(atob(encoded), (byte) => byte.charCodeAt(0));
  if (data.length !== 2 * count * cells) throw new Error("Invalid saved bistable voltage array.");
  const view = new DataView(data.buffer);
  return Array.from({ length: count }, (_, frame) => Array.from({ length: cells }, (_, cell) =>
    minimum + step * view.getUint16(2 * (frame * cells + cell), true)));
}

export function bistableComparison(replay) {
  const { cells, ids } = cellsAndIds(replay);
  const model = replay.bistable;
  const { full, off } = model.runs.find(({ kind }) => kind === "mixed").cases;
  const trace = (entry) => voltageRows(entry.voltageQ, replay.timeSeconds.length, ids.length, model.lowMv, model.precisionMv);
  const withCoupling = trace(full), noCoupling = trace(off);
  return {
    title: "Bistable voltage model",
    description: "Compare two saved replays of the same pulse with coupling on and off. The model has low and high stable states separated by a threshold.",
    source: "Modeled voltage · mixed initial condition · low −65 mV, threshold −42 mV, high −20 mV",
    sourceHref: "../children/bistable.html", clockUnit: "ms", focusId: ids[replay.seedIndex],
    voltageRange: [model.lowMv, model.highMv],
    conditions: [{ id: "full", label: "Coupled" }, { id: "off", label: "Coupling off" }],
    geometries: [{ cells, edges: { full: replay.edges.map(([a, b]) => [ids[a], ids[b]]), off: [] } }],
    samples: replay.timeSeconds.map((time, index) => ({ time: time * 1000, geometry: 0,
      voltage: { full: withCoupling[index], off: noCoupling[index] } })),
  };
}

export function nativeBetse(input) {
  const toMicrons = 1e6;
  const cells = input.cells.map(({ id, center: [x, y], polygon }) => {
    const area = Math.abs(polygon.reduce((sum, [a, b], i) => {
      const [c, d] = polygon[(i + 1) % polygon.length];
      return sum + a * d - b * c;
    }, 0)) / 2;
    return [id, x * toMicrons, y * toMicrons, 0, Math.sqrt(area / Math.PI) * toMicrons];
  });
  const links = input.cells.flatMap(({ id, neighbors }) => neighbors.filter((neighbor) => neighbor > id)
    .map((neighbor) => [id, neighbor]));
  const voltages = input.cells.flatMap(({ vmMv }) => vmMv);
  return {
    title: "Native BETSE 2D",
    description: "A planar display of the default BETSE simulation. Disc sizes come from the simulated cell polygons.",
    source: "BETSE 1.5.1 default simulation · per-cell mean membrane voltage · BSD-2-Clause",
    sourceHref: "../lab/tools/betse/", clockUnit: "ms", focusId: cells[0][0], planar: true,
    voltageRange: [Math.min(...voltages), Math.max(...voltages)], conditions: [{ id: "native", label: "Native simulation" }],
    geometries: [{ cells, edges: { native: links } }],
    samples: input.timesS.map((time, i) => ({ time: time * 1000, geometry: 0,
      voltage: { native: input.cells.map(({ vmMv }) => vmMv[i]) } })),
  };
}
