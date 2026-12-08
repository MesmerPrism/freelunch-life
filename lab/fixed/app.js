(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const embedded = params.get('embed') === '1';
  document.documentElement.classList.toggle('embedded', embedded);
  const canvas = $('viewport');
  const traceCanvas = $('trace');
  const state = {
    mode: params.get('mode') === 'stimulus' ? 'stimulus' : 'passive',
    graph: 'full',
    patch: 'side',
    time: 0,
    selected: 407,
    playing: false,
    slice: false,
    sliceZ: 110,
    view: 'all',
    edges: false,
    yaw: 0.45,
    pitch: -0.18,
    zoom: 1,
    panX: 0,
    panY: 0,
    drag: null,
    replay: null,
    degreeCases: [],
    renderer: null,
    renderMode: 'fallback',
    computed: new Map(),
  };

  const fmt = (n, d = 3) => Number(n).toFixed(d);
  const patchIndices = () =>
    state.patch === 'side' ? state.replay.sideInitialIndices : state.replay.poleInitialIndices;
  const patchLabel = () => (state.patch === 'side' ? 'Side −X' : '+Z pole');
  const graphEdges = () => {
    const r = state.replay;
    if (state.mode === 'passive') {
      return state.graph === 'full'
        ? r.edges
        : state.graph === 'within'
          ? r.topology.layerLimited.edges
          : state.graph === 'equal'
            ? r.topology.edgeMatched.edges
            : [];
    }
    if (state.graph === '0') return r.topology.layerLimited.edges;
    return (
      state.degreeCases.find((item) => String(item.cross_layer_edges) === state.graph)?.edges || []
    );
  };
  const graphLabel = () =>
    state.mode === 'passive'
      ? {
          full: 'Full replay',
          within: 'Within layer',
          equal: 'Equal-edge reference',
          zero: 'Zero active edges',
        }[state.graph] || state.graph
      : state.graph === '0'
        ? '0 cross-layer · within-layer original'
        : `${state.graph} cross-layer`;

  function validateFixture(replay, matched) {
    const required = [
      'source',
      'model',
      'cells',
      'edges',
      'topology',
      'timeSeconds',
      'offMv',
      'onMv',
    ];
    if (
      !required.every((key) => key in replay) ||
      !Array.isArray(replay.cells) ||
      replay.cells.length !== 859
    )
      throw new Error('fixed-replay schema mismatch');
    if (
      !Array.isArray(replay.timeSeconds) ||
      replay.timeSeconds.length !== 101 ||
      replay.timeSeconds.at(-1) !== 0.8
    )
      throw new Error('time axis mismatch');
    for (const key of ['offMv', 'onMv'])
      if (
        !Array.isArray(replay[key]) ||
        replay[key].length !== 101 ||
        replay[key].some((row) => !Array.isArray(row) || row.length !== 859)
      )
        throw new Error(`${key} shape mismatch`);
    for (const key of ['layerLimited', 'edgeMatched'])
      if (
        !Array.isArray(replay.topology[key]?.edges) ||
        !Array.isArray(replay.topology[key]?.voltageMv)
      )
        throw new Error(`topology ${key} mismatch`);
    if (
      !Array.isArray(matched.side_initial_indices) ||
      !Array.isArray(matched.pole_initial_indices) ||
      matched.side_initial_indices.length !== 42 ||
      matched.pole_initial_indices.length !== 42
    )
      throw new Error('patch schema mismatch');
    if (
      !Array.isArray(matched.cases) ||
      matched.cases.length !== 4 ||
      matched.cases.some((item) => !Array.isArray(item.edges) || item.edges.length !== 2218)
    )
      throw new Error('degree-matched schema mismatch');
  }

  function adjacencyFor(edges) {
    const adjacency = Array.from({ length: state.replay.cells.length }, () => []);
    for (const pair of edges) {
      const [a, b] = pair;
      if (Number.isInteger(a) && Number.isInteger(b)) {
        adjacency[a].push(b);
        adjacency[b].push(a);
      }
    }
    return adjacency;
  }

  function simulate(edges, initialIndices) {
    const r = state.replay;
    const n = r.cells.length;
    const dt = r.model.stepSeconds;
    const rest = r.model.restMv;
    const start = r.model.startMv;
    const substeps = Math.round((r.timeSeconds[1] - r.timeSeconds[0]) / dt);
    const adjacency = adjacencyFor(edges);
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

  function traceData() {
    const key = `${state.mode}:${state.graph}:${state.patch}`;
    if (!state.computed.has(key)) {
      const r = state.replay;
      const source =
        state.mode === 'passive' && state.patch === 'side' && state.graph === 'full'
          ? r.onMv
          : state.mode === 'passive' && state.patch === 'side' && state.graph === 'within'
            ? r.topology.layerLimited.voltageMv
            : state.mode === 'passive' && state.patch === 'side' && state.graph === 'equal'
              ? r.topology.edgeMatched.voltageMv
              : null;
      state.computed.set(key, source || simulate(graphEdges(), patchIndices()));
    }
    return state.computed.get(key);
  }

  function responseSummary() {
    const r = state.replay;
    const history = traceData();
    const core = r.topology.coreIndices;
    let peak = -Infinity;
    let peakAt = 0;
    history.forEach((row, ti) => {
      const mean = core.reduce((sum, i) => sum + row[i] - r.model.restMv, 0) / core.length;
      if (mean > peak) {
        peak = mean;
        peakAt = r.timeSeconds[ti];
      }
    });
    const patchPeak = Math.max(
      ...history.flatMap((row) => patchIndices().map((i) => row[i] - r.model.restMv)),
    );
    return { peak, peakAt, patchPeak };
  }

  function projected(cell, w, h) {
    const [x0, y0, z0] = cell.xyz;
    const cy = Math.cos(state.yaw),
      sy = Math.sin(state.yaw),
      cp = Math.cos(state.pitch),
      sp = Math.sin(state.pitch);
    const x = x0 * cy - z0 * sy,
      y = y0,
      z = x0 * sy + z0 * cy;
    const yy = y * cp - z * sp,
      zz = y * sp + z * cp;
    const scale = (Math.min(w, h) / 225) * state.zoom;
    return {
      x: w / 2 + state.panX + x * scale,
      y: h / 2 + state.panY - yy * scale,
      z: zz,
      rad: Math.max(1.7, cell.radius * scale * (1.1 - zz / 650)),
    };
  }
  function visibleIndices() {
    const r = state.replay;
    return r.cells
      .map((cell, i) => i)
      .filter((i) => {
        const c = r.cells[i];
        if (state.view === 'core' && !r.topology.coreIndices.includes(i)) return false;
        if (state.view === 'seeds' && !patchIndices().includes(i)) return false;
        return !state.slice || c.xyz[2] <= state.sliceZ;
      });
  }
  function fallbackColor(delta) {
    const t = Math.max(0, Math.min(1, delta / 3));
    const a = [38, 111, 130],
      b = [226, 164, 57];
    return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
  }
  function drawFallback() {
    const dpr = window.devicePixelRatio || 1,
      w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const r = state.replay;
    const values = traceData()[state.time];
    const visible = new Set(visibleIndices());
    const projectedCells = r.cells
      .map((c, i) => ({ i, ...projected(c, w, h) }))
      .filter((item) => visible.has(item.i))
      .sort((a, b) => a.z - b.z);
    if (state.edges) {
      const byId = new Map(projectedCells.map((item) => [item.i, item]));
      ctx.strokeStyle = 'rgba(107, 197, 205, .25)';
      ctx.lineWidth = 0.55;
      for (const [a, b] of graphEdges()) {
        const A = byId.get(a),
          B = byId.get(b);
        if (!A || !B) continue;
        ctx.beginPath();
        ctx.moveTo(A.x, A.y);
        ctx.lineTo(B.x, B.y);
        ctx.stroke();
      }
    }
    for (const item of projectedCells) {
      const delta = Math.max(0, values[item.i] - r.model.restMv);
      ctx.beginPath();
      ctx.arc(item.x, item.y, item.rad, 0, Math.PI * 2);
      ctx.fillStyle = fallbackColor(delta);
      ctx.fill();
      ctx.strokeStyle = 'rgba(117, 220, 224, .32)';
      ctx.lineWidth = 0.45;
      ctx.stroke();
    }
    if (state.slice) {
      ctx.strokeStyle = 'rgba(181, 225, 222, .48)';
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(0, h / 2 + state.panY);
      ctx.lineTo(w, h / 2 + state.panY);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const selected = projectedCells.find((item) => item.i === state.selected);
    if (selected) {
      ctx.beginPath();
      ctx.arc(selected.x, selected.y, selected.rad + 1, 0, Math.PI * 2);
      ctx.strokeStyle = '#2b1730';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = '#ff63ca';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  function renderScene() {
    const r = state.replay;
    const visible = visibleIndices();
    const values = traceData()[state.time];
    const edgeList = state.edges ? graphEdges() : [];
    if (state.renderer) {
      const centerZ = r.cells.reduce((sum, c) => sum + c.xyz[2], 0) / r.cells.length;
      state.renderer.draw({
        values,
        restMv: r.model.restMv,
        colorMax: r.model.restMv + 3,
        edges: edgeList,
        visible,
        selected: state.selected,
        yaw: state.yaw,
        pitch: state.pitch,
        zoom: state.zoom,
        panX: state.panX,
        panY: state.panY,
        sliceZ: state.slice ? state.sliceZ - centerZ : null,
        connections: false,
      });
    } else drawFallback();
  }

  function drawTrace() {
    const dpr = window.devicePixelRatio || 1,
      w = traceCanvas.clientWidth,
      h = traceCanvas.clientHeight;
    if (!w || !h) return;
    if (traceCanvas.width !== w * dpr || traceCanvas.height !== h * dpr) {
      traceCanvas.width = w * dpr;
      traceCanvas.height = h * dpr;
    }
    const c = traceCanvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const r = state.replay;
    const values = traceData().map((row) => row[state.selected] - r.model.restMv);
    const max = Math.max(2, ...values),
      min = Math.min(0, ...values),
      px = 12,
      py = 10;
    c.strokeStyle = '#d5ddda';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(px, py);
    c.lineTo(px, h - py);
    c.lineTo(w - px, h - py);
    c.stroke();
    c.strokeStyle = state.mode === 'stimulus' ? '#d18a28' : '#2e8c99';
    c.lineWidth = 2;
    c.beginPath();
    values.forEach((v, i) => {
      const x = px + (i / (values.length - 1)) * (w - px * 2),
        y = h - py - ((v - min) / (max - min || 1)) * (h - py * 2);
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    });
    c.stroke();
    const marker = px + (state.time / (values.length - 1)) * (w - px * 2);
    c.strokeStyle = '#e5a13b';
    c.setLineDash([3, 3]);
    c.beginPath();
    c.moveTo(marker, py);
    c.lineTo(marker, h - py);
    c.stroke();
    c.setLineDash([]);
  }

  function updateInspector() {
    const r = state.replay,
      c = r.cells[state.selected],
      value = traceData()[state.time][state.selected] - r.model.restMv,
      summary = responseSummary();
    $('selectedTitle').textContent = `Cell ${c.id}`;
    $('selectedVoltage').textContent = fmt(value);
    $('positionValue').textContent = c.xyz.map((n) => fmt(n, 1)).join(' / ') + ' µm';
    $('radiusValue').textContent = fmt(c.radius, 2) + ' µm';
    $('layerValue').textContent = fmt(c.xyz[2], 1) + ' µm';
    $('degreeValue').textContent = graphEdges().filter(
      ([a, b]) => a === state.selected || b === state.selected,
    ).length;
    const side = r.sideInitialIndices.includes(state.selected),
      pole = r.poleInitialIndices.includes(state.selected);
    $('seedValue').textContent = side
      ? 'side −X'
      : pole
        ? '+Z pole'
        : r.topology.coreIndices.includes(state.selected)
          ? 'core'
          : '—';
    $('currentValue').textContent = fmt(value) + ' mV ΔV';
    $('timeValue').textContent = fmt(r.timeSeconds[state.time] * 1000, 1) + ' ms';
    $('peakSummary').textContent =
      `Core peak ${fmt(summary.peak)} mV ΔV @ ${fmt(summary.peakAt * 1000, 0)} ms · patch ${fmt(summary.patchPeak)} mV`;
    const neighbors = new Set();
    graphEdges().forEach(([a, b]) => {
      if (a === state.selected) neighbors.add(b);
      if (b === state.selected) neighbors.add(a);
    });
    $('neighborCount').textContent = neighbors.size;
    $('neighborList').textContent = neighbors.size
      ? [...neighbors]
          .slice(0, 18)
          .map((i) => `#${r.cells[i].id}`)
          .join('  ·  ')
      : 'No exact contacts in this graph.';
    $('identity').textContent = `fixture: ${state.mode}/${state.graph}/${state.patch}`;
    document.documentElement.dataset.viewerIdentity = `fixed-spheroid-${state.mode}-${state.graph}-${state.patch}`;
    renderCells();
    drawTrace();
    renderScene();
  }

  function renderCells() {
    const q = $('cellSearch').value.trim().toLowerCase(),
      r = state.replay;
    const list = r.cells
      .map((c, i) => ({ c, i }))
      .filter(
        ({ c, i }) =>
          !q ||
          c.id.toLowerCase().includes(q) ||
          (patchIndices().includes(i) && 'patch'.includes(q)),
      )
      .slice(0, 180);
    $('cellList').innerHTML = list
      .map(({ c, i }) => {
        const badge = r.sideInitialIndices.includes(i)
          ? 'side'
          : r.poleInitialIndices.includes(i)
            ? 'pole'
            : r.topology.coreIndices.includes(i)
              ? 'core'
              : '';
        return `<button class="cell-row ${i === state.selected ? 'selected' : ''}" data-cell="${i}" type="button" aria-pressed="${i === state.selected}"><span>#${c.id}</span><em>${badge}</em></button>`;
      })
      .join('');
  }
  function renderCases() {
    const cases =
      state.mode === 'passive'
        ? [
            ['full', 'Full replay', state.replay.edges.length],
            ['within', 'Within layer', state.replay.topology.layerLimited.edges.length],
            ['equal', 'Equal-edge reference', state.replay.topology.edgeMatched.edges.length],
            ['zero', 'Zero active edges', 0],
          ]
        : [
            ['0', '0 cross-layer · within layer', state.replay.topology.layerLimited.edges.length],
            ...[200, 400, 800, 1200].map((n) => [String(n), `${n} cross-layer`, 2218]),
          ];
    $('caseList').innerHTML = cases
      .map(
        ([id, label, count]) =>
          `<button class="case-button ${state.graph === id ? 'active' : ''}" data-case="${id}" type="button" aria-pressed="${state.graph === id}"><span>${label}</span><span>${count.toLocaleString()} e</span></button>`,
      )
      .join('');
    $('topologyCount').textContent = graphEdges().length.toLocaleString();
  }
  function updateModeUI() {
    $('modeLabel').textContent = state.mode === 'passive' ? 'PASSIVE REPLAY' : 'STIMULUS GRAPH';
    $('modeChip').textContent = state.mode.toUpperCase();
    $('modeTitle').textContent =
      state.mode === 'passive'
        ? 'Voltage through a spheroid'
        : 'Stimulus coupling through a spheroid';
    $('modeDescription').textContent =
      state.mode === 'passive'
        ? 'Patch-specific passive RC response on the fixed geometry.'
        : 'Compare within-layer and degree-matched graphs with explicit Heun integration.';
    $('runCopy').textContent =
      state.mode === 'passive'
        ? 'Unweighted passive RC graph; zero-edge retains a decaying initial patch.'
        : 'Exact side/ +Z pole patch and edge fixtures; no temporal smoothing.';
    for (const [id, on] of [
      ['passiveButton', state.mode === 'passive'],
      ['stimulusButton', state.mode === 'stimulus'],
      ['sideButton', state.patch === 'side'],
      ['poleButton', state.patch === 'pole'],
    ]) {
      $(id).classList.toggle('selected', on);
      $(id).setAttribute('aria-pressed', on);
    }
    renderCases();
    updateInspector();
  }

  function fallbackPick(clientX, clientY) {
    const rect = canvas.getBoundingClientRect(),
      w = rect.width,
      h = rect.height,
      visible = new Set(visibleIndices());
    const values = traceData()[state.time];
    return (
      state.replay.cells
        .map((c, i) => ({ i, ...projected(c, w, h), v: values[i] }))
        .filter((item) => visible.has(item.i))
        .sort((a, b) => b.z - a.z)
        .find(
          (item) =>
            Math.hypot(item.x - (clientX - rect.left), item.y - (clientY - rect.top)) <=
            item.rad + 4,
        )?.i ?? null
    );
  }
  function bind() {
    $('passiveButton').onclick = () => {
      state.mode = 'passive';
      state.graph = 'full';
      updateModeUI();
    };
    $('stimulusButton').onclick = () => {
      state.mode = 'stimulus';
      state.graph = '0';
      updateModeUI();
    };
    $('sideButton').onclick = () => {
      state.patch = 'side';
      state.computed.clear();
      updateModeUI();
    };
    $('poleButton').onclick = () => {
      state.patch = 'pole';
      state.computed.clear();
      updateModeUI();
    };
    $('playButton').onclick = () => {
      state.playing = !state.playing;
      $('playButton').setAttribute('aria-pressed', state.playing);
      $('playButton').innerHTML = state.playing ? 'Ⅱ <span>Pause</span>' : '▶ <span>Play</span>';
      if (state.playing) requestAnimationFrame(frame);
    };
    $('resetButton').onclick = () => {
      state.time = 0;
      state.playing = false;
      $('timeline').value = 0;
      $('playButton').setAttribute('aria-pressed', 'false');
      $('playButton').innerHTML = '▶ <span>Play</span>';
      updateInspector();
    };
    $('timeline').oninput = (event) => {
      state.time = +event.target.value;
      updateInspector();
    };
    $('sliceToggle').onchange = (event) => {
      state.slice = event.target.checked;
      $('sliceRow').hidden = !state.slice;
      renderScene();
    };
    $('sliceRange').oninput = (event) => {
      state.sliceZ = +event.target.value;
      $('sliceValue').textContent = `${state.sliceZ >= 0 ? '+' : ''}${state.sliceZ} µm`;
      renderScene();
    };
    $('edgeToggle').onchange = (event) => {
      state.edges = event.target.checked;
      renderScene();
    };
    $('viewSelect').onchange = (event) => {
      state.view = event.target.value;
      renderScene();
    };
    $('cellSearch').oninput = renderCells;
    $('caseList').onclick = (event) => {
      const button = event.target.closest('[data-case]');
      if (!button) return;
      state.graph = button.dataset.case;
      updateModeUI();
    };
    $('cellList').onclick = (event) => {
      const button = event.target.closest('[data-cell]');
      if (!button) return;
      state.selected = +button.dataset.cell;
      updateInspector();
    };
    $('focusList').onclick = () => $('cellSearch').focus();
    canvas.addEventListener('pointerdown', (event) => {
      canvas.setPointerCapture(event.pointerId);
      state.drag = {
        x: event.clientX,
        y: event.clientY,
        yaw: state.yaw,
        pitch: state.pitch,
        panX: state.panX,
        panY: state.panY,
        shift: event.shiftKey,
      };
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!state.drag) return;
      const dx = event.clientX - state.drag.x,
        dy = event.clientY - state.drag.y;
      if (state.drag.shift) {
        state.panX = state.drag.panX + dx;
        state.panY = state.drag.panY + dy;
      } else {
        state.yaw = state.drag.yaw + dx * 0.008;
        state.pitch = Math.max(-1.3, Math.min(1.3, state.drag.pitch + dy * 0.008));
      }
      renderScene();
    });
    canvas.addEventListener('pointerup', (event) => {
      const drag = state.drag;
      state.drag = null;
      if (!drag || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 6) return;
      const picked = state.renderer
        ? state.renderer.pick(event.clientX, event.clientY)
        : fallbackPick(event.clientX, event.clientY);
      if (Number.isInteger(picked)) {
        state.selected = picked;
        updateInspector();
      }
    });
    canvas.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        state.zoom = Math.max(0.6, Math.min(2.2, state.zoom * (event.deltaY > 0 ? 0.92 : 1.08)));
        renderScene();
      },
      { passive: false },
    );
    canvas.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault();
        state.selected = (state.selected + 1) % state.replay.cells.length;
        updateInspector();
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault();
        state.selected =
          (state.selected - 1 + state.replay.cells.length) % state.replay.cells.length;
        updateInspector();
      }
      if (event.key === ' ') {
        event.preventDefault();
        $('playButton').click();
      }
    });
    window.addEventListener('resize', () => {
      renderScene();
      drawTrace();
    });
  }
  function frame() {
    if (!state.playing) return;
    state.time = (state.time + 1) % 101;
    $('timeline').value = state.time;
    updateInspector();
    setTimeout(() => requestAnimationFrame(frame), 45);
  }
  async function loadRenderer() {
    try {
      const module = await import('./renderer/renderer.js');
      state.renderer = module.createSpheroidRenderer(canvas, state.replay.cells);
      state.renderMode = 'webgl';
      $('rendererStatus').textContent =
        'WEBGL · DRAG orbit · SHIFT+DRAG pan · WHEEL zoom · CLICK select';
    } catch (error) {
      state.renderer = null;
      state.renderMode = 'fallback';
      $('rendererStatus').textContent =
        '2D FALLBACK · DRAG orbit · SHIFT+DRAG pan · WHEEL zoom · CLICK select';
      $('fallbackNote').hidden = false;
      console.warn('WebGL renderer unavailable; using public canvas fallback.', error);
    }
  }
  function reportHeight() {
    if (!embedded || !window.parent || window.parent === window) return;
    const report = () =>
      window.parent.postMessage(
        {
          type: 'freelunch:height',
          height: Math.ceil(document.querySelector('.workbench').getBoundingClientRect().height),
        },
        location.origin,
      );
    if (window.ResizeObserver)
      new ResizeObserver(report).observe(document.querySelector('.workbench'));
    report();
  }
  async function init() {
    try {
      const [replay, matched] = await Promise.all([
        fetch('../../data/fixed-replay.json').then((response) => response.json()),
        fetch('../../data/degree-matched-edge-lists.json').then((response) => response.json()),
      ]);
      validateFixture(replay, matched);
      state.replay = replay;
      state.degreeCases = matched.cases;
      state.replay.sideInitialIndices = matched.side_initial_indices;
      state.replay.poleInitialIndices = matched.pole_initial_indices;
      state.replay.topology.coreIndices = replay.topology.coreIndices;
      document.documentElement.classList.toggle('embedded', embedded);
      $('loadState').textContent = `${replay.cells.length} cells · fixture ready`;
      if (embedded) document.body.classList.add('embedded');
      bind();
      await loadRenderer();
      updateModeUI();
      reportHeight();
    } catch (error) {
      $('loadState').textContent = 'Fixture unavailable';
      $('fallbackNote').hidden = false;
      console.error(error);
    }
  }
  init();
})();
