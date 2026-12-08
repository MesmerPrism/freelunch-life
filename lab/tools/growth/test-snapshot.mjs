import assert from 'node:assert/strict';
import test from 'node:test';

import { contactGraph, snapshotComparison } from './snapshot.mjs';

test('contact threshold uses all three coordinates and returns cell IDs', () => {
  const cells = [[9, 0, 0, 0, 1], [4, 0, 0, 2.121, 1], [6, 2.12, 0, 0, 1]];
  assert.deepEqual(contactGraph(cells), [[6, 9]]);
});

test('identical layouts yield the same pulse and passive decay without changing input', () => {
  const layout = Object.freeze([Object.freeze([41, 0, 0, 0, 1]), Object.freeze([6, 4, 0, 0, 1])]);
  const result = snapshotComparison(layout, layout, 41);
  assert.equal(result.timesMs.length, 101);
  assert.deepEqual(result.timesMs.slice(0, 3), [0, 8, 16]);
  assert.equal(result.timesMs.at(-1), 800);
  assert.deepEqual(result.original, result.edited);
  assert.deepEqual(result.original.voltage[0], [-38, -70]);
  assert.deepEqual(result.neighbors, { original: [], edited: [], gained: [], lost: [] });
  const final = result.original.voltage.at(-1);
  assert.ok(Math.abs(final[0] - (-70 + 32 * Math.exp(-2 * 0.8))) < 0.00001);
  assert.equal(final[1], -70);
});

test('moving the target changes its neighbor and where the identical pulse propagates', () => {
  const original = [[42, 0, 0, 0, 1], [99, 1.8, 0, 0, 1], [7, -4, 0, 0, 1]];
  const edited = [[7, -4, 0, 0, 1], [99, 1.8, 0, 0, 1], [42, -2.2, 0, 0, 1]];
  const comparison = snapshotComparison(original, edited, 42);
  assert.deepEqual(comparison.neighbors, { original: [99], edited: [7], gained: [7], lost: [99] });
  assert.deepEqual(comparison.original.edges, [[42, 99]]);
  assert.deepEqual(comparison.edited.edges, [[7, 42]]);
  assert.deepEqual(comparison.original.voltage[0], [-38, -70, -70]);
  assert.deepEqual(comparison.edited.voltage[0], [-70, -70, -38]);
  assert.ok(comparison.original.voltage[1][1] > -62);
  assert.equal(comparison.original.voltage[1][2], -70);
  assert.ok(comparison.edited.voltage[1][0] > -62);
  assert.equal(comparison.edited.voltage[1][1], -70);
});

test('invalid geometry, missing targets and roster or radius edits are rejected', () => {
  assert.throws(() => contactGraph([[1, 0, 0, 0, 1], [1, 2, 0, 0, 1]]), /duplicate.*ID/i);
  assert.throws(() => contactGraph([[1, NaN, 0, 0, 1]]), /finite coordinates/i);
  assert.throws(() => contactGraph([[1, 0, 0, 0, -1]]), /positive radius/i);
  assert.throws(() => contactGraph([[1.5, 0, 0, 0, 1]]), /integer ID/i);
  const layout = [[1, 0, 0, 0, 1]];
  assert.throws(() => snapshotComparison(layout, layout, 42), /target.*ID/i);
  assert.throws(() => snapshotComparison(layout, [[2, 0, 0, 0, 1]], 1), /same cell IDs/i);
  assert.throws(() => snapshotComparison(layout, [[1, 0, 0, 0, 2]], 1), /radius/i);
});

test('dense contact graphs keep the passive voltage within its initial envelope', () => {
  const layout = Array.from({ length: 60 }, (_, id) => [id, 0, 0, 0, 1]);
  const { original } = snapshotComparison(layout, layout, 12);
  for (const row of original.voltage) {
    assert.ok(row.every((value) => Number.isFinite(value) && value >= -70 && value <= -38));
  }
});
