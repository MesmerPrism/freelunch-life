function adjacencyFor(cellCount, edges) {
  const adjacency = Array.from({ length: cellCount }, () => []);
  for (const pair of edges) {
    const [a, b] = pair;
    if (Number.isInteger(a) && Number.isInteger(b)) {
      adjacency[a].push(b);
      adjacency[b].push(a);
    }
  }
  return adjacency;
}

export function passiveReplay(r, edges, initialIndices) {
  const n = r.cells.length;
  const dt = r.model.stepSeconds;
  const rest = r.model.restMv;
  const start = r.model.startMv;
  const substeps = Math.round((r.timeSeconds[1] - r.timeSeconds[0]) / dt);
  const adjacency = adjacencyFor(r.cells.length, edges);
  const v = new Float64Array(n);
  v.fill(rest);
  initialIndices.forEach((i) => {
    v[i] = start;
  });
  const deriv = (values, out) => {
    out.fill(0);
    for (let i = 0; i < n; i += 1) {
      let gap = 0;
      for (const j of adjacency[i]) gap += r.model.coupledS * (values[j] - values[i]);
      out[i] = (r.model.leakS * (rest - values[i]) + gap) / r.model.capacitanceF;
    }
  };
  const history = [Array.from(v)];
  const k1 = new Float64Array(n);
  const k2 = new Float64Array(n);
  const predicted = new Float64Array(n);
  for (let sample = 1; sample < r.timeSeconds.length; sample += 1) {
    for (let step = 0; step < substeps; step += 1) {
      deriv(v, k1);
      for (let i = 0; i < n; i += 1) predicted[i] = v[i] + dt * k1[i];
      deriv(predicted, k2);
      for (let i = 0; i < n; i += 1) v[i] += (dt * (k1[i] + k2[i])) / 2;
    }
    history.push(Array.from(v));
  }
  return history;
}
