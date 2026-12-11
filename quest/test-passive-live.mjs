import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { passiveReplay } from "../lab/fixed/passive-replay.mjs";
import { createPassiveGrowth } from "./passive-live.mjs";

const cell = (id) => [id, 0, 0, 0, 1];
const near = (actual, expected, tolerance) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);

test("passive one- and two-cell results follow the analytic voltage decay", () => {
  const simulation = createPassiveGrowth();
  simulation.setGraph([cell(10), cell(20)], [[10, 20]]);
  simulation.initialize([10]);
  simulation.advance(20);
  const leak = Math.exp(-2 * 0.02);
  const differential = Math.exp(-150 * 0.02);
  near(simulation.voltage("coupled", 10), -70 + 16 * leak * (1 + differential), 0.004);
  near(simulation.voltage("coupled", 20), -70 + 16 * leak * (1 - differential), 0.004);
  near(simulation.voltage("zero_edge", 10), -70 + 32 * leak, 0.000002);
  assert.equal(simulation.voltage("zero_edge", 20), -70);
  assert.equal(simulation.timeMs, 20);
});

test("graph handoff follows identity and keeps off-arm voltage independent", () => {
  const simulation = createPassiveGrowth();
  simulation.setGraph([cell(1), cell(2), cell(3)], [[1, 2]]);
  simulation.initialize([1]);
  simulation.advance(18);
  const old = simulation.voltage("coupled", 1);
  const oldOff = simulation.voltage("zero_edge", 1);
  simulation.setGraph([cell(4), cell(1), cell(3)], [[1, 4]]);
  assert.deepEqual([...simulation.values("coupled")], [-70, old, -70]);
  assert.deepEqual([...simulation.values("zero_edge")], [-70, oldOff, -70]);
  assert.equal(simulation.voltage("coupled", 2), undefined);
  assert.equal(simulation.timeMs, 18);
  simulation.advance(5);
  assert.ok(simulation.voltage("coupled", 4) > -70);
  assert.equal(simulation.voltage("zero_edge", 4), -70);
  simulation.reset();
  assert.equal(simulation.timeMs, 0);
  assert.deepEqual([...simulation.values("coupled")], [-70, -70, -70]);
});

test("switching a graph at the same roster keeps the voltage buffers and advances on new edges", () => {
  const simulation = createPassiveGrowth();
  const cells = [cell(1), cell(2), cell(3)];
  simulation.setGraph(cells, [[1, 2]]);
  simulation.initialize([1]);
  simulation.advance(5);
  const buffer = simulation.values("coupled");
  const previous = [...buffer];
  simulation.setGraph(cells, [[1, 3]]);
  assert.equal(simulation.values("coupled"), buffer);
  assert.deepEqual([...buffer], previous);
  simulation.advance(5);
  assert.ok(simulation.voltage("coupled", 3) > -70);
  assert.ok(simulation.voltage("coupled", 2) < previous[1], "the disconnected cell leaks into rest");
});

test("drive stays bounded on a dense graph, and chunking a run has little numerical effect", () => {
  const cells = Array.from({ length: 97 }, (_, i) => cell(i));
  const edges = cells.slice(1).map(([id]) => [0, id]);
  const simulation = createPassiveGrowth(), other = createPassiveGrowth();
  for (const model of [simulation, other]) model.setGraph(cells, edges);
  simulation.advance(45.37, [0]);
  for (const duration of [10.011, 22.75, 12.609]) other.advance(duration, [0]);
  for (const condition of ["coupled", "zero_edge"]) {
    assert.ok([...simulation.values(condition)].every((v) => v >= -70 && v <= -38));
    assert.ok(simulation.voltage(condition, 0) > -70);
    simulation.values(condition).forEach((value, i) => near(value, other.values(condition)[i], 0.0001));
  }
  assert.ok(simulation.voltage("coupled", 5) > -70);
  assert.equal(simulation.voltage("zero_edge", 5), -70);
  simulation.advance(40);
  assert.ok(simulation.voltage("zero_edge", 0) < other.voltage("zero_edge", 0), "removing drive allows passive decay");
});

test("a real Growth graph agrees with the existing held-graph solver", async () => {
  const growth = JSON.parse(await readFile(new URL("./data/growth.json", import.meta.url), "utf8"));
  const fixed = JSON.parse(await readFile(new URL("../data/fixed-replay.json", import.meta.url), "utf8"));
  let maximum = 0;
  let archivedMaximum = 0;
  for (const stage of [0, 4, 8]) {
    const { cells, edges } = growth.geometries[stage];
    const indices = new Map(cells.map(([id], index) => [id, index]));
    const targets = cells.toSorted(([a, x], [b, xx]) => x - xx || a - b).slice(0, 42);
    const simulation = createPassiveGrowth();
    simulation.setGraph(cells, edges.coupled);
    simulation.initialize(targets.map(([id]) => id));
    simulation.advance(160);
    for (const condition of ["coupled", "zero_edge"]) {
      const row = passiveReplay({ cells, model: fixed.model, timeSeconds: [0, 0.16] },
        edges[condition].map(([a, b]) => [indices.get(a), indices.get(b)]),
        targets.map(([id]) => indices.get(id)))[1];
      const archived = growth.samples[stage].voltage[condition];
      assert.equal(row.length, archived.length);
      simulation.values(condition).forEach((value, i) => {
        maximum = Math.max(maximum, Math.abs(value - row[i]));
        archivedMaximum = Math.max(archivedMaximum, Math.abs(value - archived[i]));
      });
    }
  }
  assert.ok(maximum < 1e-9, `held solver error ${maximum} mV`);
  assert.ok(archivedMaximum <= 0.001, `archived readout error ${archivedMaximum} mV`);
  console.log(`Three held Growth stages, both arms, at 160 ms: max JS reference error ${maximum.toExponential(3)} mV; archived error ${archivedMaximum.toExponential(3)} mV.`);
});

test("invalid graph input leaves the previous solver state intact", () => {
  const simulation = createPassiveGrowth();
  simulation.setGraph([cell(1), cell(2)], [[1, 2]]);
  simulation.initialize([1]);
  assert.throws(() => simulation.setGraph([cell(1), cell(1)], []), /Duplicate/);
  assert.throws(() => simulation.setGraph([cell(1), cell(2)], [[1, 9]]), /edge/);
  assert.throws(() => simulation.setGraph([cell(1), cell(2)], [[1, 2], [2, 1]]), /Duplicate edge/);
  assert.throws(() => simulation.advance(-1), /Elapsed/);
  assert.throws(() => simulation.values("invalid"), /Unknown/);
  assert.equal(simulation.voltage("coupled", 1), -38);
  assert.equal(simulation.timeMs, 0);
});

test("a checkpoint is independent and restores by ID onto the selected roster", () => {
  const simulation = createPassiveGrowth();
  simulation.setGraph([cell(10), cell(20)], [[10, 20]]);
  simulation.initialize([10], -46);
  simulation.advance(22);
  const checkpoint = simulation.snapshot();
  assert.throws(() => { checkpoint.coupled[0] = 100; }, TypeError);
  const saved = simulation.voltage("coupled", 10);
  simulation.advance(10);
  assert.notEqual(simulation.voltage("coupled", 10), saved);
  simulation.setGraph([cell(30), cell(10)], [[10, 30]]);
  simulation.restore(checkpoint);
  assert.equal(simulation.timeMs, 22);
  assert.deepEqual([...simulation.values("coupled")], [-70, saved]);
  assert.deepEqual([...simulation.values("zero_edge")], [-70, checkpoint.zero_edge[0]]);
  assert.throws(() => simulation.restore({ ...checkpoint, zero_edge: [NaN, -70] }), /Invalid voltage/);
  assert.deepEqual([...simulation.values("coupled")], [-70, saved]);
});
