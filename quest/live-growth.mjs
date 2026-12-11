import { growthContacts, electricalGrowthCells } from "./growth-contacts.mjs";
import { prepareGrowthTransition } from "./growth-motion.mjs";
import { createPassiveGrowth } from "./passive-live.mjs";

export const TICKS_PER_STAGE = 48;
export const ELECTRICAL_STEP_MS = 8;
const CONTACT_TICKS = 4;
const PULSE_TICKS = 16;
const PULSE_PERIOD_TICKS = 90;
const HISTORY_TICKS = 128;
const EMPTY = Object.freeze([]);
const CONDITIONS = ["coupled", "zero_edge"];

export function createLiveGrowth(data, { fullHistory = false } = {}) {
  const solver = createPassiveGrowth();
  const maxTick = (data.samples.length - 1) * TICKS_PER_STAGE;
  const historyTicks = fullHistory ? maxTick : HISTORY_TICKS;
  const geoms = data.samples.map(({ geometry }) => data.geometries[geometry]);
  const handoffs = geoms.slice(0, -1).map((_, index) => prepareGrowthTransition(data, index, "coupled"));
  const driveIds = geoms[0].cells.slice()
    .sort(([a, x], [b, xx]) => x - xx || a - b).slice(0, 42).map(([id]) => id);

  let tick = 0, graphTick = -1, contacts, priorContacts;
  const checkpoints = new Map();
  let history = [];
  const voltageSlots = new Array(historyTicks + 1);

  function updateGraph() {
    const index = Math.floor(tick / TICKS_PER_STAGE);
    const step = tick % TICKS_PER_STAGE;
    const geometry = geoms[index];
    const cells = step === 0 ? geometry.cells
      : electricalGrowthCells(handoffs[index](step / TICKS_PER_STAGE), geometry.cells, geoms[index + 1].cells);
    const next = step === 0 ? geometry.edges.coupled : growthContacts(cells);
    solver.setGraph(cells, next);
    priorContacts = contacts ?? next;
    contacts = next;
    graphTick = tick;
  }

  function record() {
    const index = Math.floor(tick / TICKS_PER_STAGE);
    while (history.length && history[0].tick < tick - historyTicks) history.shift();
    const slot = tick % voltageSlots.length;
    const source = CONDITIONS.map((condition) => solver.values(condition));
    if (voltageSlots[slot]?.[0].length !== source[0].length) {
      voltageSlots[slot] = source.map((values) => new Float32Array(values.length));
    }
    const voltage = voltageSlots[slot];
    voltage[0].set(source[0]);
    voltage[1].set(source[1]);
    history.push({ tick, map: data.cellMaps[data.samples[index].geometry], voltage });
  }

  function reset() {
    solver.reset();
    tick = 0;
    contacts = undefined;
    history = [];
    updateGraph();
    checkpoints.set(0, solver.snapshot());
    record();
  }

  function rewind(target) {
    const checkpoint = Math.max(0, Math.floor((target - historyTicks) / TICKS_PER_STAGE) * TICKS_PER_STAGE);
    tick = checkpoint;
    contacts = undefined;
    history = [];
    updateGraph();
    solver.restore(checkpoints.get(checkpoint));
    record();
  }

  function advanceTo(index, fraction = 0) {
    const target = Math.min(maxTick, Math.floor((index + fraction) * TICKS_PER_STAGE + 1e-8));
    if (target < tick) rewind(target);
    while (tick < target) {
      const drive = tick % PULSE_PERIOD_TICKS < PULSE_TICKS ? driveIds : EMPTY;
      solver.advance(ELECTRICAL_STEP_MS, drive);
      tick++;
      if (tick % CONTACT_TICKS === 0 && tick !== graphTick) updateGraph();
      if (tick % TICKS_PER_STAGE === 0 && !checkpoints.has(tick)) checkpoints.set(tick, solver.snapshot());
      if (fullHistory || tick % 2 === 0) record();
    }
    const geometry = geoms[Math.floor(tick / TICKS_PER_STAGE)];
    return {
      tick, cells: geometry.cells,
      voltage: Object.fromEntries(CONDITIONS.map((condition) => [condition, solver.values(condition)])),
      edges: { coupled: contacts, zero_edge: EMPTY }, priorContacts,
      timeMs: tick * ELECTRICAL_STEP_MS,
      pacing: tick % PULSE_PERIOD_TICKS < PULSE_TICKS,
      driveIds,
    };
  }

  function traces(id) {
    return CONDITIONS.map((_, arm) => history.flatMap(({ tick, map, voltage }) => {
      const index = map.get(id);
      return index === undefined ? [] : [[tick * ELECTRICAL_STEP_MS, voltage[arm][index], false]];
    }));
  }

  reset();
  return { advanceTo, reset, voltage: solver.voltage, traces };
}
