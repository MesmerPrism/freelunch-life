(function () {
  'use strict';
  var steps = {
    fixed: {
      label: 'Fixed geometry',
      title: 'Inspect the fixed snapshot',
      summary: 'The 859-cell PhysiCell snapshot opens in the native 3D workspace.',
      route: 'lab/fixed/index.html?mode=passive&embed=1',
      fallback: 'children/fixed.html',
      source:
        'All voltages displayed here are modeled. Project-generated replay: 859 cells, 42 stimulated surface cells, and a 14-cell core.',
      inspector:
        '<h3>Snapshot</h3><p>859 cells · 42 surface targets · 14-cell core</p><div class="inspector-links"><a href="lab/fixed/index.html?mode=passive&embed=1" data-view-route="lab/fixed/index.html?mode=passive&embed=1">Passive geometry</a><a href="lab/fixed/index.html?mode=stimulus&embed=1" data-view-route="lab/fixed/index.html?mode=stimulus&embed=1">Move the stimulus</a><a href="children/fixed.html">Older fixed replay ↗</a></div>',
    },
    stimulus: {
      label: 'Move the stimulus',
      title: 'Compare side and pole locations',
      summary: 'Select a degree-matched graph and inspect two series of sampled peaks.',
      route: 'lab/fixed/index.html?mode=stimulus&embed=1',
      fallback: 'lab/fixed/index.html?mode=stimulus&embed=1',
      source:
        'All voltages displayed here are modeled. These settings keep 2,218 edges and match each cell degree for the graded comparison.',
      inspector:
        '<h3>Sampled peaks</h3><table class="mini-table"><thead><tr><th>cross-layer</th><th>side</th><th>pole</th></tr></thead><tbody><tr><td>0</td><td>2.107</td><td>0.000</td></tr><tr><td>200</td><td>1.806</td><td>0.483</td></tr><tr><td>400</td><td>1.620</td><td>0.749</td></tr><tr><td>800</td><td>1.264</td><td>1.057</td></tr><tr><td>1200</td><td>1.008</td><td>1.530</td></tr></tbody></table><div class="inspector-links"><a href="lab/fixed/index.html?mode=passive&embed=1" data-view-route="lab/fixed/index.html?mode=passive&embed=1">Fixed geometry</a><a href="data/degree-matched-side-pole.json">Source data ↗</a></div>',
    },
    bistability: {
      label: 'Bistability',
      title: 'Explore the voltage model',
      summary: 'Open the standalone viewer with its bistable model preset ready.',
      route: 'children/bistable.html',
      fallback: 'children/bistable.html',
      source:
        'The LeanBio theorem is specific to its equations and coupling assumptions. All voltages displayed here are modeled.',
      inspector:
        '<h3>LeanBio model</h3><p>Preset: bistable · passive option remains available in the viewer.</p><div class="inspector-links"><a href="children/bistable.html">Open bistable viewer ↗</a><a href="https://github.com/fractastical/leanbio/tree/37b99b5bb385779d5e7ed71bc14bfad1b351adac">Pinned proof ↗</a></div>',
    },
    division: {
      label: 'Growth and division',
      title: 'Watch growth, then test one snapshot',
      summary: 'Play the original 24-hour run. Pause to move one cell and compare its contacts and voltage with the original.',
      route: 'lab/tools/growth/index.html',
      fallback: 'lab/tools/growth/index.html',
      source:
        'The growth replay keeps the saved PhysiCell geometry and its modeled voltages. The snapshot comparison starts the same passive pulse in each layout and recalculates electrical contacts from cell positions.',
      inspector:
        '<h3>One saved geometry</h3><p>Choose Compare snapshot while paused. Move one cell, switch between Original and Edited, and read both traces in one chart. Returning to growth clears the edit.</p><div class="inspector-links"><a href="lab/tools/growth/index.html" data-view-route="lab/tools/growth/index.html">Growth and snapshot</a><a href="division.html" data-view-route="division.html">66-minute division</a></div>',
    },
    data: {
      label: 'Try your data',
      title: 'Bring a public example',
      summary: 'Switch between the BETSE and observed-data workspaces, then review the checklist.',
      route: 'lab/tools/betse/index.html',
      fallback: 'lab/tools/betse/index.html',
      source:
        'Public example routes are provided for reproducible exploration. Use the checklist, source specifications, and rerun receipt before comparing a new dataset.',
      inspector:
        '<h3>Data checklist</h3><ul class="plain-list"><li>input data and units</li><li>source specification</li><li>model and graph settings</li><li>run receipt</li></ul><div class="inspector-links"><a href="lab/tools/betse/index.html" data-view-route="lab/tools/betse/index.html">BETSE example</a><a href="lab/tools/observed/index.html" data-view-route="lab/tools/observed/index.html">Microscopy example</a><a href="RERUN.md">Rerun instructions ↗</a><a href="https://github.com/MesmerPrism/freelunch-life/issues/new">Share a public workflow ↗</a></div>',
    },
  };
  var order = ['fixed', 'stimulus', 'bistability', 'division', 'data'];
  var iframe = document.getElementById('native-viewer'),
    title = document.querySelector('[data-step-title]'),
    label = document.querySelector('[data-step-label]'),
    summary = document.querySelector('[data-step-summary]'),
    open = document.querySelector('[data-open-link]'),
    fallback = document.querySelector('[data-fallback-link]'),
    inspector = document.querySelector('[data-inspector]'),
    source = document.querySelector('[data-source]'),
    count = document.querySelector('[data-mobile-count]'),
    prev = document.querySelector('[data-prev]'),
    next = document.querySelector('[data-next]');
  function current() {
    var key = location.hash.slice(1).toLowerCase();
    return steps[key] ? key : 'fixed';
  }
  function loadRoute(route) {
    iframe.src = route;
    open.href = route;
    fallback.href = route;
    iframe.focus({ preventScroll: true });
  }
  function update(key, replace) {
    var s = steps[key],
      i = order.indexOf(key);
    if (replace) history.replaceState(null, '', '#' + key);
    else if (location.hash !== '#' + key) history.pushState(null, '', '#' + key);
    document.querySelectorAll('[data-step]').forEach(function (b) {
      var active = b.getAttribute('data-step') === key;
      b.setAttribute('aria-current', active ? 'true' : 'false');
    });
    label.textContent = String(i + 1).padStart(2, '0') + ' / ' + s.label;
    title.textContent = s.title;
    summary.textContent = s.summary;
    open.href = s.route;
    fallback.href = s.fallback;
    inspector.innerHTML = s.inspector;
    source.textContent = s.source;
    count.textContent = String(i + 1).padStart(2, '0') + ' / 05';
    prev.disabled = i === 0;
    next.disabled = i === order.length - 1;
    iframe.title = 'Native 3D spheroid workspace — ' + s.label;
    if (iframe.getAttribute('src') !== s.route) loadRoute(s.route);
    document.title = s.label + ' | Voltage through a spheroid | freelunch.life';
    inspector.querySelectorAll('[data-view-route]').forEach(function (link) {
      link.addEventListener('click', function (event) {
        event.preventDefault();
        loadRoute(link.getAttribute('data-view-route'));
      });
    });
  }
  document.querySelectorAll('[data-step]').forEach(function (b) {
    b.addEventListener('click', function () {
      update(b.getAttribute('data-step'), false);
      document.getElementById('walkthrough').scrollIntoView({ block: 'start' });
    });
  });
  prev.addEventListener('click', function () {
    var i = order.indexOf(current());
    if (i > 0) update(order[i - 1], false);
  });
  next.addEventListener('click', function () {
    var i = order.indexOf(current());
    if (i < order.length - 1) update(order[i + 1], false);
  });
  window.addEventListener('hashchange', function () {
    update(current(), true);
  });
  window.addEventListener('popstate', function () {
    update(current(), true);
  });
  window.addEventListener('message', function (event) {
    if (event.source !== iframe.contentWindow || event.origin !== location.origin) return;
    var d = event.data || {};
    if (d.type === 'freelunch:height' && Number.isFinite(d.height)) {
      var isGrowth = new URL(iframe.src, location.href).pathname.endsWith('/lab/tools/growth/index.html');
      var height = Math.max(480, Math.min(isGrowth ? 2400 : 1200, Math.round(d.height)));
      if (Math.abs(iframe.getBoundingClientRect().height - height) > 2)
        iframe.style.height = height + 'px';
    }
  });
  update(current(), true);
})();
