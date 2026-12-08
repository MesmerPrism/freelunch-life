# Rerun the verified passive graph comparison

This public route contains the project-generated fixed replay, exact degree-matched edge lists, result summaries, receipt, and standalone verifier. The smallest direct downloads are [`fixed-replay.json`](data/fixed-replay.json), [`degree-matched-edge-lists.json`](data/degree-matched-edge-lists.json), [`degree-matched-side-pole.json`](data/degree-matched-side-pole.json), [`fixed-graph-readback.json`](data/fixed-graph-readback.json), and [`verify_fixed_graph_readback.py`](tools/verify_fixed_graph_readback.py). The repository source ZIP is available from [GitHub](https://github.com/MesmerPrism/freelunch-life/archive/refs/heads/main.zip).

Install Python with NumPy and SciPy, then run from the repository root:

The eight equal-edge verification input is [`submitted-eight-seeds-verification.json`](data/submitted-eight-seeds-verification.json).

```text
python tools/verify_fixed_graph_readback.py --replay data/fixed-replay.json --edge-lists data/degree-matched-edge-lists.json --qa data/degree-matched-side-pole.json --eight-qa data/submitted-eight-seeds-verification.json --out verified-graphs.json
```

A successful run prints `PASS` and checks four degree-matched cases plus the eight original equal-edge cases. The JSON result used by the homepage is `data/degree-matched-side-pole.json`. The displayed graph is a readback of modeled voltage.

For the older fixed viewer's sampled traces, `tools/replay_readout.py` can read `data/fixed-replay.json`; its output is likewise a modeled-output readback. The original viewer remains at [`division.html`](division.html), including its existing public division data and methods links.

## Quest replay viewer

Open [the fixed conference comparison](quest/?mode=topology&case=matched)
in Quest Browser, then choose **Enter VR**. The mixed-depth and within-layer
conditions use the same 859 cells, stimulus and total link count. The trigger
selects a cell. Move the thumbstick to open or close the slice. The panel
contains Play, Compare and Reset.

The [Growth](quest/?mode=growth) and [Parent to daughter](quest/?mode=division)
routes use the same controls. Growth switches between saved stages of a
prescribed simulation. The division mode follows one parent into its daughter
and carries modeled voltage across the birth. The
[publication library](quest/library.html) provides separate morphology previews.
See the [replay data and source checks](quest/data/README.md).
