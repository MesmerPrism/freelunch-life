import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

import { fixedComparison, seriesFor, voltageColor } from "./model.mjs";

test("the paper preset keeps exactly the published equal-edge conditions", async () => {
  const replay = JSON.parse(await readFile(new URL("../data/fixed-replay.json", import.meta.url)));
  const data = fixedComparison(replay);
  assert.equal(data.geometries[0].cells.length, 859);
  assert.deepEqual(data.conditions.map(({ id }) => id), ["matched", "layers"]);
  for (const id of ["matched", "layers"]) assert.equal(data.geometries[0].edges[id].length, 2218);
  assert.deepEqual(data.samples[9].voltage.layers, replay.topology.layerLimited.voltageMv[9]);
  assert.deepEqual(data.samples[14].voltage.matched, replay.topology.edgeMatched.voltageMv[14]);
  assert.equal(data.focusId, Number(replay.cells[replay.coreIndex].id));
});

test("the lineage series associates pre-birth readings with the parent", () => {
  const data = {
    birth: { parent: 8, daughter: 10, before: 0, after: 1 },
    geometries: [{ cells: [[8]] }, { cells: [[10], [8]] }],
    samples: [{ time: 12, geometry: 0, voltage: { coupled: [-64] } },
              { time: 12, geometry: 1, voltage: { coupled: [-64, -64] } },
              { time: 13, geometry: 1, voltage: { coupled: [-62, -64] } }],
  };
  assert.deepEqual(seriesFor(data, 10, "coupled"), [[12, -64, true], [12, -64, false], [13, -62, false]]);
});

test("voltage scale has cool and warm stops distinct from the selection highlight", () => {
  assert.equal(voltageColor(-70, [-70, -38]), "rgb(35,84,149)");
  assert.equal(voltageColor(-38, [-70, -38]), "rgb(215,97,45)");
  assert.equal(voltageColor(-54, [-70, -38]), "rgb(245,241,233)");
});
