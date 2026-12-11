import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { growthContacts, electricalGrowthCells } from "./growth-contacts.mjs";
import { prepareGrowthTransition } from "./growth-motion.mjs";
import { prepare } from "./model.mjs";

const growth = prepare(JSON.parse(await readFile(new URL("./data/growth.json", import.meta.url), "utf8")));
const pairOrder = ([a, b], [c, d]) => a - c || b - d;

function bruteForceGraph(cells) {
  const edges = [];
  for (const [i, [id, x, y, z, radius]] of cells.entries()) {
    for (const [other, xx, yy, zz, otherRadius] of cells.slice(i + 1)) {
      if (Math.hypot(x - xx, y - yy, z - zz) <= 1.06 * (radius + otherRadius)) {
        edges.push([Math.min(id, other), Math.max(id, other)]);
      }
    }
  }
  return edges.sort(pairOrder);
}

test("supports mixed radii, negative coordinates, and an inclusive 3D cutoff", () => {
  const cells = [
    [90, 2.12, -4, -7, 1],
    [5, 0, -4, -7, 1],
    [2, 0, -4, -9.121, 1],
    [1, -3, -4, -7, 2],
  ];
  assert.deepEqual(growthContacts(cells), [[1, 5], [5, 90]]);
  assert.deepEqual(growthContacts(cells.toReversed()), [[1, 5], [5, 90]]);
  assert.deepEqual(growthContacts([]), []);
});

test("inference on each of the nine native geometries agrees exactly with its saved graph", () => {
  assert.equal(growth.geometries.length, 9);
  for (const [index, frame] of growth.geometries.entries()) {
    const expected = frame.edges.coupled.map(([a, b]) => [Math.min(a, b), Math.max(a, b)]).sort(pairOrder);
    assert.deepEqual(growthContacts(frame.cells), expected, "saved geometry " + index);
  }
});

test("electrical roster and retiring cell stay at the saved boundary while persistent cells move", () => {
  const before = [[7, -2, 0, 0, 2], [4, -5, 0, 0, 3], [1, 2, 0, 0, 2]];
  const after = [[11, 5, 0, 0, 1], [1, 3, 0, 0, 1], [7, 2, 0, 0, 1]];
  const cells = [[11, 5, 0, 0, 0.5], [7, 0, 0, 0, 1.5], [1, 2.5, 0, 0, 1.5], [4, -5, 0, 0, 1.5]];
  const cellMap = new Map(cells.map(([id], index) => [id, index]));
  const electrical = electricalGrowthCells({ cells, cellMap }, before, after);
  assert.deepEqual(electrical, [cells[1], before[1], cells[2]]);
  assert.equal(electrical[1], before[1]);
  assert.deepEqual(growthContacts(electrical), [[1, 7]]);
  assert.deepEqual(growthContacts(after), [[1, 7], [1, 11]]);
});

test("within a real interval the same active cells gain and lose inferred contacts", () => {
  const stage = 5;
  const before = growth.geometries[stage];
  const after = growth.geometries[stage + 1];
  const displayAt = prepareGrowthTransition(growth, stage, "coupled");
  const earlyCells = electricalGrowthCells(displayAt(0.10), before.cells, after.cells);
  const early = growthContacts(earlyCells);
  assert.deepEqual(early, bruteForceGraph(earlyCells));
  const lateCells = electricalGrowthCells(displayAt(0.85), before.cells, after.cells);
  assert.deepEqual(earlyCells.map(([id]) => id), before.cells.map(([id]) => id));
  assert.deepEqual(lateCells.map(([id]) => id), before.cells.map(([id]) => id));
  const late = growthContacts(lateCells);
  assert.deepEqual(late, bruteForceGraph(lateCells));
  const keys = (edges) => new Set(edges.map((edge) => edge.join(",")));
  const old = keys(early);
  const current = keys(late);
  assert.ok([...current].filter((edge) => !old.has(edge)).length > 100, "gained contacts");
  assert.ok([...old].filter((edge) => !current.has(edge)).length > 100, "lost contacts");
});
