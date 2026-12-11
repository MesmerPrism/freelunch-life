import {
  CanvasTexture, Group, Matrix4, Mesh, MeshBasicMaterial, Plane, PlaneGeometry, Ray,
  SRGBColorSpace, Vector3,
} from "../lab/fixed/renderer/vendor/three.module.min.js";

const HORIZONTAL_MARGIN = .085;
const VERTICAL_MARGIN = .16;
const ANGLE_LIMIT = 1.2;
const PIXELS_PER_UNIT = 820;
const rails = [
  { axis: "slice", label: "Slice", x: -.60, y: .61, width: .88, height: .13, min: 0, max: 1, initial: 1 },
  { axis: "yaw", label: "Rotate", x: -.60, y: -.61, width: .88, height: .13, min: -Math.PI, max: Math.PI, initial: 0 },
  { axis: "pitch", label: "Tilt", x: -1.20, y: 0, width: .14, height: .93, min: -ANGLE_LIMIT, max: ANGLE_LIMIT, initial: 0 },
];

const clamp = (x, min, max) => Math.min(max, Math.max(min, x));

function readout(rail, value) {
  if (rail.axis === "slice") return Math.round(100 * value) + "%";
  const degree = Math.round(value * 180 / Math.PI);
  return (degree < 0 ? "−" + -degree : String(degree)) + "°";
}

function drawTrack(context, x1, y1, x2, y2, thumbX, thumbY, vertical) {
  context.lineCap = "round";
  context.lineWidth = vertical ? 11 : 10;
  context.strokeStyle = "#42617a";
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(x2, y2);
  context.stroke();
  context.strokeStyle = "#8cd9e9";
  context.beginPath();
  context.moveTo(x1, y1);
  context.lineTo(thumbX, thumbY);
  context.stroke();
  context.fillStyle = "#f4fbff";
  context.beginPath();
  context.arc(thumbX, thumbY, 15, 0, 2 * Math.PI);
  context.fill();
}

function paint(rail, context, surface, thumb, label) {
  const { width, height } = surface;
  const vertical = rail.axis === "pitch";
  context.clearRect(0, 0, width, height);
  context.beginPath();
  context.roundRect(2, 2, width - 4, height - 4, vertical ? 18 : 20);
  context.fillStyle = "#15283e";
  context.fill();
  context.lineWidth = 3;
  context.strokeStyle = "#64849a";
  context.stroke();

  context.fillStyle = "#ecf6fb";
  context.font = "650 29px system-ui, sans-serif";
  context.textBaseline = "middle";
  if (vertical) {
    const x = width / 2;
    const top = VERTICAL_MARGIN * height;
    const bottom = height - top;
    context.textAlign = "center";
    context.fillText(rail.label, x, 39);
    drawTrack(context, x, bottom, x, top, x, bottom - (bottom - top) * thumb, true);
    context.fillText(label, x, height - 42);
  } else {
    const left = HORIZONTAL_MARGIN * width;
    const right = width - left;
    context.textAlign = "left";
    context.fillText(rail.label, left, 32);
    context.textAlign = "right";
    context.fillText(label, right, 32);
    drawTrack(context, left, 75, right, 75, left + (right - left) * thumb, 75, false);
  }
}

function createRail(rail) {
  const surface = document.createElement("canvas");
  surface.width = Math.round(rail.width * PIXELS_PER_UNIT);
  surface.height = Math.round(rail.height * PIXELS_PER_UNIT);
  const context = surface.getContext("2d");
  const texture = new CanvasTexture(surface);
  texture.colorSpace = SRGBColorSpace;
  const mesh = new Mesh(new PlaneGeometry(rail.width, rail.height), new MeshBasicMaterial({
    map: texture, transparent: true, depthWrite: false, toneMapped: false,
  }));
  mesh.name = rail.label;
  mesh.position.set(rail.x, rail.y, .10);

  let previous;
  let value = rail.initial;
  function update(next) {
    value = next;
    const normal = (clamp(value, rail.min, rail.max) - rail.min) / (rail.max - rail.min);
    const pixels = rail.axis === "pitch" ? surface.height : surface.width;
    const thumb = Math.round(normal * pixels);
    const label = readout(rail, value);
    const key = thumb + ":" + label;
    if (key === previous) return;
    previous = key;
    paint(rail, context, surface, thumb / pixels, label);
    mesh.material.map.needsUpdate = true;
  }
  update(rail.initial);
  return {
    ...rail, mesh, update,
    setSize(width, height) {
      if (width === this.width && height === this.height) return;
      this.width = width;
      this.height = height;
      mesh.geometry.dispose();
      mesh.geometry = new PlaneGeometry(width, height);
      surface.width = Math.round(width * PIXELS_PER_UNIT);
      surface.height = Math.round(height * PIXELS_PER_UNIT);
      mesh.material.map.dispose();
      mesh.material.map = new CanvasTexture(surface);
      mesh.material.map.colorSpace = SRGBColorSpace;
      previous = undefined;
      update(value);
    },
  };
}

/** Controls mounted on the stage, independently of the model's rotation. */
export function createViewSliders() {
  const widgets = rails.map(createRail);
  const group = new Group();
  group.visible = false;
  group.add(...widgets.map(({ mesh }) => mesh));

  const inverse = new Matrix4();
  const localRay = new Ray();
  const controlPlane = new Plane(new Vector3(0, 0, 1), 0);
  const intersection = new Vector3();
  const world = new Vector3();

  function hitRail(raycaster, rail, dragging) {
    rail.mesh.updateWorldMatrix(true, false);
    inverse.copy(rail.mesh.matrixWorld).invert();
    localRay.copy(raycaster.ray).applyMatrix4(inverse);
    if (localRay.direction.z >= -1e-8 || !localRay.intersectPlane(controlPlane, intersection)) return null;

    const x = intersection.x / rail.width + .5;
    const y = intersection.y / rail.height + .5;
    if (!dragging && (x < 0 || x > 1 || y < 0 || y > 1)) return null;

    const distance = raycaster.ray.origin.distanceTo(world.copy(intersection).applyMatrix4(rail.mesh.matrixWorld));
    if (distance < raycaster.near || distance > raycaster.far) return null;
    const vertical = rail.axis === "pitch";
    const margin = vertical ? VERTICAL_MARGIN : HORIZONTAL_MARGIN;
    const fraction = clamp(((vertical ? y : x) - margin) / (1 - 2 * margin), 0, 1);
    return { axis: rail.axis, distance, value: rail.min + (rail.max - rail.min) * fraction };
  }

  return {
    group,
    setComparisonLayout(active) {
      widgets.forEach((widget, index) => {
        const { mesh } = widget;
        const { x, y, width, height } = rails[index];
        if (!active) {
          mesh.position.set(x, y, .10);
          widget.setSize(width, height);
        } else if (index === 2) {
          mesh.position.set(-1.42, 0, .10);
          widget.setSize(width, .69);
        } else {
          mesh.position.set(-.58, index === 0 ? .59 : -.52, .10);
          widget.setSize(1.39, height);
        }
      });
    },
    update(values) {
      for (const rail of widgets) {
        const value = values[rail.axis];
        if (Number.isFinite(value)) rail.update(clamp(value, rail.min, rail.max));
      }
    },
    pick(raycaster, axis) {
      if (!group.visible) return null;
      let pick = null;
      for (const rail of widgets) {
        if (axis && axis !== rail.axis) continue;
        const candidate = hitRail(raycaster, rail, Boolean(axis));
        if (candidate && (!pick || candidate.distance < pick.distance)) pick = candidate;
      }
      return pick;
    },
    valueAt(hit) {
      return hit?.value ?? null;
    },
  };
}
