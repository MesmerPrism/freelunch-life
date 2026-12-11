import assert from "node:assert/strict";
import { test } from "node:test";
import { connectPresenter, rememberedPresenterRole } from "./presenter-link.mjs";

const invite = "fixture-invite-123456";
const token = "fixture-token-persisted-123456";
const tick = () => new Promise((resolve) => setImmediate(resolve));

function browser(address, role, storage = new Map()) {
  const events = new Map();
  const sockets = [];
  const timers = new Map();
  const requests = [];
  let timerCount = 0;
  let notifiedState = null;
  let status = null;
  class Socket extends EventTarget {
    constructor(url) {
      super();
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      sockets.push(this);
    }

    send(raw) {
      assert.equal(this.readyState, 1);
      this.sent.push(JSON.parse(raw));
    }

    open() {
      this.readyState = 1;
      this.dispatchEvent(new Event("open"));
    }

    receive(message) {
      this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(message) }));
    }

    close(code = 1000) {
      this.readyState = 3;
      this.dispatchEvent(Object.assign(new Event("close"), { code }));
    }
  }

  const platform = {
    location: new URL(address),
    history: { replaceState(_state, _unused, address) { platform.location = new URL(address, platform.location); } },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    fetch: async (url, options) => {
      requests.push({ url: String(url), options });
      return { ok: true, json: async () => ({ token, role, name: "Demo Quest" }) };
    },
    addEventListener(name, callback) { events.set(name, callback); },
    removeEventListener(name) { events.delete(name); },
    setTimeout(callback) { timers.set(++timerCount, callback); return timerCount; },
    clearTimeout(id) { timers.delete(id); },
    WebSocket: Socket,
    crypto: { randomUUID: () => "2a260f96-8925-49e1-9ae3-ad47108489c0" },
  };
  return {
    platform, sockets, requests, storage, timers, events,
    callbacks: { role, onStatus(value) { status = value; }, onState(value) { notifiedState = value; } },
    state: () => notifiedState,
    status: () => status,
    runTimers() {
      for (const [id, callback] of [...timers]) {
        if (timers.delete(id)) callback();
      }
    },
  };
}

function ready(socket, role, active = true) {
  socket.open();
  socket.receive({ type: "ready", role, name: "Demo Quest" });
  socket.receive({ type: "peer", connected: active });
}

test("enrolls exactly once, strips the invite and remembers the approved relay and role", async () => {
  const phone = browser("https://freelunch.life/quest/presenter.html#invite=" + invite + "&relay=https%3A%2F%2Frelay.example", "phone");
  connectPresenter(phone.callbacks, phone.platform);
  await tick();
  assert.equal(phone.platform.location.hash, "");
  assert.equal(phone.requests.length, 1);
  assert.equal(phone.requests[0].url, "https://relay.example/api/presenter/enroll");
  assert.deepEqual(JSON.parse(phone.requests[0].options.body), { invite });
  assert.equal(rememberedPresenterRole(phone.platform), "phone");
  ready(phone.sockets[0], "phone");
  assert.equal(phone.sockets[0].url, "wss://relay.example/presenter-socket");
  assert.deepEqual(phone.sockets[0].sent, [{ type: "join", token }]);

  const reload = browser("https://freelunch.life/quest/presenter.html", "phone", phone.storage);
  const api = connectPresenter(reload.callbacks, reload.platform);
  await tick();
  assert.equal(reload.requests.length, 0);
  assert.equal(reload.sockets[0].url, phone.sockets[0].url);
  assert.equal(api.forget(), true);
  assert.equal(rememberedPresenterRole(reload.platform), null);
  assert.equal(reload.timers.size, 0);
});

test("rejects unsafe relay and never sends an enrollment to it", async () => {
  for (const relay of ["http://relay.example", "https://relay.example/path", "https://u@relay.example"]) {
    const phone = browser("https://freelunch.life/quest/presenter.html#invite=" + invite + "&relay=" + encodeURIComponent(relay), "phone");
    connectPresenter(phone.callbacks, phone.platform);
    await tick();
    assert.equal(phone.requests.length, 0);
    assert.equal(phone.sockets.length, 0);
    assert.equal(phone.platform.location.hash, "");
    assert.equal(phone.status().phase, "error");
  }
});

test("host publishes latest state on phone join and acknowledges only applied commands", async () => {
  const host = browser("http://127.0.0.1:7654/quest/?tour=1#invite=" + invite, "host");
  const calls = [];
  const api = connectPresenter({
    ...host.callbacks,
    async onCommand(action, value) {
      calls.push([action, value]);
      if (value === "growth") api.publish({ chapter: value });
      return value === "growth";
    },
  }, host.platform);
  api.publish({ chapter: "topology" });
  await tick();
  const socket = host.sockets[0];
  ready(socket, "host", false);
  assert.equal(host.status().phase, "waiting");
  socket.receive({ type: "peer", connected: true });
  assert.deepEqual(socket.sent.at(-1), { type: "state", state: { chapter: "topology" } });
  socket.receive({ type: "command", id: "request-1", action: "chapter", value: "growth" });
  socket.receive({ type: "command", id: "request-2", action: "chapter", value: "unavailable" });
  await tick();
  assert.deepEqual(calls, [["chapter", "growth"], ["chapter", "unavailable"]]);
  assert.deepEqual(socket.sent.slice(-3), [
    { type: "state", state: { chapter: "growth" } },
    { type: "receipt", id: "request-1", applied: true },
    { type: "receipt", id: "request-2", applied: false },
  ]);
});

test("phone disables sends during a dropout and accepts fresh state after automatic reconnect", async () => {
  const phone = browser("https://freelunch.life/quest/presenter.html#invite=" + invite, "phone");
  const receipts = [];
  const api = connectPresenter({ ...phone.callbacks, onReceipt: (receipt) => receipts.push(receipt) }, phone.platform);
  await tick();
  const first = phone.sockets[0];
  ready(first, "phone");
  assert.equal(api.sendCommand("chapter", "division"), null);
  first.receive({ type: "state", state: { chapter: "growth" } });
  assert.deepEqual(phone.state(), { chapter: "growth" });
  assert.equal(phone.status().phase, "connected");
  const id = api.sendCommand("chapter", "division");
  assert.deepEqual(first.sent.at(-1), { type: "command", id, action: "chapter", value: "division" });
  first.close(1006);
  assert.equal(phone.state(), null);
  assert.equal(phone.status().phase, "reconnecting");
  assert.equal(api.sendCommand("play"), null);

  phone.runTimers();
  assert.equal(phone.sockets.length, 2);
  const second = phone.sockets[1];
  ready(second, "phone");
  assert.deepEqual(second.sent, [{ type: "join", token }]);
  second.receive({ type: "state", state: { chapter: "division" } });
  const reset = api.sendCommand("reset");
  second.receive({ type: "receipt", id: "stale-id", applied: true });
  second.receive({ type: "receipt", id: reset, applied: true });
  assert.deepEqual(receipts, [{ id: reset, applied: true }]);
  assert.deepEqual(phone.state(), { chapter: "division" });
  api.close();
  assert.equal(phone.timers.size, 0);
});

test("a revoked credential retires locally while a second role connection retries", async () => {
  const host = browser("https://freelunch.life/quest/?tour=1#invite=" + invite, "host");
  connectPresenter(host.callbacks, host.platform);
  await tick();
  ready(host.sockets[0], "host");
  host.sockets[0].close(4009);
  assert.equal(host.status().phase, "reconnecting");
  assert.equal(rememberedPresenterRole(host.platform), "host");
  host.runTimers();
  host.sockets[1].close(4001);
  assert.equal(rememberedPresenterRole(host.platform), null);
  assert.equal(host.status().phase, "error");
  assert.equal(host.timers.size, 0);
});
test("host abandons queued actions from a phone that disconnects and rejoins", async () => {
  const host = browser("https://freelunch.life/quest/?tour=1#invite=" + invite, "host");
  const calls = [];
  let finish;
  connectPresenter({
    ...host.callbacks,
    onCommand(action) {
      calls.push(action);
      return new Promise((resolve) => { finish = resolve; });
    },
  }, host.platform);
  await tick();
  const socket = host.sockets[0];
  ready(socket, "host");
  socket.receive({ type: "command", id: "request-1", action: "chapter", value: "growth" });
  socket.receive({ type: "command", id: "request-2", action: "play" });
  await tick();
  assert.deepEqual(calls, ["chapter"]);
  socket.receive({ type: "peer", connected: false });
  socket.receive({ type: "peer", connected: true });
  finish(true);
  await tick();
  assert.deepEqual(calls, ["chapter"]);
  assert.equal(socket.sent.some(({ type }) => type === "receipt"), false);
});
