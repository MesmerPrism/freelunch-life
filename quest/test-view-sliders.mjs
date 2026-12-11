import test from "node:test";
import assert from "node:assert/strict";
import { Group, Raycaster, Vector3 } from "../lab/fixed/renderer/vendor/three.module.min.js";
import { createViewSliders } from "./view-sliders.mjs";

function controls(t) {
  const original = globalThis.document;
  globalThis.document = {
    createElement() {
      const blank = () => {};
      return { getContext: () => ({ clearRect: blank, beginPath: blank, roundRect: blank, fill: blank,
        stroke: blank, moveTo: blank, lineTo: blank, arc: blank, fillText: blank }) };
    },
  };
  t.after(() => { globalThis.document = original; });
  return createViewSliders();
}

const aim = (x, y, z = 2) => new Raycaster(new Vector3(x, y, z), new Vector3(0, 0, -1), 0, 4);
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

test("three controls honor visibility, ranges and stage placement", (t) => {
  const slider = controls(t);
  assert.equal(slider.pick(aim(-.6, .61)), null);
  slider.group.visible = true;
  const slice = slider.pick(aim(-.6, .61));
  assert.equal(slice.axis, "slice");
  close(slider.valueAt(slice), .5);
  close(slider.pick(aim(-.18, -.61)).value, Math.PI);
  close(slider.pick(aim(-1.20, .44)).value, 1.2);
  assert.equal(slider.pick(aim(-.60, 0)), null);
  assert.equal(slider.pick(aim(-.6, .61, -2)), null);
});

test("drag stays on its original axis and clamps past the visible rail", (t) => {
  const slider = controls(t);
  slider.group.visible = true;
  const outside = aim(.3, -.75);
  assert.equal(slider.pick(outside), null);
  assert.equal(slider.pick(outside, "slice").value, 1);
  close(slider.pick(aim(-1.3, -.65), "yaw").value, -Math.PI);
  close(slider.pick(aim(-1.15, -.6), "pitch").value, -1.2);
});

test("picking follows the stage's world transform and obeys ray distance", (t) => {
  const slider = controls(t);
  slider.group.visible = true;
  const stage = new Group();
  stage.position.set(.5, 1.3, -1.62);
  stage.rotation.y = Math.PI / 3;
  stage.add(slider.group);
  stage.updateWorldMatrix(true, true);
  const target = stage.localToWorld(new Vector3(-.6, .61, .10));
  const starting = stage.localToWorld(new Vector3(-.6, .61, 2));
  const ray = new Raycaster(starting, target.clone().sub(starting).normalize(), 0, 4);
  const hit = slider.pick(ray);
  assert.equal(hit.axis, "slice");
  close(hit.value, .5);
  close(hit.distance, 1.9);
  ray.far = 1.8;
  assert.equal(slider.pick(ray), null);
});

test("unchanged rail state does not request another texture upload", (t) => {
  const slider = controls(t);
  const versions = () => slider.group.children.map(({ material }) => material.map.version);
  const before = versions();
  slider.update({ slice: 1, yaw: 0, pitch: 0 });
  assert.deepEqual(versions(), before);
  slider.update({ slice: .6, yaw: 0, pitch: 0 });
  assert.deepEqual(versions(), [before[0] + 1, before[1], before[2]]);
});

test("comparison rails keep the same pixel density in both dimensions", (t) => {
  const slider = controls(t);
  slider.group.visible = true;
  for (const comparison of [true, false]) {
    slider.setComparisonLayout(comparison);
    for (const { geometry, material, scale } of slider.group.children) {
      const { width, height } = geometry.parameters;
      const image = material.map.image;
      assert.ok(Math.abs((width * scale.x / (height * scale.y)) / (image.width / image.height) - 1) < .01);
    }
    const slice = slider.group.children[0];
    const leftTrack = slice.position.x - slice.geometry.parameters.width * .415;
    close(slider.pick(aim(leftTrack, slice.position.y)).value, 0);
    close(slider.pick(aim(slice.position.x, slice.position.y)).value, .5);
  }
});
