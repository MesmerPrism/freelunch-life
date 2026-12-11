import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CHAPTERS, chaptersFor, startChapter, stimulusComparison, nativeBetse, wiringPreset } from "./chapters.mjs";
import { degreeMatchedComparison, fixedComparison, fullWiringComparison, prepare, seriesFor } from "./model.mjs";
import { ionicGrowthReplay } from "./ionic-growth-replay.mjs";

const data = async (name) => JSON.parse(await readFile(new URL("../data/" + name, import.meta.url)));

test("the guided sequence opens the conference setup and covers tools, evidence and library", () => {
  assert.deepEqual(CHAPTERS.map(({ id }) => id), [
    "topology", "stimulus", "bistability", "growth", "growth-ionic", "division", "betse", "microscopy",
    "physicelldfba", "evo-nano", "methods",
  ]);
  assert.equal(startChapter(new URLSearchParams("mode=topology&case=matched")), "topology");
  assert.equal(startChapter(new URLSearchParams("tour=1&chapter=growth-ionic")), "growth-ionic");
  assert.equal(startChapter(new URLSearchParams("model=evo-nano")), "evo-nano");
  assert.equal(startChapter(new URLSearchParams("tour=1&chapter=betse")), "betse");
  assert.equal(startChapter(new URLSearchParams("chapter=unknown")), "topology");
});

test("the conference opens on full Wiring and limits navigation to two chapters", () => {
  const conference = new URLSearchParams("conference=1");
  assert.deepEqual(chaptersFor(conference).map(({ id }) => id), ["topology", "growth"]);
  assert.equal(startChapter(conference), "topology");
  assert.equal(wiringPreset(conference), "full");
  assert.equal(startChapter(new URLSearchParams("conference=1&chapter=growth")), "growth");
  assert.equal(startChapter(new URLSearchParams("conference=1&chapter=division")), "topology");
  assert.equal(startChapter(new URLSearchParams("conference=1&chapter=growth-ionic")), "topology");
  assert.equal(wiringPreset(new URLSearchParams("conference=1&wiring=pole")), "pole");
  assert.equal(wiringPreset(new URLSearchParams("tour=1")), "full");
});

function ionicFixture() {
  const hours = Array.from({ length: 9 }, (_, stage) => stage * 3);
  const geoms = hours.map((_, stage) => ({
    cells: stage === 0 ? [[21, 0, 0, 0, 2], [4, 4, 0, 1, 1]]
      : [[4, 4, 0, 1, 1], [6, 8, 0, 0, 2], [21, 24, 0, 0, 3]],
    edges: { coupled: stage === 0 ? [[4, 21]] : [[4, 6]] },
  }));
  const timeMs = Array.from({ length: 193 }, (_, frame) => 16 * frame);
  const rows = timeMs.map((time) => {
    const values = time < 384 ? [-6800, -6900] : [-6900, -7000, -6800];
    const bytes = Buffer.alloc(values.length * 2);
    values.forEach((value, row) => bytes.writeInt16LE(value, row * 2));
    return bytes.toString("base64");
  });
  return {
    growth: { geometries: geoms, samples: hours.map((time, geometry) => ({ time, geometry })) },
    input: {
      schema: "physivolt/growth-ion-replay-v2", geometryHours: hours,
      geometryStepMs: 384, sampleStepMs: 16, contactStepMs: 32, timeMs,
      rosterCounts: geoms.map(({ cells }) => cells.length),
      rosterIds: geoms.map(({ cells }) => cells.map(([id]) => id)),
      voltageScaleMv: .01, voltageInt16Le: { ionic: rows, passive: rows.slice() },
      focusId: 21, voltageRange: [-75, -55],
    },
  };
}

test("ion-resolved Growth shows one trace using the matched roster and contacts through a handoff", () => {
  const { input, growth } = ionicFixture();
  const replay = prepare(ionicGrowthReplay(input, growth));
  assert.deepEqual(replay.conditions.map(({ id }) => id), ["ionic"]);
  assert.equal(replay.geometries[0].cells, growth.geometries[0].cells);
  assert.deepEqual(replay.geometries[12].cells, [[21, 12, 0, 0, 2.5], [4, 4, 0, 1, 1]]);
  assert.deepEqual(replay.geometries[23].cells.map(([id]) => id), [21, 4]);
  assert.equal(replay.geometries[24].cells, growth.geometries[1].cells);
  assert.equal(replay.geometries[24].edges.ionic, growth.geometries[1].edges.coupled);
  assert.deepEqual(replay.geometries[4].edges.ionic, [[4, 21]]);
  assert.deepEqual(replay.geometries[10].edges.ionic, []);
  for (const { geometry, time, voltage } of replay.samples) {
    const { cells, edges } = replay.geometries[geometry];
    assert.deepEqual(Object.keys(edges), ["ionic"]);
    assert.equal(cells.length, time < 384 ? 2 : 3);
    assert.equal(voltage.ionic.length, cells.length);
    assert.deepEqual(Object.keys(voltage), ["ionic"]);
  }
  assert.deepEqual(seriesFor(replay, 21, "ionic").slice(23, 25), [[368, -68, false], [384, -68, false]]);
  assert.deepEqual(seriesFor(replay, 6, "ionic")[0], [384, -70, false]);
  assert.equal(replay.samples.at(-1).time, 3072);
  assert.equal(replay.samples.at(-1).label, "24.00 h growth · 3072 ms modeled");
});

test("ion-resolved Growth rejects inconsistent IDs, voltage dimensions and sample clocks", () => {
  for (const [mutate, error] of [
    [({ growth }) => growth.geometries[1].cells.reverse(), /cell roster/],
    [({ growth }) => { growth.geometries[2].cells = growth.geometries[2].cells.slice(0, 2); }, /cell roster/],
    [({ input }) => { input.focusId = 99; }, /reference cell/],
    [({ input }) => { input.voltageInt16Le.ionic[1] = "AAAA"; }, /voltage samples/],
    [({ input }) => { input.voltageInt16Le.ionic[0] = "********"; }, /voltage samples/],
    [({ input }) => { input.voltageRange = [-65, -55]; }, /voltage samples/],
    [({ input }) => { input.timeMs[1] = 7; }, /replay clock/],
  ]) {
    const fixture = ionicFixture();
    mutate(fixture);
    assert.throws(() => ionicGrowthReplay(fixture.input, fixture.growth), error);
  }
});

test("the opening Wiring comparison removes only cross-depth candidate links", async () => {
  const view = prepare(fullWiringComparison(await data("fixed-replay.json")));
  const [{ crossDepth, unlinked: fullIsolates }, { unlinked: layerIsolates }] = view.conditions;
  const { edges } = view.geometries[0];
  assert.equal(edges.full.length, 3680);
  assert.equal(edges.layers.length, 2218);
  assert.deepEqual(edges.full.filter((_, offset) => !crossDepth[offset]), edges.layers);
  assert.equal(fullIsolates.size, 0);
  assert.equal(layerIsolates.size, 0);
  assert.deepEqual(view.seedIds.full, view.seedIds.layers);
  assert.deepEqual(view.conditions.map(({ corePeak }) => corePeak.toFixed(3)), ["1.387", "2.107"]);
});

test("the Wiring window contains both peaks of the 14-cell mean voltage rise", async () => {
  const { samples, coreTraces, conditions } = fixedComparison(await data("fixed-replay.json"));
  assert.equal(samples[0].time, 0);
  assert.equal(samples.at(-1).time, 240);
  assert.deepEqual([...conditions[0].unlinked], [446, 451, 716]);
  assert.equal(conditions[1].unlinked.size, 0);
  for (const [index, trace] of coreTraces.entries()) {
    assert.deepEqual(trace[0], [0, 0, false]);
    assert.equal(trace.length, samples.length);
    const [time, peak] = trace.reduce((highest, point) => point[1] > highest[1] ? point : highest);
    assert.equal(time, conditions[index].corePeakMs);
    assert.ok(Math.abs(peak - conditions[index].corePeak) < .001);
  }
});

test("degree-matched Wiring reverses the core response when the pulse moves", async () => {
  const [replay, graphs, results] = await Promise.all([
    data("fixed-replay.json"), data("degree-matched-edge-lists.json"), data("degree-matched-side-pole.json"),
  ]);
  const views = ["side", "pole"].map((pulse) => prepare(degreeMatchedComparison(replay, graphs, results, pulse)));
  for (const [index, view] of views.entries()) {
    const { conditions, geometries, seedIds, samples, coreTraces } = view;
    const { matched, layers } = geometries[0].edges;
    assert.equal(matched.length, 2218);
    assert.equal(layers.length, 2218);
    const degree = (edges) => {
      const counts = new Map(geometries[0].cells.map(([id]) => [id, 0]));
      for (const [a, b] of edges) for (const id of [a, b]) counts.set(id, counts.get(id) + 1);
      return counts;
    };
    assert.deepEqual(degree(matched), degree(layers));
    assert(conditions.every(({ unlinked }) => unlinked.size === 0));
    assert.equal(conditions[0].crossDepth.filter(Boolean).length, 1200);
    assert.equal(seedIds.matched.length, 42);
    assert.deepEqual(seedIds.matched, seedIds.layers);
    assert.deepEqual(samples[0].voltage.matched, samples[0].voltage.layers);
    const peaks = coreTraces.map((trace) => Math.max(...trace.map(([, mv]) => mv)));
    assert.equal(peaks[0] > peaks[1], index === 1);
    for (const [arm, peak] of peaks.entries()) assert.ok(Math.abs(peak - conditions[arm].corePeak) < .001);
  }
  assert.notDeepEqual(views[0].seedIds.matched, views[1].seedIds.matched);
});

test("the stimulus replay keeps the graph fixed and moves the original stimulation patch", async () => {
  const [replay, graph, peaks] = await Promise.all([
    data("fixed-replay.json"), data("degree-matched-edge-lists.json"), data("degree-matched-side-pole.json"),
  ]);
  const result = prepare(stimulusComparison(replay, graph, peaks));
  const { side, pole } = result.geometries[0].edges;
  assert.equal(side, pole);
  assert.equal(side.length, 2218);
  assert.equal(result.samples[0].voltage.side[graph.side_initial_indices[0]], replay.model.startMv);
  assert.equal(result.samples[0].voltage.pole[graph.pole_initial_indices[0]], replay.model.startMv);
  assert.ok(Math.abs(result.conditions[0].corePeak - 1.007648751) < .001);
  assert.ok(Math.abs(result.conditions[1].corePeak - 1.529563215) < .001);
});

test("BETSE stays a planar trace with native IDs and units", () => {
  const item = (id, x, neighbors) => ({
    id, center: [x, 0], polygon: [[x, 0], [x + 1e-6, 0], [x, 1e-6]], neighbors, vmMv: [-44, -30],
  });
  const result = prepare(nativeBetse({ timesS: [0.001, 0.002], cells: [item(7, 0, [8]), item(8, 1e-6, [7])] }));
  assert.deepEqual(result.geometries[0].cells.map(([id, x, y, z]) => [id, x, y, z]), [[7, 0, 0, 0], [8, 1, 0, 0]]);
  assert.deepEqual(result.geometries[0].edges.native, [[7, 8]]);
  assert.deepEqual(result.samples.map(({ time }) => time), [1, 2]);
  assert.deepEqual(result.samples[1].voltage.native, [-30, -30]);
});
