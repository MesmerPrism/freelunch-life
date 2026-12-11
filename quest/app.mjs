import { seriesFor, voltageColor, WIRING_COLORS } from "./model.mjs";
import { chaptersFor, loadChapter, startChapter, wiringPreset } from "./chapters.mjs";
import { connectPresenter } from "./presenter-link.mjs";
import { createScene } from "./scene.mjs";
import { growthEntryNeighbors, prepareGrowthTransition, projectGrowthColors } from "./growth-motion.mjs";
import { connectGrowthWorker } from "./live-growth-client.mjs";
import { ELECTRICAL_STEP_MS, TICKS_PER_STAGE } from "./live-growth.mjs";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const root = document.documentElement;
const local = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
const preview = local && params.get("preview") === "1";
const conference = params.get("conference") === "1";
if (conference) root.dataset.conference = "true";
if (preview) {
  root.dataset.vrPreview = "true";
  document.title = "VR layout preview | freelunch.life";
}
const tour = conference || preview || params.get("tour") === "1";
const svgNS = "http://www.w3.org/2000/svg";
const chartColors = ["#235495", "#af4c21"];
const chapterDefs = chaptersFor(params);
const chapters = chapterDefs.map(({ id, label }) => ({ id, label }));
const defaultWiring = "full";
const loaded = new Map();
let active, currentChapter, currentWiring, pendingChapter, inHeadset, scene, presenter;
let chapterMenu = false;
let viewMenu = false;
const GROWTH_STAGE_MS = 1550;
const GROWTH_LOOP_PAUSE_MS = 900;
const CONFERENCE_TRACE_RANGE = [-70, -38];
const WIRING_FRAME_MS = 105;
const WIRING_LOOP_PAUSE_MS = 700;
const LIVE_RANGE = [-70, -52];
const NO_LINKS = Object.freeze([]);
const NO_TRACES = Object.freeze([Object.freeze([]), Object.freeze([])]);
const VIEW_ANGLES = {
  "rotate-left": [-Math.PI / 10, 0],
  "rotate-right": [Math.PI / 10, 0],
  "tilt-up": [0, Math.PI / 12],
  "tilt-down": [0, -Math.PI / 12],
  "stick-left": [-Math.PI / 24, 0],
  "stick-right": [Math.PI / 24, 0],
  "orient-reset": [0, 0],
};

function link(parent, text, href) {
  const url = new URL(href, location.href);
  if (!["http:", "https:"].includes(url.protocol)) return;
  const element = document.createElement("a");
  element.href = url.href;
  element.textContent = text;
  parent.append(element);
}

function useReplay(data, mode, wiringSettings) {
  const guide = chapterDefs.find(({ id }) => id === mode);
  const isWiring = mode === "topology";
  const isCandidate = data.wiringPreset === "contacts";
  const isGrowth = mode === "growth";
  const ionicGrowth = mode === "growth-ionic";
  const conferenceGrowth = conference && isGrowth;
  const growthEndTick = (data.samples.length - 1) * TICKS_PER_STAGE;
  const conferenceTraceTime = conferenceGrowth ? [0, growthEndTick * ELECTRICAL_STEP_MS] : undefined;
  const birth = data.birth;
  const traceLinks = isGrowth || ionicGrowth || Boolean(birth);
  const hasVoltage = data.hasVoltage !== false;
  const savedRange = data.voltageRange ?? [-70, -38];
  const range = () => liveGrowth ? LIVE_RANGE : savedRange;
  const clockUnit = data.clockUnit ?? "ms";
  const defaultIndex = mode === "division" && birth ? birth.before : Math.max(0, data.defaultIndex ?? 0);
  const domainCells = data.domainCells ?? (isGrowth || mode === "division" ? data.geometries.flatMap(({ cells }) => cells) : null);
  const projectExtents = (cells) => [1, 2, 3].map((axis) => ({
    low: Math.min(...cells.map((cell) => cell[axis] - cell[4])),
    high: Math.max(...cells.map((cell) => cell[axis] + cell[4])),
  }));
  const domainExtents = domainCells ? projectExtents(domainCells) : null;
  const preload = isGrowth || ionicGrowth ? new Set(domainCells.map(([id]) => id)).size : undefined;
  const entryCondition = ionicGrowth ? "ionic" : "coupled";
  const entryStages = ionicGrowth ? data.samples.filter(({ time }) => time % data.geometryStepMs === 0)
    : isGrowth ? data.samples : [];
  const entryNeighbors = entryStages.map(({ geometry }, stage) => stage
    ? growthEntryNeighbors(data.cellMaps[entryStages[stage - 1].geometry], data.cellMaps[geometry],
      data.geometries[geometry].edges[entryCondition])
    : null);
  const startSlice = 1;
  const selectedCase = params.get("case");
  const startCase = conferenceGrowth ? data.conditions.findIndex(({ id }) => id === "coupled")
    : Math.max(0, data.conditions.findIndex(({ id }) => id === selectedCase));
  let index = defaultIndex;
  let condition = startCase;
  let selected = isWiring ? null : data.focusId;
  let showWiringLinks = wiringSettings?.links ?? (isCandidate || (!conference && data.wiringPreset === "submitted"));
  let slice = wiringSettings?.slice ?? startSlice;
  let playing = false;
  let played = false;
  let timer;
  let motion = 0, endHold = 0, lastMotionTime, lastPaintTime, animation, renderedMotion;
  let transition, transitionKey, sceneFrame;
  let liveGrowth = isGrowth && (conferenceGrowth || params.get("voltage") !== "saved");
  let worker, liveState, liveFailure, lastLiveHud = 0, pendingSeek = null;
  let projectedVoltage;
  let neighborSummary;
  let chartSelection = null;
  let chartClock;
  let traceKey;
  let traceSeries;
  let lastLiveTraces, conferenceTrace;
  const projection = $("projection");
  const timeline = $("timeline");

  $("conditions").replaceChildren();
  $("control-bar").hidden = $("scene-legend").hidden = false;
  $("replay-inspector").hidden = false;
  $("chapter-panel").hidden = true;
  $("scene").hidden = !scene;
  projection.hidden = Boolean(scene);
  function requestLive() {
    if (!liveGrowth || liveFailure) return;
    if (!worker) {
      worker = connectGrowthWorker(data, {
        fullHistory: conferenceGrowth,
        onState(state) {
          if (!liveGrowth) {
            liveState = state;
            return;
          }
          if (pendingSeek !== null && (state.tick < pendingSeek || (!playing && state.tick !== pendingSeek))) return;
          if (pendingSeek !== null) pendingSeek = null;
          const ready = Boolean(liveState);
          liveState = state;
          root.dataset.liveGrowthTick = state.tick;
          root.dataset.liveGrowthEdges = state.edges.coupled.length;
          const now = performance.now();
          if (!playing || !ready || (conferenceGrowth && state.tick === growthEndTick) || now >= lastLiveHud + 600) {
            lastLiveHud = now;
            draw(false);
          }
        },
        onError() {
          liveFailure = "Live simulation is unavailable. Switch to Saved to inspect the archive.";
          pause();
          draw(false);
        },
      });
    }
    worker.request(index, motion / GROWTH_STAGE_MS, selected);
  }

  function liveMap() {
    return liveState ? data.cellMaps[data.samples[liveState.stage].geometry] : null;
  }

  function liveLinks(id) {
    return liveState?.edges[id] ?? NO_LINKS;
  }

  function liveNeighbors(id) {
    const edges = liveLinks(id);
    if (!neighborSummary || neighborSummary.edges !== edges || neighborSummary.cell !== selected) {
      const by = (links) => new Set(links.flatMap(([a, b]) => a === selected ? [b] : b === selected ? [a] : []));
      const current = by(edges);
      const old = id === "coupled" ? by(liveState?.priorContacts ?? NO_LINKS) : by(NO_LINKS);
      neighborSummary = {
        edges, cell: selected, count: current.size,
        additions: [...current].filter((neighbor) => !old.has(neighbor)),
        lost: [...old].filter((neighbor) => !current.has(neighbor)).length,
      };
    }
    return neighborSummary;
  }


  const options = data.conditions.map(({ id, label }) => ({ id, label }));
  const traceLabels = conferenceGrowth ? ["Live voltage"] : options.map(({ label }) => label);
  const wiringCounts = isWiring ? data.conditions.map(({ crossDepth }) => crossDepth.filter(Boolean).length) : [];
  const wiringPeaks = isWiring ? data.conditions.map(({ corePeak, corePeakMs }) => corePeak > 0
    ? "+" + corePeak.toFixed(3) + " mV peak at " + corePeakMs + " ms" : "0 mV core rise") : [];
  const selectCondition = (offset) => command("compare", data.conditions[offset].id);
  const buttons = data.conditions.map(({ label }, offset) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => selectCondition(offset));
    $("conditions").append(button);
    return button;
  });
  const wiringCards = isWiring ? data.conditions.map(({ label, unlinked }, offset) => {
    const card = document.createElement("div");
    card.style.setProperty("--case-ink", WIRING_COLORS[offset].ink);
    const name = document.createElement("strong");
    const counts = document.createElement("small");
    const crossDepth = document.createElement("span");
    const isolated = document.createElement("span");
    const peak = document.createElement("span");
    name.textContent = label;
    crossDepth.textContent = isCandidate ? "3,680 candidate links" : data.wiringPreset === "full"
      ? data.geometries[0].edges[data.conditions[offset].id].length.toLocaleString("en-US") + " links · "
        + wiringCounts[offset].toLocaleString("en-US") + " cross-depth"
      : wiringCounts[offset] + " cross-depth links";
    isolated.textContent = unlinked.size + " unlinked";
    counts.className = "wiring-counts";
    counts.append(crossDepth, isolated);
    peak.className = "case-peak";
    peak.textContent = wiringPeaks[offset];
    card.append(name, counts, peak);
    return card;
  }) : [];
  $("wiring-cases").replaceChildren(...wiringCards);
  $("wiring-guide").hidden = !isWiring;
  if (isWiring) {
    $("wiring-title").textContent = isCandidate ? "All 3D candidate contacts" : "Compare the two wiring cases";
    $("wiring-preset").value = data.wiringPreset;
    $("wiring-explanation").textContent = data.description;
  }
  $("conditions").hidden = conferenceGrowth || isWiring || buttons.length === 1;
  $("title").textContent = data.title;
  $("description").textContent = conferenceGrowth
    ? "Play 24 simulated hours of PhysiCell growth. Passive voltage carries forward by cell ID and responds as inferred contacts change."
    : data.description;
  $("source").textContent = isGrowth ? "PhysiCell cancer-immune sample · modeled passive voltage" : data.source;
  if (data.sourceHref) link($("source"), "Source and data ↗", data.sourceHref);
  $("source").hidden = false;
  $("workbench").hidden = false;
  $("load-status").hidden = true;
  $("chart-body").hidden = !hasVoltage;
  $("no-voltage").hidden = hasVoltage;
  $("voltage-legend").hidden = !hasVoltage;
  $("inspector-heading").textContent = isWiring ? "Mean core voltage rise" : birth ? "Parent–daughter voltage"
    : ionicGrowth ? "Reference cell voltage" : hasVoltage ? "Example voltage trace" : "Simulated morphology";
  $("scene").setAttribute("aria-label", isWiring ? "Two side-by-side wiring simulations with a shared slice"
    : "Spheroid cells with a selectable slice");
  $("traces").setAttribute("aria-label", isWiring ? "Mean voltage rise above rest in the 14 core cells for both wiring cases"
    : ionicGrowth ? "Modeled voltage for reference cell " + data.focusId
      : "Modeled voltage over time for the example cell");
  $("link-legend").hidden = !hasVoltage;
  $("link-label").textContent = isCandidate ? "Candidate links"
    : isWiring ? data.conditions[0].label + " links" : "Links touching the traced cell";
  $("within-layers-legend").hidden = !isWiring;
  $("cross-depth-legend").hidden = !isWiring;
  $("daughter-legend").hidden = !birth;
  $("voltage-min").textContent = range()[0] + " mV";
  $("voltage-max").textContent = (isWiring ? "≥ " : "") + range()[1] + " mV";
  timeline.max = data.samples.length - 1;
  timeline.disabled = data.samples.length < 2;
  $("play").disabled = timeline.disabled;
  $("core-result").hidden = true;
  if (!isWiring && data.conditions.every(({corePeak}) => Number.isFinite(corePeak))) {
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

  function replayTraces() {
    if (isWiring) return data.coreTraces;
    if (liveGrowth) {
      const traces = liveState?.selectedId === selected ? liveState.traces : NO_TRACES;
      if (!conferenceGrowth) return traces;
      if (traces !== lastLiveTraces) {
        lastLiveTraces = traces;
        conferenceTrace = [traces[condition]];
      }
      return conferenceTrace;
    }
    if (traceKey !== selected) {
      traceKey = selected;
      traceSeries = data.conditions.map(({ id }) => seriesFor(data, selected, id));
    }
    return traceSeries;
  }

  function drawChart(sample) {
    if (!hasVoltage || inHeadset || preview) return;
    const series = replayTraces();
    const [first, last] = conferenceTraceTime ?? (liveGrowth
      ? [series.find((rows) => rows.length)?.[0][0] ?? 0, liveState?.timeMs ?? 0]
      : [data.samples[0].time, data.samples.at(-1).time]);
    const units = liveGrowth ? "ms" : clockUnit;
    const x = (time) => 38 + 302 * (time - first) / (last - first || 1);
    if (chartSelection !== series) {
      chartSelection = series;
      $("traces").replaceChildren();
      $("trace-key").replaceChildren();
      const values = series.flatMap((rows) => rows.map(([, value]) => value));
      const [low, high] = conferenceGrowth ? CONFERENCE_TRACE_RANGE : isWiring ? [0, 2.2]
        : ionicGrowth || !values.length ? range() : [Math.min(...values), Math.max(...values)];
      const span = Math.max(high - low, .5);
      const y = (value) => 155 - (value - low + span * .06) / (span * 1.12) * 132;
      for (const fraction of [0, .5, 1]) {
        const value = low + span * fraction;
        svg("line", { x1: 38, x2: 340, y1: y(value), y2: y(value), stroke: "#d8d5cc" });
        svg("text", { x: 34, y: y(value) + 4, "text-anchor": "end", fill: "#526168", "font-size": 10 },
          value.toFixed(1));
      }
      svg("text", { x: 38, y: 170, fill: "#526168", "font-size": 10 }, first + " " + units);
      svg("text", { x: 340, y: 170, "text-anchor": "end", fill: "#526168", "font-size": 10 }, last + " " + units);
      svg("text", { x: 12, y: 15, fill: "#526168", "font-size": 10 }, isWiring ? "ΔmV" : "mV");
      for (const [seriesIndex, trace] of series.entries()) {
        const color = isWiring ? WIRING_COLORS[seriesIndex].ink : chartColors[seriesIndex];
        for (const context of [true, false]) {
          const points = trace.filter(([, , earlier]) => earlier === context)
            .map(([time, value]) => x(time).toFixed(2) + "," + y(value).toFixed(2)).join(" ");
          if (points) svg("polyline", { points, fill: "none", stroke: color,
            "stroke-width": context ? 1.6 : 2.4, opacity: context ? .42 : 1,
            "stroke-dasharray": seriesIndex === 1 ? "6 3" : "none" });
          if (isGrowth && !liveGrowth && !context) for (const [time, value] of trace) {
            svg("circle", { cx: x(time), cy: y(value), r: 3, fill: color });
          }
        }
        const legend = document.createElement("span");
        const mark = document.createElement("i");
        mark.style.setProperty("--line", color);
        mark.classList.toggle("dashed", seriesIndex === 1);
        legend.append(mark, traceLabels[seriesIndex]);
        $("trace-key").append(legend);
      }
      const currentTime = document.createElement("span");
      const cursorMark = document.createElement("i");
      cursorMark.className = "dashed";
      cursorMark.style.setProperty("--line", "#526168");
      currentTime.append(cursorMark, "Vertical line · current time");
      $("trace-key").append(currentTime);
      if (isGrowth && !liveGrowth) $("trace-key").append("Dots mark saved stages.");
      if (birth && selected === birth.daughter) $("trace-key").append("Faded lines show the parent before division.");
      chartClock = svg("line", { y1: 14, y2: 155, stroke: "#23343d", opacity: .6, "stroke-dasharray": "3 3" });
    }
    const cursor = liveGrowth ? liveState?.timeMs ?? 0 : sample.time;
    chartClock.setAttribute("x1", x(cursor));
    chartClock.setAttribute("x2", x(cursor));
  }

  function drawProjection(cells, voltages, edges) {
    const ctx = projection.getContext("2d");
    ctx.clearRect(0, 0, projection.width, projection.height);
    const extents = domainExtents ?? projectExtents(cells);
    const [x, y, z] = extents;
    const scale = Math.min((projection.width - 24) / (x.high - x.low), (projection.height - 24) / (y.high - y.low));
    const coordinates = cells.map(([id, xx, yy, zz, radius], offset) => ({
      id, z: zz, offset, radius: radius * scale * (isWiring ? .46 : 1),
      x: projection.width / 2 + (xx - (x.high + x.low) / 2) * scale,
      y: projection.height / 2 - (yy - (y.high + y.low) / 2) * scale,
    }));
    const depth = z.low + (z.high - z.low) * slice;
    const projectionCells = coordinates.filter((cell) => cell.z <= depth).sort((a, b) => a.z - b.z);
    const byId = new Map(projectionCells.map((cell) => [cell.id, cell]));
    const target = byId.get(selected);
    if (isWiring && showWiringLinks) {
      const { crossDepth } = data.conditions[condition];
      const { accent, link } = WIRING_COLORS[condition];
      ctx.lineWidth = 1.4;
      for (const [offset, [a, b]] of edges.entries()) {
        const first = byId.get(a), second = byId.get(b);
        if (!first || !second) continue;
        ctx.strokeStyle = crossDepth[offset] ? accent : link;
        ctx.beginPath();
        ctx.moveTo(first.x, first.y);
        ctx.lineTo(second.x, second.y);
        ctx.stroke();
      }
    } else if (traceLinks && target) {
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
      ctx.fillStyle = hasVoltage ? voltageColor(voltages[cell.offset], range()) : "#95a9b5";
      ctx.fill();
      const daughter = birth && index >= birth.after && cell.id === birth.daughter;
      const reference = ionicGrowth && cell.id === selected;
      ctx.strokeStyle = daughter ? "#d8bbff" : reference ? "#ffc2da" : "#182c37";
      ctx.lineWidth = daughter || reference ? 2.4 : .8;
      ctx.stroke();
    }
  }

  function paintGrowth(updateControls) {
    const next = data.samples[index + 1];
    let model = sceneFrame;
    if (motion && next) {
      const id = data.conditions[condition].id;
      const key = index + ":" + id;
      if (transitionKey !== key) {
        transition = prepareGrowthTransition(data, index, id);
        transitionKey = key;
      }
      renderedMotion = transition(motion / GROWTH_STAGE_MS);
      root.dataset.growthMotion = "between";
      const { cells, voltages, edges } = renderedMotion;
      model = { ...sceneFrame, cells, voltages, edges };
    } else {
      renderedMotion = undefined;
      root.dataset.growthMotion = "saved";
    }
    if (liveGrowth) {
      const id = data.conditions[condition].id;
      if (projectedVoltage?.length !== model.cells.length) projectedVoltage = new Float64Array(model.cells.length);
      projectGrowthColors(projectedVoltage, model.cells, {
        cellMap: liveMap(),
        voltages: liveState?.voltage[id],
        entries: id === "coupled" ? entryNeighbors[index + 1] : null,
        delayedEntries: id === "coupled" && liveState?.stage < index ? entryNeighbors[index] : null,
        arrivals: id === "coupled" && liveState ? entryNeighbors[liveState.stage] : null,
        arrivalAgeMs: liveState ? (liveState.tick % TICKS_PER_STAGE) * ELECTRICAL_STEP_MS : undefined,
      });
      model = { ...model, voltages: projectedVoltage, edges: liveLinks(id),
        changedNeighbors: liveNeighbors(id).additions, seedIds: liveState?.pacing ? liveState.driveIds : NO_LINKS,
        stimulusActive: Boolean(liveState?.pacing) };
    }
    if (conferenceGrowth && !updateControls) {
      if (inHeadset || preview) {
        model = { ...model, traceSeries: replayTraces(), traceTime: liveState?.timeMs ?? 0 };
      } else {
        drawChart(data.samples[index]);
      }
    }
    if (scene) {
      if (updateControls) scene.draw(model);
      else scene.drawMotion(model);
    } else drawProjection(model.cells, model.voltages, model.edges);
  }

  function clock() {
    cancelAnimationFrame(animation);
    animation = undefined;
    lastMotionTime = undefined;
    if (!playing || !isGrowth || inHeadset) return;
    animation = requestAnimationFrame(function tickDisplay(time) {
      advanceGrowth(time);
      if (playing && !inHeadset) animation = requestAnimationFrame(tickDisplay);
    });
  }

  function advanceGrowth(now) {
    if (!playing || !isGrowth) return;
    const delta = lastMotionTime === undefined ? 0 : Math.min(120, Math.max(0, now - lastMotionTime));
    lastMotionTime = now;
    if (conferenceGrowth && !liveState) return;
    if (conferenceGrowth && index === data.samples.length - 1) {
      if (liveState.tick !== growthEndTick) return;
      endHold += delta;
      if (endHold >= GROWTH_LOOP_PAUSE_MS) {
        index = 0;
        motion = endHold = 0;
        clearLiveReadout();
        draw();
      }
      return;
    }
    motion += delta;
    if (motion >= GROWTH_STAGE_MS) {
      index++;
      motion = 0;
      if (index >= data.samples.length - 1 && !conferenceGrowth) pause();
      draw();
    } else if (motion && (lastPaintTime === undefined || now >= lastPaintTime + 31)) {
      lastPaintTime = now;
      requestLive();
      paintGrowth(false);
    }
  }

  function draw(requestVoltage = true) {
    if (requestVoltage) requestLive();
    const sample = data.samples[index];
    const { cells, edges } = data.geometries[sample.geometry];
    const { id, label, corePeak } = data.conditions[condition];
    const voltages = sample.voltage[id];
    let colorVoltages = voltages;
    if (ionicGrowth) {
      const stage = Math.floor(sample.time / data.geometryStepMs);
      if (projectedVoltage?.length !== cells.length) projectedVoltage = new Float64Array(cells.length);
      colorVoltages = projectGrowthColors(projectedVoltage, cells, {
        cellMap: data.cellMaps[sample.geometry],
        voltages,
        arrivals: entryNeighbors[stage],
        arrivalAgeMs: sample.time % data.geometryStepMs,
      });
    }
    const links = liveGrowth ? liveLinks(id) : edges[id];
    const offset = liveGrowth ? liveMap()?.get(selected) : data.cellMaps[sample.geometry].get(selected);
    const value = offset === undefined ? null : liveGrowth ? liveState.voltage[id][offset] : voltages[offset];
    const changes = liveGrowth ? liveNeighbors(id) : null;
    const count = changes?.count ?? links.reduce((sum, [a, b]) => sum + Number(a === selected || b === selected), 0);
    const timeLabel = sample.label || Number(sample.time.toFixed(2)) + " " + clockUnit;
    const previewCell = liveGrowth && renderedMotion?.cellMap.has(selected) &&
      !data.cellMaps[sample.geometry].has(selected);
    let readingLabel;
    if (isWiring) {
      readingLabel = data.coreTraces.map((trace, arm) =>
        data.conditions[arm].label + " +" + trace[index][1].toFixed(2) + " mV").join(" · ");
    } else if (!hasVoltage) {
      readingLabel = cells.length.toLocaleString("en-US") + " cells";
    } else if (value !== null) {
      readingLabel = "Cell " + selected + " · " + value.toFixed(3) + " mV";
    } else if (previewCell) {
      readingLabel = "Cell " + selected + " · joins at next save";
    } else {
      readingLabel = liveGrowth && !liveState ? "Solving live voltage…" : "Cell " + selected + " absent at this step";
    }
    if (isGrowth) {
      root.dataset.growthVoltage = liveGrowth ? "live" : "saved";
      const label = liveGrowth ? "Saved comparison" : "Live voltage";
      $("growth-basis").textContent = label;
      $("growth-metadata").textContent = liveFailure && liveGrowth ? liveFailure
        : liveGrowth ? "Live passive RC · paced surface · modeled clock " + (liveState?.timeMs ?? 0) + " ms"
          : "Saved passive RC readout · 160 ms after each independent pulse";
      $("growth-metadata").dataset.pacing = liveGrowth && liveState?.pacing ? "active" : "";
      $("voltage-min").textContent = range()[0] + " mV";
      $("voltage-max").textContent = range()[1] + " mV";
    }
    $("stimulus-legend").hidden = !data.seedIds && !liveGrowth;
    $("core-legend").hidden = !isWiring;
    $("gained-legend").hidden = !liveGrowth || id !== "coupled";
    $("wiring-links").textContent = showWiringLinks ? "Hide links" : "Show links";
    $("link-legend").hidden = isWiring ? !showWiringLinks : !traceLinks;
    $("cross-depth-legend").hidden = !isWiring || !showWiringLinks;
    $("within-layers-legend").hidden = $("cross-depth-legend").hidden || isCandidate;
    $("shared-links-legend").hidden = $("within-layers-legend").hidden;
    $("shared-links-legend").textContent = data.wiringPreset === "full"
      ? "Muted in 3D · retained within-layer links" : "Muted · link in both graphs";
    $("unlinked-legend").hidden = !isWiring || !showWiringLinks || !data.conditions.some(({ unlinked }) => unlinked.size);
    $("active-condition").textContent = isWiring && scene && !isCandidate ? "Both wiring cases" : label;
    $("clock").textContent = timeLabel;
    $("cell-reading").textContent = readingLabel;
    $("contact-reading").textContent = traceLinks && offset !== undefined
      ? count + " electrical " + (count === 1 ? "link" : "links") +
        (changes && id === "coupled" ? " · last graph update +" + changes.additions.length + " / −" + changes.lost : "") : "";
    $("play").textContent = playing ? "Pause" : isWiring || conferenceGrowth ? "Play loop" : "Play";
    $("preview-play").textContent = $("play").textContent;
    $("preview-play").disabled = data.samples.length < 2;
    $("follow").hidden = !birth;
    timeline.value = index;
    timeline.setAttribute("aria-valuetext", timeLabel);
    $("slice").value = slice;
    buttons.forEach((button, offset) => button.setAttribute("aria-pressed", offset === condition));
    root.dataset.condition = id;
    if (selected === null) delete root.dataset.cell;
    else root.dataset.cell = selected;
    const liveTime = liveState?.timeMs ?? 0;
    sceneFrame = {
      cells, voltages: colorVoltages, edges: links, traceId: traceLinks ? selected : undefined, slice, guided: true,
      selectedId: ionicGrowth ? selected : undefined,
      timeLabel: liveGrowth ? timeLabel + " growth  ·  " + (liveTime / 1000).toFixed(2) + " s model" : timeLabel,
      title: isWiring ? data.title : mode === "growth" ? "24-hour growth replay" : data.title,
      conditionLabel: isWiring ? "Mean core voltage rise · 14 cells"
        : Number.isFinite(corePeak) ? label + " · +" + corePeak.toFixed(3) + " mV core peak"
        : liveGrowth ? label + " · " + count + " links" : isGrowth ? label + " · 0.16 s voltage" : label,
      readingLabel: liveGrowth && liveFailure
        ? (conferenceGrowth ? "Live solver unavailable" : "Live solver unavailable · switch to Saved")
        : readingLabel,
      playLabel: $("play").textContent, voltageRange: range(),
      subtitle: liveGrowth ? "Watch voltage spread as inferred contacts change during growth." : guide.prompt,
      evidence: liveGrowth ? "Modeled voltage · new cell colors ease in" : guide.evidence,
      showWiringLinks,
      wiringPreset: data.wiringPreset,
      wiringActionLabel: conference && data.wiringPreset === "submitted" ? "Degree-matched" : null,
      coreIds: data.coreIds,
      wiring: isWiring ? data.conditions.map(({ id, label, crossDepth, unlinked }, offset) => ({
        label, showTotal: data.wiringPreset === "full", peak: wiringPeaks[offset], count: wiringCounts[offset], total: edges[id].length,
        edges: edges[id], voltages: sample.voltage[id], crossDepth, unlinked,
      })) : null,
      growthToggle: isGrowth && !conferenceGrowth ? (liveGrowth ? "Saved" : "Live") : null,
      viewOpen: viewMenu, daughterId: birth && index >= birth.after ? birth.daughter : undefined,
      modeId: mode, domainCells, preload, hasVoltage, planar: data.planar, playable: data.samples.length > 1,
      compareEnabled: data.conditions.length > 1 && !conferenceGrowth, navigation: navigation(),
      hideComparison: conferenceGrowth || ionicGrowth,
      traceSeries: (inHeadset || preview) && hasVoltage ? replayTraces() : null,
      traceTime: liveGrowth ? liveTime : sample.time, traceCondition: conferenceGrowth ? 0 : condition, traceDiscrete: isGrowth && !liveGrowth,
      traceLabels, traceUnits: liveGrowth ? "ms" : clockUnit,
      traceRange: conferenceGrowth ? CONFERENCE_TRACE_RANGE : ionicGrowth ? savedRange : undefined,
      traceTimeRange: conferenceTraceTime,
      traceParent: birth && selected === birth.daughter,
      linkLegend: birth ? "Blue links · Lavender daughter" : liveGrowth
        ? (id === "coupled" ? "Blue links · Mint new links" : "Junctions off · no electrical links")
        : ionicGrowth ? "Pink rim · Reference cell · Blue links" : traceLinks ? "Blue links · Traced cell’s contacts"
          : data.seedIds ? "Mint rim · Starting pulse" : "",
      seedIds: data.seedIds?.[id],
    };
    if (isGrowth) paintGrowth(true);
    else if (scene) scene.draw(sceneFrame);
    else drawProjection(cells, colorVoltages, links);
    drawChart(sample);
    presenter?.publish({ chapter: mode, title: data.title, chapters, condition: isWiring || conferenceGrowth ? null : id,
      conditions: isWiring || conferenceGrowth ? [] : options, index,
      maxIndex: data.samples.length - 1, time: timeLabel, playing, slice, selectedId: null,
      cellReading: readingLabel, hasModel: true });
  }

  function pause() {
    playing = false;
    endHold = 0;
    clearTimeout(timer);
    if (isGrowth) clock();
  }

  function tick() {
    if (!playing) return;
    const last = data.samples.length - 1;
    if (index >= last && !isWiring) {
      pause();
      draw();
      return;
    }
    if (birth && index < birth.after && index + 1 >= birth.after && selected === birth.parent) {
      selected = birth.daughter;
    }
    index = index === last ? 0 : index + 1;
    draw();
    const interval = isWiring ? (index === last ? WIRING_LOOP_PAUSE_MS : WIRING_FRAME_MS)
      : mode === "publication" ? 1400 : 82;
    timer = setTimeout(tick, index === birth?.before ? 650 : interval);
  }

  function clearLiveReadout() {
    if (!liveGrowth) return;
    const target = index * TICKS_PER_STAGE + Math.floor(motion / GROWTH_STAGE_MS * TICKS_PER_STAGE + 1e-8);
    if (liveState?.tick === target) {
      pendingSeek = null;
      return;
    }
    liveState = null;
    delete root.dataset.liveGrowthTick;
    delete root.dataset.liveGrowthEdges;
    pendingSeek = target;
    neighborSummary = undefined;
  }

  function command(name, value) {
    switch (name) {
      case "wiring-links":
        if (!isWiring) return false;
        showWiringLinks = !showWiringLinks;
        break;
      case "growth-basis":
        if (!isGrowth || conferenceGrowth) return false;
        liveGrowth = !liveGrowth;
        if (liveGrowth) clearLiveReadout();
        break;
      case "play-toggle":
        return command(playing ? "pause" : "play");
      case "play":
        if (data.samples.length < 2) return false;
        if (!playing) {
          if (index === data.samples.length - 1 || (mode === "topology" && !played && index === defaultIndex)) {
            index = 0;
            motion = 0;
            clearLiveReadout();
          }
          playing = played = true;
          if (isGrowth) clock();
          else timer = setTimeout(tick, 100);
        }
        break;
      case "pause":
        pause();
        break;
      case "compare": {
        if (isWiring || conferenceGrowth) return false;
        const offset = value === undefined ? (condition + 1) % data.conditions.length
          : data.conditions.findIndex(({ id }) => id === value);
        if (offset < 0 || data.conditions.length < 2) return false;
        condition = offset;
        break;
      }
      case "reset":
        pause();
        index = defaultIndex;
        motion = 0;
        clearLiveReadout();
        condition = startCase;
        selected = isWiring ? null : data.focusId;
        slice = startSlice;
        played = false;
        scene?.reset();
        break;
      case "seek":
        if (!Number.isInteger(value) || value < 0 || value >= data.samples.length) return false;
        pause();
        if (birth && index < birth.after && value >= birth.after && selected === birth.parent) selected = birth.daughter;
        if (birth && index >= birth.after && value < birth.after && selected === birth.daughter) selected = birth.parent;
        index = value;
        motion = 0;
        clearLiveReadout();
        break;
      case "view-slice-in":
        return command("slice", Math.max(0, slice - .10));
      case "view-slice-out":
        return command("slice", Math.min(1, slice + .10));
      case "slice-max":
        return command("slice", 1);
      case "slice-up":
        return command("slice", Math.min(1, slice + .035));
      case "slice-down":
        return command("slice", Math.max(0, slice - .035));
      case "slice":
        if (!Number.isFinite(value) || value < 0 || value > 1) return false;
        slice = value;
        break;
      default:
        return false;
    }
    draw();
    return true;
  }

  $("growth-basis").onclick = () => command("growth-basis");
  $("wiring-links").onclick = () => command("wiring-links");
  $("play").onclick = () => command("play-toggle");
  $("reset").onclick = () => command("reset");
  $("follow").onclick = () => birth && command("seek", birth.before);
  timeline.oninput = () => command("seek", Number(timeline.value));
  $("slice").oninput = () => command("slice", Number($("slice").value));

  return { draw, command, advanceGrowth, clock, playback: () => ({ playing, slice, links: showWiringLinks }),
    dispose: () => worker?.close() };
}

function navigation() {
  const offset = chapters.findIndex(({ id }) => id === currentChapter);
  return tour ? { chapters: chapterDefs, index: offset, open: chapterMenu } : null;
}

function worldAction(action) {
  const offset = chapters.findIndex(({ id }) => id === currentChapter);
  if (action === "wiring-pulse") {
    void switchChapter("topology", { preset: currentWiring === "side" ? "pole" : "side" });
  } else if (["wiring-full", "wiring-contacts", "wiring-submitted"].includes(action)) {
    void switchChapter("topology", { preset: action.slice("wiring-".length) });
  } else if (action === "chapters") {
    chapterMenu = !chapterMenu;
    viewMenu = false;
    active?.draw();
  } else if (action === "view") {
    viewMenu = !viewMenu;
    chapterMenu = false;
    active?.draw();
  } else if (Object.hasOwn(VIEW_ANGLES, action)) {
    const orientation = scene?.orient(...VIEW_ANGLES[action]);
    if (orientation) {
      const degrees = Math.round(orientation.yaw * 180 / Math.PI);
      $("view-angle").textContent = "Yaw " + degrees + "° · Tilt " + Math.round(orientation.pitch * 180 / Math.PI) + "°";
    }
  } else if (action === "previous" || action === "next") {
    const target = chapters[offset + (action === "next" ? 1 : -1)];
    if (target) void switchChapter(target.id);
  } else if (action.startsWith("chapter-")) {
    void switchChapter(action.slice("chapter-".length));
  } else {
    active?.command?.(action === "play" ? "play-toggle" : action);
  }
}

function showPanel(panel) {
  $("workbench").hidden = false;
  $("control-bar").hidden = $("scene-legend").hidden = true;
  $("wiring-guide").hidden = true;
  $("preview-play").disabled = true;
  $("replay-inspector").hidden = true;
  $("chapter-panel").hidden = false;
  $("scene").hidden = !scene;
  $("projection").hidden = true;
  $("scene-caption").textContent = panel.image ? "Selected microscopy frame" : "Evidence and sources";
  $("active-condition").textContent = panel.title;
  $("clock").textContent = "";
  $("title").textContent = panel.title;
  $("description").textContent = panel.description;
  $("panel-title").textContent = panel.title;
  $("panel-copy").replaceChildren(...panel.text.map((line) => {
    const paragraph = document.createElement("p");
    paragraph.textContent = line;
    return paragraph;
  }));
  $("panel-links").replaceChildren();
  for (const [label, href] of panel.links) link($("panel-links"), label + " ↗", href);
  $("source").textContent = panel.source;
  $("source").hidden = false;
  const draw = () => {
    const frame = {
      modeId: currentChapter, cells: [], title: panel.title, displayLines: panel.text,
      image: panel.image, hasVoltage: false, playable: false, compareEnabled: false,
      navigation: navigation(), contentOnly: true, guided: true,
    };
    scene?.draw(frame);
    presenter?.publish({ chapter: currentChapter, title: panel.title, chapters, condition: null, conditions: [],
      index: 0, maxIndex: 0, time: "", playing: false, slice: 1, selectedId: null, cellReading: "", hasModel: false });
  };
  return { draw };
}

async function switchChapter(id, { historyMode = "push", preset = defaultWiring } = {}) {
  if (!chapters.some((chapter) => chapter.id === id)) return false;
  const wiring = id === "topology" ? preset : null;
  if (id === currentChapter && wiring === currentWiring && !pendingChapter) {
    chapterMenu = viewMenu = false;
    active.draw();
    return true;
  }
  if (pendingChapter) return false;
  const changingPulse = ["side", "pole"].includes(currentWiring) && ["side", "pole"].includes(wiring);
  const carry = changingPulse ? active?.playback?.() : null;
  pendingChapter = id;
  active?.command?.("pause");
  $("load-status").textContent = "Loading " + chapters.find((chapter) => chapter.id === id).label + "…";
  $("load-status").hidden = false;
  try {
    const key = wiring ? id + ":" + wiring : id;
    let entry = loaded.get(key);
    if (!entry) {
      entry = await loadChapter(id, preset);
      loaded.set(key, entry);
    }
    const previous = currentChapter;
    active?.command?.("pause");
    currentChapter = id;
    currentWiring = wiring;
    chapterMenu = viewMenu = false;
    delete root.dataset.growthMotion;
    delete root.dataset.growthVoltage;
    delete root.dataset.liveGrowthTick;
    delete root.dataset.liveGrowthEdges;
    $("growth-controls").hidden = id !== "growth" && id !== "growth-ionic";
    $("growth-basis").hidden = conference || id !== "growth";
    $("growth-metadata").hidden = id !== "growth";
    $("open-ion-growth").hidden = conference || id !== "growth";
    $("return-to-growth").hidden = id !== "growth-ionic";
    const order = chapterDefs.findIndex((chapter) => chapter.id === id);
    const guide = chapterDefs[order];
    $("chapter-group").textContent = guide.group + " · " + (order + 1) + " of " + chapterDefs.length;
    $("chapter-prompt").textContent = guide.prompt;
    $("chapter-evidence").textContent = guide.evidence;
    $("tour-back").disabled = order === 0;
    $("tour-next").disabled = order === chapterDefs.length - 1;
    $("tour-next").textContent = chapterDefs[order + 1] ? "Next · " + chapterDefs[order + 1].label : "End of walkthrough";
    root.dataset.replayMode = ["physicelldfba", "evo-nano"].includes(id) ? "publication" : id;
    root.dataset.chapter = id;
    if (wiring) root.dataset.wiringPreset = wiring;
    else delete root.dataset.wiringPreset;
    $("chapter-select").value = id;
    for (const anchor of document.querySelectorAll("[data-mode]")) {
      if (anchor.dataset.mode === id) anchor.setAttribute("aria-current", "page");
      else anchor.removeAttribute("aria-current");
    }
    $("scene-caption").textContent = id === "stimulus" ? "Mint outlines mark the pulse targets before playback."
      : id === "division" ? "Lavender marks the daughter after division."
        : id === "growth-ionic" ? "Pink marks the fixed reference cell." : "";
    $("view-angle").textContent = "";
    active?.dispose?.();
    active = entry.panel ? showPanel(entry.panel) : useReplay(entry.data, id, carry);
    if (historyMode === "push" && previous) {
      const url = new URL(location.href);
      url.searchParams.delete("mode");
      url.searchParams.delete("model");
      url.searchParams.delete("case");
      url.searchParams.delete("wiring");
      url.searchParams.set("chapter", id);
      if (wiring) url.searchParams.set("wiring", wiring);
      history.pushState(null, "", url);
    }
    if (local) {
      const browserView = new URL(location.href);
      browserView.searchParams.delete("preview");
      browserView.searchParams.delete("mode");
      browserView.searchParams.delete("model");
      browserView.searchParams.set("chapter", id);
      if (wiring) browserView.searchParams.set("wiring", wiring);
      else browserView.searchParams.delete("wiring");
      $("standard-view").href = browserView.href;
      browserView.searchParams.set("preview", "1");
      $("preview-entry").href = browserView.href;
    }
    active.draw();
    if (carry?.playing) active.command("play");
    $("load-status").hidden = true;
    return true;
  } catch (error) {
    $("chapter-select").value = currentChapter ?? id;
    if (currentWiring) $("wiring-preset").value = currentWiring;
    $("load-status").textContent = error.message;
    return false;
  } finally {
    pendingChapter = null;
  }
}

const projection = $("projection");
try {
  scene = createScene($("scene"), {
    preview,
    onSlice: (depth) => active?.command?.("slice", depth),
    onAction: worldAction,
    onFrame: () => active?.advanceGrowth?.(performance.now()),
    onSession(activeSession) {
      inHeadset = activeSession;
      active?.clock?.();
      active?.draw();
    },
  });
} catch {
  $("scene").hidden = true;
}
const enter = $("enter");
const status = $("headset-status");
Promise.resolve(scene?.available()).then((available) => {
  enter.disabled = !available;
  status.textContent = available ? "Hold the trigger to drag a slider · View has angle and slice controls" : "Open in Quest Browser to enter VR.";
}).catch(() => { status.textContent = "Headset support is unavailable here."; });
enter.onclick = async () => {
  if (!active) return;
  enter.disabled = true;
  try {
    status.textContent = await scene.enter() ? "VR session started." : "The headset session could not start.";
  } finally {
    enter.disabled = false;
  }
};

const groups = new Map();
for (const { id, label, group } of chapterDefs) {
  if (!groups.has(group)) {
    const options = document.createElement("optgroup");
    options.label = group;
    groups.set(group, options);
    $("chapter-select").append(options);
  }
  groups.get(group).append(new Option(label, id));
}
$("preview-toolbar").hidden = !preview;
$("preview-entry").hidden = !local || preview;
$("conference-notes").hidden = !conference;
$("preview-play").onclick = () => worldAction("play");
if (preview) {
  $("scene").tabIndex = 0;
  $("scene").setAttribute("aria-label", "VR layout preview with slice, rotation and tilt controls");
  $("scene").addEventListener("keydown", (event) => {
    const actions = {ArrowUp: "slice-up", ArrowDown: "slice-down", ArrowLeft: "stick-left", ArrowRight: "stick-right", " ": "play"};
    if (!Object.hasOwn(actions, event.key)) return;
    event.preventDefault();
    worldAction(actions[event.key]);
  });
}
$("chapter-guide").hidden = !tour;
$("tour-back").onclick = () => worldAction("previous");
$("tour-next").onclick = () => worldAction("next");
for (const button of document.querySelectorAll("[data-view-action]")) {
  button.onclick = () => worldAction(button.dataset.viewAction);
}
$("tour-controls").hidden = !tour;
$("chapter-select").onchange = () => void switchChapter($("chapter-select").value);
$("wiring-preset").onchange = () => void switchChapter("topology", { preset: $("wiring-preset").value });
for (const anchor of document.querySelectorAll("[data-mode]")) {
  if (conference) {
    anchor.hidden = !chapterDefs.some(({ id }) => id === anchor.dataset.mode);
    const destination = new URL(location.href);
    destination.search = preview ? "?conference=1&preview=1" : "?conference=1";
    destination.searchParams.set("chapter", anchor.dataset.mode);
    anchor.href = destination.href;
  }
  if (tour) anchor.addEventListener("click", (event) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void switchChapter(anchor.dataset.mode);
  });
}
addEventListener("popstate", () => {
  const next = new URLSearchParams(location.search);
  void switchChapter(startChapter(next), { historyMode: "none", preset: wiringPreset(next) });
});

if (!preview) presenter = connectPresenter({
  role: "host",
  onCommand(action, value) {
    if (action === "chapter") return switchChapter(value);
    return active?.command?.(action, value) ?? false;
  },
  onStatus({ phase, name, message }) {
    const output = $("presenter-status");
    const labels = {
      enrolling: "Connecting this headset", connecting: "Opening presenter link", waiting: "Waiting for phone",
      connected: "Phone connected", reconnecting: "Reconnecting presenter", error: "Presenter unavailable",
    };
    const label = message ?? labels[phase];
    output.hidden = !label;
    output.textContent = [name, label].filter(Boolean).join(" · ");
    $("presenter-forget").hidden = !name || phase === "closed";
  },
});
$("presenter-forget").onclick = () => presenter?.forget();
void switchChapter(startChapter(params), { historyMode: "none", preset: wiringPreset(params) });
