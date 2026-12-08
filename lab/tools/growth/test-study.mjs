import assert from "node:assert/strict";
import { test } from "node:test";
import { GrowthStudy } from "./study.mjs";

const cells = [[4, 0, 0, 0, 5], [9, 8, 0, 0, 5], [12, 0, 9, 0, 5]];
const next = cells.map(([id, x, y, z, r]) => [id, x + 3, y, z, r]);
const data = { focusId: 4, frames: [{ minute: 0, cells }, { minute: 10, cells: next }] };

test("playing growth is read only and a comparison pins one saved frame", () => {
  const study = new GrowthStudy(data);
  study.play();
  assert.equal(study.openSnapshot(), false);
  assert.equal(study.move(4, [12, 1, 0]), false);
  study.seek(1);
  study.pause();
  assert.equal(study.openSnapshot(), true);
  assert.equal(study.seek(0), false);
  assert.equal(study.frame.minute, 10);
  assert.equal(study.move(4, [12, 1, 0]), true);
  assert.deepEqual(study.snapshot.cells[0], [4, 12, 1, 0, 5]);
  assert.deepEqual(study.frame.cells[0], [4, 3, 0, 0, 5]);
  study.play();
  assert.equal(study.snapshot, null);
  assert.deepEqual(study.frame.cells[0], [4, 3, 0, 0, 5]);
});

test("probing a neighbor retains the edit and moving a new target replaces just that edit", () => {
  const study = new GrowthStudy(data);
  study.openSnapshot();
  study.move(4, [12, 1, 0]);
  study.pick(9);
  assert.equal(study.snapshot.target, 4);
  assert.equal(study.selection, 9);
  study.snapshot.view = "original";
  assert.equal(study.move(9, [8, 5, 0]), false);
  study.snapshot.view = "edited";
  assert.equal(study.move(9, [8, 5, 0]), true);
  assert.equal(study.snapshot.target, 9);
  assert.deepEqual(study.snapshot.cells[0], cells[0]);
  assert.deepEqual(study.snapshot.cells[1], [9, 8, 5, 0, 5]);
  assert.equal(study.move(9, [8, Infinity, 0]), false);
  study.resetSnapshot();
  assert.deepEqual(study.snapshot.cells, cells);
  study.closeSnapshot();
  assert.equal(study.snapshot, null);
});
