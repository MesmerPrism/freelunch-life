import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { prepareGrowthTransition, growthEntryNeighbors, projectGrowthColors } from "./growth-motion.mjs";
import { prepare } from "./model.mjs";

const growth = prepare(JSON.parse(await readFile(new URL("./data/growth.json", import.meta.url), "utf8")));

test("a transition follows identity rather than row order", () => {
  const data = prepare({
    geometries: [
      { cells: [[1, 0, 0, 0, 4], [2, 20, 0, 0, 2]], edges: { full: [[1, 2]] } },
      { cells: [[3, 30, 0, 0, 2], [1, 10, 4, 6, 8]], edges: { full: [[1, 3]] } },
    ],
    samples: [
      { geometry: 0, time: 3, voltage: { full: [-60, -80] } },
      { geometry: 1, time: 6, voltage: { full: [-10, -20] } },
    ],
    conditions: [{ id: "full" }],
  });
  const sample = prepareGrowthTransition(data, 0, "full");
  const middle = sample(0.5);
  assert.deepEqual(middle.cells, [[1, 5, 2, 3, 6], [2, 20, 0, 0, 1], [3, 30, 0, 0, 1]]);
  assert.deepEqual([...middle.voltages], [-40, -80, -10]);
  assert.equal(middle.cellMap.get(3), 2);
  assert.equal(middle.time, 4.5);
  assert.equal(middle.edges, data.geometries[0].edges.full);
  assert.notEqual(sample(0.55).cells, middle.cells, "geometry identity changes on every visual tick");
  const last = sample(1);
  assert.equal(last.cells, data.geometries[1].cells);
  assert.equal(last.edges, data.geometries[1].edges.full);
  assert.deepEqual(last.voltages, [-10, -20]);
});

test("all real growth intervals retain saved samples and archived contact boundaries", () => {
  const original = JSON.stringify(growth);
  assert.equal(growth.samples.length, 9);
  for (const { id } of growth.conditions) {
    for (let index = 0; index < growth.samples.length - 1; index++) {
      const left = growth.samples[index];
      const right = growth.samples[index + 1];
      const leftGeometry = growth.geometries[left.geometry];
      const rightGeometry = growth.geometries[right.geometry];
      const sample = prepareGrowthTransition(growth, index, id);
      assert.equal(sample(0).cells, leftGeometry.cells);
      assert.equal(sample(0).voltages, left.voltage[id]);
      assert.equal(sample(0).time, index * 3);
      assert.equal(sample(1).cells, rightGeometry.cells);
      assert.equal(sample(1).voltages, right.voltage[id]);
      assert.equal(sample(1).edges, rightGeometry.edges[id]);
      assert.equal(sample(1).time, (index + 1) * 3);
      for (const fraction of [0.01, 0.5, 0.99]) {
        const frame = sample(fraction);
        assert.equal(frame.edges, leftGeometry.edges[id]);
        assert.equal(frame.cells.length, frame.cellMap.size);
        assert.equal(frame.cells.length, frame.voltages.length);
        assert.ok(frame.cells.every(([id, ...values], row) =>
          frame.cellMap.get(id) === row && values.every(Number.isFinite) && values[3] > 0));
        assert.ok(frame.edges.every(([a, b]) => frame.cellMap.has(a) && frame.cellMap.has(b)));
        assert.ok(frame.voltages.every(Number.isFinite));
      }
    }
  }
  assert.equal(JSON.stringify(growth), original);
});

test("incoming cells borrow colors from active neighbors while live voltages remain untouched", () => {
  const prior = new Map([[3, 0], [1, 1], [2, 2]]);
  const next = new Map([[9, 0], [11, 1], [2, 2], [1, 3]]);
  const neighbors = growthEntryNeighbors(prior, next, [[1, 9], [9, 2], [1, 2]]);
  assert.deepEqual(neighbors, new Map([[9, [1, 2]]]));
  const cells = [[9], [1], [11], [2]];
  const voltages = new Float64Array([-70, -50, -62]);
  const out = new Float64Array(cells.length);
  const options = { cellMap: prior, voltages, entries: neighbors };
  assert.deepEqual([...projectGrowthColors(out, cells, options)], [-56, -50, -70, -62]);
  assert.deepEqual([...voltages], [-70, -50, -62]);
  assert.deepEqual([...projectGrowthColors(out, cells, { ...options, entries: null })], [-70, -50, -70, -62]);
  const arrival = {
    cellMap: next, voltages: new Float64Array([-70, -70, -62, -50]), arrivals: neighbors,
  };
  assert.deepEqual([...projectGrowthColors(out, cells, { ...arrival, arrivalAgeMs: 0 })],
    [-56, -50, -70, -62], "the existing neighbor tint survives the handoff frame");
  assert.deepEqual([...projectGrowthColors(out, cells, { ...arrival, arrivalAgeMs: 80 })],
    [-63, -50, -70, -62], "arrival blends toward the true voltage during the handoff");
  assert.deepEqual([...projectGrowthColors(out, cells, { ...arrival, arrivalAgeMs: 160 })],
    [-70, -50, -70, -62], "after the blend the color uses the true solver voltage");
  assert.deepEqual([...arrival.voltages], [-70, -70, -62, -50], "the render blend leaves the solver untouched");
  assert.deepEqual([...projectGrowthColors(out, cells, { ...arrival, arrivals: null, arrivalAgeMs: 0 })],
    [-70, -50, -70, -62], "uncoupled arrivals keep their resting color");
});

test("entrant-only contacts inherit a retained tint and handoff easing spans the settling transient", () => {
  const prior = new Map([[1, 0]]);
  const next = new Map([[1, 0], [2, 1], [3, 2]]);
  const neighbors = growthEntryNeighbors(prior, next, [[2, 3], [1, 2]]);
  assert.deepEqual(neighbors.get(3), [1]);
  const out = new Float64Array(3);
  const input = {
    cellMap: next, voltages: [-50, -55, -65], arrivals: neighbors, arrivalAgeMs: 32,
  };
  projectGrowthColors(out, [[1], [2], [3]], input);
  assert(out[2] > -53, "an unsettled entrant stays close to the neighborhood color");
  projectGrowthColors(out, [[1], [2], [3]], { ...input, arrivalAgeMs: 800 });
  assert.equal(out[2], -65);
  assert.deepEqual(input.voltages, [-50, -55, -65]);
});
