import { strict as assert } from "node:assert";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const [dependencies, evidence] = process.argv.slice(2);
if (!dependencies) throw new Error("Usage: node quest/test-vr-preview.mjs <playwright package directory> [evidence directory]");
const { chromium } = await import(pathToFileURL(resolve(dependencies, "index.mjs")).href);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mime = {
  ".css": "text/css", ".html": "text/html", ".js": "text/javascript", ".json": "application/json",
  ".mjs": "text/javascript", ".png": "image/png", ".jpg": "image/jpeg", ".webmanifest": "application/manifest+json",
};
const server = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  if (pathname === "/favicon.ico") return response.writeHead(204).end();
  const file = resolve(repo, pathname.slice(1), pathname.endsWith("/") ? "index.html" : "");
  if (!file.startsWith(repo + sep)) return response.writeHead(404).end();
  try {
    const body = await readFile(file);
    response.writeHead(200, {
      "Content-Type": mime[extname(file)] || "application/octet-stream", "Cache-Control": "no-store",
    }).end(body);
  } catch {
    response.writeHead(404).end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const preview = new URL("/quest/?tour=1&preview=1&wiring=side", origin);
let browser;

try {
  browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-unsafe-swiftshader"] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, serviceWorkers: "block" });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.addInitScript(() => {
    window.previewPanel = { paints: 0, tracePaints: 0, text: [] };
    const isPanel = (context) => context.canvas.width === 1024 && [708, 920].includes(context.canvas.height);
    const fillRect = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function(x, y, width, height) {
      if (isPanel(this) && x === 0 && y === 0 && width === 1024 && height === this.canvas.height) {
        window.previewPanel.paints++;
        window.previewPanel.height = height;
        window.previewPanel.text = [];
      } else if (isPanel(this) && x === 40 && y === 253 && width === 950 && height === 364) {
        window.previewPanel.tracePaints++;
        window.previewPanel.text = window.previewPanel.text.filter((word) => word.top < 253 || word.bottom > 617);
      }
      return fillRect.call(this, x, y, width, height);
    };
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function(text, x, y, maxWidth) {
      if (isPanel(this)) {
        const metrics = this.measureText(text);
        const scale = maxWidth === undefined ? 1 : Math.min(1, maxWidth / metrics.width);
        const [left, right, top, bottom] = [x - metrics.actualBoundingBoxLeft * scale,
          x + metrics.actualBoundingBoxRight * scale, y - metrics.actualBoundingBoxAscent,
          y + metrics.actualBoundingBoxDescent];
        window.previewPanel.text.push({ text, left, right, top, bottom });
      }
      if (maxWidth === undefined) return fillText.call(this, text, x, y);
      return fillText.call(this, text, x, y, maxWidth);
    };
    window.previewDraws = 0;
    const draw = WebGL2RenderingContext.prototype.drawElementsInstanced;
    WebGL2RenderingContext.prototype.drawElementsInstanced = function(...args) {
      window.previewDraws++;
      return draw.apply(this, args);
    };
    window.previewWiringVertices = 0;
    const clear = WebGL2RenderingContext.prototype.clear;
    WebGL2RenderingContext.prototype.clear = function(mask) {
      if (mask & this.COLOR_BUFFER_BIT) window.previewWiringVertices = 0;
      return clear.call(this, mask);
    };
    const drawArrays = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function(mode, first, count) {
      if (mode === this.LINES && count > 100) window.previewWiringVertices += count;
      return drawArrays.call(this, mode, first, count);
    };
  });

  await page.goto(preview.href);
  await page.locator("html[data-vr-preview='true'][data-chapter='topology']").waitFor({ state: "attached" });
  await page.getByRole("heading", { name: "VR layout preview", exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("preview"), "1");
  await page.locator("#scene:visible").waitFor();
  assert.equal(await page.locator("canvas:visible").count(), 1);
  assert(await page.locator("#chapter-select").isVisible());
  const returnLink = await page.locator(".preview a").first().getAttribute("href");
  assert(!new URL(returnLink, preview).searchParams.has("preview"), "The preview toolbar links back to the standard viewer");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert(await page.evaluate(() => window.previewPanel.paints > 0),
    "Preview should render the same canvas panel used inside the headset");
  if (evidence) {
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: resolve(evidence, "vr-preview-wiring.png") });
  }
  const scene = page.locator("#scene");
  assert(await scene.boundingBox(), "VR scene must have a laid-out canvas");
  async function checkPanelText(chapter) {
    const { text: words, height } = await page.evaluate(() => window.previewPanel);
    assert(words.length > 3, `${chapter} panel must contain readable boundaries`);
    for (const [index, word] of words.entries()) {
      assert(word.left >= 0 && word.right <= 1024 && word.top >= 0 && word.bottom <= height,
        `${chapter} panel clips "${word.text}"`);
      const overlaps = words.slice(index + 1).filter((other) =>
        Math.min(word.right, other.right) - Math.max(word.left, other.left) > 3 &&
        Math.min(word.bottom, other.bottom) - Math.max(word.top, other.top) > 2);
      assert.deepEqual(overlaps.map(({ text }) => text), [], `${chapter} text overlaps "${word.text}"`);
    }
  }

  await checkPanelText("Wiring");
  assert.equal(await page.evaluate(() => window.previewPanel.height), 920);
  const wiring = page.getByRole("region", { name: "Compare the two wiring cases" });
  await wiring.waitFor({ timeout: 2000 });
  await wiring.getByText("1200 cross-depth links", { exact: true }).waitFor();
  await wiring.getByText("0 cross-depth links", { exact: true }).waitFor();
  assert.match(await wiring.textContent(), /1\.008 mV[\s\S]*2\.107 mV/);
  assert.equal(await page.evaluate(() => window.previewWiringVertices), 0, "Wiring starts with the geometry and stimulus");
  assert(await page.locator("#core-legend").isVisible());
  await page.getByRole("button", { name: "Show links", exact: true }).click();
  assert(await page.locator("#scene-legend").isVisible());
  assert(await page.evaluate(() => window.previewWiringVertices === 8872), "Both complete wiring graphs must draw in the same frame");
  assert.match(await page.locator("#scene-legend").textContent(), /Cross-depth wiring links/);
  assert.match(await page.locator("#scene-legend").textContent(), /Within layers links/);
  assert(await page.getByText("Muted · link in both graphs", { exact: true }).isVisible());
  assert(await page.evaluate(() => window.previewPanel.text.some(({ text }) => text === "Muted · shared")));
  if (evidence) await page.screenshot({ path: resolve(evidence, "vr-preview-wiring-links.png"), fullPage: true });
  assert.match(await page.locator("#scene-legend").textContent(), /Pale rim · zero modeled links/);
  const startingTime = await page.locator("#timeline").inputValue();
  assert.equal(await page.locator("#timeline").getAttribute("max"), "30", "Wiring shows the first 240 ms");
  assert.equal(await page.locator("#selection-legend").isVisible(), false);
  const linksButton = page.getByRole("button", { name: "Hide links", exact: true });
  await linksButton.click({ timeout: 2000 });
  assert.equal(await page.evaluate(() => window.previewWiringVertices), 0);
  assert.equal(await page.locator("#unlinked-legend").isVisible(), false);
  assert.equal(await page.locator("#timeline").inputValue(), startingTime);
  assert(await page.evaluate(() => window.previewPanel.text.some(({ text }) => text === "Cross-depth wiring")
    && window.previewPanel.text.some(({ text }) => text === "Within layers")
    && window.previewPanel.text.some(({ text }) => text === "Current time")
    && window.previewPanel.text.some(({ text }) => text.includes("Mean core voltage rise"))
    && window.previewPanel.text.some(({ text }) => text.includes("Cell fill"))
    && window.previewPanel.text.some(({ text }) => text === "Show links")), "The headset panel needs a core trace and a visible link control");
  if (evidence) await page.screenshot({ path: resolve(evidence, "vr-preview-wiring-links-hidden.png") });
  await page.getByRole("button", { name: "Show links", exact: true }).click();

  // Camera is level in the preview. Stage center is 8 cm below the eye,
  // and the rails sit 1.52 m from it on the stage plane.
  async function projectStage([x, y, z]) {
    const box = await scene.boundingBox();
    const aspect = box.width / box.height;
    const fov = Number(await scene.getAttribute("data-preview-fov"));
    const halfHeight = (1.62 - z) * (fov > 0 ? Math.tan(fov * Math.PI / 360) : Math.max(.52, .94 / aspect));
    return {
      x: box.x + box.width * (.5 + x / (2 * halfHeight * aspect)),
      y: box.y + box.height * (.5 - (y - .08) / (2 * halfHeight)),
    };
  }

  async function dragInStage(start, end) {
    const from = await projectStage([...start, .10]);
    const to = await projectStage([...end, .10]);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.mouse.up();
  }

  const projectWiringPanel = (x, y) => projectStage([.96 + (x - 512) * 1.38 / 1024, .035 + (460 - y) * 1.38 / 1024, .10]);
  const wiringLinkToggle = await projectWiringPanel(394, 768);
  await page.mouse.click(wiringLinkToggle.x, wiringLinkToggle.y);
  await page.getByRole("button", { name: "Show links", exact: true }).waitFor();
  assert.equal(await page.locator("#timeline").inputValue(), startingTime);
  assert.equal(await page.evaluate(() => window.previewWiringVertices), 0);
  const showWiringLinks = await projectWiringPanel(394, 768);
  await page.mouse.click(showWiringLinks.x, showWiringLinks.y);
  await page.getByRole("button", { name: "Hide links", exact: true }).waitFor();
  await page.waitForFunction(() => window.previewWiringVertices === 8872);

  await page.locator("#preview-play").click();
  await page.waitForFunction(() => document.querySelector("#timeline").value === "30");
  await page.waitForFunction(() => document.querySelector("#timeline").value === "0"
    && document.querySelector("#preview-play").textContent === "Pause");
  await page.locator("#preview-play").click();

  const pulseButton = await projectWiringPanel(629, 768);
  await page.mouse.click(pulseButton.x, pulseButton.y);
  await page.locator("html[data-wiring-preset='pole']").waitFor({ state: "attached" });
  await wiring.getByText("+1.530 mV peak at 64 ms").waitFor();
  await wiring.getByText("0 mV core rise", { exact: true }).waitFor();
  assert.equal(await page.locator("#timeline").inputValue(), "0");
  await checkPanelText("Pole pulse");
  if (evidence) await page.screenshot({ path: resolve(evidence, "vr-preview-pole.png") });

  await page.locator("#wiring-preset").selectOption("contacts");
  await page.getByRole("heading", { name: "All 3D candidate contacts", exact: true }).waitFor();
  assert(await page.evaluate(() => window.previewWiringVertices === 7360), "The candidate view draws all 3,680 original links");
  await checkPanelText("Candidate contacts");
  await page.locator("#wiring-preset").selectOption("submitted");
  await wiring.getByText("3 unlinked", { exact: true }).waitFor();
  assert.match(await wiring.textContent(), /1\.212 mV[\s\S]*2\.107 mV/);
  await checkPanelText("Submitted results");

  const originalSlice = Number(await scene.getAttribute("data-slice"));
  await dragInStage([-.58, .59], [-.97, .59]);
  await page.waitForFunction((initial) => {
    const value = Number(document.querySelector("#scene").dataset.slice);
    return value < .45 && Math.abs(value - initial) > .05;
  }, originalSlice);
  await dragInStage([-.58, -.52], [-.22, -.52]);
  await page.waitForFunction(() => Number(document.querySelector("#scene").dataset.yaw) > .5);
  await dragInStage([-1.42, 0], [-1.42, .20]);
  await page.waitForFunction(() => Math.abs(Number(document.querySelector("#scene").dataset.pitch)) > .2);

  await page.locator("#chapter-select").selectOption("growth");
  await page.locator("html[data-chapter='growth']").waitFor({ state: "attached" });
  await checkPanelText("Growth");
  assert.equal(await page.evaluate(() => window.previewPanel.height), 920, "Growth shares Wiring's full-height panel");
  assert(await page.locator("#selection-legend").isHidden());
  await page.waitForFunction(() => document.documentElement.dataset.liveGrowthTick === "0");
  const originalGraph = Number(await page.locator("html").getAttribute("data-live-growth-edges"));
  assert.equal(originalGraph, 3680);

  const chaptersButton = await projectWiringPanel(512, 670);
  await page.mouse.click(chaptersButton.x, chaptersButton.y);
  await page.waitForFunction(() => window.previewPanel.text.some(({ text }) => text === "Walkthrough"));
  await checkPanelText("Chapters menu");
  if (evidence) await page.screenshot({ path: resolve(evidence, "vr-preview-chapters.png") });
  await page.locator("#preview-play").click();
  await page.waitForFunction(() => document.documentElement.dataset.growthMotion === "between"
    && document.querySelector("#timeline").value === "0");
  const motion = await page.evaluate(async () => {
    const drawn = window.previewDraws;
    const paints = window.previewPanel.paints;
    const frame = document.querySelector("#timeline").value;
    const start = performance.now();
    while (performance.now() - start < 300) await new Promise(requestAnimationFrame);
    return {
      draws: window.previewDraws - drawn,
      repaints: window.previewPanel.paints - paints,
      sameFrame: document.querySelector("#timeline").value === frame,
    };
  });
  assert(motion.sameFrame && motion.draws > 1, "The model rendered multiple times during one archived stage");
  assert.equal(motion.repaints, 0, "Growth motion must leave the panel texture alone");
  await page.waitForFunction((initialEdges) =>
    Number(document.documentElement.dataset.liveGrowthTick) >= 12
    && Number(document.documentElement.dataset.liveGrowthEdges) !== initialEdges
    && document.querySelector("#timeline").value === "0", originalGraph);

  await page.locator("#preview-play").click();
  const closeMenu = await projectWiringPanel(512, 862);
  await page.mouse.click(closeMenu.x, closeMenu.y);
  await page.waitForFunction(() => window.previewPanel.text.some(({ text }) => text === "24-hour growth replay"));
  await checkPanelText("Paused Growth");
  assert.notEqual(await page.locator("#cell-reading").textContent(), "Cell 259 · -70.000 mV");
  const tick = await page.locator("html").getAttribute("data-live-growth-tick");
  const modelButton = await projectWiringPanel(275, 859);
  await page.mouse.click(modelButton.x, modelButton.y);
  await page.locator("html[data-growth-voltage='saved']").waitFor({ state: "attached" });
  await page.mouse.click(modelButton.x, modelButton.y);
  await page.locator("html[data-growth-voltage='live']").waitFor({ state: "attached" });
  await page.waitForFunction((wanted) => document.documentElement.dataset.liveGrowthTick === wanted, tick);

  if (evidence) await page.screenshot({ path: resolve(evidence, "vr-preview-growth.png") });

  await page.locator("#chapter-select").selectOption("growth-ionic");
  await page.locator("html[data-chapter='growth-ionic']").waitFor({ state: "attached" });
  assert.equal(await page.locator("#timeline").getAttribute("max"), "192");
  const standardIonView = new URL(await page.locator("#standard-view").getAttribute("href"), preview);
  assert.equal(standardIonView.searchParams.get("chapter"), "growth-ionic");
  assert(!standardIonView.searchParams.has("preview"));
  assert(await page.evaluate(() => window.previewPanel.text.some(({ text }) => text === "Ion-resolved")));
  async function seekIonGrowth(index) {
    await page.locator("#timeline").evaluate((element, value) => {
      element.value = value;
      element.dispatchEvent(new Event("input"));
    }, index);
  }
  await seekIonGrowth(23);
  assert.match(await page.locator("#clock").textContent(), /2\.88 h growth/);
  const referenceBefore = await page.locator("#cell-reading").textContent();
  await seekIonGrowth(24);
  assert.match(await page.locator("#clock").textContent(), /3\.00 h growth/);
  const referenceAfter = await page.locator("#cell-reading").textContent();
  assert.match(referenceBefore, /^Cell 259 · -[0-9.]+ mV$/);
  assert.match(referenceAfter, /^Cell 259 · -[0-9.]+ mV$/);
  await seekIonGrowth(192);
  assert.equal(await page.locator("#clock").textContent(), "24.00 h growth · 3072 ms modeled");
  assert.equal(await page.locator("html").getAttribute("data-condition"), "ionic");
  assert(await page.evaluate(() => !window.previewPanel.text.some(({ text }) =>
    ["Passive RC", "Passive RC baseline", "Compare"].includes(text))));
  await checkPanelText("Ion-resolved Growth");
  if (evidence) await page.screenshot({ path: resolve(evidence, "vr-preview-growth-ionic-24h.png") });

  for (const chapter of ["stimulus", "bistability", "division", "betse", "microscopy", "physicelldfba", "evo-nano", "methods"]) {
    await page.locator("#chapter-select").selectOption(chapter);
    await page.locator(`html[data-chapter='${chapter}']`).waitFor({ state: "attached" });
    await checkPanelText(chapter);
    assert.equal(await page.evaluate(() => window.previewPanel.height), 920, chapter + " panel height");
    assert(await page.locator("#selection-legend").isHidden(), chapter + " has no selection legend");
  }
  if (evidence) await page.screenshot({ path: resolve(evidence, "vr-preview-methods.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#chapter-select").selectOption("topology");
  await wiring.waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert(await page.locator("#scene-legend").isVisible());
  await checkPanelText("Narrow Wiring");
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.goto(new URL("?conference=1&preview=1&case=zero_edge&voltage=saved", preview).href);
  await page.locator("html[data-conference='true'][data-chapter='topology'][data-wiring-preset='full']").waitFor({ state: "attached" });
  await wiring.getByText("3,680 links · 1,462 cross-depth", { exact: true }).waitFor();
  await wiring.getByText("2,218 links · 0 cross-depth", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Show links", exact: true }).click();
  await page.waitForFunction(() => window.previewWiringVertices === 2 * (3680 + 2218));
  assert.equal(await page.locator("#unlinked-legend").isVisible(), false);
  await checkPanelText("Full vs within-layer Wiring");
  assert.deepEqual(await page.locator("#chapter-select option").allTextContents(), ["Wiring", "Growth"]);
  if (evidence) {
    await page.locator("#timeline").evaluate((element) => {
      element.value = 9;
      element.dispatchEvent(new Event("input"));
    });
    await page.screenshot({ path: resolve(evidence, "vr-preview-conference-wiring.png"), fullPage: true });
  }
  const conferenceNext = await projectWiringPanel(859, 670);
  await page.mouse.click(conferenceNext.x, conferenceNext.y);
  await page.locator("html[data-chapter='growth'][data-condition='coupled'][data-growth-voltage='live']").waitFor({ state: "attached" });
  await page.waitForFunction(() => window.previewPanel.text.some(({ text }) => text === "Live voltage"));
  const growthPanel = await page.evaluate(() => window.previewPanel.text.map(({ text }) => text));
  assert(!growthPanel.some((text) => ["GJ off", "Compare", "Switch to Saved"].includes(text)));
  assert(await page.locator("#growth-basis").evaluate((element) => element.hidden));
  assert(await page.locator("#tour-next").isDisabled());
  assert.equal(await page.locator('#conference-notes a[href*="membrane"]').count(), 0);
  assert.equal(await page.locator("#preview-play").textContent(), "Play loop");
  const tracePaints = await page.evaluate(() => window.previewPanel.tracePaints);
  await page.locator("#preview-play").click();
  await page.waitForFunction((initial) =>
    window.previewPanel.tracePaints >= initial + 6 &&
    Number(document.documentElement.dataset.liveGrowthTick) < 48 &&
    window.previewPanel.text.some(({ text }) => text === "3072 ms"), tracePaints);
  await page.waitForFunction(() => Number(document.documentElement.dataset.liveGrowthTick) === 384,
    undefined, { timeout: 25000 });
  assert.equal(await page.locator("#preview-play").textContent(), "Pause");
  await page.waitForFunction(() => {
    const tick = document.documentElement.dataset.liveGrowthTick;
    return tick !== undefined && Number(tick) < 24 && document.querySelector("#clock").textContent === "0 h";
  }, undefined, { timeout: 7000 });
  assert.equal(await page.locator("#preview-play").textContent(), "Pause");
  await page.locator("#preview-play").click();
  if (evidence) {
    const firstEdges = Number(await page.locator("html").getAttribute("data-live-growth-edges"));
    await page.locator("#timeline").evaluate((element) => {
      element.value = element.max;
      element.dispatchEvent(new Event("input"));
    });
    await page.waitForFunction((initial) =>
      Number(document.documentElement.dataset.liveGrowthEdges) > initial
      && document.querySelector("#clock").textContent === "24 h", firstEdges);
    await checkPanelText("Final Growth stage");
    await page.screenshot({ path: resolve(evidence, "vr-preview-conference-growth.png"), fullPage: true });
  }
  assert.deepEqual(errors, []);
  console.log("VR layout browser preview: side/pole reversal, candidate and submitted views, legends, sliders, live and ion-resolved Growth, and narrow layout passed.");
  console.log("Growth menu:", motion.draws, "instanced draws and", motion.repaints, "panel repaints within 300 ms.");
} finally {
  await browser?.close();
  await new Promise((done) => server.close(done));
}
