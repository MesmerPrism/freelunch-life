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

Open [the conference demo](quest/?conference=1) in Quest Browser, then
choose **Enter VR**. Wiring compares all 3,680 distance-based contacts
with the 2,218 contacts that remain after removing cross-depth links.
Both graphs use the same 859 cells and the same pulse on 42 surface
cells. Every cell has a link in both cases. The chart plots the first
240 ms of mean voltage rise across 14 core cells. **Show links** reveals
both graphs. Slicing changes the view while each model uses its full graph.

In the browser's **Wiring view** menu, **Degree-matched · side pulse**
and **Degree-matched · pole pulse** hold the number of links per cell fixed
and move the same stimulus for both cases. That comparison uses the
independently checked edge lists and pulse indices linked above. The
original equal-link result is available under **Submitted results**.

In **Submitted results**, Mixed depths samples 2,218 links from the full 3,680-link graph with seed 713.
The sample matches the total link count and can change each cell's number of
links. Cells 446, 451 and 716 have zero links in that sample. The within-layer
case has zero unlinked cells. Pale rims mark zero-degree cells when the links
are visible. A cut or foreground cells can conceal other links in the view.

In [conference Growth](quest/?conference=1&chapter=growth), live modeled
voltage carries forward as the geometry interpolates between saved stages
and inferred contacts change. [Ion-resolved Growth](quest/?tour=1&chapter=growth-ionic)
in the full walkthrough shows precomputed sodium and potassium membrane
dynamics with recurring surface pulses and changing contacts across 24
simulated hours. Retained cells carry their electrical state across the saved stages.
The full walkthrough also includes
[Parent to daughter](quest/?tour=1&chapter=division), which follows one
parent into its daughter and carries modeled voltage across the birth. The
[publication library](quest/library.html) provides separate morphology previews.
See the [replay data and source checks](quest/data/README.md).
