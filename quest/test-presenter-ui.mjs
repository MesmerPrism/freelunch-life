import { xrEmulatorSource } from "./test-xr-emulator.mjs";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, rmdir } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRelay } from "../presenter/relay.mjs";

const [dependencies, evidence] = process.argv.slice(2);
if (!dependencies) throw new Error("Usage: node quest/test-presenter-ui.mjs <playwright package directory>");
const { chromium } = await import(pathToFileURL(resolve(dependencies, "index.mjs")).href);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const admin = "1".repeat(43);

const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise((done) => probe.close(done));
const origin = "http://127.0.0.1:" + port;
const temporary = await mkdtemp(join(tmpdir(), "freelunch-presenter-ui-"));
const relay = await createRelay({ origins: [origin], pageOrigin: origin, adminToken: admin,
  storePath: join(temporary, "pairs.json"), staticRoot: repo });
const html = await readFile(join(repo, "quest/index.html"), "utf8");
const emulatedHost = html.replace('<script type="module" src="./app.mjs"></script>',
  '<script type="module">' + xrEmulatorSource + 'import("./app.mjs");</script>');
const [serve] = relay.server.listeners("request");
relay.server.removeListener("request", serve);
relay.server.on("request", (request, response) => {
  if (new URL(request.url, origin).pathname === "/quest/") {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(emulatedHost);
  } else {
    serve(request, response);
  }
});
let browser;

try {
  relay.server.listen(port, "127.0.0.1");
  await once(relay.server, "listening");
  const setup = await fetch(origin + "/api/presenter/setup", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + admin },
    body: JSON.stringify({ name: "Testing Quest" }),
  });
  assert.equal(setup.status, 201);
  const links = await setup.json();
  browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-unsafe-swiftshader"] });
  const phone = await browser.newPage({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
  const headset = await browser.newPage({ viewport: { width: 850, height: 600 }, serviceWorkers: "block" });
  const errors = [];
  phone.on("pageerror", (error) => errors.push(error.message));
  headset.on("pageerror", (error) => errors.push(error.message));
  headset.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  headset.on("response", (response) => {
    if (response.status() >= 400 && new URL(response.url()).pathname !== "/favicon.ico") {
      errors.push(new URL(response.url()).pathname + " " + response.status());
    }
  });

  await headset.goto(links.hostLink);
  await phone.goto(links.phoneLink);
  await phone.waitForFunction(() => document.documentElement.dataset.presenterStatus === "connected", undefined, { timeout: 8000 }).catch(async (error) => {
    const phoneStatus = await phone.locator("#link-status").textContent({ timeout: 1000 }).catch(() => "Page missing");
    const headsetStatus = await headset.locator("#load-status").textContent({ timeout: 1000 }).catch(() => "Page missing");
    const presenterStatus = await headset.locator("#presenter-status").textContent();
    const chapter = await headset.locator("html").getAttribute("data-chapter");
    throw new Error([phoneStatus, headsetStatus, presenterStatus, chapter, ...errors].join(" | "), { cause: error });
  });
  const switchPhone = async (chapter, title) => {
    await phone.getByLabel("Chapter").selectOption(chapter);
    await phone.waitForFunction((id) => document.getElementById("controls").dataset.chapter === id, chapter);
    if (title) assert.equal(await phone.locator("#stage-title").textContent(), title);
    assert.equal(await headset.locator("html").getAttribute("data-chapter"), chapter);
  };

  assert.equal(new URL(phone.url()).hash, "");
  assert.equal(new URL(headset.url()).hash, "");
  assert.equal(await phone.locator("#headset-name").textContent(), "Testing Quest");
  assert.equal(await phone.locator("#stage-title").textContent(), "Which connections carry the pulse to the core?");
  assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await headset.getByRole("button", { name: "Enter VR" }).click();
  await headset.getByText("VR session started.").waitFor();
  await headset.evaluate(() => { emulator.connect(); });
  await headset.waitForTimeout(100);
  const wiringButton = (x, y) => headset.evaluate(([xx, yy]) => {
    const width = 1.38;
    emulator.point(.96 + (xx - 512) * width / 1024, 1.605 + (460 - yy) * width / 1024, -1.52);
    emulator.trigger();
  }, [x, y]);
  await wiringButton(629, 768);
  await headset.waitForFunction(() => document.documentElement.dataset.wiringPreset === "pole");
  await wiringButton(629, 768);
  await headset.waitForFunction(() => document.documentElement.dataset.wiringPreset === "side");
  const oldSlice = Number(await headset.locator("#slice").inputValue());
  await wiringButton(864, 768);
  await wiringButton(275, 220);
  await headset.waitForFunction((initial) => Number(document.querySelector("#slice").value) < initial - .075, oldSlice);
  await wiringButton(275, 323);
  await headset.getByText("Yaw -18°").waitFor();
  await wiringButton(829, 630);
  await headset.evaluate(() => {
    emulator.point(-.58, 2.16, -1.52);
    emulator.grab();
    emulator.point(-.02, 2.16, -1.52);
  });
  await headset.waitForFunction(() => Number(document.querySelector("#scene").dataset.slice) > .77);
  await headset.evaluate(() => { emulator.release(); });


  await wiringButton(859, 670);
  await headset.waitForFunction(() => document.documentElement.dataset.chapter === "stimulus");
  await phone.waitForFunction(() => document.querySelector("#stage-title").textContent === "Move the stimulus");

  await switchPhone("growth", "Growth");
  await phone.getByRole("combobox", { name: "Comparison", exact: true }).selectOption("zero_edge");
  await headset.waitForFunction(() => document.documentElement.dataset.condition === "zero_edge");
  await headset.evaluate(() => {
    window.panelPaints = 0;
    const fill = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function (x, y, width, height) {
      if (x === 0 && y === 0 && width === 1024 && height === 920 && this.canvas.width === 1024) {
        window.panelPaints++;
      }
      return fill.call(this, x, y, width, height);
    };
  });
  await phone.getByRole("button", { name: "Play", exact: true }).click();
  await phone.getByRole("button", { name: "Pause", exact: true }).waitFor();
  await headset.waitForFunction(() => document.documentElement.dataset.growthMotion === "between");
  assert.equal(await headset.locator("#timeline").inputValue(), "0");
  await headset.waitForTimeout(420);
  const panelPaintsDuringGrowth = await headset.evaluate(() => window.panelPaints);
  assert(panelPaintsDuringGrowth <= 2,
    "the menu should stay stable while the model moves between samples, including Play repaint; got " + panelPaintsDuringGrowth);


  await phone.evaluate(() => {
    for (const [id, value] of [["seek", "3"], ["slice", "0.5"]]) {
      const field = document.getElementById(id);
      field.value = value;
      field.dispatchEvent(new Event("change"));
    }
  });
  await phone.waitForFunction(() => document.querySelector("#read-time").value === "9 h"
    && document.querySelector("#read-slice").value === "50%");
  assert.equal(await headset.locator("#slice").inputValue(), "0.5");
  assert.equal(await phone.getByRole("button", { name: "Select cell", exact: true }).count(), 0);
  if (evidence) await phone.screenshot({ path: resolve(evidence), fullPage: true });

  await switchPhone("division", "Parent–daughter");
  assert.equal(await headset.locator("html").getAttribute("data-cell"), "210");
  await phone.getByRole("button", { name: "Play", exact: true }).click();
  await phone.waitForFunction(() => document.querySelector("#reading").textContent.startsWith("Cell 327 ·"));
  assert.equal(await headset.locator("html").getAttribute("data-cell"), "327");
  for (const chapter of ["stimulus", "bistability", "betse", "microscopy", "physicelldfba", "evo-nano"]) {
    await switchPhone(chapter);
  }
  await wiringButton(512, 670);
  await wiringButton(275, 539);
  await headset.waitForFunction(() => document.documentElement.dataset.chapter === "methods");
  await phone.waitForFunction(() => document.querySelector("#stage-title").textContent === "Methods and sources");
  assert.equal(await headset.evaluate(() => emulator.requestCount()), 1);
  assert.equal(await headset.evaluate(() => emulator.endCount()), 0);
  assert(await phone.locator("#playback").isHidden());

  await phone.reload();
  await phone.waitForFunction(() => document.documentElement.dataset.presenterStatus === "connected");
  assert.equal(await phone.locator("#stage-title").textContent(), "Methods and sources");
  await headset.evaluate(() => emulator.end());
  assert.equal(await headset.evaluate(() => emulator.endCount()), 1);
  await headset.goto(origin + "/quest/?conference=1");
  await phone.waitForFunction(() => document.querySelectorAll("#chapters option").length === 2);
  assert.deepEqual(await phone.locator("#chapters option").allTextContents(), ["Wiring", "Growth"]);
  await headset.getByRole("button", { name: "Enter VR" }).click();
  await headset.getByText("VR session started.").waitFor();
  await headset.evaluate(() => { emulator.connect(); });
  await wiringButton(859, 670);
  await phone.waitForFunction(() => document.getElementById("controls").dataset.chapter === "growth");
  assert(await phone.getByRole("combobox", { name: "Comparison", exact: true }).isHidden());
  assert.equal(await headset.locator("html").getAttribute("data-growth-voltage"), "live");
  assert.equal(await headset.evaluate(() => emulator.requestCount()), 1);
  assert.equal(await headset.evaluate(() => emulator.endCount()), 0);
  await headset.evaluate(() => emulator.end());
  await headset.close();
  await phone.waitForFunction(() => document.documentElement.dataset.presenterStatus === "waiting");
  assert(await phone.getByLabel("Chapter").isDisabled());
  await phone.getByRole("button", { name: "Forget this headset" }).click();
  await phone.reload();
  await phone.waitForFunction(() => document.documentElement.dataset.presenterStatus === "unpaired");
  assert.deepEqual(errors, []);
  console.log("Mobile Presenter + continuous emulated WebXR, real relay: full and conference routes, enrollment, chapter, playback, slice, automatic lineage, disconnect and forget");
} finally {
  await browser?.close();
  await relay.close();
  await rm(join(temporary, "pairs.json"), { force: true });
  await rmdir(temporary);
}
