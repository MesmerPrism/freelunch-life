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
          import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from "/lab/fixed/renderer/vendor/three.module.min.js";
          if (location.search === "?emulate") {
            Object.defineProperty(window, "XRWebGLBinding", { configurable: true, value: undefined });
            WebGL2RenderingContext.prototype.makeXRCompatible = async () => {};
            window.XRWebGLLayer = class {
              constructor(_session, gl) {
                this.framebuffer = null; this.framebufferWidth = gl.drawingBufferWidth;
                this.framebufferHeight = gl.drawingBufferHeight;
              }
              getViewport() {
                return { x: 0, y: 0, width: this.framebufferWidth, height: this.framebufferHeight };
              }
            };

            const head = new Vector3(0, 1.65, 0), hand = new Vector3(0, 1.4, 0);
            const aim = new Vector3(0, 0, -1), inputRotation = new Quaternion();
            const projection = new PerspectiveCamera(55, 850 / 600, 0.025, 20).projectionMatrix.toArray();
            const headTransform = {
              position: { x: 0, y: 1.65, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 },
              matrix: new Matrix4().makeTranslation(head.x, head.y, head.z).toArray(),
            };
            const source = {
              handedness: "right", targetRayMode: "tracked-pointer", targetRaySpace: {},
              gamepad: { axes: [0, 0, 0, 0] },
            };
            const tracker = {
              getViewerPose: () => ({ transform: headTransform,
                views: [{ eye: "left", transform: headTransform, projectionMatrix: projection }] }),
              getPose: () => {
                inputRotation.setFromUnitVectors(new Vector3(0, 0, -1), aim.clone().sub(hand).normalize());
                return { transform: { matrix: new Matrix4().compose(hand, inputRotation, new Vector3(1, 1, 1)).toArray() } };
              },
            };
            const dispatch = (name, data) => {
              const event = Object.assign(new Event(name), data);
              simulated.dispatchEvent(event);
            };
            const simulated = Object.assign(new EventTarget(), {
              visibilityState: "visible", environmentBlendMode: "opaque", inputSources: [source],
              renderState: { depthNear: .025, depthFar: 20 },
              updateRenderState(state) { Object.assign(this.renderState, state); },
              requestReferenceSpace: async () => ({}),
              requestAnimationFrame: (callback) => requestAnimationFrame((time) => callback(time, tracker)),
              cancelAnimationFrame: (handle) => cancelAnimationFrame(handle),
              async end() { dispatch("end", {}); },
            });
            tracker.session = simulated;
            Object.defineProperty(navigator, "xr", { configurable: true, value: {
              isSessionSupported: async () => true,
              requestSession: async () => simulated,
            } });
            window.emulator = {
              connect: () => dispatch("inputsourceschange", { added: [source], removed: [] }),
              point: (x, y, z) => aim.set(x, y, z),
              trigger: () => dispatch("select", { inputSource: source, frame: tracker }),
              stick: (axis) => { source.gamepad.axes[3] = axis; },
              end: () => simulated.end(),
            };
          }
          const canvas = document.querySelector("canvas");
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
    if (!pathname.startsWith("/lab/fixed/renderer/vendor/") && pathname !== "/quest/scene.mjs") {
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
    scene.draw({ ...frame, modeId: "occlusion", cells: [[5, 0, 0, 0, 6], [9, 3.1, 2.6, 14.5, 27]],
      voltages: [-65, -75], edges: [] });
    return { visible, blocked: magentaPixels() };
  });
  assert(colors.visible > 10, "expected visible magenta outline");
  assert.equal(colors.blocked, 0, "selection should not show through a foreground cell");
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
  await page.evaluate(() => emulator.stick(0));
  for (const [action, x] of [["play", .227], ["compare", .58], ["reset", .936]]) {
    await page.evaluate((x) => { emulator.point(x, 1.318, -1.54); emulator.trigger(); }, x);
    assert(await page.evaluate((expected) => calls.actions.includes(expected), action));
  }
  await page.evaluate(() => { emulator.point(-.598, 1.48, -1.602); emulator.trigger(); });
  assert.deepEqual(await page.evaluate(() => calls.picks), [5]);
  if (evidence) await page.screenshot({ path: resolve(evidence, "quest-emulated-scene.png") });
  await page.evaluate(() => emulator.end());
  assert.deepEqual(await page.evaluate(() => calls.sessions), [true, false]);
  await page.mouse.click(425, 300);
  assert.deepEqual(await page.evaluate(() => calls.picks), [5, 5]);
  assert.deepEqual(errors, []);
  console.log("Emulated XR: session lifecycle, Touch ray selection and world buttons, thumbstick slice, desktop return");
} finally {
  await browser.close();
}
