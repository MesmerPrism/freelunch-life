# Desktop growth replay

The public growth replay preserves all 98 saved geometry frames and 363
division records from the original growth workspace at site commit
`d1e58e31287e8ef0290fd08631449cc0df57ce74`. The source was the project
PhysiCell 1.14.2 migration simulation, based on MathCancer/PhysiCell commit
`dbd3499250141b27600e91e501c54c46f68f2763`. Cell IDs, centers, radii, and
the recorded growth clock stay in source order.

The 97 regular growth frames use the archived passive voltage samples at
their exact electrical ticks, stored at 0.01 mV precision. The last frame
at 1440.05 min uses the archived terminal checkpoint. The original passive
replay inferred contacts from sphere positions and drove cell 48
toward −38 mV. Those voltage samples are modeled values.

## Paused snapshot comparison

Open **Compare snapshot** at a saved time. Moving one cell changes its
distances to the surrounding cells. A link is present when the center
distance is at most 1.06 times the sum of the two radii. The display reports
gained and lost neighbors by cell ID.

The two layouts use identical initial voltages, a 32 mV pulse at the target
cell above the −70 mV rest potential, capacitance 10 pF, leak conductance
0.02 nS, and 0.75 nS per inferred link. The voltage chart compares the
selected cell over the following 800 ms. The snapshot pulse starts a
separate electrical experiment on frozen geometry. Growth continues from
the saved trajectory after leaving the comparison.

## Re-export

Run the archival exporter from the website checkout. It checks the source
HTML digest before reading the embedded geometry and voltage data.

```text
python tools/export-desktop-growth.py
```

The viewport uses Three.js under MIT. The public [notices](../../../notices/)
carry the accompanying attribution and PhysiCell and BioFVM licenses.
