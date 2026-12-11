const position = ({ index, fraction }) => index + fraction;
const same = (left, right) => left?.index === right.index
  && left.fraction === right.fraction && left.selectedId === right.selectedId;

export function connectGrowthWorker(data, {
  onState, onError, fullHistory = false,
  makeWorker = () => new Worker(new URL("./live-growth-worker.mjs", import.meta.url), { type: "module" }),
}) {
  let worker, pending, inFlight, completed, sequence = 0, closed = false;
  let edges, priorContacts, driveIds = [];

  function close() {
    if (closed) return;
    closed = true;
    pending = inFlight = undefined;
    worker?.terminate();
  }

  function fail(error) {
    if (closed) return;
    close();
    onError?.(error);
  }

  function dispatch() {
    if (closed || inFlight || !pending) return;
    const next = pending;
    pending = undefined;
    if (same(completed, next)) return;
    inFlight = { ...next, sequence: ++sequence };
    try {
      worker.postMessage({ type: "advance", ...inFlight });
    } catch (error) {
      fail(error);
    }
  }

  function request(index, fraction, selectedId) {
    if (closed) return;
    const next = { index, fraction, selectedId };
    if (same(pending ?? inFlight ?? completed, next)) return;
    pending = next;
    dispatch();
  }

  function receive({ data: message }) {
    if (closed || !message) return;
    if (message.type === "error") {
      fail(new Error(message.message || "Live growth could not run."));
      return;
    }
    if (message.type !== "state" || !inFlight || message.sequence !== inFlight.sequence) return;
    completed = inFlight;
    inFlight = undefined;
    const { state } = message;
    if (state.edges) {
      priorContacts = state.priorContacts ?? edges?.coupled ?? state.edges.coupled;
      edges = state.edges;
    }
    if (state.driveIds) driveIds = state.driveIds;
    const ahead = pending && position(pending) - position(completed);
    const superseded = pending && (ahead < 0 || ahead > .25 || pending.selectedId !== completed.selectedId);
    try {
      if (!superseded) onState({ ...state, edges, priorContacts, driveIds });
    } catch (error) {
      fail(error);
    }
    dispatch();
  }

  try {
    worker = makeWorker();
    worker.addEventListener("message", receive);
    worker.addEventListener("error", (event) => fail(new Error(event.message || "Live growth worker could not load.")));
    worker.addEventListener("messageerror", () => fail(new Error("Could not read the live growth worker response.")));
    worker.postMessage({ type: "init", data, fullHistory });
  } catch (error) {
    close();
    queueMicrotask(() => onError?.(error));
  }

  return { request, close };
}
