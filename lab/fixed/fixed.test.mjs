import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

const replay = JSON.parse(await fs.readFile(new URL('../../data/fixed-replay.json', import.meta.url)));
const matched = JSON.parse(await fs.readFile(new URL('../../data/degree-matched-edge-lists.json', import.meta.url)));

test('public fixed fixture has the expected real geometry and replay schema', () => {
  assert.equal(replay.cells.length, 859);
  assert.equal(replay.timeSeconds.at(-1), 0.8);
  assert.equal(replay.model.stepSeconds, 0.0005);
  assert.equal(replay.cells[0].xyz.length, 3);
  assert.equal(replay.offMv.length, 101);
  assert.equal(replay.offMv[0].length, 859);
  assert.equal(replay.topology.layerLimited.edges.length, 2218);
  assert.equal(replay.topology.edgeMatched.edges.length, 2218);
});

test('degree-matched edge fixtures retain exact requested counts and valid cell ids', () => {
  assert.deepEqual(matched.cases.map((c) => c.cross_layer_edges), [200, 400, 800, 1200]);
  for (const graph of matched.cases) {
    assert.equal(graph.edges.length, 2218);
    for (const [a, b] of graph.edges) {
      assert.ok(Number.isInteger(a) && Number.isInteger(b));
      assert.ok(a >= 0 && b >= 0 && a < 859 && b < 859 && a !== b);
    }
  }
});

test('fixed child is static, public, and exposes the embed/test hooks', async () => {
  const html = await fs.readFile(new URL('./index.html', import.meta.url), 'utf8');
  const js = await fs.readFile(new URL('./app.js', import.meta.url), 'utf8');
  assert.match(html, /data-testid="spheroid-workbench"/);
  assert.match(html, /app\.js/);
  assert.match(js, /freelunch:height/);
  assert.doesNotMatch(js, /https?:\/\//);
});

function heunReplay(edges, seeds) {
  const n = replay.cells.length;
  const adjacency = Array.from({ length: n }, () => []);
  for (const [a, b] of edges) { adjacency[a].push(b); adjacency[b].push(a); }
  const { restMv: rest, startMv: start, capacitanceF: capacitance, leakS, coupledS, stepSeconds } = replay.model;
  const sampleSteps = Math.round((replay.timeSeconds[1] - replay.timeSeconds[0]) / stepSeconds);
  const voltage = new Float64Array(n); voltage.fill(rest); for (const index of seeds) voltage[index] = start;
  const k1 = new Float64Array(n), k2 = new Float64Array(n), predicted = new Float64Array(n);
  const derivative = (input, output) => { for (let i = 0; i < n; i += 1) { let gap = 0; for (const j of adjacency[i]) gap += coupledS * (input[j] - input[i]); output[i] = (leakS * (rest - input[i]) + gap) / capacitance; } };
  const history = [Array.from(voltage)];
  for (let sample = 1; sample < replay.timeSeconds.length; sample += 1) {
    for (let step = 0; step < sampleSteps; step += 1) { derivative(voltage, k1); for (let i = 0; i < n; i += 1) predicted[i] = voltage[i] + stepSeconds * k1[i]; derivative(predicted, k2); for (let i = 0; i < n; i += 1) voltage[i] += stepSeconds * (k1[i] + k2[i]) / 2; }
    history.push(Array.from(voltage));
  }
  return history;
}

function corePeak(history) {
  return Math.max(...history.map((row) => replay.topology.coreIndices.reduce((sum, i) => sum + row[i] - replay.model.restMv, 0) / replay.topology.coreIndices.length));
}

test('Heun graph physics matches published side and pole patch peaks', () => {
  const within = replay.topology.layerLimited.edges;
  const degree1200 = matched.cases.find((item) => item.cross_layer_edges === 1200).edges;
  assert.ok(Math.abs(corePeak(heunReplay(within, matched.side_initial_indices)) - 2.106836135) < 0.001);
  assert.ok(Math.abs(corePeak(heunReplay(within, matched.pole_initial_indices)) - 0) < 0.001);
  assert.ok(Math.abs(corePeak(heunReplay(degree1200, matched.side_initial_indices)) - 1.007648751) < 0.001);
  assert.ok(Math.abs(corePeak(heunReplay(degree1200, matched.pole_initial_indices)) - 1.529563215) < 0.001);
});

test('zero-edge passive graph keeps active patch seeds and decays them', () => {
  const history = heunReplay([], matched.side_initial_indices);
  assert.equal(history[0][matched.side_initial_indices[0]], replay.model.startMv);
  assert.ok(history.at(-1)[matched.side_initial_indices[0]] > replay.model.restMv);
  assert.ok(history.at(-1)[matched.side_initial_indices[0]] < history[0][matched.side_initial_indices[0]]);
  assert.equal(corePeak(history), 0);
});
