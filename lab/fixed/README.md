# Fixed spheroid viewer

Embed URL: `lab/fixed/index.html?mode=passive` or `lab/fixed/index.html?mode=stimulus`.

This child is static and same-origin. It fetches only the public `data/fixed-replay.json` and `data/degree-matched-edge-lists.json` fixtures. The viewport uses the stored PhysiCell coordinates and exact graph edges with a vendored Three.js renderer when WebGL is available, plus a clearly labelled depth-sorted canvas fallback. Both renderers support pointer orbit/zoom/pan, cell picking, layer slicing, trace readout, and keyboard cell navigation. Stimulus and passive traces are computed in-browser with the stored uniform RC parameters and 0.5 ms midpoint/Heun steps, sampled at the fixture's 8 ms display interval. Graph edges are unweighted; `contactFactor` is used only by the source geometry eligibility calculation.

The footer exposes the model parameters and source status; the UI explicitly identifies modelled voltage and does not claim experimental data. A same-origin `freelunch:height` postMessage is sent when ResizeObserver is available. `data-testid="spheroid-workbench"` and `data-viewer-identity` provide stable smoke-test hooks.

Embedded mode is enabled with `&embed=1`; it removes the outer chrome and reports the measured workbench bounding-box height through the same-origin `freelunch:height` message. The vendored Three.js 0.182.0 files and exact MIT notice live in `renderer/vendor/`.

The layer control shows whole cells based on their centre coordinates on the selected side of the Z threshold. Connections follow the same visible-cell mask.

[Renderer source](renderer/renderer.js)

Release SHA-256: 4e225abf001f29519f7162885e2f891485bb67f20fbd4a8715bd0f2bfc2e8ae1

Run the fixed viewer tests with Node from the site repository root.

    node --test lab/fixed/fixed.test.mjs
