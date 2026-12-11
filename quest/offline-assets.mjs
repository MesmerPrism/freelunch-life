// This list is the complete, public offline package. Update its revision when changing bundled files.
export const offlineRevision = "2026-12-11-17";

export const offlineFiles = Object.freeze([
  "./index.html",
  "./quest.css",
  "./app.mjs",
  "./chapters.mjs",
  "./growth-motion.mjs",
  "./ionic-growth-replay.mjs",
  "./growth-contacts.mjs",
  "./passive-live.mjs",
  "./live-growth.mjs",
  "./live-growth-client.mjs",
  "./live-growth-worker.mjs",
  "./model.mjs",
  "./scene.mjs",
  "./view-sliders.mjs",
  "./pwa.mjs",
  "./presenter.html",
  "./presenter.mjs",
  "./presenter.css",
  "./presenter-link.mjs",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./library.html",
  "./library.mjs",
  "../assets/site-shell.css",
  "../lab/fixed/passive-replay.mjs",
  "../lab/fixed/renderer/vendor/three.core.min.js",
  "../lab/fixed/renderer/vendor/three.module.min.js",
  "../data/fixed-replay.json",
  "../data/degree-matched-edge-lists.json",
  "../data/degree-matched-side-pole.json",
  "../lab/tools/betse/index.html",
  "../lab/tools/observed/frames/track-1-t061-z009.png",
  "./data/growth.json",
  "./data/growth-ionic.json",
  "./data/division.json",
  "./data/publications.json",
  "./data/publication-physicelldfba.json",
  "./data/publication-evo-nano.json",
]);

const shellArguments = new Set(["mode", "case", "model", "tour", "conference", "launch", "chapter", "voltage", "wiring"]);

export function offlineKey(request, scope) {
  if (request.method !== "GET" || request.headers.has("Authorization") || request.headers.has("Range")) {
    return null;
  }
  const url = new URL(request.url);
  if (url.origin !== scope.origin) return null;
  url.hash = "";
  const shell = new URL("./index.html", scope);
  if (request.mode === "navigate" && (url.pathname === scope.pathname || url.pathname === shell.pathname)
      && [...url.searchParams.keys()].every((key) => shellArguments.has(key))) {
    return shell.href;
  }
  if (url.search) return null;
  return offlineFiles.some((file) => new URL(file, scope).href === url.href) ? url.href : null;
}
