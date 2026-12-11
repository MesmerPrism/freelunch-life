const CONTACT_FACTOR = 1.06;
// Visit one half of the 26 adjacent bins. The reverse traversal would duplicate edges.
const FORWARD_BINS = [
  [1, 0, 0],
  [-1, 1, 0], [0, 1, 0], [1, 1, 0],
  [-1, -1, 1], [0, -1, 1], [1, -1, 1],
  [-1, 0, 1], [0, 0, 1], [1, 0, 1],
  [-1, 1, 1], [0, 1, 1], [1, 1, 1],
];

/**
 * Infer undirected electrical contacts from simulator coordinates and radii.
 * Between saves the coordinates may be interpolated, so these edges are model
 * inferences on that motion. They are never observations of gap junctions.
 */
export function growthContacts(cells) {
  if (cells.length < 2) return [];
  let maxRadius = 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const [, x, y, z, radius] of cells) {
    maxRadius = Math.max(maxRadius, radius);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }

  // Any pair within the cutoff must share a bin or occupy adjacent bins.
  const binWidth = 2 * CONTACT_FACTOR * maxRadius;
  const lastX = Math.floor((maxX - minX) / binWidth);
  const lastY = Math.floor((maxY - minY) / binWidth);
  const lastZ = Math.floor((maxZ - minZ) / binWidth);
  const width = lastX + 1, height = lastY + 1;
  const hasNumericKeys = Number.isSafeInteger(width * height * (lastZ + 1));
  const binKey = hasNumericKeys ? (x, y, z) => x + width * (y + height * z) : (x, y, z) => [x, y, z].join(",");
  const bins = new Map();
  for (const cell of cells) {
    const [, x, y, z] = cell;
    const bx = Math.floor((x - minX) / binWidth);
    const by = Math.floor((y - minY) / binWidth);
    const bz = Math.floor((z - minZ) / binWidth);
    const key = binKey(bx, by, bz);
    const bin = bins.get(key);
    if (bin) bin.cells.push(cell);
    else bins.set(key, { x: bx, y: by, z: bz, cells: [cell] });
  }

  const edges = [];
  function connect(left, right) {
    const same = left === right;
    for (let i = 0; i < left.length; i++) {
      const [id, x, y, z, radius] = left[i];
      for (let j = same ? i + 1 : 0; j < right.length; j++) {
        const [other, xx, yy, zz, otherRadius] = right[j];
        const dx = x - xx, dy = y - yy, dz = z - zz;
        const cutoff = CONTACT_FACTOR * (radius + otherRadius);
        if (dx * dx + dy * dy + dz * dz <= cutoff * cutoff) {
          edges.push(id < other ? [id, other] : [other, id]);
        }
      }
    }
  }

  for (const bin of bins.values()) {
    connect(bin.cells, bin.cells);
    for (const [dx, dy, dz] of FORWARD_BINS) {
      const x = bin.x + dx, y = bin.y + dy, z = bin.z + dz;
      if (x < 0 || x > lastX || y < 0 || y > lastY || z > lastZ) continue;
      const neighbor = bins.get(binKey(x, y, z));
      if (neighbor) connect(bin.cells, neighbor.cells);
    }
  }
  return edges.sort(([a, b], [c, d]) => a - c || b - d);
}

/**
 * Electrical identities follow the saved roster until the next sample. Only
 * persistent IDs use interpolated positions and radii. Display-only entry
 * and removal fades cannot add contacts or change the timing of a handoff.
 */
export function electricalGrowthCells(interpolated, savedCells, nextCells) {
  const persist = new Set(nextCells.map(([id]) => id));
  return savedCells.map((cell) => {
    const [id] = cell;
    return persist.has(id) ? interpolated.cells[interpolated.cellMap.get(id)] : cell;
  });
}
