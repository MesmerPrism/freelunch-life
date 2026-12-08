# WebXR replay data

`growth.json` uses nine saved geometries from a separate 24-hour
PhysiCell cancer–immune sample, spaced 3 h apart. Each growth stage shows the
saved passive RC **0.16 s** readout for Full 3D coupling and GJ off. Both
conditions use the same prescribed growth geometry. The modeled voltages
have no feedback into the growth in this replay. The growth clock is in hours.

`division.json` uses ten captured geometries from the verified continuous
PhysiVolt replay of 210 → 327. Its electrical clock spans **24 s**, with
distinct before and after samples at **12 s** and 100 ms modeled sampling.
The Full 3D condition uses the captured replay's inferred contact graph.
The GJ-off condition uses zero electrical edges. Geometry is held between
captures and both conditions use the same morphology.

The export preserves the source cell coordinates, radii, stable IDs and
saved voltage precision. Shared segment clocks use the incoming geometry,
with both native voltage states retained at the birth. The shipped files
contain the modeled viewer data and brief source labels.

## Input verification and regeneration

| Input | SHA-256 |
| --- | --- |
| Growth replay | `ba2ff919ca686d01ce91e05abdc34e1d4805cfb9fe835e0f18295cb652c7b7b1` |
| Growth coupled receipt | `ee232218a4776d182ea0cbe60f48fbbe78b842f02c42c774025b0de775b3e476` |
| Growth uncoupled receipt | `8f2d0c5fd28c07195302b9a7494d96b5e465287b866090f782750c6e872d3669` |
| Division replay | `5259f98d8362ee05696abf0db1e4fa87cdccef33e93cc6072ffe0bb696e6a78d` |
| Division captured geometry | `f4c195d6687124ca2e8060c6ce929e2564e8714be46c70c9602d36bc8004791c` |
| Division checks | `7fd4b71d381fa9a8e07c55b418d3a960c933ac26f51f9ea6759873d017bce538` |

Run the exporter with the verified source directories. The Growth directory
contains `growth-replay.json` and both `growth-*-receipt.json` files.
The Division directory contains `manifest.json`, `replay.json`,
`geometry.json`, and `checks.json`.

```text
python tools/export-quest-replays.py --growth-input-dir <growth-directory> --division-bundle-dir <division-directory>
```

## Publication model library

`publication-physicelldfba.json` adapts three saved snapshots from the
PhysiCelldFBA tumour run `TUM-DT125_dt0.00125_s50`. The native XML/MAT
members supply the 540, 600 and 900 min clocks, cell IDs, positions and
volumes. The conversion computes sphere radii from those volumes and
preserves the 3D positions. The viewer's zero placeholders are display
values. The fixture contains morphology without voltage or contact edges.

Source by Miguel Ponce de León, Marco Ruscone, Othmane Hayoun Mya and
Alfonso Valencia, *PhysiCelldFBA: simulation outputs of the revised
manuscript*. [Deposit and attribution](https://doi.org/10.5281/zenodo.24093301) ·
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

To regenerate the publication fixture, add
`--physicelldfba-input-dir <verified-excerpt-directory>` to the exporter
command. This optional mode uses SciPy and verifies the six native members
against the excerpt's `SOURCE-MANIFEST.json`.

The [Cramer](https://doi.org/10.5281/zenodo.20148946) and
[Metzcar](https://doi.org/10.5281/zenodo.13770006) deposits are source links
in the library. Their inspected geometry is planar.

`publication-evo-nano.json` adapts one complete published 3D snapshot at
720 min. It preserves all 5,004 native coordinates and row labels in this
frame. The archive leaves spatial units unspecified. A uniform radius of
4 archive-coordinate units renders each position as a display sphere.
Selection IDs refer only to this snapshot. This single-snapshot view
contains morphology and uses zero placeholders for the viewer.

Source by Balaz Igor, *EVO-NANO modified PhysiCell simulation run with 10K
vasculature agents*. [Deposit and attribution](https://doi.org/10.5281/zenodo.3385401) ·
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

The exporter uses bytes 1,288,070 through 1,610,164 of the verified excerpt
`PhysiCell_CSC_vasculature_output.first-five-frames.csv` (SHA-256
`419c48d4f3ea75654704cdf179858817d81613d24d6d61db30c2a23133a08c06`) as
identified in its `ATTRIBUTION.json`.

```text
python tools/export-quest-replays.py --evo-nano-input-dir <verified-excerpt-directory>
```
