# WebXR replay data

`growth.json` contains nine saved geometries from a 24-hour PhysiCell
cancer–immune sample, spaced 3 h apart. Motion between saves is interpolated
by stable cell ID. Both electrical conditions use the same geometry.

**Live** integrates a passive RC model in a worker. It uses the original
Growth parameters (rest −70 mV, capacitance 10 pF, leak 0.02 nS, coupled
junction 0.75 nS). A 1 nS applied conductance toward −38 mV drives the same
42 initially leftmost cells for 128 ms every 720 modeled ms. This repeated
surface stimulus makes the response visible. Coupled and zero-edge conditions
each carry their own state by cell ID. New IDs appear electrically at the
saved boundary, start at rest, and have no inferred parent.
While a cell fades in before that boundary, its coupled-view display borrows
the mean current voltage color of active neighbors from its first saved
contact list. The uncoupled view and cells with no active neighbors use the
rest color. At electrical entry the coupled-view tint eases into the solved
color over 32 modeled ms. The solver and voltage traces retain the original
rest initialization and subsequent values.

At exact saves, the solver uses the archived graph. Between them it infers
contacts every 32 electrical ms from the interpolated geometry of persistent
cells and the last saved geometry of departing cells. The rule is a center
distance at most 1.06 times the sum of the radii. Contacts are held between
updates. This inferred graph matches all nine archived graphs at the saved
geometries. Eight 3 h geometry intervals run over 3.072 s on an illustrative
electrical clock. The color scale spans −70 to −52 mV to make spread visible.
Selected-cell values and traces retain the full modeled voltage.

**Saved** compares the archived Full 3D and GJ-off voltage readouts at 0.16 s
after independently initializing each stage. During playback only the visible
motion and colors are interpolated. The saved frame fixes the readout and
graph until the next sample. Append `&voltage=saved` to open this mode directly.

The passive equation follows the held-network approach used in the
PhysiVolt/BETSE comparison. With pacing disabled, the browser solver
reproduces held-graph Growth readouts within the precision of the archived
values. The browser adds illustrative pacing and interpolated contacts.
The modeled voltages have no feedback into the growth in either mode.

## Ion-resolved Growth

[Open the offline-computed replay](../?tour=1&chapter=growth-ionic) to
follow modeled voltage across all nine archived PhysiCell frames (859 to
1,968 cells). The [replay data](growth-ionic.json) also include the passive
RC series for numerical comparison. The 24
simulated hours of morphology run on a separate 0–3,072 ms electrical
clock. Both models receive the same recurring 128 ms stimulus targeting
−38 mV with 1 nS conductance on the 42 leftmost starting cells.

Saved contacts are used at each 3 h boundary. Between saves, contacts
are inferred every 32 modeled ms from interpolated positions and radii.
The same graph drives both arms. Every retained cell carries its voltage
across a boundary, and the ion-resolved arm also carries its intracellular
Na and K amounts. The 1,109 entering cells join at their first saved
appearance and start with assumed resting voltage and ion concentrations.
The archive does not identify their parents. The viewer eases new cell
colors from their neighbors into the simulated values over 160 modeled ms.
This affects cell fills only. These parameters and clocks
are illustrative and no modeled electrical quantity feeds back into growth.

Voltage samples are exported every 16 modeled ms at 0.01 mV precision
with saved roster IDs to check row order. Both models use the same color
scale, and the chart follows the same reference cell through all stages.
Across saved cells and times the largest unrounded model difference was
0.337 mV for these assumptions.

## Parent to daughter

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
