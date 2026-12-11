# Install and prepare the VR demo

In Chrome on Android, open the presenter page and use the browser's **Install app** or **Add to Home screen** action. The Quest viewer and phone presenter share one app identity. In the installed app, opening the home-screen icon uses an enrolled phone's Presenter view. The immersive walkthrough is the default for other browsers. Both views also work as ordinary browser pages.

## Choose the VR view

- [Conference demo](./?conference=1) opens all candidate 3D contacts alongside the
  within-layer subset. **Next** opens the live Growth replay. The full walkthrough
  retains additional cases and controls.
  Use **View** for slice depth, rotation, tilt and angle reset.
  The lighter slider above the model sets the cut depth. Rotate with the
  lower slider and tilt with the one on the left. Point at a rail and hold
  the trigger to drag it. Either thumbstick also slices up or down and
  rotates left or right.
- [Immersive walkthrough](./?tour=1) adds Back, Chapters and Next to the
  headset panel. The viewer keeps the original WebXR session throughout
  navigation. Each chapter provides a fixed example trace or a population
  trace, labeled with the quantity the chart displays.
- [Phone presenter](./presenter.html) reconnects to an enrolled headset.
  First setup requires an invitation from a separately hosted relay.

Track one example through Wiring, Growth and Division. Start the session on
Quest, then use the controller and phone separately to change chapters. In
Growth, switch coupling off and set the cut depth. In Division, play from
the pre-division frame and check that the trace follows cell 210 to the new
daughter 327. Reload the phone and confirm that it shows the headset's
current chapter and time.

## Prepare a Quest for offline use

1. Open a Quest demo while connected, then select **Download for offline use**.
2. Wait for **Conference replays ready offline**. The download includes the renderer, wiring comparison, Growth, ion-resolved Growth, division, and the two local 3D publication previews. It also includes the
   side-and-pole comparison and the local BETSE and microscopy examples.
   The large standalone bistable tool opens when connected.
3. Keep the saved link or installed icon. Each replay opens from the cache while the relay is unreachable. The phone needs a reachable relay for live control.

The download is explicit and uses an allowlist of public static files. Requests that carry authorization, relay calls, and unrelated site pages use the network. The app loads from one cache revision after a complete download so its models and code stay together. After a release changes the bundle revision, close and reopen the viewer before downloading the new copy. An update waits for running viewer tabs to close so it cannot replace files during an active demo. Update the version in [offline-assets.mjs](offline-assets.mjs) when changing files in the download.

## Preview the headset layout on a computer

Serve the repository over loopback HTTP and open `/quest/?conference=1&preview=1`.
This mode uses the headset scene, panel and sliders with a fixed single-eye
camera for layout checks. Click the panel or drag the rails with the mouse.
Headset pairing is unnecessary.

## Verify the browser package

```text
node --test quest/test-pwa-cache.mjs
node quest/test-pwa-browser.mjs ../_pwcli/node_modules/playwright
```

The browser test serves the app on ephemeral loopback in an isolated Chromium context. It checks the explicit download, 3D and planar replays with the network disabled, and isolation from the presenter relay.
