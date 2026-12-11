import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { offlineFiles, offlineKey } from "./offline-assets.mjs";

const scope = new URL("https://example.test/worktree/quest/");
const request = (path, fields = {}) => ({
  url: new URL(path, scope).href, method: "GET", mode: "cors", headers: new Headers(), ...fields,
});
const cacheKey = (path, fields) => offlineKey(request(path, fields), scope);

test("interactive conference links map to the same portable page shell", () => {
  for (const path of ["./?mode=topology&case=matched", "./index.html?tour=1&launch=1",
    "./?conference=1", "./?conference=1&chapter=growth", "./?tour=1&chapter=betse", "./?tour=1&chapter=growth-ionic",
    "./?mode=growth", "./?mode=division", "./?model=physicelldfba", "./?model=evo-nano"]) {
    assert.equal(cacheKey(path, { mode: "navigate" }), new URL("./index.html", scope).href);
  }
  assert.equal(cacheKey("./presenter.html", { mode: "navigate" }), new URL("./presenter.html", scope).href);
});

test("offline bundle is explicit and omits authorization and live transport", () => {
  assert(offlineFiles.includes("../data/fixed-replay.json"));
  assert(offlineFiles.includes("./data/growth.json"));
  assert(offlineFiles.includes("./data/growth-ionic.json"));
  assert(offlineFiles.includes("./ionic-growth-replay.mjs"));
  assert(offlineFiles.includes("./data/division.json"));
  assert.equal(cacheKey("../data/fixed-replay.json"), new URL("../data/fixed-replay.json", scope).href);
  for (const path of ["../api/presenter/enroll", "../presenter-socket", "https://relay.example.test/presenter-socket",
    "./data/fake.json", "./app.mjs?cache-bypass=1", "../../data/fixed-replay.json"]) {
    assert.equal(cacheKey(path), null);
  }
  assert.equal(cacheKey("./app.mjs", { method: "POST" }), null);
  assert.equal(cacheKey("./app.mjs", { headers: new Headers({ Authorization: "Bearer mock-token" }) }), null);
  assert.equal(cacheKey("./?auth=mock-token", { mode: "navigate" }), null);
  assert.equal(cacheKey("./?tour=1&unknown=mock-token", { mode: "navigate" }), null);
  assert.equal(cacheKey("./?tour=1&chapter=betse", "./?mode=growth", { mode: "cors" }), null);
});


test("both clients share a standalone app identity with Android icon dimensions", async () => {
  const manifestUrl = new URL("./manifest.webmanifest", import.meta.url);
  const manifest = JSON.parse(await readFile(manifestUrl, "utf8"));
  assert.equal(manifest.id, "/quest/");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "./?tour=1&launch=1");
  for (const [index, size] of [192, 512].entries()) {
    const icon = manifest.icons[index];
    const png = await readFile(new URL(icon.src, manifestUrl));
    assert.equal(png.toString("utf8", 12, 16), "IHDR");
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
});
