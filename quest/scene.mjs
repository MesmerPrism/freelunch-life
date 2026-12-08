import {
  AmbientLight, BackSide, BufferGeometry, CanvasTexture, Color, DirectionalLight,
  DynamicDrawUsage, Float32BufferAttribute, Group, InstancedMesh, Line, LineBasicMaterial,
  LineSegments, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, PerspectiveCamera,
  Plane, PlaneGeometry, Quaternion, Raycaster, Scene, SphereGeometry, SRGBColorSpace,
  Vector2, Vector3, WebGLRenderer,
} from "../lab/fixed/renderer/vendor/three.module.min.js";

const PALETTE = ["#235495", "#f5f1e9", "#d7612d"].map((value) => new Color(value));
const SELECTED = "#ff63ca";
const MORPHOLOGY = new Color("#95a9b5");
const CONTACT_COLOR = new Color("#b4e7fb");
const GAINED_CONTACT = new Color("#63efaf");
const LOST_CONTACT = new Color("#ffd459");
const RAY_LENGTH = 4;
const DRAG_THRESHOLD = 4;
const PANEL_WIDTH = 1024;
const PANEL_HEIGHT = 708;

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
  return { center, scale, zMin: (min.z - center.z) * scale, zMax: (max.z - center.z) * scale };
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

function createPanel() {
  const surface = document.createElement("canvas");
  surface.width = PANEL_WIDTH;
  surface.height = PANEL_HEIGHT;
  const context = surface.getContext("2d");
  const texture = new CanvasTexture(surface);
  texture.colorSpace = SRGBColorSpace;
  const mesh = new Mesh(new PlaneGeometry(1.13, 1.13 * PANEL_HEIGHT / PANEL_WIDTH), new MeshBasicMaterial({ map: texture }));
  const buttons = [
    { action: "play", left: 50, width: 285 },
    { action: "compare", left: 370, width: 285 },
    { action: "reset", left: 690, width: 284 },
  ];
  let lastLabels = null;
  let highlighted = null;
  function paint() {
    if (!lastLabels || !context) return;
    const [title, time, condition, reading, play, comparisonEnabled] = lastLabels;
    context.fillStyle = "#13253a";
    context.fillRect(0, 0, PANEL_WIDTH, PANEL_HEIGHT);
    context.strokeStyle = "#6b89a5";
    context.lineWidth = 6;
    context.strokeRect(4, 4, PANEL_WIDTH - 8, PANEL_HEIGHT - 8);
    drawPanelText(context, title, 86, 62, 700, "#ffffff", 2);
    drawPanelText(context, time, 251, 64, 680, "#a9e3fa");
    drawPanelText(context, condition, 325, 50, 550, "#f5f1e9");
    drawPanelText(context, reading, 409, 51, 620, "#ff8ada", 2);
    buttons.forEach(({ action, left, width }, i) => {
      const disabled = action === "compare" && !comparisonEnabled;
      context.fillStyle = disabled ? "#1b3045" : highlighted === action ? "#c5eafb" : "#27455f";
      context.fillRect(left, 548, width, 106);
      context.strokeStyle = disabled ? "#375069" : highlighted === action ? "#ffffff" : "#668ca8";
      context.lineWidth = 3;
      context.strokeRect(left, 548, width, 106);
      context.font = "650 43px system-ui, sans-serif";
      context.fillStyle = disabled ? "#95a9b5" : highlighted === action ? "#14273b" : "#ffffff";
      const label = [play || "Play", "Compare", "Reset"][i];
      const textWidth = context.measureText(label).width;
      context.fillText(label, left + Math.max(11, (width - textWidth) / 2), 617, width - 22);
    });
    texture.needsUpdate = true;
  }
  return {
    mesh,
    update(frame) {
      const labels = [frame.title, frame.timeLabel, frame.conditionLabel, frame.readingLabel, frame.playLabel,
        frame.hasVoltage !== false];
      if (lastLabels?.every((text, i) => text === labels[i])) return;
      lastLabels = labels;
      paint();
    },
    highlight(action) {
      if (action === highlighted) return;
      highlighted = action;
      paint();
    },
    buttonAt(uv) {
      if (!uv) return null;
      const x = uv.x * PANEL_WIDTH;
      const y = (1 - uv.y) * PANEL_HEIGHT;
      const action = y < 548 || y > 654 ? null
        : buttons.find(({ left, width }) => x >= left && x <= left + width)?.action ?? null;
      return action === "compare" && !lastLabels?.[5] ? null : action;
    },
  };
}

export function createScene(canvas, {
  onPick = () => {}, onAction = () => {}, onSession = () => {},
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
  scene.add(new AmbientLight(0xc8dfff, 1.45));
  const key = new DirectionalLight(0xfff0d8, 2.1);
  key.position.set(-1.6, 2.2, 2.8);
  scene.add(key);
  const camera = new PerspectiveCamera(49, 1, 0.025, 20);
  const stage = new Group();
  const volume = new Group();
  stage.add(volume);
  scene.add(stage);
  const panel = createPanel();
  panel.mesh.visible = false;
  panel.mesh.position.set(0.58, 0.02, 0.08);
  stage.add(panel.mesh);

  const localClip = new Plane(new Vector3(0, 0, -1), 0);
  const worldClip = new Plane();
  const material = new MeshLambertMaterial({ clippingPlanes: [] });
  const sphere = new SphereGeometry(1, 12, 9);
  const denseSphere = new SphereGeometry(1, 8, 6);
  const vertexTransform = new Matrix4();
  const cellScale = new Vector3();
  const withoutRotation = new Quaternion();
  const mark = new Group();
  mark.visible = false;
  const outlines = [[1.14, "#181120"], [1.105, SELECTED]].map(([size, tint], index) => {
    const item = new Mesh(sphere, new MeshBasicMaterial({
      color: tint, side: BackSide, depthTest: true, depthWrite: false, clippingPlanes: [],
    }));
    item.scale.setScalar(size);
    item.renderOrder = 2 + index;
    mark.add(item);
    return item;
  });
  volume.add(mark);
  const links = new LineSegments(new BufferGeometry(), new LineBasicMaterial({
    vertexColors: true, depthTest: true, depthWrite: false, clippingPlanes: [],
  }));
  links.renderOrder = 1;
  links.frustumCulled = false;
  volume.add(links);

  let mesh = null;
  let capacity = 0;
  let lastGeometry = null;
  let lastMode = null;
  let bounds = null;
  let frame = null;
  let clipped = false;
  const byId = new Map();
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
  let nextProbe = 0;
  let stickDirection = null;
  let nextStick = 0;

  function desktopRender() {
    if (session) return;
    const horizontal = distance * Math.cos(pitch);
    camera.position.set(horizontal * Math.sin(yaw), distance * Math.sin(pitch), horizontal * Math.cos(yaw));
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
  }

  function defaultView(mode) {
    yaw = mode === "topology" ? 0.07 : 0.21;
    pitch = mode === "topology" ? 0.06 : 0.17;
    distance = mode === "topology" ? 1.65 : 2.25;
  }

  function resize() {
    if (session) return;
    const width = Math.max(1, canvas.clientWidth || canvas.width);
    const height = Math.max(1, canvas.clientHeight || canvas.height);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    desktopRender();
  }

  function updateClip() {
    if (!bounds || !frame) return;
    const slice = Number.isFinite(frame.slice) ? Math.max(0, Math.min(frame.slice, 1)) : 1;
    clipped = slice < 1;
    localClip.constant = bounds.zMin + (bounds.zMax - bounds.zMin) * slice;
    volume.updateWorldMatrix(true, false);
    worldClip.copy(localClip).applyMatrix4(volume.matrixWorld);
    for (const surface of [material, links.material, ...outlines.map((outline) => outline.material)]) {
      if (Boolean(surface.clippingPlanes.length) !== clipped) surface.clippingPlanes = clipped ? [worldClip] : [];
    }
  }

  function loadGeometry(cells, mode) {
    if (cells === lastGeometry && mode === lastMode) return;
    if (!geometryByMode.has(mode) && cells.length) geometryByMode.set(mode, geometryBounds(cells));
    bounds = geometryByMode.get(mode) ?? null;
    if (cells.length > capacity || !mesh) {
      capacity = 2 ** Math.ceil(Math.log2(Math.max(1, cells.length)));
      if (mesh) {
        mesh.removeFromParent();
        mesh.dispose();
      }
      mesh = new InstancedMesh(capacity > 4096 ? denseSphere : sphere, material, capacity);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      volume.add(mesh);
    }
    mesh.count = cells.length;
    byId.clear();
    if (bounds) for (const [index, [id, x, y, z, radius]] of cells.entries()) {
      const position = new Vector3(x, y, z).sub(bounds.center).multiplyScalar(bounds.scale);
      const size = Math.max(0.001, radius * bounds.scale);
      byId.set(id, { position, size });
      vertexTransform.compose(position, withoutRotation, cellScale.setScalar(size));
      mesh.setMatrixAt(index, vertexTransform);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    lastGeometry = cells;
    lastMode = mode;
  }

  function draw(next) {
    if (frame?.modeId !== next.modeId) defaultView(next.modeId);
    frame = next;
    loadGeometry(next.cells, next.modeId ?? "replay");
    for (let i = 0; i < next.cells.length; i++) {
      const tint = next.hasVoltage === false ? MORPHOLOGY : colorFor(next.voltages[i], next.voltageRange, tempColor);
      mesh.setColorAt(i, tint);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    const selected = byId.get(next.selectedId);
    mark.visible = Boolean(selected);
    if (selected) {
      mark.position.copy(selected.position);
      mark.scale.setScalar(selected.size);
    }
    const points = [];
    const colors = [];
    const changes = new Set(next.changedNeighbors);
    const changeColor = next.changeKind === "lost" ? LOST_CONTACT : GAINED_CONTACT;
    if (selected) for (const [a, b] of next.edges) {
      if (a !== next.selectedId && b !== next.selectedId) continue;
      const neighborId = a === next.selectedId ? b : a;
      const neighbor = byId.get(neighborId);
      if (neighbor) {
        const { r, g, b } = changes.has(neighborId) ? changeColor : CONTACT_COLOR;
        points.push(selected.position, neighbor.position);
        colors.push(r, g, b, r, g, b);
      }
    }
    links.geometry.dispose();
    links.geometry = new BufferGeometry().setFromPoints(points);
    links.geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
    links.visible = points.length > 0;
    updateClip();
    panel.update(next);
    desktopRender();
    if (drag?.edit && !canContinueEdit(drag.edit)) cancelPointer();
  }

  function hitCell() {
    if (!mesh || !frame) return null;
    const hit = raycaster.intersectObject(mesh).find(({ point }) => !clipped || worldClip.distanceToPoint(point) >= 0);
    return hit ? { id: frame.cells[hit.instanceId][0], distance: hit.distance } : null;
  }

  function controllerHit(controller) {
    controller.target.updateWorldMatrix(true, false);
    rayOrigin.setFromMatrixPosition(controller.target.matrixWorld);
    rayDirection.set(0, 0, -1).transformDirection(controller.target.matrixWorld);
    raycaster.set(rayOrigin, rayDirection);
    raycaster.far = RAY_LENGTH;
    const hit = hitCell();
    const [panelHit] = raycaster.intersectObject(panel.mesh);
    return panelHit && (!hit || panelHit.distance < hit.distance)
      ? { action: panel.buttonAt(panelHit.uv), distance: panelHit.distance } : hit;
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
    const controller = { target, ray, source: null };
    target.addEventListener("connected", ({ data }) => { controller.source = data; });
    target.addEventListener("disconnected", () => { controller.source = null; ray.visible = false; });
    target.addEventListener("select", () => {
      if (!session || !placed || !controller.source) return;
      const hit = controllerHit(controller);
      if (hit?.action) onAction(hit.action);
      else if (hit && "id" in hit) onPick(hit.id);
    });
    return controller;
  });

  function placeStage(xrFrame) {
    const space = renderer.xr.getReferenceSpace();
    const pose = space && xrFrame.getViewerPose(space);
    if (!pose) return false;
    const { position, orientation } = pose.transform;
    headRotation.set(orientation.x, orientation.y, orientation.z, orientation.w);
    forward.set(0, 0, -1).applyQuaternion(headRotation);
    forward.y = 0;
    if (forward.lengthSq() < 1e-5) forward.set(0, 0, -1);
    forward.normalize();
    stage.position.set(position.x, position.y - 0.08, position.z).addScaledVector(forward, 1.62);
    stage.rotation.y = Math.atan2(-forward.x, -forward.z);
    stage.visible = true;
    stage.updateWorldMatrix(true, true);
    updateClip();
    return true;
  }

  function sliceWithStick(time) {
    let stick = 0;
    for (const { source } of controllers) {
      const axes = source?.gamepad?.axes;
      const value = axes?.length >= 4 ? axes[3] : axes?.[1] ?? 0;
      if (Math.abs(value) > Math.abs(stick)) stick = value;
    }
    const direction = stick < -0.65 ? "slice-up" : stick > 0.65 ? "slice-down" : null;
    if (direction && (direction !== stickDirection || time >= nextStick)) {
      nextStick = time + 230;
      onAction(direction);
    }
    stickDirection = direction;
  }

  function xrRender(time, xrFrame) {
    if (!xrFrame || !session) return;
    if (!placed) placed = placeStage(xrFrame);
    if (placed) {
      sliceWithStick(time);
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
      stage.visible = false;
    } else {
      desktopRender();
    }
  }

  function endSession(ended) {
    if (session !== ended) return;
    session = null;
    placed = false;
    panel.mesh.visible = false;
    panel.highlight(null);
    stage.position.set(0, 0, 0);
    stage.rotation.set(0, 0, 0);
    stage.visible = true;
    volume.position.set(0, 0, 0);
    for (const { ray } of controllers) ray.visible = false;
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
    session.addEventListener("end", () => endSession(requested), { once: true });
    placed = false;
    nextProbe = 0;
    stickDirection = null;
    stage.visible = false;
    volume.position.x = -0.58;
    panel.mesh.visible = true;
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
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0, moved: false,
      edit: beginEdit(event) };
    canvas.setPointerCapture?.(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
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
  canvas.addEventListener("pointercancel", (event) => cancelPointer(event.pointerId));
  canvas.addEventListener("lostpointercapture", (event) => cancelPointer(event.pointerId));
  canvas.addEventListener("wheel", (event) => {
    if (session) return;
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
  if (typeof ResizeObserver === "function") new ResizeObserver(resize).observe(canvas);
  else addEventListener("resize", resize);
  resize();
  return { draw, enter, available, reset };
}
