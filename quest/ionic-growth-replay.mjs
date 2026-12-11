import { growthContacts } from "./growth-contacts.mjs";

const GEOMETRY_HOURS = 3;
const GEOMETRY_STEP_MS = 384;
const SAMPLE_STEP_MS = 16;
const CONTACT_STEP_MS = 32;
const VOLTAGE_SCALE_MV = .01;

const validCell = (cell) => Array.isArray(cell) && cell.length === 5 &&
  Number.isSafeInteger(cell[0]) && cell.every(Number.isFinite) && cell[4] > 0;

function voltageRow(encoded, count, [low, high]) {
  const error = "Invalid ion-resolved Growth voltage samples or scale.";
  let bytes;
  try {
    bytes = atob(encoded);
  } catch {
    throw new Error(error);
  }
  if (bytes.length !== count * 2) throw new Error(error);
  const values = new Int16Array(count);
  // Decode the declared wire order regardless of host endianness.
  for (let i = 0; i < count; i++) {
    values[i] = bytes.charCodeAt(2 * i) | (bytes.charCodeAt(2 * i + 1) << 8);
  }
  const row = Float64Array.from(values, (value) => value / 100);
  if (row.some((value) => value < low || value > high)) throw new Error(error);
  return row;
}

export function ionicGrowthReplay(input, growth) {
  const { schema, geometryHours: hours, timeMs, rosterCounts, rosterIds, voltageInt16Le,
    focusId, voltageRange } = input ?? {};
  if (schema !== "physivolt/growth-ion-replay-v2" || input.geometryStepMs !== GEOMETRY_STEP_MS ||
      input.sampleStepMs !== SAMPLE_STEP_MS || input.contactStepMs !== CONTACT_STEP_MS ||
      !Array.isArray(hours) || hours.length !== 9 || hours.some((hour, stage) => hour !== stage * GEOMETRY_HOURS) ||
      !Array.isArray(timeMs) || timeMs.length !== 1 + (hours.length - 1) * GEOMETRY_STEP_MS / SAMPLE_STEP_MS ||
      timeMs.some((time, index) => time !== index * SAMPLE_STEP_MS) ||
      !Array.isArray(growth?.samples) || growth.samples.length !== hours.length ||
      growth.samples.some(({ time }, stage) => time !== hours[stage])) {
    throw new Error("Invalid ion-resolved Growth replay clock.");
  }
  if (!Array.isArray(voltageRange) || voltageRange.length !== 2 ||
      !voltageRange.every(Number.isFinite) || voltageRange[0] >= voltageRange[1] ||
      input.voltageScaleMv !== VOLTAGE_SCALE_MV ||
      !Array.isArray(voltageInt16Le?.ionic) || voltageInt16Le.ionic.length !== timeMs.length) {
    throw new Error("Invalid ion-resolved Growth voltage samples or scale.");
  }
  const saved = growth.samples.map(({ geometry }) => growth.geometries?.[geometry]);
  const maps = saved.map((frame, stage) => {
    const { cells, edges } = frame ?? {};
    if (!Array.isArray(cells) || !cells.length || cells.length !== rosterCounts?.[stage] ||
        !Array.isArray(rosterIds?.[stage]) || rosterIds[stage].length !== cells.length ||
        cells.some((cell, index) => !validCell(cell) || cell[0] !== rosterIds[stage][index])) {
      throw new Error("Invalid ion-resolved Growth cell roster.");
    }
    const byId = new Map(cells.map((cell) => [cell[0], cell]));
    if (byId.size !== cells.length) throw new Error("Invalid ion-resolved Growth cell roster.");
    if (!Array.isArray(edges?.coupled) || edges.coupled.some((edge) =>
      !Array.isArray(edge) || edge.length !== 2 || edge[0] === edge[1] || !edge.every((id) => byId.has(id)))) {
      throw new Error("Invalid ion-resolved Growth contact schedule.");
    }
    return byId;
  });
  if (maps.some((map) => !map.has(focusId))) throw new Error("Invalid ion-resolved Growth reference cell.");

  const endCells = saved.slice(0, -1).map(({ cells }, stage) => cells.map(([id]) => {
    const next = maps[stage + 1].get(id);
    if (!next) throw new Error("Ion-resolved Growth cell roster has an unsupported removal.");
    return next;
  }));
  const geometries = [];
  let contacts;
  const samples = timeMs.map((time, index) => {
    const stage = Math.floor(time / GEOMETRY_STEP_MS);
    const withinStage = time % GEOMETRY_STEP_MS;
    const savedFrame = saved[stage];
    const fraction = withinStage / GEOMETRY_STEP_MS;
    const cells = withinStage === 0 ? savedFrame.cells : savedFrame.cells.map(([id, ...start], row) =>
      [id, ...start.map((value, dimension) => value + (endCells[stage][row][dimension + 1] - value) * fraction)]);
    if (withinStage === 0) contacts = savedFrame.edges.coupled;
    else if (withinStage % CONTACT_STEP_MS === 0) contacts = growthContacts(cells);
    geometries.push({ cells, edges: { ionic: contacts } });

    return {
      time, geometry: index, label: (time * GEOMETRY_HOURS / GEOMETRY_STEP_MS).toFixed(2) + " h growth · " + time + " ms modeled",
      voltage: { ionic: voltageRow(voltageInt16Le.ionic[index], cells.length, voltageRange) },
    };
  });

  return {
    title: "Ion-resolved Growth",
    description: "Follow 24 simulated hours of PhysiCell growth over 3.072 modeled seconds. Recurring surface pulses drive voltage through contacts that change as cells move. Retained cells carry their state across stages. Incoming cells start at an assumed resting voltage.",
    source: "Offline-computed voltage · assumed sodium and potassium parameters",
    focusId, voltageRange, geometryStepMs: GEOMETRY_STEP_MS,
    clockUnit: "ms", geometries, domainCells: saved.flatMap(({ cells }) => cells),
    conditions: [{ id: "ionic", label: "Ion-resolved" }],
    samples,
  };
}
