import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { prepare } from "./model.mjs";
import { createLiveGrowth, ELECTRICAL_STEP_MS, TICKS_PER_STAGE } from "./live-growth.mjs";

const data = prepare(JSON.parse(await readFile(new URL("./data/growth.json", import.meta.url))));
const search = (frame, id) => frame.cells.findIndex((row) => row[0] === id);

test("live Growth carries state, changes links during motion and joins new IDs at saved stages", () => {
  const live = createLiveGrowth(data);
  const a = live.advanceTo(0, 0);
  assert.equal(a.timeMs, 0);
  assert.equal(live.voltage("coupled", data.focusId), -70);
  const between = live.advanceTo(0, 0.5);
  assert.equal(between.timeMs, TICKS_PER_STAGE * .5 * ELECTRICAL_STEP_MS);
  assert.equal(between.cells.length, data.geometries[0].cells.length);
  assert.notDeepEqual(between.edges.coupled, a.edges.coupled);
  assert.equal(between.edges.zero_edge.length, 0);
  assert.notEqual(live.voltage("coupled", data.focusId), -70);
  assert.notEqual(live.voltage("coupled", data.focusId), live.voltage("zero_edge", data.focusId));

  const newId = data.geometries[1].cells.find(([id]) => !data.cellMaps[0].has(id))[0];
  const before = live.advanceTo(0, (TICKS_PER_STAGE - 1) / TICKS_PER_STAGE);
  assert.equal(search(before, newId), -1);
  const oldMv = live.voltage("coupled", data.focusId);
  const after = live.advanceTo(1, 0);
  assert.equal(after.edges.coupled, data.geometries[1].edges.coupled);
  assert.equal(live.voltage("coupled", newId), -70);
  assert.ok(Math.abs(live.voltage("coupled", data.focusId) - oldMv) < 3,
    "one integration step should carry voltage into the new graph near its pre-boundary value");
});

test("seeking reconstructs the same coupled and uncoupled state", () => {
  const live = createLiveGrowth(data);
  const target = 2;
  const forward = live.advanceTo(target, 0);
  const expected = [...forward.voltage.coupled];
  live.advanceTo(1, 0);
  assert.deepEqual([...live.advanceTo(target, 0).voltage.coupled], expected);
  const direct = createLiveGrowth(data);
  assert.deepEqual([...direct.advanceTo(target, 0).voltage.coupled], expected);
  assert.ok(live.traces(data.focusId).every((rows) => rows.length > 1));
});

test("conference trace includes every tick and starts fresh when Growth loops", () => {
  const live = createLiveGrowth(data, { fullHistory: true });
  const last = data.samples.length - 1;
  const end = live.advanceTo(last, 0);
  const completed = live.traces(data.focusId)[0];
  assert.equal(completed.length, last * TICKS_PER_STAGE + 1);
  assert.equal(completed[1][0], ELECTRICAL_STEP_MS);
  assert.equal(completed.at(-1)[0], end.timeMs);
  live.advanceTo(0, 0);
  assert.deepEqual(live.traces(data.focusId)[0], [[0, -70, false]]);
  live.advanceTo(last, 0);
  assert.deepEqual(live.traces(data.focusId)[0], completed);
});

test("Growth loop reuses its voltage history storage", () => {
  const Base = globalThis.Float32Array;
  let allocations = 0;
  globalThis.Float32Array = class extends Base {
    constructor(...args) {
      super(...args);
      allocations++;
    }
  };
  try {
    const live = createLiveGrowth(data, { fullHistory: true });
    const last = data.samples.length - 1;
    live.advanceTo(last);
    const first = live.traces(data.focusId);
    allocations = 0;
    for (let loop = 0; loop < 2; loop++) {
      live.advanceTo(0);
      assert.deepEqual(live.traces(data.focusId)[0], [[0, -70, false]]);
      live.advanceTo(last);
      assert.deepEqual(live.traces(data.focusId), first);
    }
    assert.equal(allocations, 0, "a repeat playback should reuse the original voltage arrays");
  } finally {
    globalThis.Float32Array = Base;
  }
});
