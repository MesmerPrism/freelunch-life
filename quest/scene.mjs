import {
  AmbientLight, BufferGeometry, CanvasTexture, CircleGeometry, Color, DirectionalLight,
  DynamicDrawUsage, Float32BufferAttribute, Group, IcosahedronGeometry, InstancedBufferAttribute, InstancedMesh, Line, LineBasicMaterial, LinearFilter,
  LineSegments, Matrix4, Mesh, MeshBasicMaterial, MeshPhongMaterial, PerspectiveCamera,
  Plane, PlaneGeometry, Quaternion, Raycaster, Scene, Sphere, SphereGeometry, SRGBColorSpace, TextureLoader,
  Vector2, Vector3, WebGLRenderer,
} from "../lab/fixed/renderer/vendor/three.module.min.js";
import { createViewSliders } from "./view-sliders.mjs";
import { WIRING_COLORS } from "./model.mjs";

const VOLTAGE_STOPS = ["#235495", "#f5f1e9", "#d7612d"];
const PALETTE = VOLTAGE_STOPS.map((value) => new Color(value));
const SELECTED = "#ff63ca";
const MORPHOLOGY = new Color("#95a9b5");
const CONTACT_COLOR = new Color("#b4e7fb");
const GAINED_CONTACT = new Color("#63efaf");
const LOST_CONTACT = new Color("#ffd459");
const RAY_LENGTH = 4;
const DRAG_THRESHOLD = 4;
const PANEL_WIDTH = 1024;
const PANEL_HEIGHT = 708;
const PANEL_BACKGROUND = "#13253a";
const XR_DISTANCE = 1.62;
const XR_STAGE_Y = -.08;
const RECENTER_COSINE = Math.cos(55 * Math.PI / 180);
const RECENTER_DWELL_MS = 360;
const RECENTER_SLIDE_MS = 460;
const XR_TRACE_PAINT_MS = 100;
const TOUR_PANEL = { height: 920, width: 1.38, x: .96, y: .035, z: .10 };

function colorFor(value, range, target) {
  const [low, high] = range;
  const normalized = high > low && Number.isFinite(value)
    ? Math.max(0, Math.min(1, (value - low) / (high - low))) : 0.5;
  const segment = normalized < 0.5 ? 0 : 1;
  return target.copy(PALETTE[segment]).lerp(PALETTE[segment + 1], normalized * 2 - segment);
}

function geometryBounds(cells) {
  const min = new Vector3(Infinity, Infinity, Infinity);
  const max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const [, x, y, z, radius] of cells) {
    min.x = Math.min(min.x, x - radius);
    min.y = Math.min(min.y, y - radius);
    min.z = Math.min(min.z, z - radius);
    max.x = Math.max(max.x, x + radius);
    max.y = Math.max(max.y, y + radius);
    max.z = Math.max(max.z, z + radius);
  }
  const span = max.clone().sub(min);
  const center = min.clone().add(max).multiplyScalar(0.5);
  const scale = 1.08 / Math.max(span.x, span.y, span.z, 1);
  let radius = 0, largestCell = 0;
  for (const [, x, y, z, r] of cells) {
    radius = Math.max(radius, (Math.hypot(x - center.x, y - center.y, z - center.z) + r) * scale);
    largestCell = Math.max(largestCell, r * scale);
  }
  return { center, scale, radius, largestCell, zMin: (min.z - center.z) * scale, zMax: (max.z - center.z) * scale };
}

function makeCompactSphere() {
  // Weld the 80 faces and share radial normals for smooth lighting.
  const source = new IcosahedronGeometry(1, 1);
  const positions = [], indices = [], vertices = new Map();
  const coordinates = source.attributes.position;
  for (let i = 0; i < coordinates.count; i++) {
    const point = [coordinates.getX(i), coordinates.getY(i), coordinates.getZ(i)];
    const key = point.map((value) => Math.round(value * 1e6)).join(",");
    if (!vertices.has(key)) {
      vertices.set(key, positions.length / 3);
      positions.push(...point);
    }
    indices.push(vertices.get(key));
  }
  source.dispose();
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}

function drawPanelText(context, value, top, size, weight, color, maxLines = 1) {
  context.font = `${weight} ${size}px system-ui, sans-serif`;
  context.fillStyle = color;
  const words = String(value ?? "").trim().split(/\s+/);
  const lines = [];
  let line = "";
  const available = PANEL_WIDTH - 100;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && context.measureText(next).width > available) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  for (let i = 0; i < Math.min(maxLines, lines.length); i++) {
    let text = lines[i];
    const overflow = i === maxLines - 1 && lines.length > maxLines;
    if (overflow || context.measureText(text).width > available) {
      while (text.length && context.measureText(`${text}…`).width > available) text = text.slice(0, -1);
      text += "…";
    }
    context.fillText(text, 50, top + i * (size + 7));
  }
}

function drawTrace(context, frame) {
  const { traceSeries: series, traceTime: time, traceCondition: condition, traceDiscrete: discrete } = frame;
  const values = series.flatMap((rows) => rows.map(([, value]) => value));
  const times = series.flatMap((rows) => rows.map(([time]) => time));
  if (!values.length) return;
  const [min, max] = frame.wiring ? [0, 2.2] : frame.traceRange ?? [Math.min(...values), Math.max(...values)];
  const [first, last] = frame.traceTimeRange ?? [Math.min(...times), Math.max(...times)];
  const span = Math.max(max - min, .25);
  const tall = frame.guided || frame.wiring;
  const top = tall ? 260 : 305;
  const bottom = tall ? 554 : 391;
  const x = (time) => 158 + 812 * (time - first) / (last - first || 1);
  const y = (value) => bottom - (bottom - top - 1) * (value - min) / span;
  const colors = WIRING_COLORS.map(({ accent }) => accent);
  context.fillStyle = "#182f47";
  context.fillRect(158, top, 812, bottom - top + 2);
  if (frame.wiring) {
    context.strokeStyle = "#37526b";
    context.lineWidth = 1;
    for (const fraction of [0, .5, 1]) {
      const guide = y(min + fraction * span);
      context.beginPath();
      context.moveTo(158, guide);
      context.lineTo(970, guide);
      context.stroke();
    }
  }
  context.font = `500 ${tall ? 25 : 22}px system-ui, sans-serif`;
  context.fillStyle = "#d1e5f2";
  context.fillText((min + span).toFixed(1), 50, top + 17);
  context.fillText(min.toFixed(1), 50, bottom);
  context.fillText(frame.wiring ? "ΔmV" : "mV", 50, (top + bottom) / 2 + 9);
  series.forEach((rows, i) => {
    for (const contextTrace of [true, false]) {
      const points = rows.filter(([, , earlier]) => Boolean(earlier) === contextTrace);
      if (!points.length) continue;
      context.beginPath();
      points.forEach(([time, value], point) => {
        if (point) context.lineTo(x(time), y(value));
        else context.moveTo(x(time), y(value));
      });
      context.lineWidth = frame.wiring ? 5 : i === condition ? 6 : 3;
      context.strokeStyle = colors[i];
      context.globalAlpha = contextTrace ? .43 : 1;
      context.setLineDash(i === 1 ? [11, 6] : []);
      context.stroke();
      context.globalAlpha = 1;
      if (discrete && !contextTrace) {
        context.fillStyle = context.strokeStyle;
        for (const [time, value] of points) {
          context.beginPath();
          context.arc(x(time), y(value), 5, 0, Math.PI * 2);
          context.fill();
        }
      }
    }
  });
  context.setLineDash([5, 5]);
  context.beginPath();
  context.lineWidth = 2;
  context.strokeStyle = "#ffffff";
  context.moveTo(x(time), top);
  context.lineTo(x(time), bottom + 2);
  context.stroke();
  context.setLineDash([]);

  const tick = (value) => Number(value.toFixed(2)).toString();
  context.fillStyle = "#d1e5f2";
  context.fillText(tick(first), 158, bottom + 23);
  const end = tick(last) + " " + (frame.traceUnits ?? "ms");
  context.fillText(end, 970 - context.measureText(end).width, bottom + 23);
  const note = frame.traceParent ? "Faint = parent" : discrete ? "Dots = saved stages" : "Time";
  context.fillText(note, 564 - context.measureText(note).width / 2, bottom + 23);

  (frame.traceLabels ?? []).forEach((label, index) => {
    const left = index === 0 ? 50 : 386;
    context.beginPath();
    context.lineWidth = 4;
    context.strokeStyle = colors[index];
    context.setLineDash(index === 1 ? [10, 5] : []);
    context.moveTo(left, bottom + 44);
    context.lineTo(left + 40, bottom + 44);
    context.stroke();
    context.fillText(label, left + 52, bottom + 52, 264);
  });
  context.beginPath();
  context.lineWidth = 2;
  context.strokeStyle = "#ffffff";
  context.setLineDash([4, 3]);
  context.moveTo(767, bottom + 34);
  context.lineTo(767, bottom + 55);
  context.stroke();
  context.setLineDash([]);
  context.fillText("Current time", 780, bottom + 52);
}

function drawVoltageRamp(context, left, top, width) {
  const gradient = context.createLinearGradient(left, 0, left + width, 0);
  VOLTAGE_STOPS.forEach((color, index) => gradient.addColorStop(index / 2, color));
  context.fillStyle = gradient;
  context.fillRect(left, top, width, 15);
}

function drawWiringLegend(context, [low, high], linksVisible, unlinked, paired, fullComparison) {
  drawVoltageRamp(context, 360, 837, 185);
  context.font = "500 25px system-ui, sans-serif";
  context.fillStyle = "#d1e5f2";
  context.fillText("Cell fill · voltage", 50, 852);
  context.fillText(String(low), 346 - context.measureText(String(low)).width, 852);
  context.fillText("≥ " + high + " mV", 556, 852);
  context.fillStyle = "#83eed1";
  context.fillText("Mint rim · starting pulse", 675, 852);
  context.fillStyle = "#d8bbff";
  context.fillText("Lavender rim · core cells", 675, 889);
  if (linksVisible) {
    context.fillStyle = WIRING_COLORS[0].accent;
    context.fillText("Cyan · cross-depth", 50, 889);
    if (paired) {
      context.fillStyle = "#b2c3cf";
      context.fillText(fullComparison ? "Muted · kept in layers" : "Muted · shared", 286, 889);
    }
    if (unlinked) {
      context.fillStyle = "#f6efe3";
      context.fillText("Pale · zero links", 479, 889);
    }
  }
}

function createWiringBadge(index) {
  const surface = document.createElement("canvas");
  surface.width = 560;
  surface.height = 144;
  const context = surface.getContext("2d");
  const texture = new CanvasTexture(surface);
  texture.colorSpace = SRGBColorSpace;
  const mesh = new Mesh(new PlaneGeometry(.68, .68 * surface.height / surface.width),
    new MeshBasicMaterial({ map: texture, depthWrite: false, toneMapped: false }));
  mesh.name = "Wiring case label";
  let previous;
  return {
    mesh,
    update({ label, count, peak, unlinked, total, showTotal }) {
      const isolated = unlinked?.size ?? 0;
      const signature = [label, count, peak, isolated, total, showTotal].join("|");
      if (previous === signature) return;
      previous = signature;
      const color = WIRING_COLORS[index].accent;
      context.fillStyle = "#14283d";
      context.fillRect(0, 0, surface.width, surface.height);
      context.fillStyle = color;
      context.fillRect(0, 0, 8, surface.height);
      context.font = "700 42px system-ui, sans-serif";
      context.fillText(label, 29, 52);
      context.font = "500 30px system-ui, sans-serif";
      context.fillText(showTotal
        ? total.toLocaleString("en-US") + " links · " + count.toLocaleString("en-US") + " cross-depth"
        : total === 3680 ? "3,680 distance-based links"
          : count + " cross-depth" + (isolated ? "  ·  " + isolated + " unlinked" : " links"), 29, 93);
      context.fillText(peak, 29, 127);
      texture.needsUpdate = true;
    },
  };
}

function createPanel() {
  const surface = document.createElement("canvas");
  surface.width = PANEL_WIDTH;
  surface.height = PANEL_HEIGHT;
  const context = surface.getContext("2d");
  function panelTexture() {
    const texture = new CanvasTexture(surface);
    texture.colorSpace = SRGBColorSpace;
    // The live chart changes many times within a run.
    texture.generateMipmaps = false;
    texture.minFilter = LinearFilter;
    return texture;
  }
  const mesh = new Mesh(new PlaneGeometry(1.13, 1.13 * PANEL_HEIGHT / PANEL_WIDTH),
    new MeshBasicMaterial({ map: panelTexture() }));
  let buttons = [];
  let previous = [];
  let frame;
  let highlighted = null;

  function button(action, label, left, top, width, height, enabled = true, size = 39) {
    buttons.push({ action, left, top, width, height, enabled });
    const lit = enabled && action === highlighted;
    context.fillStyle = !enabled ? "#1b3045" : lit ? "#c5eafb" : "#27455f";
    context.fillRect(left, top, width, height);
    context.strokeStyle = !enabled ? "#375069" : lit ? "#ffffff" : "#668ca8";
    context.lineWidth = 3;
    context.strokeRect(left, top, width, height);
    context.font = `650 ${size}px system-ui, sans-serif`;
    context.fillStyle = !enabled ? "#9db1bf" : lit ? "#14273b" : "#ffffff";
    context.textBaseline = "middle";
    const textWidth = context.measureText(label).width;
    context.fillText(label, left + Math.max(12, (width - textWidth) / 2), top + height / 2 + 2, width - 24);
    context.textBaseline = "alphabetic";
  }

  function paint() {
    if (!frame || !context) return;
    const nav = frame.navigation;
    const tall = surface.height === TOUR_PANEL.height;
    context.fillStyle = PANEL_BACKGROUND;
    context.fillRect(0, 0, PANEL_WIDTH, surface.height);
    context.strokeStyle = "#6b89a5";
    context.lineWidth = 6;
    context.strokeRect(4, 4, PANEL_WIDTH - 8, surface.height - 8);
    buttons = [];

    if (frame.viewOpen) {
      drawPanelText(context, "View and slice", 78, 55, 700, "#ffffff");
      drawPanelText(context, "Slice " + Math.round(frame.slice * 100) + "%  ·  100% shows the whole model",
        140, 32, 500, "#d1e5f2");
      button("view-slice-in", "Slice deeper", 50, 179, 450, 82, frame.slice > 0);
      button("view-slice-out", "Slice outward", 524, 179, 450, 82, frame.slice < 1);
      button("rotate-left", "Rotate left", 50, 282, 450, 82);
      button("rotate-right", "Rotate right", 524, 282, 450, 82);
      button("tilt-up", "Tilt up", 50, 385, 450, 82);
      button("tilt-down", "Tilt down", 524, 385, 450, 82);
      button("slice-max", "Show whole model", 50, 488, 450, 82, frame.slice < 1, 34);
      button("orient-reset", "Reset angle", 524, 488, 450, 82, true, 34);
      if (frame.wiring) {
        drawPanelText(context, "Compare nearby cells under different wiring assumptions.", 720, 30, 500, "#d1e5f2");
        drawPanelText(context, "Candidate contacts use a distance cutoff.", 767, 28, 500, "#d1e5f2");
        drawPanelText(context, "Submitted results show the original equal-total-links comparison.", 810, 28, 500, "#d1e5f2", 2);
        button("wiring-full", "All 3D vs layers", 50, 596, 290, 68, frame.wiringPreset !== "full", 28);
        button("wiring-submitted", "Submitted results", 366, 596, 290, 68, frame.wiringPreset !== "submitted", 28);
        button("view", "Back", 684, 596, 290, 68, true, 32);
      } else button("view", "Back to replay", 50, 596, 924, 68, true, 34);
    } else if (nav?.open) {
      drawPanelText(context, "Walkthrough", 70, 50, 700, "#ffffff");
      let y = 116;
      const groups = new Map();
      nav.chapters.forEach((chapter, index) => {
        if (!groups.has(chapter.group)) groups.set(chapter.group, []);
        groups.get(chapter.group).push({ ...chapter, index });
      });
      for (const [group, entries] of groups) {
        drawPanelText(context, group, y, 26, 650, "#a9e3fa");
        y += 14;
        entries.forEach(({ id, label, index }, offset) => {
          const name = index === nav.index ? "●  " + label : label;
          button("chapter-" + id, name, 48 + (offset % 2) * 472, y + Math.floor(offset / 2) * 62,
            456, 54, true, 30);
        });
        y += Math.ceil(entries.length / 2) * 62 + 20;
      }
      button("chapters", "Back to replay", 50, surface.height - 86, 924, 56, true, 32);
    } else {
      if (frame.wiring) {
        drawPanelText(context, "Mean core voltage rise", 70, 46, 700, "#ffffff");
        const subtitle = frame.wiringPreset === "full" ? "Same pulse · remove cross-depth links"
          : frame.wiringPreset === "contacts" ? "All candidate contacts · side pulse"
          : frame.wiringPreset === "submitted" ? "Submitted comparison · equal total links"
          : (frame.wiringPreset === "pole" ? "Pole pulse" : "Side pulse") + " · same link count per cell";
        drawPanelText(context, subtitle, 114, 32, 600, "#d1e5f2");
        drawPanelText(context, "Simulated voltage averaged across 14 core cells", 155, 28, 500, "#b8cddd");
        drawPanelText(context, frame.timeLabel, 205, 36, 680, "#a9e3fa");
        drawPanelText(context, frame.readingLabel, 240, 27, 570, "#d1e5f2");
        if (frame.traceSeries) drawTrace(context, frame);
      } else if (frame.guided) {
        drawPanelText(context, frame.title, 70, 46, 700, "#ffffff");
        if (frame.subtitle) drawPanelText(context, frame.subtitle, 114, 28, 500, "#d1e5f2", 2);
      } else {
        drawPanelText(context, frame.title, 75, 48, 700, "#ffffff");
        if (frame.subtitle) drawPanelText(context, frame.subtitle, 111, 26, 500, "#d1e5f2", 2);
      }
      if (frame.contentOnly) {
        frame.displayLines.forEach((line, i) => drawPanelText(context, line, 207 + i * 83, 31, 500, "#e1ecf5", 2));
      } else if (frame.guided && !frame.wiring) {
        if (frame.evidence) drawPanelText(context, frame.evidence, 178, 24, 500, "#b8cddd");
        drawPanelText(context, frame.timeLabel, 215, 34, 680, "#a9e3fa");
        drawPanelText(context, [frame.conditionLabel, frame.readingLabel].filter(Boolean).join(" · "), 245, 25, 570, "#d1e5f2");
        if (frame.traceSeries) drawTrace(context, frame);
        else if (!frame.hasVoltage) drawPanelText(context, "Color shows simulated morphology.", 342, 34, 550, "#d1e5f2");
      } else if (!frame.wiring) {
        const detail = frame.evidence;
        if (detail) drawPanelText(context, detail, 165, 22, 650, "#d1e5f2");
        drawPanelText(context, frame.timeLabel, 210, 45, 680, "#a9e3fa");
        drawPanelText(context, frame.conditionLabel, 252, 37, 550, "#f5f1e9");
        drawPanelText(context, frame.readingLabel, 292, 32, 620, "#ff8ada");
        if (frame.traceSeries) drawTrace(context, frame);
      }
      if (nav) {
        const navTop = tall ? 634 : 453;
        const navHeight = tall ? 73 : 78;
        button("previous", "Back", 50, navTop, 230, navHeight, nav.index > 0, 35);
        button("chapters", "Chapters  " + (nav.index + 1) + "/" + nav.chapters.length, 304, navTop, 416, navHeight, true, 36);
        button("next", "Next", 744, navTop, 230, navHeight, nav.index < nav.chapters.length - 1, 35);
      }
      if (!frame.contentOnly) {
        const comparison = frame.compareEnabled ?? frame.hasVoltage !== false;
        if (frame.viewOpen !== undefined) {
          const actionTop = tall ? 729 : 548;
          const actionHeight = tall ? 78 : 91;
          if (frame.hideComparison) {
            button("play", frame.playLabel || "Play", 50, actionTop, 292, actionHeight, frame.playable !== false, 35);
            button("reset", "Reset", 366, actionTop, 292, actionHeight, true, 35);
            button("view", "View", 682, actionTop, 292, actionHeight, true, 35);
          } else {
            button("play", frame.playLabel || "Play", 50, actionTop, 218, actionHeight, frame.playable !== false, 35);
            if (frame.wiring) button("wiring-links", frame.showWiringLinks ? "Hide links" : "Show links", 285, actionTop, 218, actionHeight, true, 35);
            else button("compare", frame.compareLabel ?? "Compare", 285, actionTop, 218, actionHeight, comparison, 35);
            if (frame.wiringPreset && frame.wiringPreset !== "full") button("wiring-pulse", frame.wiringPreset === "side" ? "Try pole pulse"
              : frame.wiringPreset === "pole" ? "Try side pulse" : frame.wiringActionLabel ?? "Compare wiring",
              520, actionTop, 218, actionHeight, true, 29);
            else button("reset", "Reset", 520, actionTop, 218, actionHeight, true, 35);
            button("view", "View", 755, actionTop, 219, actionHeight, true, 35);
          }
          if (frame.guided && frame.growthToggle) {
            button("growth-basis", "Switch to " + frame.growthToggle, 50, 830, 420, 58, true, 28);
            drawVoltageRamp(context, 500, 837, 143);
            context.font = "500 24px system-ui, sans-serif";
            context.fillStyle = "#d1e3ed";
            context.fillText(frame.voltageRange.join(" to ") + " mV", 662, 853);
            context.fillText(frame.linkLegend, 500, 885);
          } else if (frame.growthToggle) {
            button("growth-basis", "Switch to " + frame.growthToggle, 50, 647, 450, 49, true, 28);
            context.font = "500 22px system-ui, sans-serif";
            context.fillStyle = "#d1e3ed";
            context.fillText("Fill = voltage · Pink = selected", 532, 663);
            context.fillText(frame.growthToggle === "Saved" ? "Blue links · Mint new links" : "Blue lines · Selected cell’s links", 532, 688);
          } else if (frame.wiring) {
            drawWiringLegend(context, frame.voltageRange, frame.showWiringLinks,
              frame.wiring.some(({ unlinked }) => unlinked?.size), frame.wiring.length === 2, frame.wiringPreset === "full");
          } else if (frame.guided) {
            if (frame.hasVoltage) {
              const [low, high] = frame.voltageRange;
              drawVoltageRamp(context, 50, 837, 170);
              context.font = "500 25px system-ui, sans-serif";
              context.fillStyle = "#d1e3ed";
              context.fillText("Cell voltage · " + low + " to " + high + " mV", 236, 852);
              if (frame.linkLegend) drawPanelText(context, frame.linkLegend, 886, 24, 500, "#d1e3ed");
            } else drawPanelText(context, "Slice, rotate or tilt to inspect the shape", 861, 25, 500, "#d1e3ed");
          } else {
            if (frame.hasVoltage) drawPanelText(context, "Fill: blue (lower mV) to orange (higher mV) · Pink: selected cell", 666, 23, 500, "#d1e3ed");
            drawPanelText(context, frame.hasVoltage ? frame.linkLegend : "Drag Slice, Rotate or Tilt around the model", 693, 23, 500, "#d1e3ed");
          }
        } else {
          button("play", frame.playLabel || "Play", 50, 548, 285, 106, frame.playable !== false);
          button("compare", "Compare", 370, 548, 285, 106, comparison);
          button("reset", "Reset", 690, 548, 284, 106);
        }
      }
    }
    mesh.material.map.needsUpdate = true;
  }

  return {
    mesh,
    setTourLayout(active) {
      const height = active ? TOUR_PANEL.height : PANEL_HEIGHT;
      if (surface.height === height) return;
      const width = active ? TOUR_PANEL.width : 1.13;
      surface.height = height;
      mesh.geometry.dispose();
      mesh.geometry = new PlaneGeometry(width, width * height / PANEL_WIDTH);
      mesh.material.map.dispose();
      mesh.material.map = panelTexture();
      previous = [];
    },
    update(next) {
      frame = next;
      const nav = frame.navigation;
      const labels = frame.viewOpen ? ["view", frame.slice, frame.wiringPreset]
        : nav?.open ? ["chapters", nav.index]
          : [frame.title, frame.subtitle, frame.timeLabel, frame.conditionLabel, frame.readingLabel, frame.playLabel,
            frame.hasVoltage, frame.playable, frame.compareEnabled, frame.compareLabel, frame.displayLines, frame.traceSeries,
            frame.traceTime, frame.traceCondition, frame.traceUnits, frame.traceParent, frame.traceLabels,
            frame.wiringPreset, frame.wiringActionLabel, frame.showWiringLinks, frame.evidence, frame.linkLegend,
            frame.growthToggle, frame.hideComparison, nav?.index];
      if (previous.length === labels.length && previous.every((text, i) => text === labels[i])) return;
      previous = labels;
      paint();
    },
    updateTrace(next) {
      if (!frame || !next.traceTimeRange || frame.modeId !== next.modeId || !next.traceSeries ||
          (frame.traceSeries === next.traceSeries && frame.traceTime === next.traceTime)) return;
      frame = { ...frame, traceSeries: next.traceSeries, traceTime: next.traceTime };
      if (frame.viewOpen || frame.navigation?.open) return;
      context.fillStyle = PANEL_BACKGROUND;
      context.fillRect(40, 253, 950, 364);
      drawTrace(context, frame);
      mesh.material.map.needsUpdate = true;
    },
    highlight(action) {
      if (action === highlighted) return;
      highlighted = action;
      paint();
    },
    buttonAt(uv) {
      if (!uv) return null;
      const x = uv.x * PANEL_WIDTH;
      const y = (1 - uv.y) * surface.height;
      return buttons.find(({ left, top, width, height, enabled }) =>
        enabled && x >= left && x <= left + width && y >= top && y <= top + height)?.action ?? null;
    },
  };
}

export function createScene(canvas, {
  onPick = () => {}, onAction = () => {}, onSlice = () => {}, onSession = () => {}, onFrame = () => {},
  preview = false,
  canMove = () => false, onMove = () => {}, onCancel = () => {},
} = {}) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 1.7));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.localClippingEnabled = true;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType("local");
  const scene = new Scene();
  scene.background = new Color("#0e1e30");
  scene.add(new AmbientLight(0xffffff, 1.28));
  const key = new DirectionalLight(0xffffff, 1.47);
  key.position.set(-1.9, 1.75, 2.4);
  const fill = new DirectionalLight(0xffffff, .44);
  fill.position.set(1.4, .15, 1.8);
  const camera = new PerspectiveCamera(49, 1, 0.025, 20);
  const stage = new Group();
  stage.name = "VR exhibit";
  stage.add(key, key.target, fill, fill.target);
  const volume = new Group();
  const secondVolume = new Group();
  volume.rotation.order = "YXZ";
  secondVolume.rotation.order = "YXZ";
  secondVolume.visible = false;
  const wiringBadges = WIRING_COLORS.map((_, index) => createWiringBadge(index));
  for (const { mesh } of wiringBadges) mesh.visible = false;
  stage.add(volume, secondVolume, ...wiringBadges.map(({ mesh }) => mesh));
  scene.add(stage);
  const panel = createPanel();
  panel.mesh.visible = false;
  panel.mesh.position.set(0.58, 0.02, 0.08);
  stage.add(panel.mesh);
  const sliders = createViewSliders();
  stage.add(sliders.group);

  const media = new Mesh(new PlaneGeometry(1.03, 1.03), new MeshBasicMaterial());
  media.visible = false;
  stage.add(media);
  let mediaSource;
  let mediaVersion = 0;
  function showMedia(source) {
    if (source === mediaSource) return;
    mediaSource = source;
    const version = ++mediaVersion;
    media.visible = false;
    media.material.map?.dispose();
    media.material.map = null;
    if (!source) return;
    new TextureLoader().load(source, (texture) => {
      if (version !== mediaVersion) {
        texture.dispose();
        return;
      }
      texture.colorSpace = SRGBColorSpace;
      media.material.map = texture;
      media.material.needsUpdate = true;
      const aspect = texture.image.width / texture.image.height;
      media.scale.set(Math.min(1, aspect), Math.min(1, 1 / aspect), 1);
      media.visible = true;
      desktopRender();
    });
  }

  const localClip = new Plane(new Vector3(0, 0, -1), 0);
  const worldClip = new Plane();
  const secondClip = new Plane();
  // The mark uses the same opaque surface and depth buffer as the cell.
  function cellMaterial(section) {
    const surface = new MeshPhongMaterial({
      clippingPlanes: [], shininess: 28, specular: section ? 0x11151c : 0x26323e,
    });
    surface.customProgramCacheKey = () => section ? "cell-section-finish" : "cell-surface-finish";
    surface.onBeforeCompile = (shader) => {
      shader.uniforms.cellSelection = { value: new Color(SELECTED) };
      shader.uniforms.cellStimulus = { value: new Color("#5fe8b2") };
      shader.uniforms.cellDaughter = { value: new Color("#c2a1ff") };
      shader.uniforms.cellUnlinked = { value: new Color("#f6efe3") };
      const disk = section ? "varying vec2 vDisk;" : "";
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>
          attribute float cellMark; varying float vCellMark; ${disk}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          vCellMark = cellMark; ${section ? "vDisk = position.xy;" : ""}`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
          varying float vCellMark; ${disk}
          uniform vec3 cellSelection;
          uniform vec3 cellStimulus;
          uniform vec3 cellDaughter;
          uniform vec3 cellUnlinked;`)
        .replace("#include <opaque_fragment>", `
          // A restrained contour separates adjacent cells without a second outline mesh.
          float facing = abs(dot(normal, normalize(vViewPosition)));
          ${section ? "outgoingLight *= mix(0.78, 0.94, 1.0 - smoothstep(0.83, 1.0, length(vDisk)));"
            : "outgoingLight *= mix(0.72, 1.0, smoothstep(0.05, 0.68, facing));"}
          if (vCellMark > 0.5) {
            float rim = ${section ? "smoothstep(0.82, 0.96, length(vDisk))"
              : "1.0 - smoothstep(0.35, 0.66, facing)"};
            vec3 ink = vCellMark < 1.5 ? cellSelection : (vCellMark < 2.5 ? cellStimulus : (vCellMark < 3.5 ? cellDaughter : cellUnlinked));
            outgoingLight = mix(outgoingLight, ink, rim);
          }
          #include <opaque_fragment>`);
    };
    return surface;
  }
  const material = cellMaterial(false);
  const secondMaterial = cellMaterial(false);
  const sectionMaterial = cellMaterial(true);
  const diskGeometry = new CircleGeometry(1, 16);
  const sphere = new SphereGeometry(1, 14, 10);
  const denseSphere = new SphereGeometry(1, 8, 6);
  let compactGrowthSphere;
  const vertexTransform = new Matrix4();
  const cellScale = new Vector3();
  const withoutRotation = new Quaternion();
  const links = new LineSegments(new BufferGeometry(), new LineBasicMaterial({
    vertexColors: true, depthTest: true, depthWrite: false, clippingPlanes: [],
  }));
  links.renderOrder = 1;
  links.frustumCulled = false;
  volume.add(links);
  const wiringMeshes = [volume, secondVolume].map((group) => {
    const network = new LineSegments(new BufferGeometry(), new LineBasicMaterial({
      vertexColors: true, depthTest: true, depthWrite: false, clippingPlanes: [],
    }));
    network.renderOrder = 1;
    network.frustumCulled = false;
    network.visible = false;
    group.add(network);
    return network;
  });

  let mesh = null, secondMesh = null;
  let highlights, secondHighlights;
  let capacity = 0;
  let sections, secondSections, sectionMarks, secondSectionMarks, sectionCapacity = 0;
  const sectionIds = [];
  const cutCenter = new Vector3();
  let lastGeometry = null;
  let lastMode = null;
  let bounds = null;
  let frame = null;
  let clipped = false;
  const byId = new Map();
  const cellSlots = [];
  const geometryByMode = new Map();
  const tempColor = new Color();
  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const rayOrigin = new Vector3();
  const rayDirection = new Vector3();
  const forward = new Vector3();
  const headRotation = new Quaternion();
  let yaw = 0.21, pitch = 0.17, distance = 2.25;
  let drag = null;
  let session = null;
  let entering = false;
  let placed = false;
  let lookAwaySince, recenter;
  let lastXrTracePaint = -Infinity;
  let nextProbe = 0;
  let stickDirection = null;
  let nextStick = 0;

  const ordinarySphere = () => capacity > 4096 ? denseSphere : sphere;

  function isGrowthMode(mode) {
    return mode === "growth" || mode === "growth-ionic";
  }

  function updateCellDetail() {
    if (!mesh || !bounds) return;
    const growth = isGrowthMode(lastMode);
    let compact = growth && Boolean(session);
    if (growth && !session && mesh.count >= 1024) {
      const scale = volume.scale.x;
      const closest = Math.max(camera.near, (preview ? XR_DISTANCE : distance) - bounds.radius * scale);
      const pixels = (canvas.clientHeight || canvas.height) * bounds.largestCell * scale
        / (2 * closest * Math.tan(camera.fov * Math.PI / 360));
      compact = pixels <= 18;
    }
    const geometry = compact ? (compactGrowthSphere ??= makeCompactSphere()) : ordinarySphere();
    if (geometry.attributes.cellMark !== highlights) geometry.setAttribute("cellMark", highlights);
    mesh.geometry = geometry;
  }

  function desktopRender() {
    if (session) return;
    if (preview) {
      camera.position.set(0, 1.65, 0);
      camera.lookAt(0, 1.65, -1);
    } else {
      const horizontal = distance * Math.cos(pitch);
      camera.position.set(horizontal * Math.sin(yaw), distance * Math.sin(pitch), horizontal * Math.cos(yaw));
      camera.lookAt(0, 0, 0);
    }
    updateCellDetail();
    renderer.render(scene, camera);
  }

  function spatialView() {
    return preview || Boolean(session);
  }

  function refreshSliders() {
    const active = spatialView();
    sliders.group.visible = active && volume.visible;
    if (!sliders.group.visible) return;
    sliders.update({ slice: frame?.slice ?? 1, yaw: volume.rotation.y, pitch: volume.rotation.x });
    canvas.dataset.slice = frame?.slice ?? 1;
    canvas.dataset.yaw = volume.rotation.y;
    canvas.dataset.pitch = volume.rotation.x;
  }

  function configureStage() {
    const active = spatialView();
    const wiring = frame?.wiring?.length === 2;
    const candidate = frame?.wiring?.length === 1;
    const tall = frame?.guided || wiring || candidate;
    media.position.x = active ? -.60 : 0;
    volume.position.x = wiring ? (active ? -.99 : -.49) : media.position.x;
    secondVolume.position.x = active ? -.18 : .49;
    volume.position.y = secondVolume.position.y = !active ? 0 : wiring || candidate ? -.035 : tall ? .025 : 0;
    const scale = wiring ? (active ? .62 : .79) : active ? (candidate ? .70 : tall ? .86 : .84) : 1;
    volume.scale.setScalar(scale);
    secondVolume.scale.setScalar(scale);
    wiringBadges.forEach(({ mesh }, index) => {
      mesh.visible = index < (frame?.wiring?.length ?? 0);
      mesh.position.set(index === 0 ? volume.position.x : secondVolume.position.x,
        active ? (candidate ? .432 : .408) : .55, .08);
    });
    panel.setTourLayout(tall);
    const centered = frame?.guided && frame.contentOnly && !frame.image;
    panel.mesh.position.set(centered ? 0 : tall ? TOUR_PANEL.x : .58,
      tall ? TOUR_PANEL.y : .02, tall ? TOUR_PANEL.z : .08);
    panel.mesh.visible = active;
    sliders.setComparisonLayout(tall);
    refreshSliders();
    if (preview && !session) fitPreviewCamera();
  }

  function setSpatialOrientation(axis, value) {
    if (axis === "yaw") volume.rotation.y = Math.max(-Math.PI, Math.min(Math.PI, value));
    else volume.rotation.x = Math.max(-1.2, Math.min(1.2, value));
    updateClip();
    refreshSliders();
    desktopRender();
  }

  function orient(yawDelta, pitchDelta) {
    if (!volume.visible) return false;
    if (spatialView()) {
      if (!yawDelta && !pitchDelta) volume.rotation.set(0, 0, 0);
      else {
        const angle = volume.rotation.y + yawDelta;
        volume.rotation.y = (angle + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
        volume.rotation.x = Math.max(-1.2, Math.min(1.2, volume.rotation.x + pitchDelta));
      }
      updateClip();
      refreshSliders();
      desktopRender();
      return { yaw: volume.rotation.y, pitch: volume.rotation.x };
    }
    if (!yawDelta && !pitchDelta) defaultView(frame?.modeId);
    else {
      yaw += yawDelta;
      pitch = Math.max(-1.35, Math.min(1.35, pitch + pitchDelta));
    }
    desktopRender();
    return { yaw, pitch };
  }

  function defaultView(mode) {
    const wiring = mode === "topology";
    volume.rotation.set(wiring && (preview || session) ? -.08 : 0, wiring && (preview || session) ? .34 : 0, 0);
    yaw = wiring ? 0.34 : 0.21;
    pitch = wiring ? 0.08 : 0.17;
    distance = 2.25;
  }

  function fitPreviewCamera() {
    const horizontal = frame?.guided || frame?.wiring ? 1.12 : .97;
    camera.fov = 2 * Math.atan(Math.max(.52, horizontal / camera.aspect)) * 180 / Math.PI;
    canvas.dataset.previewFov = camera.fov;
    camera.updateProjectionMatrix();
  }

  function resize() {
    if (session) return;
    const width = Math.max(1, canvas.clientWidth || canvas.width);
    const height = Math.max(1, canvas.clientHeight || canvas.height);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    if (preview) fitPreviewCamera();
    else camera.updateProjectionMatrix();
    desktopRender();
  }

  function updateClip() {
    if (!bounds || !frame) return;
    const slice = Number.isFinite(frame.slice) ? Math.max(0, Math.min(frame.slice, 1)) : 1;
    clipped = slice < 1;
    localClip.constant = bounds.zMin + (bounds.zMax - bounds.zMin) * slice;
    volume.updateWorldMatrix(true, false);
    worldClip.copy(localClip).applyMatrix4(volume.matrixWorld);
    for (const surface of [material, links.material, wiringMeshes[0].material]) {
      if (Boolean(surface.clippingPlanes.length) !== clipped) surface.clippingPlanes = clipped ? [worldClip] : [];
    }
    if (frame.wiring?.length === 2) {
      secondVolume.rotation.copy(volume.rotation);
      secondVolume.updateWorldMatrix(true, false);
      secondClip.copy(localClip).applyMatrix4(secondVolume.matrixWorld);
      for (const surface of [secondMaterial, wiringMeshes[1].material]) {
        if (Boolean(surface.clippingPlanes.length) !== clipped) surface.clippingPlanes = clipped ? [secondClip] : [];
      }
    }
  }

  function loadGeometry(cells, mode, planar, domainCells, preload) {
    if (cells === lastGeometry && mode === lastMode) return;
    if (!geometryByMode.has(mode) && cells.length) geometryByMode.set(mode, geometryBounds(domainCells ?? cells));
    bounds = geometryByMode.get(mode) ?? null;
    const needed = Math.max(cells.length, preload ?? 1);
    if (needed > capacity || !mesh) {
      capacity = 2 ** Math.ceil(Math.log2(needed));
      if (mesh) {
        mesh.removeFromParent();
        mesh.dispose();
      }
      if (secondMesh) {
        secondMesh.removeFromParent();
        secondMesh.geometry.dispose();
        secondMesh.dispose();
        secondMesh = null;
      }
      const geometry = ordinarySphere();
      highlights = new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(DynamicDrawUsage);
      geometry.setAttribute("cellMark", highlights);
      mesh = new InstancedMesh(geometry, material, capacity);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      volume.add(mesh);
    }
    mesh.count = cells.length;
    byId.clear();
    if (bounds) for (const [index, [id, x, y, z, radius]] of cells.entries()) {
      const entry = cellSlots[index] ??= { position: new Vector3(), size: 0 };
      entry.position.set(x, y, z).sub(bounds.center).multiplyScalar(bounds.scale);
      // Wiring uses small node glyphs so the modeled links between centers are visible.
      entry.size = Math.max(0.001, radius * bounds.scale * (mode === "topology" ? .51 : 1));
      byId.set(id, entry);
      const size = entry.size;
      vertexTransform.compose(entry.position, withoutRotation, cellScale.set(size, size, planar ? size * .08 : size));
      mesh.setMatrixAt(index, vertexTransform);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (isGrowthMode(mode) && domainCells && bounds) {
      // The envelope includes every saved center and radius. Linear motion and
      // the smaller entry radii stay inside it throughout playback.
      mesh.boundingSphere ??= new Sphere();
      mesh.boundingSphere.center.set(0, 0, 0);
      mesh.boundingSphere.radius = bounds.radius + .001;
    } else {
      mesh.computeBoundingSphere();
    }
    lastGeometry = cells;
    lastMode = mode;
    if (session) updateCellDetail();
  }

  function drawSections(next) {
    if (!clipped) {
      if (sections) sections.visible = false;
      if (secondSections) secondSections.visible = false;
      return;
    }
    const cut = localClip.constant;
    const thickness = next.planar ? .08 : 1;
    if (!sections || sectionCapacity < capacity) {
      sections?.removeFromParent();
      sections?.dispose();
      secondSections?.removeFromParent();
      secondSections?.geometry.dispose();
      secondSections?.dispose();
      secondSections = null;
      sectionCapacity = capacity;
      sections = new InstancedMesh(diskGeometry, sectionMaterial, sectionCapacity);
      sections.instanceMatrix.setUsage(DynamicDrawUsage);
      sectionMarks = new InstancedBufferAttribute(new Float32Array(sectionCapacity), 1).setUsage(DynamicDrawUsage);
      diskGeometry.setAttribute("cellMark", sectionMarks);
      volume.add(sections);
    }
    const paired = next.wiring?.length === 2;
    if (paired && !secondSections) {
      const geometry = diskGeometry.clone();
      secondSectionMarks = new InstancedBufferAttribute(new Float32Array(sectionCapacity), 1).setUsage(DynamicDrawUsage);
      geometry.setAttribute("cellMark", secondSectionMarks);
      secondSections = new InstancedMesh(geometry, sectionMaterial, sectionCapacity);
      secondSections.instanceMatrix = sections.instanceMatrix;
      secondVolume.add(secondSections);
    }
    let count = 0;
    for (const [index, [id]] of next.cells.entries()) {
      const { position, size } = byId.get(id);
      const offset = (cut - position.z) / (size * thickness);
      if (Math.abs(offset) >= 1) continue;
      const radius = size * Math.sqrt(1 - offset * offset);
      cutCenter.set(position.x, position.y, cut - .00005);
      vertexTransform.compose(cutCenter, withoutRotation, cellScale.set(radius, radius, 1));
      sections.setMatrixAt(count, vertexTransform);
      mesh.getColorAt(index, tempColor);
      sections.setColorAt(count, tempColor);
      if (paired) {
        secondMesh.getColorAt(index, tempColor);
        secondSections.setColorAt(count, tempColor);
        secondSectionMarks.setX(count, secondHighlights.getX(index));
      }
      sectionMarks.setX(count, highlights.getX(index));
      sectionIds[count++] = id;
    }
    if (!sections) return;
    sections.count = count;
    sections.visible = count > 0;
    if (count) {
      for (const attribute of [sections.instanceMatrix, sections.instanceColor, sectionMarks]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * attribute.itemSize);
        attribute.needsUpdate = true;
      }
      sections.computeBoundingSphere();
    }
    if (paired) {
      secondSections.count = count;
      secondSections.visible = count > 0;
      secondSections.boundingSphere = sections.boundingSphere;
      if (count) {
        for (const attribute of [secondSections.instanceColor, secondSectionMarks]) {
          attribute.clearUpdateRanges();
          attribute.addUpdateRange(0, count * attribute.itemSize);
          attribute.needsUpdate = true;
        }
      }
    }
  }

  let lastEdges, adjacency, linePositions, lineColors;
  const drawnNetworks = [];
  const edgeKey = ([a, b]) => a < b ? a + ":" + b : b + ":" + a;
  const noSeeds = new Set();

  function drawWiring(next) {
    links.visible = false;
    next.wiring.forEach((graph, index) => {
      const { edges, crossDepth } = graph;
      const network = wiringMeshes[index];
      network.visible = next.showWiringLinks && edges.length > 0;
      wiringBadges[index].update(graph);
      if (!network.visible) return;
      const other = next.wiring[1 - index]?.edges;
      if (drawnNetworks[index]?.edges === edges && drawnNetworks[index]?.other === other) return;
      drawnNetworks[index] = { edges, other };
      const alternate = new Set(other?.map(edgeKey));
      const positions = new Float32BufferAttribute(new Float32Array(edges.length * 6), 3);
      const colors = new Float32BufferAttribute(new Float32Array(edges.length * 6), 3);
      const accent = new Color(WIRING_COLORS[index].accent).lerp(scene.background, .08);
      const ordinary = new Color(WIRING_COLORS[index].link).lerp(scene.background, .12);
      const shared = new Color("#708da1").lerp(scene.background, .50);
      edges.forEach(([a, b], offset) => {
        const first = byId.get(a).position, second = byId.get(b).position;
        const muteShared = (next.wiringPreset !== "full" || index === 0) && alternate.has(edgeKey([a, b]));
        const color = crossDepth[offset] ? accent : muteShared ? shared : ordinary;
        const { r, g, b: blue } = color;
        positions.setXYZ(offset * 2, first.x, first.y, first.z);
        positions.setXYZ(offset * 2 + 1, second.x, second.y, second.z);
        colors.setXYZ(offset * 2, r, g, blue);
        colors.setXYZ(offset * 2 + 1, r, g, blue);
      });
      network.geometry.dispose();
      network.geometry = new BufferGeometry().setAttribute("position", positions).setAttribute("color", colors);
    });
  }

  function drawLinks(next, selected) {
    if (lastEdges !== next.edges) {
      lastEdges = next.edges;
      adjacency = new Map();
      for (const [a, b] of next.edges) {
        if (!adjacency.has(a)) adjacency.set(a, []);
        if (!adjacency.has(b)) adjacency.set(b, []);
        adjacency.get(a).push(b);
        adjacency.get(b).push(a);
      }
    }
    const visible = (cell) => !clipped || localClip.distanceToPoint(cell.position) >= -(next.planar ? .08 : 1) * cell.size;
    const neighbors = adjacency.get(next.traceId ?? next.selectedId);
    const edgeCount = neighbors?.length ?? 0;
    if (!edgeCount || !selected || !visible(selected)) {
      links.visible = false;
      return;
    }
    if (!linePositions || linePositions.count < edgeCount * 2) {
      const capacity = 2 ** Math.ceil(Math.log2(edgeCount * 2));
      linePositions = new Float32BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(DynamicDrawUsage);
      lineColors = new Float32BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(DynamicDrawUsage);
      links.geometry.dispose();
      links.geometry = new BufferGeometry().setAttribute("position", linePositions).setAttribute("color", lineColors);
    }
    const changes = new Set(next.changedNeighbors);
    const changeColor = next.changeKind === "lost" ? LOST_CONTACT : GAINED_CONTACT;
    let offset = 0;
    function segment(first, second, { r, g, b }) {
      linePositions.setXYZ(offset, first.x, first.y, first.z);
      linePositions.setXYZ(offset + 1, second.x, second.y, second.z);
      lineColors.setXYZ(offset, r, g, b);
      lineColors.setXYZ(offset + 1, r, g, b);
      offset += 2;
    }
    for (const neighborId of neighbors) {
      const cell = byId.get(neighborId);
      if (!cell || !visible(cell)) continue;
      segment(selected.position, cell.position, changes.has(neighborId) ? changeColor : CONTACT_COLOR);
    }
    links.geometry.setDrawRange(0, offset);
    linePositions.needsUpdate = lineColors.needsUpdate = true;
    links.visible = offset > 0;
  }

  function drawModel(next) {
    const chapterChanged = frame?.modeId !== next.modeId;
    const layoutChanged = frame?.wiring?.length !== next.wiring?.length || frame?.guided !== next.guided;
    const paired = next.wiring?.length === 2;
    if (chapterChanged) defaultView(next.modeId);
    frame = next;
    volume.visible = next.cells.length > 0;
    secondVolume.visible = paired;
    if (chapterChanged || layoutChanged) configureStage();
    if (!volume.visible) return;
    loadGeometry(next.cells, next.modeId ?? "replay", next.planar, next.domainCells, next.preload);
    if (paired) {
      if (!secondMesh) {
        const geometry = ordinarySphere().clone();
        secondHighlights = new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(DynamicDrawUsage);
        geometry.setAttribute("cellMark", secondHighlights);
        secondMesh = new InstancedMesh(geometry, secondMaterial, capacity);
        secondMesh.instanceMatrix = mesh.instanceMatrix;
        secondVolume.add(secondMesh);
      }
      secondMesh.count = mesh.count;
      secondMesh.boundingSphere = mesh.boundingSphere;
    }
    const seeds = next.seedIds && (next.stimulusActive || next.traceTime === 0) ? new Set(next.seedIds) : noSeeds;
    const firstUnlinked = next.showWiringLinks ? next.wiring?.[0].unlinked : null;
    const secondUnlinked = next.showWiringLinks ? next.wiring?.[1]?.unlinked : null;
    const firstVoltages = next.wiring?.[0].voltages ?? next.voltages;
    for (let i = 0; i < next.cells.length; i++) {
      const tint = next.hasVoltage === false ? MORPHOLOGY : colorFor(firstVoltages[i], next.voltageRange, tempColor);
      const id = next.cells[i][0];
      const wiringMark = seeds.has(id) ? 2 : next.coreIds?.has(id) ? 3 : 0;
      highlights.setX(i, next.wiring ? (firstUnlinked?.has(id) ? 4 : wiringMark)
        : id === next.selectedId ? 1 : seeds.has(id) ? 2 : id === next.daughterId ? 3 : 0);
      mesh.setColorAt(i, tint);
      if (paired) {
        secondMesh.setColorAt(i, colorFor(next.wiring[1].voltages[i], next.voltageRange, tempColor));
        secondHighlights.setX(i, secondUnlinked?.has(id) ? 4 : wiringMark);
      }
    }
    mesh.instanceColor.needsUpdate = true;
    if (paired) secondMesh.instanceColor.needsUpdate = secondHighlights.needsUpdate = true;
    highlights.needsUpdate = true;
    updateClip();
    drawSections(next);
    if (next.wiring) drawWiring(next);
    else {
      wiringMeshes[0].visible = false;
      drawLinks(next, byId.get(next.traceId ?? next.selectedId));
    }
  }

  function drawMotion(next) {
    drawModel(next);
    if (session) {
      // The moving cells still use every motion frame. Pace the chart texture
      // uploads so they don't compete with the two headset draw passes.
      const now = performance.now();
      if (now - lastXrTracePaint >= XR_TRACE_PAINT_MS) {
        panel.updateTrace(next);
        lastXrTracePaint = now;
      }
    } else {
      panel.updateTrace(next);
      desktopRender();
    }
  }

  function draw(next) {
    drawModel(next);
    showMedia(next.image);
    panel.update(next);
    refreshSliders();
    desktopRender();
    if (drag?.edit && !canContinueEdit(drag.edit)) cancelPointer();
  }

  function hitCell() {
    if (!mesh || !frame || frame.guided || frame.wiring || !volume.visible) return null;
    mesh.updateWorldMatrix(true, false);
    if (sections?.visible) sections.updateWorldMatrix(true, false);
    const hit = raycaster.intersectObject(mesh).find(({ point }) => !clipped || worldClip.distanceToPoint(point) >= 0);
    const [sectionHit] = sections?.visible ? raycaster.intersectObject(sections) : [];
    if (sectionHit && (!hit || sectionHit.distance < hit.distance)) {
      return { id: sectionIds[sectionHit.instanceId], distance: sectionHit.distance };
    }
    return hit ? { id: frame.cells[hit.instanceId][0], distance: hit.distance } : null;
  }

  function interactiveHit(axis = null) {
    const slider = sliders.pick(raycaster, axis ?? undefined);
    if (axis) return slider;
    let hit = hitCell();
    if (slider && (!hit || slider.distance < hit.distance)) hit = slider;
    if (panel.mesh.visible) panel.mesh.updateWorldMatrix(true, false);
    const [panelHit] = panel.mesh.visible ? raycaster.intersectObject(panel.mesh) : [];
    if (!panelHit || (hit && hit.distance <= panelHit.distance)) return hit;
    return { action: panel.buttonAt(panelHit.uv), distance: panelHit.distance };
  }

  function applySlider(hit) {
    const value = sliders.valueAt(hit);
    if (!Number.isFinite(value)) return;
    if (hit.axis === "slice") {
      const depth = Math.round(value * 100) / 100;
      if (Math.abs(depth - (frame?.slice ?? 1)) >= .005) onSlice(depth);
    } else {
      const angle = Math.round(value * 100) / 100;
      const previous = hit.axis === "yaw" ? volume.rotation.y : volume.rotation.x;
      if (Math.abs(previous - angle) >= .008) setSpatialOrientation(hit.axis, angle);
    }
  }

  function activateHit(hit) {
    if (hit?.axis) applySlider(hit);
    else if (hit?.action) onAction(hit.action);
    else if (hit && "id" in hit) onPick(hit.id);
  }

  function controllerHit(controller, axis = null) {
    controller.target.updateWorldMatrix(true, false);
    rayOrigin.setFromMatrixPosition(controller.target.matrixWorld);
    rayDirection.set(0, 0, -1).transformDirection(controller.target.matrixWorld);
    raycaster.set(rayOrigin, rayDirection);
    raycaster.far = RAY_LENGTH;
    return interactiveHit(axis);
  }

  const controllers = [0, 1].map((index) => {
    const target = renderer.xr.getController(index);
    const ray = new Line(
      new BufferGeometry().setAttribute("position", new Float32BufferAttribute([0, 0, 0, 0, 0, -1], 3)),
      new LineBasicMaterial({ color: "#90d8f6" }),
    );
    ray.frustumCulled = false;
    ray.visible = false;
    target.add(ray);
    scene.add(target);
    const controller = { target, ray, source: null, slider: null, suppressClick: false };
    target.addEventListener("connected", ({ data }) => { controller.source = data; });
    target.addEventListener("disconnected", () => {
      controller.source = controller.slider = null;
      controller.suppressClick = false;
      ray.visible = false;
    });
    target.addEventListener("selectstart", () => {
      if (!session || !placed || !controller.source) return;
      const hit = controllerHit(controller);
      controller.slider = hit?.axis ?? null;
      controller.suppressClick = Boolean(controller.slider);
      if (controller.slider) applySlider(hit);
    });
    target.addEventListener("selectend", () => {
      if (controller.slider) applySlider(controllerHit(controller, controller.slider));
      controller.slider = null;
    });
    target.addEventListener("select", () => {
      if (!session || !placed || !controller.source) return;
      if (!controller.suppressClick) activateHit(controllerHit(controller));
      controller.suppressClick = false;
    });
    return controller;
  });

  function fitXrStage(pose) {
    if (!frame?.guided && !frame?.wiring) return XR_DISTANCE;
    const spheres = bounds ? [volume, secondVolume].filter((group) => group.visible).map((group) =>
      ({ position: group.position, radius: bounds.radius * group.scale.x })) : [];
    const rails = sliders.group.visible ? sliders.group.children : [];
    const planes = [panel.mesh, media, ...rails, ...wiringBadges.map(({ mesh }) => mesh)]
      .filter((item) => item.visible).map(({ position, geometry, scale }) =>
        ({ position, halfWidth: geometry.parameters.width * scale.x / 2, halfHeight: geometry.parameters.height * scale.y / 2 }));

    let distance = XR_DISTANCE;
    const head = pose.transform.position;
    for (const { projectionMatrix: projection, transform } of pose.views) {
      const horizontal = (.93 - Math.abs(projection[8])) / Math.abs(projection[0]);
      const vertical = (.93 - Math.abs(projection[9])) / Math.abs(projection[5]);
      if (!(horizontal > .15 && vertical > .15 && Number.isFinite(horizontal) && Number.isFinite(vertical))) continue;
      const eye = transform.position;
      const eyeOffset = Math.hypot(eye.x - head.x, eye.y - head.y, eye.z - head.z);
      for (const { position: { x, y, z }, radius } of spheres) {
        const extent = radius + eyeOffset;
        distance = Math.max(distance,
          z + (Math.abs(x) + extent * Math.hypot(1, horizontal)) / horizontal,
          z + (Math.abs(y + XR_STAGE_Y) + extent * Math.hypot(1, vertical)) / vertical);
      }
      for (const { position: { x, y, z }, halfWidth, halfHeight } of planes) {
        distance = Math.max(distance, z + eyeOffset + (Math.abs(x) + halfWidth + eyeOffset) / horizontal,
          z + eyeOffset + (Math.abs(y + XR_STAGE_Y) + halfHeight + eyeOffset) / vertical);
      }
    }
    return distance;
  }

  function setStagePose(x, y, z, headX, headZ) {
    stage.position.set(x, y, z);
    stage.rotation.y = Math.atan2(headX - x, headZ - z);
    stage.visible = true;
    stage.updateWorldMatrix(true, true);
    updateClip();
  }

  function updateStagePose(time, xrFrame, draggingSlider) {
    const space = renderer.xr.getReferenceSpace();
    const pose = space && xrFrame.getViewerPose(space);
    if (!pose) {
      lookAwaySince = undefined;
      return;
    }
    const { position, orientation } = pose.transform;
    if (recenter) {
      const elapsed = Math.min(1, (time - recenter.started) / RECENTER_SLIDE_MS);
      const eased = elapsed * elapsed * (3 - 2 * elapsed);
      const angle = recenter.angle + recenter.turn * eased;
      const radius = recenter.radius + (recenter.targetRadius - recenter.radius) * eased;
      const x = recenter.x + Math.sin(angle) * radius;
      const z = recenter.z + Math.cos(angle) * radius;
      setStagePose(x, recenter.y + (recenter.targetY - recenter.y) * eased, z, position.x, position.z);
      if (elapsed === 1) recenter = undefined;
      return;
    }

    headRotation.set(orientation.x, orientation.y, orientation.z, orientation.w);
    forward.set(0, 0, -1).applyQuaternion(headRotation);
    forward.y = 0;
    if (forward.lengthSq() < .04) {
      lookAwaySince = undefined;
      if (placed) return;
      forward.set(0, 0, -1);
    }
    forward.normalize();
    if (!placed) {
      const distance = fitXrStage(pose);
      setStagePose(position.x + forward.x * distance, position.y + XR_STAGE_Y,
        position.z + forward.z * distance, position.x, position.z);
      placed = true;
      return;
    }

    const dx = stage.position.x - position.x;
    const dz = stage.position.z - position.z;
    const radius = Math.hypot(dx, dz);
    if (draggingSlider || (radius > 1e-4 && (dx * forward.x + dz * forward.z) / radius >= RECENTER_COSINE)) {
      lookAwaySince = undefined;
      return;
    }
    lookAwaySince ??= time;
    if (time - lookAwaySince < RECENTER_DWELL_MS) return;
    const targetAngle = Math.atan2(forward.x, forward.z);
    const angle = radius > 1e-4 ? Math.atan2(dx, dz) : targetAngle;
    const difference = targetAngle - angle;
    recenter = { started: time, x: position.x, y: stage.position.y, z: position.z, angle, radius,
      turn: Math.atan2(Math.sin(difference), Math.cos(difference)),
      targetY: position.y + XR_STAGE_Y, targetRadius: fitXrStage(pose) };
    lookAwaySince = undefined;
  }

  function controlWithStick(time) {
    if (!volume.visible) return;
    let x = 0, y = 0;
    for (const { source } of controllers) {
      const axes = source?.gamepad?.axes;
      if (!axes) continue;
      const offset = axes.length >= 4 ? 2 : 0;
      const horizontal = axes[offset] ?? 0;
      const vertical = axes[offset + 1] ?? 0;
      if (Math.hypot(horizontal, vertical) > Math.hypot(x, y)) [x, y] = [horizontal, vertical];
    }
    const direction = Math.abs(x) > Math.abs(y)
      ? x < -.55 ? "stick-left" : x > .55 ? "stick-right" : null
      : y < -.55 ? "slice-up" : y > .55 ? "slice-down" : null;
    if (direction && (direction !== stickDirection || time >= nextStick)) {
      nextStick = time + 125;
      onAction(direction);
    }
    stickDirection = direction;
  }

  function xrRender(time, xrFrame) {
    if (!xrFrame || !session) return;
    const draggingSlider = controllers.some(({ slider }) => slider);
    updateStagePose(time, xrFrame, draggingSlider);
    if (placed) {
      onFrame(time);
      if (!draggingSlider) controlWithStick(time);
      for (const controller of controllers) {
        if (controller.slider && controller.source) applySlider(controllerHit(controller, controller.slider));
      }
      if (time >= nextProbe) {
        nextProbe = time + 45;
        let action = null;
        for (const controller of controllers) {
          const { source, target, ray } = controller;
          ray.visible = Boolean(source && target.visible);
          if (!ray.visible) continue;
          const hit = controllerHit(controller);
          ray.scale.z = hit?.distance ?? RAY_LENGTH;
          ray.material.color.set(hit ? SELECTED : "#90d8f6");
          if (hit?.action) action = hit.action;
        }
        panel.highlight(action);
      }
    }
    renderer.render(scene, camera);
  }

  function reset() {
    if (drag?.edit) cancelPointer();
    defaultView(frame?.modeId);
    if (session) {
      placed = false;
      lookAwaySince = recenter = undefined;
      stage.visible = false;
    } else {
      desktopRender();
    }
  }

  function endSession(ended) {
    if (session !== ended) return;
    session = null;
    placed = false;
    lookAwaySince = recenter = undefined;
    panel.highlight(null);
    stage.position.set(0, 0, 0);
    stage.rotation.set(0, 0, 0);
    stage.visible = true;
    volume.position.set(0, 0, 0);
    volume.rotation.set(0, 0, 0);
    media.position.x = 0;
    for (const controller of controllers) {
      controller.ray.visible = false;
      controller.slider = null;
      controller.suppressClick = false;
    }
    configureStage();
    renderer.setAnimationLoop(null);
    updateClip();
    resize();
    onSession(false);
  }

  async function available() {
    try {
      return Boolean(await navigator.xr?.isSessionSupported("immersive-vr"));
    } catch {
      return false;
    }
  }

  async function enter() {
    if (session) return true;
    if (preview) return false;
    if (entering || !navigator.xr?.requestSession) return false;
    if (drag?.edit) cancelPointer();
    entering = true;
    let requested;
    try {
      requested = await navigator.xr.requestSession("immersive-vr");
      await renderer.xr.setSession(requested);
    } catch {
      if (requested) await requested.end().catch(() => {});
      return false;
    } finally {
      entering = false;
    }
    if (!renderer.xr.isPresenting) return false;
    session = requested;
    lastXrTracePaint = -Infinity;
    session.addEventListener("end", () => endSession(requested), { once: true });
    placed = false;
    nextProbe = 0;
    stickDirection = null;
    stage.visible = false;
    updateCellDetail();
    configureStage();
    renderer.xr.setFoveation(0.7);
    renderer.setAnimationLoop(xrRender);
    onSession(true);
    return true;
  }

  function desktopRay(event) {
    const box = canvas.getBoundingClientRect();
    pointer.set((event.clientX - box.left) * 2 / box.width - 1, 1 - (event.clientY - box.top) * 2 / box.height);
    raycaster.setFromCamera(pointer, camera);
    raycaster.far = Infinity;
    return raycaster.ray;
  }

  function beginEdit(event) {
    const ray = desktopRay(event);
    const hit = hitCell();
    if (!hit || !canMove(hit.id)) return null;
    const original = byId.get(hit.id).position.clone();
    const center = volume.localToWorld(original.clone());
    const plane = new Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new Vector3()), center);
    const grip = ray.intersectPlane(plane, new Vector3());
    if (!grip) return null;
    return { cellId: hit.id, mode: lastMode, bounds, original, plane, offset: center.sub(grip), previewed: false };
  }

  function canContinueEdit(edit) {
    return !session && edit.mode === lastMode && byId.has(edit.cellId) && canMove(edit.cellId);
  }

  function editedPosition(event, edit) {
    const point = desktopRay(event).intersectPlane(edit.plane, new Vector3());
    if (!point) return null;
    const local = volume.worldToLocal(point.add(edit.offset));
    return local.divideScalar(edit.bounds.scale).add(edit.bounds.center).toArray();
  }

  function cancelPointer(pointerId = drag?.id) {
    if (!drag || drag.id !== pointerId) return;
    const edit = drag.edit;
    drag = null;
    if (edit?.previewed) onCancel(edit.cellId);
  }

  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", (event) => {
    if (session || entering || drag || event.button !== 0) return;
    if (preview) {
      desktopRay(event);
      const hit = interactiveHit();
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, slider: hit?.axis };
      if (drag.slider) applySlider(hit);
      canvas.setPointerCapture?.(event.pointerId);
      return;
    }
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0, moved: false,
      edit: beginEdit(event) };
    canvas.setPointerCapture?.(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (preview) {
      desktopRay(event);
      if (drag?.slider && drag.id === event.pointerId) applySlider(interactiveHit(drag.slider));
      else if (!drag) {
        const hit = interactiveHit();
        canvas.style.cursor = hit?.axis ? "grab" : hit?.action || hit?.id !== undefined ? "pointer" : "";
        panel.highlight(hit?.action ?? null);
        desktopRender();
      }
      return;
    }
    if (session || drag?.id !== event.pointerId) return;
    const { edit } = drag;
    if (edit && !canContinueEdit(edit)) {
      cancelPointer(event.pointerId);
      return;
    }
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    drag.moved = true;
    if (edit) {
      const position = editedPosition(event, edit);
      if (position) {
        edit.previewed = true;
        onMove(edit.cellId, position, { commit: false });
      }
      return;
    }
    yaw -= (dx - drag.dx) * 0.008;
    pitch = Math.max(-1.35, Math.min(1.35, pitch + (dy - drag.dy) * 0.008));
    drag.dx = dx;
    drag.dy = dy;
    desktopRender();
  });
  canvas.addEventListener("pointerup", (event) => {
    if (drag?.id !== event.pointerId) return;
    if (preview) {
      const {x, y, slider} = drag;
      drag = null;
      desktopRay(event);
      if (slider) applySlider(interactiveHit(slider));
      else if (Math.hypot(event.clientX - x, event.clientY - y) < DRAG_THRESHOLD) activateHit(interactiveHit());
      return;
    }
    const { edit } = drag;
    if (edit && !canContinueEdit(edit)) {
      cancelPointer(event.pointerId);
      return;
    }
    const displacement = Math.hypot(event.clientX - drag.x, event.clientY - drag.y);
    const click = !drag.moved && displacement < DRAG_THRESHOLD;
    drag = null;
    if (session) return;
    if (edit && !click) {
      const position = editedPosition(event, edit);
      const original = edit.original.clone().divideScalar(edit.bounds.scale).add(edit.bounds.center);
      if (position && original.distanceToSquared(new Vector3(...position)) > 1e-12) {
        onMove(edit.cellId, position, { commit: true });
      } else if (edit.previewed) {
        onCancel(edit.cellId);
      }
      return;
    }
    if (!click) return;
    desktopRay(event);
    const hit = hitCell();
    if (hit) onPick(hit.id);
  });
  canvas.addEventListener("pointerleave", () => {
    if (!preview) return;
    panel.highlight(null);
    desktopRender();
  });
  canvas.addEventListener("pointercancel", (event) => cancelPointer(event.pointerId));
  canvas.addEventListener("lostpointercapture", (event) => cancelPointer(event.pointerId));
  canvas.addEventListener("wheel", (event) => {
    if (session || preview) return;
    event.preventDefault();
    if (drag?.edit) return;
    distance = Math.max(0.9, Math.min(5, distance * Math.exp(event.deltaY * 0.001)));
    desktopRender();
  }, { passive: false });
  canvas.addEventListener("webglcontextlost", () => {
    if (session) {
      const active = session;
      active.end().catch(() => endSession(active));
    }
  });
  if (preview) {
    stage.position.set(0, 1.57, -1.62);
    configureStage();
  }
  if (typeof ResizeObserver === "function") new ResizeObserver(resize).observe(canvas);
  else addEventListener("resize", resize);
  resize();
  return { draw, drawMotion, enter, available, reset, orient };
}
