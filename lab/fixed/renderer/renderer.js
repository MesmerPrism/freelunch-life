import {
  AmbientLight,
  BufferGeometry,
  Box3,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  OrthographicCamera,
  Raycaster,
  RingGeometry,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from './vendor/three.module.min.js';

const TAU = Math.PI * 2;
const COOL = new Color('#20d6e8');
const WARM = new Color('#ffb15a');
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

/**
 * Creates a small, dependency-local Three.js renderer for the fixed replay.
 * Coordinates are centered around the fixture bounds, but retain its source
 * unit scale. sliceZ is retained as the host's explicit layer-position state;
 * the host supplies the center visibility mask while cells remain whole.
 */
export function createSpheroidRenderer(canvas, cells) {
  if (!canvas || !cells?.length) throw new Error('A canvas and non-empty cells are required');

  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (error) {
    throw new Error(`WebGL renderer could not be initialized: ${error?.message || error}`);
  }
  renderer.setClearColor(0x101b2b, 1);
  renderer.localClippingEnabled = true;
  renderer.outputColorSpace = 'srgb';
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  const positions = cells.map((cell) => new Vector3(...cell.xyz));
  const bounds = new Box3().setFromPoints(positions);
  const center = bounds.getCenter(new Vector3());
  const extent = bounds.getSize(new Vector3());
  const world = positions.map((p) => p.clone().sub(center));
  const maxExtent = Math.max(extent.x, extent.y, extent.z) || 1;

  const scene = new Group();
  const model = new Group();
  scene.add(model);
  scene.add(new AmbientLight(0x9ab8d8, 2.1));
  const key = new DirectionalLight(0xffffff, 3.6);
  key.position.set(-1.6, 2.4, 3.2);
  scene.add(key);
  const fill = new DirectionalLight(0x3aa9df, 1.8);
  fill.position.set(2.5, -1.2, 1.5);
  scene.add(fill);

  const geometry = new SphereGeometry(1, 16, 12);
  // InstancedMesh supplies instanceColor independently. Do not enable
  // geometry vertex colors here: SphereGeometry has no color attribute, and
  // an absent attribute can multiply otherwise valid instance colors by 0.
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0 });
  const mesh = new InstancedMesh(geometry, material, cells.length);
  mesh.instanceMatrix.setUsage(35048); // DynamicDrawUsage without a second import.
  model.add(mesh);

  const marker = new Group();
  const markerBands = [
    [1.01, 1.47, 0x2b1730],
    [1.15, 1.33, 0xff63ca],
  ];
  markerBands.forEach(([inner, outer, color], index) => {
    const ring = new Mesh(
      new RingGeometry(inner, outer, 48),
      new MeshBasicMaterial({ color, toneMapped: false, depthTest: false, depthWrite: false }),
    );
    ring.renderOrder = index + 1;
    marker.add(ring);
  });
  marker.visible = false;
  model.add(marker);

  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, maxExtent * 8 + 100);
  camera.position.set(0, 0, maxExtent * 3.2 + 120);
  camera.lookAt(0, 0, 0);
  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const lineMaterial = new LineBasicMaterial({ color: 0x79a9c5, transparent: true, opacity: 0.32, depthTest: true, depthWrite: false });
  let lines = new LineSegments(undefined, lineMaterial);
  model.add(lines);
  let last = { values: [], restMv: -70, colorMax: -38, edges: [], selected: null, yaw: 0, pitch: 0, zoom: 1, panX: 0, panY: 0, sliceZ: null, connections: false };

  function resize() {
    const width = Math.max(1, canvas.clientWidth || canvas.width || 1);
    const height = Math.max(1, canvas.clientHeight || canvas.height || 1);
    const aspect = width / height;
    const zoom = Math.max(0.15, Number(last.zoom) || 1);
    const half = maxExtent * 0.68 / zoom;
    camera.left = -half * aspect; camera.right = half * aspect;
    camera.top = half; camera.bottom = -half;
    // App pan values are CSS pixels. Camera motion is inverted horizontally
    // so the model follows a visual drag, and scaled to the current viewport.
    const worldPerPixel = (2 * half * aspect) / width;
    camera.position.x = -(Number(last.panX) || 0) * worldPerPixel;
    camera.position.y = (Number(last.panY) || 0) * worldPerPixel;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  }

  function setClip(sliceZ) {
    // Slice selection is a center-visibility mask supplied by the host. Keep
    // whole opaque cells intact; no per-sphere clipping or generated cap is
    // applied in this final lightweight renderer.
    material.clippingPlanes = [];
    lineMaterial.clippingPlanes = [];
  }

  function updateLines(edges, visible, connections, selected) {
    model.remove(lines);
    lines.geometry?.dispose();
    const allowed = new Set(visible);
    if (!connections) {
      lines = new LineSegments(new BufferGeometry(), lineMaterial);
      model.add(lines);
      return;
    }
    const selectedOnly = connections === 'selected' || connections?.selectedOnly;
    const data = [];
    for (const pair of edges || []) {
      const a = Array.isArray(pair) ? pair[0] : pair?.a;
      const b = Array.isArray(pair) ? pair[1] : pair?.b;
      if (!Number.isInteger(a) || !Number.isInteger(b) || !allowed.has(a) || !allowed.has(b)) continue;
      if (selectedOnly && a !== selected && b !== selected) continue;
      data.push(world[a].x, world[a].y, world[a].z, world[b].x, world[b].y, world[b].z);
    }
    const lineGeometry = new BufferGeometry();
    lineGeometry.setAttribute('position', new Float32BufferAttribute(data, 3));
    lines = new LineSegments(lineGeometry, lineMaterial);
    model.add(lines);
  }

  function draw(state = {}) {
    last = { ...last, ...state };
    const values = last.values || [];
    const visible = Array.isArray(last.visible) ? last.visible : cells.map((_, i) => i);
    last.visible = visible;
    const allowed = new Set(visible);
    const lo = Number(last.restMv);
    const hi = Number(last.colorMax);
    const span = Math.max(0.0001, hi - lo);
    const object = new Object3D();
    for (let i = 0; i < cells.length; i += 1) {
      if (!allowed.has(i)) { mesh.setMatrixAt(i, HIDDEN); continue; }
      object.position.copy(world[i]);
      object.scale.setScalar(Math.max(0.01, Number(cells[i].radius) || 1));
      object.updateMatrix();
      mesh.setMatrixAt(i, object.matrix);
      const t = Math.max(0, Math.min(1, ((Number(values[i]) || lo) - lo) / span));
      mesh.setColorAt(i, COOL.clone().lerp(WARM, t));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    model.rotation.set(Number(last.pitch) || 0, Number(last.yaw) || 0, 0, 'YXZ');
    marker.visible = Number.isInteger(last.selected) && allowed.has(last.selected);
    if (marker.visible) {
      marker.position.copy(world[last.selected]);
      marker.scale.setScalar(Number(cells[last.selected].radius) || 1);
      marker.quaternion.copy(model.quaternion).invert().multiply(camera.quaternion);
    }
    setClip(last.sliceZ);
    updateLines(last.edges || [], visible, last.connections, last.selected);
    resize();
    renderer.render(scene, camera);
  }

  function pick(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObject(mesh, false);
    for (const hit of hits) {
      const i = hit.instanceId;
      if (!Number.isInteger(i) || !last.visible.includes(i)) continue;
      return i;
    }
    return null;
  }

  draw(last);
  return { draw, pick, renderer };
}
