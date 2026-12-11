import test from "node:test";
import assert from "node:assert/strict";
import { connectGrowthWorker } from "./live-growth-client.mjs";

class TestWorker extends EventTarget {
  constructor() {
    super();
    this.sent = [];
    this.terminated = false;
  }
  postMessage(message) { this.sent.push(message); }
  terminate() { this.terminated = true; }
  reply(data) { this.dispatchEvent(new MessageEvent("message", { data })); }
}

function harness() {
  const worker = new TestWorker();
  const states = [];
  const failures = [];
  const client = connectGrowthWorker({ samples: [] }, {
    onState: (state) => states.push(state),
    onError: (error) => failures.push(error),
    makeWorker: () => worker,
  });
  const reply = (request, state = {}) => worker.reply({
    type: "state", sequence: request.sequence,
    state: {
      stage: Math.floor(request.index + request.fraction),
      tick: Math.floor((request.index + request.fraction) * 48),
      timeMs: Math.floor((request.index + request.fraction) * 48) * 8,
      pacing: true, selectedId: request.selectedId,
      voltage: { coupled: new Float64Array([-69]), zero_edge: new Float64Array([-70]) },
      traces: [[[0, -70, false]], []], ...state,
    },
  });
  return { worker, states, failures, client, reply };
}

test("coalesces requests but delivers completed playback frames", () => {
  const { worker, states, client, reply } = harness();
  assert.equal(worker.sent[0].type, "init");
  client.request(0, .1, 21);
  client.request(0, .15, 21);
  client.request(0, .19, 21);
  assert.equal(worker.sent.length, 2);
  const edges = { coupled: [[21, 22]], zero_edge: [] };
  reply(worker.sent[1], { edges, priorContacts: [], driveIds: [21] });
  assert.equal(worker.sent.length, 3);
  assert.equal(worker.sent[2].fraction, .19);
  assert.equal(states.length, 1);
  assert.deepEqual(states[0].edges, edges);
  reply(worker.sent[2]);
  assert.equal(states.length, 2);
  assert.deepEqual(states[1].edges, edges);
  assert.deepEqual(states[1].driveIds, [21]);
  client.request(0, .19, 21);
  assert.equal(worker.sent.length, 3);
});

test("discards a frame superseded by a large seek and retains its graph packet", () => {
  const { worker, states, client, reply } = harness();
  client.request(0, .25, 21);
  client.request(6, 0, 25);
  reply(worker.sent[1], { edges: { coupled: [[21, 22]], zero_edge: [] }, driveIds: [21] });
  assert.equal(states.length, 0);
  assert.equal(worker.sent[2].index, 6);
  reply(worker.sent[2], { edges: { coupled: [[25, 26]], zero_edge: [] } });
  assert.equal(states.length, 1);
  assert.equal(states[0].stage, 6);
  assert.equal(states[0].selectedId, 25);
  assert.deepEqual(states[0].driveIds, [21]);
});

test("closing terminates and a worker failure is reported once", () => {
  const first = harness();
  first.client.request(0, .6, 21);
  first.client.close();
  first.reply(first.worker.sent[1]);
  first.client.request(0, .7, 21);
  assert.equal(first.states.length, 0);
  assert.equal(first.worker.sent.length, 2);
  assert.equal(first.worker.terminated, true);

  const second = harness();
  second.worker.reply({ type: "error", message: "Graph unavailable" });
  second.worker.reply({ type: "error", message: "Repeat" });
  assert.equal(second.worker.terminated, true);
  assert.equal(second.failures.length, 1);
  assert.equal(second.failures[0].message, "Graph unavailable");
});

test("real worker transfers voltage independently of the solver and keeps its contact state", async () => {
  const { Worker } = await import("node:worker_threads");
  const { readFile } = await import("node:fs/promises");
  const data = JSON.parse(await readFile(new URL("./data/growth.json", import.meta.url)));
  const url = new URL("./live-growth-worker.mjs", import.meta.url).href;
  const bridge = `
    import { parentPort } from "node:worker_threads";
    globalThis.self = {
      addEventListener(_type, callback) { parentPort.on("message", (data) => callback({ data })); },
      postMessage(message, transfer) { parentPort.postMessage(message, transfer); },
    };
    await import(${JSON.stringify(url)});
  `;
  let resolve, reject;
  const awaitState = () => new Promise((accept, fail) => { resolve = accept; reject = fail; });
  const worker = new Worker(new URL("data:text/javascript," + encodeURIComponent(bridge)));
  const client = connectGrowthWorker(data, {
    onState: (state) => resolve(state),
    onError: (error) => reject(error),
    makeWorker: () => ({
      addEventListener(type, receive) {
        worker.on(type, (result) => receive(type === "message" ? { data: result } : result));
      },
      postMessage: (message) => worker.postMessage(message),
      terminate: () => worker.terminate(),
    }),
  });
  async function ask(index, fraction) {
    const ready = awaitState();
    client.request(index, fraction, data.focusId);
    return ready;
  }

  try {
    const start = await ask(0, 0);
    assert.equal(start.stage, 0);
    assert.equal(start.voltage.coupled[0], -70);
    assert.equal(start.edges.coupled.length, 3680);
    assert.equal(start.driveIds.length, 42);
    const first = await ask(0, .03);
    assert.equal(first.tick, 1);
    assert.equal(first.edges, start.edges, "unchanged graph must be retained from the initial reply");
    assert.ok(first.voltage.coupled.some((value) => value > -65));
    assert.equal(start.voltage.coupled[0], -70, "transferred previous samples remain intact");
    assert.equal(first.selectedId, data.focusId);
    const next = await ask(1, 0);
    assert.equal(next.stage, 1);
    assert.equal(next.timeMs, 384);
    assert.equal(next.edges.coupled.length, 3553);
    assert.ok(next.traces.every((arm) => arm.length > 10));
  } finally {
    client.close();
  }
});
