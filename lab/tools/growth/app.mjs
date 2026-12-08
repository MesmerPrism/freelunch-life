import { createScene } from "../../../quest/scene.mjs";
import { voltageColor } from "../../../quest/model.mjs";
import { GrowthStudy } from "./study.mjs";
import { contactGraph, snapshotComparison } from "./snapshot.mjs";

const $ = (id) => document.getElementById(id);
const embedded = window.parent !== window;
document.documentElement.classList.toggle("embedded", embedded);

function verifyReplay(replay) {
  if (replay.schema !== "desktop-growth.v1" || !replay.frames?.length || !Array.isArray(replay.divisions)) {
    throw new Error("The saved growth frames are unavailable.");
  }
  for (const [index, frame] of replay.frames.entries()) {
    if (!Number.isFinite(frame.minute) || (index && frame.minute <= replay.frames[index - 1].minute)
        || !frame.cells?.length || frame.voltage?.length !== frame.cells.length) {
      throw new Error("A growth frame has an invalid clock, geometry or voltage row.");
    }
  }
  return replay;
}

function minuteLabel(minute) {
  const h = Math.floor(minute / 60);
  const m = Number((minute % 60).toFixed(2));
  return h ? h + " h" + (m ? " " + m + " min" : "") : m + " min";
}

const mv = (value) => Number.isFinite(value) ? value.toFixed(3) + " mV" : "Unavailable";

function start(replay) {
  const study = new GrowthStudy(replay);
  const range = replay.voltageRange ?? [-70, -38];
  const pulseRange = [-70, -38];
  const patchInputs = ["x", "y", "z"].map((axis) => $("position-" + axis));
  const contacts = new Map();
  const svgNS = "http://www.w3.org/2000/svg";
  let scene;
  let projected = [];
  let timer;
  let comparison;
  let preview;
  let pulseIndex = 20;
  let lastCellFrame = -1;
  let chartState;
  let cachedBirth;

  function choose(id) {
    study.pick(id);
    draw();
  }

  try {
    scene = createScene($("scene"), {
      onPick: choose,
      canMove: (id) => study.canMove(id),
      onMove(id, position, { commit }) {
        if (commit) {
          preview = undefined;
          if (study.move(id, position)) solve();
        } else {
          preview = { id, cells: study.positionsWithMove(id, position) };
        }
        draw();
      },
      onCancel() {
        preview = undefined;
        draw();
      },
    });
  } catch {
    $("scene").hidden = true;
    $("fallback").hidden = false;
  }

  function neighbors(id, edges) {
    return edges.flatMap(([a, b]) => a === id ? [b] : b === id ? [a] : []);
  }

  function originalContacts() {
    if (!contacts.has(study.index)) contacts.set(study.index, contactGraph(study.frame.cells));
    return contacts.get(study.index);
  }

  function solve() {
    const snapshot = study.snapshot;
    comparison = snapshotComparison(study.frame.cells, snapshot.cells, snapshot.target);
    pulseIndex = Math.min(pulseIndex, comparison.timesMs.length - 1);
    $("pulse-time").max = comparison.timesMs.length - 1;
    chartState = undefined;
    const rowIndex = study.frame.cells.findIndex(([id]) => id === snapshot.target);
    const original = study.frame.cells[rowIndex], edited = snapshot.cells[rowIndex];
    patchInputs.forEach((input, axis) => { input.value = Number((edited[axis + 1] - original[axis + 1]).toFixed(3)); });
  }

  function svg(tag, attrs, value) {
    const element = document.createElementNS(svgNS, tag);
    for (const [name, attr] of Object.entries(attrs)) element.setAttribute(name, attr);
    if (value !== undefined) element.textContent = value;
    $("chart").append(element);
    return element;
  }

  function drawChart(probeIndex) {
    const { original, edited, timesMs } = comparison;
    const first = timesMs[0], last = timesMs.at(-1);
    const x = (time) => 43 + 345 * (time - first) / (last - first || 1);
    if (!chartState || chartState.probeIndex !== probeIndex) {
      $("chart").replaceChildren();
      const curves = [original, edited].map(({ voltage }) => voltage.map((row) => row[probeIndex]));
      const values = curves.flat();
      const low = Math.min(...values), span = Math.max(.25, Math.max(...values) - low);
      const y = (value) => 146 - 121 * (value - low + span * .07) / (span * 1.14);
      for (const fraction of [0, .5, 1]) {
        const value = low + fraction * span;
        svg("line", { x1: 43, x2: 388, y1: y(value), y2: y(value), stroke: "#d8d5cc" });
        svg("text", { x: 39, y: y(value) + 4, fill: "#526168", "font-size": 10, "text-anchor": "end" },
          value.toFixed(1));
      }
      svg("text", { x: 6, y: 11, fill: "#526168", "font-size": 10 }, "mV");
      svg("text", { x: 43, y: 163, fill: "#526168", "font-size": 10 }, "0 ms");
      svg("text", { x: 388, y: 163, fill: "#526168", "font-size": 10, "text-anchor": "end" }, last + " ms");
      for (const [i, curve] of curves.entries()) {
        const points = curve.map((value, j) => x(timesMs[j]).toFixed(2) + "," + y(value).toFixed(2)).join(" ");
        svg("polyline", { points, fill: "none", stroke: i ? "#af4c21" : "#235495",
          "stroke-width": i ? 2 : 2.7, "stroke-dasharray": i ? "5 3" : "none" });
      }
      const cursor = svg("line", { y1: 14, y2: 144, stroke: "#526168", "stroke-dasharray": "3 3" });
      chartState = { probeIndex, cursor };
    }
    chartState.cursor.setAttribute("x1", x(timesMs[pulseIndex]));
    chartState.cursor.setAttribute("x2", x(timesMs[pulseIndex]));
  }

  function drawProjection(cells, voltage, edges, selection, scaleRange, changedNeighbors, changeKind) {
    const canvas = $("fallback");
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, canvas.width, canvas.height);
    const bounds = [1, 2, 3].map((axis) => [
      Math.min(...cells.map((row) => row[axis] - row[4])), Math.max(...cells.map((row) => row[axis] + row[4])),
    ]);
    const [[xmin, xmax], [ymin, ymax], [zmin, zmax]] = bounds;
    const cut = zmin + (zmax - zmin) * Number($("slice").value);
    const scale = Math.min((canvas.width - 30) / (xmax - xmin), (canvas.height - 30) / (ymax - ymin));
    projected = cells.map(([id, x, y, z, radius], index) => ({
      id, index, z, radius: radius * scale,
      x: canvas.width / 2 + (x - (xmin + xmax) / 2) * scale,
      y: canvas.height / 2 - (y - (ymin + ymax) / 2) * scale,
    })).filter(({ z }) => z <= cut).sort((a, b) => a.z - b.z);
    const byId = new Map(projected.map((cell) => [cell.id, cell]));
    const focus = byId.get(selection);
    if (focus) {
      context.lineWidth = 2;
      for (const id of neighbors(selection, edges)) {
        const target = byId.get(id);
        if (!target) continue;
        context.strokeStyle = changedNeighbors?.includes(id) ? (changeKind === "lost" ? "#ffd459" : "#63efaf") : "#b4e7fb";
        context.beginPath();
        context.moveTo(focus.x, focus.y);
        context.lineTo(target.x, target.y);
        context.stroke();
      }
    }
    for (const { id, index, x, y, radius } of projected) {
      context.beginPath();
      context.arc(x, y, radius, 0, 2 * Math.PI);
      context.fillStyle = voltageColor(voltage[index], scaleRange);
      context.fill();
      context.strokeStyle = id === selection ? "#ff63ca" : "#182c37";
      context.lineWidth = id === selection ? 3 : 1;
      context.stroke();
    }
  }

  function drawSnapshot(selection, probeIndex) {
    const draft = study.snapshot;
    const { original, edited, neighbors: changes, timesMs } = comparison;
    const values = [original.voltage[pulseIndex][probeIndex], edited.voltage[pulseIndex][probeIndex]];
    const timeLabel = timesMs[pulseIndex] + " ms after pulse";
    $("target").textContent = "Pulse and edit target · Cell " + draft.target;
    $("original-links").textContent = changes.original.length
      ? changes.original.length + " · " + changes.original.join(", ") : "None";
    $("edited-links").textContent = changes.edited.length
      ? changes.edited.length + " · " + changes.edited.join(", ") : "None";
    $("gained-links").textContent = changes.gained.length ? changes.gained.join(", ") : "None";
    $("lost-links").textContent = changes.lost.length ? changes.lost.join(", ") : "None";
    $("pulse-time").value = pulseIndex;
    $("pulse-clock").textContent = timeLabel;
    $("probe-reading").textContent = "Cell " + selection + " · original " + mv(values[0]) +
      " · edited " + mv(values[1]) + " · change " + mv(values[1] - values[0]);
    $("cell-reading").textContent = "Cell " + selection + (selection === draft.target ? " · target and voltage probe" : " · voltage probe");
    $("original").setAttribute("aria-pressed", draft.view === "original");
    $("edited").setAttribute("aria-pressed", draft.view === "edited");
    for (const control of [...patchInputs, $("clear-position"), $("apply-position")]) control.disabled = draft.view !== "edited";
    $("scene-note").textContent = preview ? "Moving the cell. Links and traces update when you release it."
      : draft.view === "original" ? "This is the original geometry. Choose Edited to move a cell."
        : scene ? "Drag any visible cell to test it. Click another cell to read its voltage."
          : "Use the position offsets to move the target. Click another cell to read its voltage.";
    drawChart(probeIndex);
    const changeKind = draft.view === "edited" ? "gained" : "lost";
    return { cells: preview?.cells ?? (draft.view === "edited" ? draft.cells : study.frame.cells),
      voltage: comparison[draft.view].voltage[pulseIndex],
      edges: preview ? [] : comparison[draft.view].edges, selection: preview?.id ?? selection, scale: pulseRange,
      changedNeighbors: selection === draft.target ? changes[changeKind] : undefined, changeKind };
  }

  function birthForCurrentSelection() {
    return replay.divisions.find(({ minute, parent }) => parent === study.selection && minute > study.frame.minute);
  }

  function draw() {
    const { frame, selection, playing, snapshot } = study;
    const clock = minuteLabel(frame.minute);
    if (lastCellFrame !== study.index) {
      lastCellFrame = study.index;
      $("cell").replaceChildren(...frame.cells.map(([id]) => new Option("Cell " + id, id)));
    }
    $("cell").value = selection;
    $("growth-time").value = study.index;
    $("growth-time").disabled = !!snapshot;
    $("growth-time").setAttribute("aria-valuetext", clock);
    $("growth-clock").textContent = clock;
    $("play").textContent = snapshot ? "Resume growth" : playing ? "Pause growth" : "Play growth";
    $("compare").textContent = snapshot ? "Return to growth" : "Compare snapshot";
    $("compare").disabled = playing;
    $("growth-note").textContent = snapshot
      ? "Growth is paused. Edits apply only to this snapshot and clear when you return to growth."
      : "Playback uses the original cell positions. Pause and choose Compare snapshot to edit one saved frame.";
    $("growth-step").toggleAttribute("aria-current", !snapshot);
    $("compare-step").toggleAttribute("aria-current", !!snapshot);
    if (snapshot) $("compare-step").setAttribute("aria-current", "step");
    else $("growth-step").setAttribute("aria-current", "step");
    $("scene-title").textContent = snapshot ? (snapshot.view === "edited" ? "Edited snapshot" : "Original snapshot") : "Recorded geometry";
    $("view-switch").hidden = $("snapshot-inspector").hidden = !snapshot;
    $("link-key").hidden = !snapshot;
    $("watch-inspector").hidden = !!snapshot;
    cachedBirth = snapshot ? undefined : birthForCurrentSelection();
    $("jump-birth").disabled = !cachedBirth;
    const rowIndex = frame.cells.findIndex(([id]) => id === selection);
    $("reveal").disabled = rowIndex < 0;
    let drawing;
    if (snapshot) drawing = drawSnapshot(selection, rowIndex);
    else {
      const edges = originalContacts();
      const ids = neighbors(selection, edges);
      $("cell-reading").textContent = rowIndex >= 0 ? "Cell " + selection + " · " + mv(frame.voltage[rowIndex]) :
        "Cell " + selection + " is absent from this saved frame";
      $("watch-contacts").textContent = rowIndex >= 0 ? ids.length + " inferred electrical " + (ids.length === 1 ? "link" : "links") : "";
      $("watch-identity").textContent = frame.cells.length + " cells · modeled passive voltage";
      $("scene-note").textContent = scene ? "Rotate to inspect the shape. Click a cell to read its voltage."
        : "Click a cell in the XY projection to read its voltage.";
      drawing = { cells: frame.cells, voltage: frame.voltage, edges, selection, scale: range };
    }
    $("voltage-low").textContent = drawing.scale[0] + " mV";
    $("voltage-high").textContent = drawing.scale[1] + " mV";
    if (scene) scene.draw({
      cells: drawing.cells, voltages: drawing.voltage, edges: drawing.edges, selectedId: drawing.selection,
      slice: Number($("slice").value), modeId: "desktop-growth", voltageRange: drawing.scale,
      changedNeighbors: drawing.changedNeighbors, changeKind: drawing.changeKind,
    });
    else drawProjection(drawing.cells, drawing.voltage, drawing.edges, drawing.selection, drawing.scale,
      drawing.changedNeighbors, drawing.changeKind);
    document.documentElement.dataset.phase = snapshot ? "snapshot" : playing ? "playing" : "paused";
    document.documentElement.dataset.frame = study.index;
  }

  function pause() {
    study.pause();
    clearInterval(timer);
  }

  function exitSnapshot() {
    study.closeSnapshot();
    comparison = chartState = preview = undefined;
  }

  $("play").onclick = () => {
    if (study.playing) pause();
    else {
      exitSnapshot();
      if (study.index === replay.frames.length - 1) study.seek(0);
      study.play();
      timer = setInterval(() => {
        if (!study.seek(study.index + 1)) pause();
        draw();
      }, 120);
    }
    draw();
  };
  $("compare").onclick = () => {
    if (study.snapshot) exitSnapshot();
    else if (study.openSnapshot()) {
      pulseIndex = 20;
      solve();
    }
    draw();
    if (study.snapshot) $("edited").focus();
  };
  $("original").onclick = () => { preview = undefined; study.snapshot.view = "original"; draw(); };
  $("edited").onclick = () => { study.snapshot.view = "edited"; draw(); };
  $("position").onsubmit = (event) => {
    event.preventDefault();
    const target = study.snapshot.target;
    const row = study.frame.cells.find(([id]) => id === target);
    if (study.move(target, patchInputs.map((input, axis) => row[axis + 1] + input.valueAsNumber))) {
      solve();
      draw();
    }
  };
  $("clear-position").onclick = () => { study.resetSnapshot(); solve(); draw(); };
  $("pulse-time").oninput = () => { pulseIndex = Number($("pulse-time").value); draw(); };
  $("growth-time").max = replay.frames.length - 1;
  $("growth-time").oninput = () => { if (!study.snapshot) { pause(); study.seek(Number($("growth-time").value)); draw(); } };
  $("cell").onchange = () => choose(Number($("cell").value));
  $("slice").oninput = draw;
  $("reveal").onclick = () => {
    const snapshot = study.snapshot;
    const cells = snapshot?.view === "edited" ? snapshot.cells : study.frame.cells;
    const selected = cells.find(([id]) => id === study.selection);
    if (!selected) return;
    const boundsCells = scene ? replay.frames[0].cells : cells;
    const low = Math.min(...boundsCells.map((row) => row[3] - row[4]));
    const high = Math.max(...boundsCells.map((row) => row[3] + row[4]));
    const plane = selected[3] + .24 * selected[4];
    $("slice").value = Math.max(0, Math.min(1, (plane - low) / (high - low)));
    scene?.reset();
    draw();
  };
  $("camera-reset").onclick = () => { $("slice").value = 1; scene?.reset(); draw(); };
  $("jump-birth").onclick = () => {
    if (!cachedBirth || study.snapshot) return;
    pause();
    const next = replay.frames.findIndex(({ minute }) => minute >= cachedBirth.minute);
    if (study.seek(next)) study.pick(cachedBirth.child);
    draw();
  };
  $("fallback").onclick = (event) => {
    const canvas = $("fallback");
    const bounds = canvas.getBoundingClientRect();
    const x = (event.clientX - bounds.left) * canvas.width / bounds.width;
    const y = (event.clientY - bounds.top) * canvas.height / bounds.height;
    const hit = projected.findLast((cell) => Math.hypot(cell.x - x, cell.y - y) < cell.radius);
    if (hit) choose(hit.id);
  };

  $("load-status").hidden = true;
  $("workbench").hidden = false;
  draw();
  if (embedded && typeof ResizeObserver === "function") {
    const report = () => window.parent.postMessage({ type: "freelunch:height", height: document.body.scrollHeight }, location.origin);
    new ResizeObserver(report).observe(document.body);
    report();
  }
}

fetch("./replay.json").then((response) => {
  if (!response.ok) throw new Error("The saved growth frames could not be loaded.");
  return response.json();
}).then(verifyReplay).then(start).catch((error) => {
  $("load-status").textContent = error.message;
  console.error(error);
});
