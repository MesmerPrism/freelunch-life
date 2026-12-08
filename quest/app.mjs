import { fixedComparison, prepare, seriesFor, voltageColor } from "./model.mjs";
import { createScene } from "./scene.mjs";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const mode = params.get("model") ? "publication"
  : ["growth", "division"].includes(params.get("mode")) ? params.get("mode") : "topology";
const root = document.documentElement;
const svgNS = "http://www.w3.org/2000/svg";
const chartColors = ["#235495", "#af4c21"];
const sourceMap = {
  topology: "../data/fixed-replay.json",
  growth: "./data/growth.json",
  division: "./data/division.json",
};

async function load(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error("The requested replay could not be loaded.");
  return response.json();
}

async function loadMode() {
  if (mode === "publication") {
    const library = await load("./data/publications.json");
    const model = library.models.find(({ id }) => id === params.get("model"));
    if (!model?.file || !/^publication-[a-z\d-]+\.json$/.test(model.file)) {
      throw new Error("This study has no local 3D preview. Open it from the model library.");
    }
    return load("./data/" + model.file);
  }
  const replay = await load(sourceMap[mode]);
  return mode === "topology" ? fixedComparison(replay) : replay;
}

function link(parent, text, href) {
  const url = new URL(href, location.href);
  if (!["http:", "https:"].includes(url.protocol)) return;
  const element = document.createElement("a");
  element.href = url.href;
  element.textContent = text;
  parent.append(element);
}

function useReplay(data) {
  const birth = data.birth;
  const hasVoltage = data.hasVoltage !== false;
  const range = data.voltageRange ?? [-70, -38];
  const clockUnit = data.clockUnit ?? "ms";
  const defaultIndex = mode === "topology" ? Math.max(0, data.defaultIndex)
    : mode === "division" && birth ? birth.before : 0;
  const initialCells = data.geometries[data.samples[defaultIndex].geometry].cells;
  const focus = initialCells.find(([id]) => id === data.focusId);
  const minZ = Math.min(...initialCells.map((cell) => cell[3] - cell[4]));
  const maxZ = Math.max(...initialCells.map((cell) => cell[3] + cell[4]));
  const startSlice = mode === "topology" && focus
    ? (focus[3] + .24 * focus[4] - minZ) / (maxZ - minZ) : .83;
  const selectedCase = params.get("case");
  const startCase = Math.max(0, data.conditions.findIndex(({ id }) => id === selectedCase));
  let index = defaultIndex;
  let condition = startCase;
  let selected = data.focusId;
  let slice = startSlice;
  let playing = false;
  let played = false;
  let timer;
  let inHeadset = false;
  let scene;
  let projectionCells = [];
  let chartSelection = null;
  let chartClock;
  const projection = $("projection");
  const timeline = $("timeline");

  function chooseCell(id) {
    selected = id;
    draw();
  }

  try {
    scene = createScene($("scene"), {
      onPick: chooseCell, onAction: action,
      onSession(active) {
        inHeadset = active;
        if (!active) draw();
      },
    });
  } catch {
    $("scene").hidden = true;
    projection.hidden = false;
  }

  const buttons = data.conditions.map(({ label }, offset) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => { condition = offset; draw(); });
    $("conditions").append(button);
    return button;
  });
  $("conditions").hidden = buttons.length === 1;
  $("title").textContent = data.title;
  $("description").textContent = data.description;
  $("source").textContent = data.source;
  if (data.sourceHref) link($("source"), "Source and data ↗", data.sourceHref);
  $("source").hidden = false;
  $("workbench").hidden = false;
  $("load-status").hidden = true;
  $("chart-body").hidden = !hasVoltage;
  $("no-voltage").hidden = hasVoltage;
  $("voltage-legend").hidden = !hasVoltage;
  $("voltage-min").textContent = range[0] + " mV";
  $("voltage-max").textContent = range[1] + " mV";
  timeline.max = data.samples.length - 1;
  timeline.disabled = data.samples.length < 2;
  $("play").disabled = timeline.disabled;
  if (mode === "topology") {
    const result = data.conditions.map(({ label, corePeak }) => label + " " + corePeak.toFixed(3) + " mV");
    $("core-result").textContent = "Peak mean voltage rise across the 14 core cells  ·  " + result.join("  /  ");
    $("core-result").hidden = false;
  }

  function svg(tag, attributes = {}, text) {
    const element = document.createElementNS(svgNS, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    if (text !== undefined) element.textContent = text;
    $("traces").append(element);
    return element;
  }

  function drawChart(sample) {
    if (!hasVoltage || inHeadset) return;
    const first = data.samples[0].time;
    const last = data.samples.at(-1).time;
    const x = (time) => 38 + 302 * (time - first) / (last - first || 1);
    if (chartSelection !== selected) {
      chartSelection = selected;
      $("traces").replaceChildren();
      $("trace-key").replaceChildren();
      const series = data.conditions.map(({ id }) => seriesFor(data, selected, id));
      const values = series.flatMap((rows) => rows.map(([, value]) => value));
      const low = values.length ? Math.min(...values) : range[0];
      const high = values.length ? Math.max(...values) : range[1];
      const span = Math.max(high - low, .5);
      const y = (value) => 155 - (value - low + span * .06) / (span * 1.12) * 132;
      for (const fraction of [0, .5, 1]) {
        const value = low + span * fraction;
        svg("line", { x1: 38, x2: 340, y1: y(value), y2: y(value), stroke: "#d8d5cc" });
        svg("text", { x: 34, y: y(value) + 4, "text-anchor": "end", fill: "#526168", "font-size": 10 },
          value.toFixed(1));
      }
      svg("text", { x: 38, y: 170, fill: "#526168", "font-size": 10 }, first + " " + clockUnit);
      svg("text", { x: 340, y: 170, "text-anchor": "end", fill: "#526168", "font-size": 10 }, last + " " + clockUnit);
      svg("text", { x: 12, y: 15, fill: "#526168", "font-size": 10 }, "mV");
      for (const [seriesIndex, trace] of series.entries()) {
        const color = chartColors[seriesIndex];
        for (const context of [true, false]) {
          const points = trace.filter(([, , earlier]) => earlier === context)
            .map(([time, value]) => x(time).toFixed(2) + "," + y(value).toFixed(2)).join(" ");
          if (points) svg("polyline", { points, fill: "none", stroke: color,
            "stroke-width": context ? 1.6 : 2.4, opacity: context ? .42 : 1,
            "stroke-dasharray": seriesIndex === 1 ? "6 3" : "none" });
        }
        const legend = document.createElement("span");
        const mark = document.createElement("i");
        mark.style.setProperty("--line", color);
        legend.append(mark, data.conditions[seriesIndex].label);
        $("trace-key").append(legend);
      }
      if (birth && selected === birth.daughter) $("trace-key").append("Faded lines show the parent before division.");
      chartClock = svg("line", { y1: 14, y2: 155, stroke: "#23343d", opacity: .6, "stroke-dasharray": "3 3" });
    }
    chartClock.setAttribute("x1", x(sample.time));
    chartClock.setAttribute("x2", x(sample.time));
  }

  function drawProjection(cells, voltages, edges) {
    const ctx = projection.getContext("2d");
    ctx.clearRect(0, 0, projection.width, projection.height);
    const extents = [1, 2, 3].map((axis) => ({
      low: Math.min(...cells.map((cell) => cell[axis] - cell[4])),
      high: Math.max(...cells.map((cell) => cell[axis] + cell[4])),
    }));
    const [x, y, z] = extents;
    const scale = Math.min((projection.width - 24) / (x.high - x.low), (projection.height - 24) / (y.high - y.low));
    const coordinates = cells.map(([id, xx, yy, zz, radius], offset) => ({
      id, z: zz, offset, radius: radius * scale,
      x: projection.width / 2 + (xx - (x.high + x.low) / 2) * scale,
      y: projection.height / 2 - (yy - (y.high + y.low) / 2) * scale,
    }));
    const depth = z.low + (z.high - z.low) * slice;
    projectionCells = coordinates.filter((cell) => cell.z <= depth).sort((a, b) => a.z - b.z);
    const byId = new Map(projectionCells.map((cell) => [cell.id, cell]));
    const target = byId.get(selected);
    if (target) {
      ctx.strokeStyle = "#b8ece9";
      ctx.lineWidth = 2;
      for (const [a, b] of edges) {
        const other = byId.get(a === selected ? b : b === selected ? a : undefined);
        if (!other) continue;
        ctx.beginPath();
        ctx.moveTo(target.x, target.y);
        ctx.lineTo(other.x, other.y);
        ctx.stroke();
      }
    }
    for (const cell of projectionCells) {
      ctx.beginPath();
      ctx.arc(cell.x, cell.y, cell.radius, 0, 2 * Math.PI);
      ctx.fillStyle = hasVoltage ? voltageColor(voltages[cell.offset], range) : "#95a9b5";
      ctx.fill();
      ctx.strokeStyle = cell.id === selected ? "#ff63ca" : "#182c37";
      ctx.lineWidth = cell.id === selected ? 3.2 : .8;
      ctx.stroke();
    }
  }

  function draw() {
    const sample = data.samples[index];
    const { cells, edges } = data.geometries[sample.geometry];
    const { id, label, corePeak } = data.conditions[condition];
    const voltages = sample.voltage[id];
    const links = edges[id];
    const offset = data.cellMaps[sample.geometry].get(selected);
    const neighbors = links.flatMap(([a, b]) => a === selected ? [b] : b === selected ? [a] : []);
    const timeLabel = sample.label || Number(sample.time.toFixed(2)) + " " + clockUnit;
    const readingLabel = offset === undefined ? "Cell " + selected + " absent at this sample"
      : "Cell " + selected + (hasVoltage ? " · " + voltages[offset].toFixed(3) + " mV" : " · morphology");
    $("active-condition").textContent = label;
    $("clock").textContent = timeLabel;
    $("cell-reading").textContent = readingLabel;
    $("contact-reading").textContent = hasVoltage && offset !== undefined
      ? neighbors.length + " active electrical " + (neighbors.length === 1 ? "link" : "links") : "";
    $("play").textContent = playing ? "Pause" : "Play";
    $("follow").hidden = !birth;
    $("follow").textContent = birth ? (selected === birth.daughter ? "Show parent" : "Follow daughter") : "";
    timeline.value = index;
    timeline.setAttribute("aria-valuetext", timeLabel);
    $("slice").value = slice;
    buttons.forEach((button, offset) => button.setAttribute("aria-pressed", offset === condition));
    root.dataset.replayMode = mode;
    root.dataset.condition = id;
    root.dataset.cell = selected;
    if (scene) scene.draw({
      cells, voltages, edges: links, selectedId: selected, slice, timeLabel,
      title: mode === "topology" ? "Same edge count" : mode === "growth" ? "24-hour growth replay" : data.title,
      conditionLabel: mode === "topology" ? label + " · +" + corePeak.toFixed(3) + " mV core peak"
        : mode === "growth" ? label + " · 0.16 s voltage" : label,
      readingLabel, playLabel: playing ? "Pause" : "Play", voltageRange: range,
      modeId: mode, hasVoltage,
    });
    else drawProjection(cells, voltages, links);
    drawChart(sample);
  }

  function pause() {
    playing = false;
    clearTimeout(timer);
  }

  function tick() {
    if (!playing) return;
    if (index >= data.samples.length - 1) {
      pause();
      draw();
      return;
    }
    if (birth && index < birth.after && index + 1 >= birth.after && selected === birth.parent) {
      selected = birth.daughter;
    }
    index++;
    draw();
    const interval = mode === "growth" || mode === "publication" ? 1400 : mode === "topology" ? 42 : 82;
    timer = setTimeout(tick, index === birth?.before ? 650 : interval);
  }

  function action(name) {
    if (name === "play" && data.samples.length > 1) {
      if (playing) pause();
      else {
        if (index === data.samples.length - 1 || (mode === "topology" && !played && index === defaultIndex)) index = 0;
        playing = played = true;
        timer = setTimeout(tick, 100);
      }
    }
    if (name === "compare") condition = (condition + 1) % data.conditions.length;
    if (name === "reset") {
      pause();
      index = defaultIndex;
      condition = startCase;
      selected = data.focusId;
      slice = startSlice;
      played = false;
      scene?.reset();
    }
    if (name === "slice-up") slice = Math.min(1, slice + .035);
    if (name === "slice-down") slice = Math.max(0, slice - .035);
    draw();
  }

  $("play").onclick = () => action("play");
  $("reset").onclick = () => action("reset");
  $("follow").onclick = () => {
    pause();
    const wasDaughter = selected === birth.daughter;
    selected = wasDaughter ? birth.parent : birth.daughter;
    index = wasDaughter ? birth.before : birth.after;
    draw();
  };
  timeline.oninput = () => { pause(); index = Number(timeline.value); draw(); };
  $("slice").oninput = () => { slice = Number($("slice").value); draw(); };
  projection.onclick = (event) => {
    const rect = projection.getBoundingClientRect();
    const x = (event.clientX - rect.left) * projection.width / rect.width;
    const y = (event.clientY - rect.top) * projection.height / rect.height;
    const hit = projectionCells.findLast((cell) => Math.hypot(cell.x - x, cell.y - y) < cell.radius);
    if (hit) chooseCell(hit.id);
  };

  draw();
  const enter = $("enter");
  const status = $("headset-status");
  Promise.resolve(scene?.available()).then((available) => {
    enter.disabled = !available;
    status.textContent = available ? "Trigger selects · thumbstick slices" : "Open in Quest Browser to enter VR.";
  }).catch(() => { status.textContent = "Headset support is unavailable here."; });
  enter.onclick = async () => {
    enter.disabled = true;
    try {
      const active = await scene.enter();
      status.textContent = active ? "VR session started." : "The headset session could not start.";
    } catch {
      status.textContent = "The headset session could not start.";
    } finally {
      enter.disabled = false;
    }
  };
}

document.querySelector(`[data-mode="${mode}"]`)?.setAttribute("aria-current", "page");
loadMode().then(prepare).then(useReplay).catch((error) => {
  $("load-status").textContent = error.message;
  $("headset-status").textContent = "Replay unavailable.";
  console.error(error);
});
