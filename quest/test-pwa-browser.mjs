import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { offlineFiles } from "./offline-assets.mjs";

const dependency = process.argv[2];
if (!dependency) throw new Error("Usage: node quest/test-pwa-browser.mjs <playwright package directory>");
const { chromium } = await import(pathToFileURL(resolve(dependency, "index.mjs")).href);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mime = {
  ".css": "text/css", ".html": "text/html", ".js": "text/javascript", ".json": "application/json",
  ".mjs": "text/javascript", ".png": "image/png", ".webmanifest": "application/manifest+json",
};
const prefix = "/worktree/";
let modelRevision = "1";
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  if (!pathname.startsWith(prefix)) return res.writeHead(404).end();
  const file = resolve(repo, pathname.slice(prefix.length), pathname.endsWith("/") ? "index.html" : "");
  if (!file.startsWith(repo + sep)) return res.writeHead(404).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": mime[extname(file)] || "application/octet-stream", "Cache-Control": "no-store",
      "X-Preview-Revision": modelRevision,
    }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
const origin = `http://127.0.0.1:${server.address().port}`;
const quest = new URL(prefix + "quest/", origin);
let browser;
try {
  const stat = await Promise.all(offlineFiles.map(async (file) => {
    const path = resolve(repo, new URL(file, quest).pathname.slice(prefix.length));
    return (await readFile(path)).byteLength;
  }));
  assert(stat.reduce((sum, size) => sum + size, 0) < 10 * 1024 * 1024, "Keep offline dataset under 10 MiB");
  browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-unsafe-swiftshader"] });
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const conference = new URL("?conference=1", quest).href;
  await page.goto(conference);
  await page.locator("[data-offline-download]").waitFor({ state: "visible" });
  assert.equal(await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (key) =>
    (await (await caches.open(key)).keys()).length))).reduce((sum, count) => sum + count, 0)), 0);
  await page.locator("[data-offline-download]").click();
  await page.getByText("Conference replays ready offline.", { exact: true }).waitFor();
  const manifest = await page.locator('link[rel="manifest"]').getAttribute("href");
  assert(new URL(manifest, conference).href.endsWith("/quest/manifest.webmanifest"));
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope), quest.href);
  const revision = () => page.evaluate(async () => (await fetch("./model.mjs")).headers.get("X-Preview-Revision"));
  modelRevision = "2";
  assert.equal(await revision(), "2", "local edits must take precedence over a previously cached module");
  await context.setOffline(true);
  assert.equal(await revision(), "1", "loopback falls back to the saved module offline");
  for (const [query, title] of [
    ["?mode=topology&case=matched", "Which connections carry the pulse to the core?"],
    ["?mode=topology&wiring=pole", "Which connections carry the pulse to the core?"],
    ["?mode=topology&wiring=submitted", "Submitted equal-link-count comparison"],
    ["?conference=1", "All 3D contacts vs within layers"],
    ["?conference=1&chapter=growth", "Growth"],
    ["?tour=1&chapter=stimulus", "Move the stimulus"],
    ["?mode=growth", "Growth"], ["?mode=division", "Parent–daughter"],
    ["?tour=1&chapter=betse", "Native BETSE 2D"],
    ["?model=physicelldfba", "PhysiCelldFBA tumour"], ["?model=evo-nano", "EVO-NANO tumour vasculature"],
  ]) {
    await page.goto(new URL(query, quest).href);
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    assert(await page.locator("#workbench").isVisible());
  }
  await page.goto(new URL("?conference=1&chapter=growth", quest).href);
  await page.locator("html[data-growth-voltage='live']").waitFor({ state: "attached" });
  assert(await page.locator("#open-ion-growth").isHidden());
  assert.deepEqual(await page.locator("#chapter-select option").allTextContents(), ["Wiring", "Growth"]);
  await page.goto(new URL("?tour=1&chapter=growth", quest).href);
  await page.getByRole("link", { name: "Open ion-resolved Growth" }).click();
  await page.getByRole("heading", { name: "Ion-resolved Growth", exact: true }).waitFor();
  assert.equal(new URL(page.url()).search, "?tour=1&chapter=growth-ionic");
  assert(await page.locator("#scene").isVisible());
  const replay = await page.evaluate(async () => (await fetch("./data/growth-ionic.json")).json());
  const growth = await page.evaluate(async () => (await fetch("./data/growth.json")).json());
  const voltageAt = (step) => {
    const stage = Math.floor(replay.timeMs[step] / replay.geometryStepMs);
    const reference = replay.rosterIds[stage].indexOf(replay.focusId);
    return Buffer.from(replay.voltageInt16Le.ionic[step], "base64").readInt16LE(2 * reference) / 100;
  };
  const timeline = page.locator("#timeline");
  const clock = page.locator("#clock");
  const referenceVoltage = page.locator("#cell-reading");
  const links = page.locator("#contact-reading");
  const expectedReading = (step) => "Cell " + replay.focusId + " · " + voltageAt(step).toFixed(3) + " mV";
  assert(await page.locator("#conditions").isHidden());
  assert.equal(await page.locator("#traces polyline").count(), 1);
  assert.equal(await referenceVoltage.textContent(), expectedReading(0));
  assert.equal(await timeline.getAttribute("aria-valuetext"), "0.00 h growth · 0 ms modeled");
  await timeline.focus();
  await timeline.press("End");
  const end = replay.timeMs.length - 1;
  assert.equal(await clock.textContent(), "24.00 h growth · 3072 ms modeled");
  assert.equal(await referenceVoltage.textContent(), expectedReading(end));
  const expectedLinks = growth.geometries[growth.samples.at(-1).geometry].edges.coupled.filter((edge) => edge.includes(replay.focusId)).length;
  assert.equal(await links.textContent(), expectedLinks + " electrical " + (expectedLinks === 1 ? "link" : "links"));
  assert.equal(await page.locator("#traces line").last().getAttribute("x1"), "340");
  assert.equal(await page.locator("#voltage-min").textContent(), replay.voltageRange[0] + " mV");
  assert.equal(await page.locator("#voltage-max").textContent(), replay.voltageRange[1] + " mV");
  await page.getByRole("slider", { name: "Slice" }).press("Home");
  assert.equal(await page.locator("#slice").inputValue(), "0");
  await page.getByRole("button", { name: "Rotate left" }).click();
  assert((await page.locator("#view-angle").textContent()).includes("°"));
  await page.getByRole("link", { name: "Back to 24-hour Growth" }).click();
  await page.getByRole("heading", { name: "Growth", exact: true }).waitFor();
  await page.goto(new URL("?tour=1&chapter=microscopy", quest).href);
  await page.getByRole("heading", { name: "Observed microscopy", exact: true }).first().waitFor();
  assert(await page.evaluate(async () => (await fetch("../lab/tools/observed/frames/track-1-t061-z009.png")).ok));
  assert.equal(await page.evaluate(async () => {
    try { await fetch("../api/presenter/enroll", { method: "POST", body: "{}" }); return "served"; }
    catch { return "network unavailable"; }
  }), "network unavailable");
  await page.goto(new URL("presenter.html", quest).href);
  assert(new URL(page.url()).pathname.endsWith("/quest/presenter.html"));
  await page.evaluate(() => localStorage.setItem("freelunch.presenter.v1.phone", JSON.stringify({
    role: "phone", name: "Fixture Quest", token: "fixture-local-enrollment", relay: location.origin,
  })));
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query) => query === "(display-mode: standalone)" ? { matches: true } : original(query);
  });
  const presenterUrl = new URL("presenter.html", quest).href;
  await page.goto(new URL("?tour=1&launch=1", quest).href);
  await page.waitForURL(presenterUrl);
  await page.getByRole("heading", { name: "Quest presenter", exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(`Offline package passed: ${Math.round(stat.reduce((sum, bytes) => sum + bytes, 0) / 1024)} KiB, explicit warmup, sampled 3D and planar replays, installed phone launch, relay bypass.`);
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
