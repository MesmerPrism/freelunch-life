import { xrEmulatorSource } from "./test-xr-emulator.mjs";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const [dependencies, evidence] = process.argv.slice(2);
if (!dependencies) throw new Error("Usage: node quest/test-xr-scene.mjs <playwright package directory>");
const { chromium } = await import(pathToFileURL(resolve(dependencies, "index.mjs")).href);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage({ viewport: { width: 850, height: 600 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // Fulfill a virtual origin from local source without using a server or port.
  await page.route("https://scene.test/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") {
      await route.fulfill({ contentType: "text/html", body: `
        <style>body{margin:0}canvas{display:block;width:100vw;height:100vh}</style>
        <canvas aria-label="Synthetic WebXR scene"></canvas>
        <script type="module">
          import { createScene } from "/quest/scene.mjs";
          import { Group, InstancedMesh } from "/lab/fixed/renderer/vendor/three.module.min.js";
          ${new URL(route.request().url()).search ? xrEmulatorSource : ""}
          const canvas = document.querySelector("canvas");
          window.stereoStats = { bounds: 0, draws: [], tracePaints: 0 };
          if (new URLSearchParams(location.search).has("stereo")) {
            const update = Group.prototype.updateWorldMatrix;
            Group.prototype.updateWorldMatrix = function (...args) {
              if (this.name === "VR exhibit") window.exhibit = this;
              return update.apply(this, args);
            };
            const compute = InstancedMesh.prototype.computeBoundingSphere;
            InstancedMesh.prototype.computeBoundingSphere = function () {
              stereoStats.bounds++;
              return compute.call(this);
            };
            const fill = CanvasRenderingContext2D.prototype.fillRect;
            CanvasRenderingContext2D.prototype.fillRect = function (x, y, width, height) {
              if (x === 40 && y === 253 && width === 950 && height === 364) stereoStats.tracePaints++;
              return fill.call(this, x, y, width, height);
            };
            const gl = WebGL2RenderingContext.prototype;
            const viewport = gl.viewport;
            const drawInstanced = gl.drawElementsInstanced;
            let eyeX = -1;
            gl.viewport = function (x, ...args) {
              eyeX = x;
              return viewport.call(this, x, ...args);
            };
            gl.drawElementsInstanced = function (mode, count, type, offset, instances) {
              if (instances === 1968) stereoStats.draws.push({ eyeX, count, instances });
              return drawInstanced.call(this, mode, count, type, offset, instances);
            };
          }
          canvas.addEventListener("pointerdown", (event) => { window.lastPointer = event.pointerId; });
          window.editable = false;
          window.calls = { picks: [], actions: [], sessions: [], moves: [], canceled: [], policy: [] };
          window.scene = createScene(canvas, {
            onPick: id => calls.picks.push(id), onAction: action => calls.actions.push(action),
            onSession: active => calls.sessions.push(active),
            canMove: id => { calls.policy.push(id); return editable && id === 5; },
            onMove: (id, position, detail) => {
              calls.moves.push({ id, position, commit: detail.commit });
              scene.draw({ ...frame, cells: frame.cells.map(cell =>
                cell[0] === id ? [id, ...position, cell[4]] : cell) });
            },
            onCancel: id => { calls.canceled.push(id); scene.draw(frame); },
          });
          window.frame = { cells: [[5,0,0,0,9],[7,22,10,10,9],[8,-20,3,-12,9]],
            voltages: [-65,-75,-55], edges: [[5,7],[5,8]], selectedId: 5, slice: 1,
            title: "Test spheroid", timeLabel: "0 ms", conditionLabel: "Coupled",
            readingLabel: "Cell 5 • −65 mV", playLabel: "Play", voltageRange: [-75,-55] };
          window.scene.draw(frame);
        </script>` });
      return;
    }
    if (!pathname.startsWith("/lab/fixed/renderer/vendor/") && !["/quest/scene.mjs", "/quest/model.mjs", "/quest/view-sliders.mjs",
      "/lab/fixed/passive-replay.mjs"].includes(pathname)) {
      await route.fulfill({ status: 404 });
      return;
    }
    try {
      await route.fulfill({ contentType: "text/javascript", body: await readFile(resolve(repo, pathname.slice(1))) });
    } catch (error) {
      await route.fulfill({ status: 404, body: error.message });
    }
  });
  await page.goto("https://scene.test/");
  await page.waitForFunction(() => Boolean(window.scene), undefined, { timeout: 5000 });
  assert.equal(await page.evaluate(() => scene.available()), false);
  assert.equal(await page.evaluate(() => scene.enter()), false);
  if (evidence) await page.screenshot({ path: resolve(evidence, "quest-desktop-scene.png") });
  await page.mouse.click(425, 300);
  assert.deepEqual(await page.evaluate(() => calls.picks), [5]);
  await page.evaluate(() => scene.draw({ ...frame, slice: 0 }));
  await page.mouse.click(425, 300);
  assert.deepEqual(await page.evaluate(() => calls.picks), [5]);
  await page.evaluate(() => { scene.reset(); scene.draw(frame); });
  await page.mouse.click(425, 300);
  assert.deepEqual(await page.evaluate(() => calls.picks), [5, 5]);

  await page.evaluate(() => { editable = true; });
  await page.mouse.click(425, 300);
  assert.deepEqual(await page.evaluate(() => calls.picks), [5, 5, 5]);
  assert.deepEqual(await page.evaluate(() => calls.moves), []);
  await page.mouse.move(428, 307);
  await page.mouse.down();
  await page.mouse.move(453, 324);
  await page.mouse.move(488, 349);
  await page.mouse.up();
  const moved = await page.evaluate(() => calls.moves);
  assert.deepEqual(moved.map(({ id, commit }) => [id, commit]), [[5, false], [5, false], [5, true]]);
  assert.equal(await page.evaluate(() => calls.picks.length), 3);
  // Screen-space motion on a camera-parallel plane is the expected linear combination
  // of camera right and up, with depth set by the selected center rather than the hit surface.
  const yaw = .21, pitch = .17;
  const right = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const up = [-Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch), -Math.sin(pitch) * Math.cos(yaw)];
  const back = [Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw)];
  const normalizedCenter = [-1, -5, 1].map((n) => n * 1.08 / 60);
  const depth = 2.25 - normalizedCenter.reduce((total, n, k) => total + n * back[k], 0);
  const micronsPerPixel = 2 * depth * Math.tan(49 * Math.PI / 360) / 600 / (1.08 / 60);
  moved.forEach(({ position }, index) => {
    const [dx, dy] = index === 0 ? [25, 17] : [60, 42];
    const expected = right.map((v, k) => (v * dx - up[k] * dy) * micronsPerPixel);
    assert(position.every((value, k) => Math.abs(value - expected[k]) < 0.00001),
      `drag position ${position} differs from camera-plane result ${expected}`);
  });

  async function startEdit() {
    await page.evaluate(() => { editable = true; calls.moves.length = 0; scene.draw(frame); scene.reset(); });
    await page.mouse.move(425, 300);
    await page.mouse.down();
    await page.mouse.move(455, 315);
    assert.deepEqual(await page.evaluate(() => calls.moves.map(move => move.commit)), [false]);
  }
  await startEdit();
  await page.evaluate(() => { editable = false; });
  await page.mouse.up();
  assert.deepEqual(await page.evaluate(() => calls.canceled), [5]);
  assert.deepEqual(await page.evaluate(() => calls.moves.map(move => move.commit)), [false]);
  await startEdit();
  await page.evaluate(() => document.querySelector("canvas").dispatchEvent(
    new PointerEvent("pointercancel", { pointerId: lastPointer, bubbles: true })));
  await page.mouse.up();
  assert.deepEqual(await page.evaluate(() => calls.canceled), [5, 5]);
  assert.deepEqual(await page.evaluate(() => calls.moves.map(move => move.commit)), [false]);
  await page.evaluate(() => { editable = false; calls.moves.length = 0; scene.draw(frame); scene.reset(); });
  await page.mouse.move(425, 300);
  await page.mouse.down();
  await page.mouse.move(495, 338);
  await page.mouse.up();
  assert.deepEqual(await page.evaluate(() => calls.moves), []);
  await page.evaluate(() => scene.reset());
  console.log("Frozen desktop edit: noncentral grip, source-micron offsets, one commit, disabled and canceled moves");

  const colors = await page.evaluate(() => {
    const canvas = document.querySelector("canvas");
    function magentaPixels() {
      const gl = canvas.getContext("webgl2");
      const data = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, data);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 240 && data[i + 1] > 80 && data[i + 1] < 130 && data[i + 2] > 175) count++;
      }
      return count;
    }
    scene.draw(frame);
    const visible = magentaPixels();
    function pixels() {
      const gl = canvas.getContext("webgl2");
      const data = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, data);
      return data;
    }
    const isolated = { ...frame, modeId: "isolated", cells: [[5, 0, 0, 0, 9]], voltages: [-65], edges: [] };
    scene.draw({ ...isolated, selectedId: null });
    const base = pixels();
    scene.draw(isolated);
    const marked = pixels();
    let outside = 0;
    for (let i = 0; i < base.length; i += 4) {
      const background = [0, 1, 2].every((c) => base[i + c] === base[c]);
      const magenta = marked[i] > 240 && marked[i + 1] > 80 && marked[i + 1] < 130 && marked[i + 2] > 175;
      if (background && magenta) outside++;
    }
    scene.draw({ ...isolated, slice: 0 });
    const clipped = magentaPixels();

    scene.draw({ ...frame, modeId: "occlusion", cells: [[5, 0, 0, 0, 6], [9, 3.1, 2.6, 14.5, 27]],
      voltages: [-65, -75], edges: [] });
    return { visible, blocked: magentaPixels(), outside, clipped };
  });
  assert(colors.visible > 10, "expected visible magenta outline");
  assert.equal(colors.blocked, 0, "selection should not show through a foreground cell");
  assert.equal(colors.outside, 0, "selection should stay on its original cell surface");
  assert.equal(colors.clipped, 0, "selection should disappear when its entire cell is cut");
  await page.evaluate(() => {
    calls.picks.length = 0;
    scene.draw({ ...frame, modeId: "cut-pick", cells: [[5, 0, 0, 0, 9]], voltages: [-65], edges: [], slice: .48 });
    scene.reset();
  });
  await page.mouse.click(425, 300);
  assert.deepEqual(await page.evaluate(() => calls.picks), [5], "the exposed cut face should pick the cell");

  assert.deepEqual(errors, []);
  console.log("Desktop WebGL: drawing, pick, Z clipping, depth-tested magenta outline, reset and unsupported XR fallback");

  await page.goto("https://scene.test/?emulate");
  await page.waitForFunction(() => Boolean(window.scene), undefined, { timeout: 5000 });
  assert.equal(await page.evaluate(() => scene.available()), true);
  assert.equal(await page.evaluate(() => scene.enter()), true);
  await page.evaluate(() => emulator.connect());
  await page.waitForFunction(() => calls.sessions[0] === true);
  await page.evaluate(() => emulator.stick(-0.9));
  await page.waitForFunction(() => calls.actions.includes("slice-up"));
  await page.evaluate(() => emulator.stick(0.9));
  await page.waitForFunction(() => calls.actions.includes("slice-down"));
  await page.evaluate(() => emulator.stick(0, .9));
  await page.waitForFunction(() => calls.actions.includes("stick-right"));
  await page.evaluate(() => emulator.stick(0));
  for (const [action, x] of [["play", .227], ["compare", .58], ["reset", .936]]) {
    await page.evaluate((x) => { emulator.point(x, 1.318, -1.54); emulator.trigger(); }, x);
    assert(await page.evaluate((expected) => calls.actions.includes(expected), action));
  }
  await page.evaluate(() => { emulator.point(-.598, 1.48, -1.602); emulator.trigger(); });
  assert.deepEqual(await page.evaluate(() => calls.picks), [5]);
  if (evidence) await page.screenshot({ path: resolve(evidence, "quest-emulated-scene.png") });

  await page.evaluate(() => {
    calls.picks.length = calls.actions.length = 0;
    const graph = { label: "Mixed depths", count: 0, peak: "+0 mV core peak", edges: [], crossDepth: [], voltages: [-65] };
    window.pairedFrame = { ...frame, modeId: "topology", cells: [[5, 0, 0, 0, 9]], edges: [], voltages: [-65],
      viewOpen: false, traceCondition: 0, showWiringLinks: true,
      wiring: [graph, { ...graph, label: "Within layers", voltages: [-67] }] };
    scene.draw(pairedFrame);
    for (const x of [-.93, -.12]) { emulator.point(x, 1.57, -1.62); emulator.trigger(); }
  });
  assert.deepEqual(await page.evaluate(() => calls.picks), [], "The population comparison has no cell picking");
  await page.evaluate(() => { emulator.point(.80, 1.19, -1.52); emulator.trigger(); });
  assert.deepEqual(await page.evaluate(() => calls.actions), ["wiring-links"], "The link toggle should respond to the headset ray");
  await page.evaluate(() => {
    scene.draw({ ...frame, modeId: "guided-single", guided: true, cells: [[5, 0, 0, 0, 9]],
      voltages: [-65], edges: [], traceId: 5, selectedId: null });
    emulator.point(-.60, 1.57, -1.62);
    emulator.trigger();
  });
  assert.deepEqual(await page.evaluate(() => calls.picks), [], "A guided single model also has no cell picking");
  await page.evaluate(() => {
    scene.draw({ ...pairedFrame, slice: 0 });
    for (const x of [-.93, -.12]) { emulator.point(x, 1.57, -1.62); emulator.trigger(); }
    scene.draw(frame);
  });
  assert.deepEqual(await page.evaluate(() => calls.picks), []);
  await page.evaluate(() => emulator.end());
  assert.deepEqual(await page.evaluate(() => calls.sessions), [true, false]);
  await page.mouse.click(425, 300);
  assert.deepEqual(await page.evaluate(() => calls.picks), [5]);
  assert.deepEqual(errors, []);
  console.log("Emulated XR: session lifecycle, population-only Wiring, link toggle, thumbstick and desktop return");

  await page.goto("https://scene.test/?stereo");
  await page.waitForFunction(() => Boolean(window.scene));
  await page.evaluate(() => {
    const cells = Array.from({ length: 1968 }, (_, id) => [id, id % 16 * 5, Math.floor(id / 16) % 12 * 5,
      Math.floor(id / 192) * 5, 2.5]);
    const shifted = cells.map(([id, x, y, z, radius]) => [id, x + 1, y, z, radius]);
    window.growth = { ...frame, modeId: "growth", cells, domainCells: cells.concat(shifted), preload: cells.length,
      voltages: cells.map(() => -65), edges: [], selectedId: null, guided: true,
      traceSeries: [[[0, -70], [96, -65]]], traceTime: 0, traceTimeRange: [0, 96] };
    window.shifted = shifted;
    scene.draw(growth);
  });
  assert.equal(await page.evaluate(() => scene.enter()), true);
  await page.waitForFunction(() => new Set(stereoStats.draws.map(({ eyeX }) => eyeX)).size === 2);
  const stereo = await page.evaluate(() => {
    const draws = stereoStats.draws.slice(-2);
    const before = stereoStats.bounds;
    const tracePaints = stereoStats.tracePaints;
    for (let i = 0; i < 6; i++) {
      scene.drawMotion({ ...growth, cells: i % 2 ? growth.cells : shifted, traceTime: (i + 1) * 8 });
    }
    return { draws, recalculated: stereoStats.bounds - before, tracePaints: stereoStats.tracePaints - tracePaints };
  });
  console.log("Stereo Growth cell draws and bound recalculations:", JSON.stringify(stereo));
  assert.equal(stereo.draws.length, 2);
  assert.notEqual(stereo.draws[0].eyeX, stereo.draws[1].eyeX);
  assert.equal(stereo.draws[0].count, stereo.draws[1].count, "both eyes use the same Growth mesh");
  assert(stereo.draws.every(({ count }) => count <= 240), "XR Growth cells need a bounded triangle count");
  assert.equal(stereo.recalculated, 0, "interpolated positions are inside the precomputed Growth envelope");
  assert.equal(stereo.tracePaints, 1, "motion updates share one headset chart texture repaint");
  await page.waitForFunction(() => window.exhibit, undefined, { timeout: 2500 });
  const anchor = await page.evaluate(() => exhibit.position.toArray());
  await page.evaluate(() => emulator.look(34));
  await page.waitForTimeout(470);
  assert.deepEqual(await page.evaluate(() => exhibit.position.toArray()), anchor, "normal side glances keep the exhibit anchored");
  await page.evaluate(() => emulator.look(79));
  await page.waitForTimeout(170);
  assert.deepEqual(await page.evaluate(() => exhibit.position.toArray()), anchor, "a brief look away should not recenter");
  await page.evaluate(() => emulator.look(0));
  await page.waitForTimeout(420);
  assert.deepEqual(await page.evaluate(() => exhibit.position.toArray()), anchor, "returning to the exhibit cancels recentering");
  await page.evaluate(() => emulator.look(79));
  await page.waitForFunction(() => Math.abs(exhibit.position.x) > .3);
  assert(await page.evaluate(() => exhibit.position.z < -.8), "the exhibit should move through a viewing arc");
  await page.waitForFunction(() => Math.abs(exhibit.rotation.y - 79 * Math.PI / 180) < .02);
  const alignment = await page.evaluate(() => {
    const x = exhibit.position.x, z = exhibit.position.z;
    const facing = Math.sin(exhibit.rotation.y) * -x + Math.cos(exhibit.rotation.y) * -z;
    return facing / Math.hypot(x, z);
  });
  assert(alignment > .999, "the repositioned panel faces back toward the headset");
  await page.evaluate(() => {
    const graph = { label: "All 3D contacts", count: 0, peak: "+0 mV core peak", edges: [], crossDepth: [], voltages: [-65] };
    scene.draw({ ...frame, modeId: "topology", cells: [[5, 0, 0, 0, 9]], edges: [], voltages: [-65],
      wiring: [graph, { ...graph, label: "Within layers" }] });
  });
  assert.deepEqual(await page.evaluate(() => exhibit.children.filter((child) =>
    child.name === "Wiring case label").map((label) => [label.isMesh, label.rotation.y])), [[true, 0], [true, 0]],
    "both Wiring labels are planes with the same yaw as the exhibit");
  if (evidence) await page.screenshot({ path: resolve(evidence, "quest-stereo-recentered.png") });
  console.log("Stereo XR recentering: anchored glance, canceled transient, eased arc, facing and fixed labels");

  await page.evaluate(() => emulator.end());
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
