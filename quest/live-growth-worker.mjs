import { prepare } from "./model.mjs";
import { createLiveGrowth, TICKS_PER_STAGE } from "./live-growth.mjs";

let live, sentEdges, sentDriveIds;

self.addEventListener("message", ({ data: request }) => {
  try {
    if (request.type === "init") {
      live = createLiveGrowth(prepare(request.data), { fullHistory: request.fullHistory });
      return;
    }
    if (request.type !== "advance" || !live) throw new Error("Live growth has not been initialized.");
    const { index, fraction, selectedId, sequence } = request;
    if (!Number.isInteger(index) || index < 0 || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
      throw new Error("Invalid live growth playback position.");
    }
    const result = live.advanceTo(index, fraction);
    const voltage = {
      coupled: result.voltage.coupled.slice(),
      zero_edge: result.voltage.zero_edge.slice(),
    };
    const state = {
      stage: Math.floor(result.tick / TICKS_PER_STAGE),
      tick: result.tick, timeMs: result.timeMs, pacing: result.pacing, voltage, selectedId,
      traces: live.traces(selectedId),
    };
    if (result.edges.coupled !== sentEdges) {
      state.edges = result.edges;
      if (result.priorContacts !== sentEdges) state.priorContacts = result.priorContacts;
      sentEdges = result.edges.coupled;
    }
    if (result.driveIds !== sentDriveIds) {
      state.driveIds = result.driveIds;
      sentDriveIds = result.driveIds;
    }
    self.postMessage({ type: "state", sequence, state }, [voltage.coupled.buffer, voltage.zero_edge.buffer]);
  } catch (error) {
    self.postMessage({ type: "error", message: error.message || "Live growth could not run." });
  }
});
