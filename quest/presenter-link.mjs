const PREFIX = "freelunch.presenter.v1.";
const CREDENTIAL = /^[A-Za-z0-9_-]{16,256}$/;
const ACTIONS = new Set(["chapter", "play", "pause", "reset", "compare", "seek", "slice", "select"]);
const INITIAL_RETRY_MS = 600;
const MAX_PENDING = 12;

function browserRelay(value, siteOrigin) {
  const url = new URL(value ?? siteOrigin);
  const localHttp = url.protocol === "http:" && url.origin === siteOrigin
    && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((!localHttp && url.protocol !== "https:") || url.username || url.password
    || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Open a setup link from a trusted HTTPS relay.");
  }
  return url.origin;
}

function savedPair(role, platform) {
  try {
    const saved = JSON.parse(platform.localStorage.getItem(PREFIX + role) ?? "null");
    if (saved?.role !== role || typeof saved.token !== "string" || !CREDENTIAL.test(saved.token)
      || typeof saved.name !== "string" || !saved.name.trim()) return null;
    return { ...saved, relay: browserRelay(saved.relay, platform.location.origin) };
  } catch {
    return null;
  }
}

export function rememberedPresenterRole(platform = globalThis) {
  if (savedPair("phone", platform)) return "phone";
  return savedPair("host", platform) ? "host" : null;
}

function freshInvite(platform) {
  const location = new URL(platform.location.href);
  const fragment = new URLSearchParams(location.hash.slice(1));
  if (!fragment.has("invite")) return null;
  location.hash = "";
  platform.history.replaceState(null, "", location.href);
  const invite = fragment.get("invite");
  if (fragment.getAll("invite").length !== 1 || fragment.getAll("relay").length > 1 || !CREDENTIAL.test(invite)) {
    throw new Error("This presenter setup link is invalid.");
  }
  const relay = browserRelay(fragment.get("relay"), location.origin);
  return { invite, relay };
}

export function connectPresenter({
  role, onCommand = () => false, onStatus = () => {}, onState = () => {}, onReceipt = () => {},
}, platform = globalThis) {
  if (!["host", "phone"].includes(role)) throw new TypeError("Presenter role must be host or phone.");

  let pair;
  let socket;
  let retryTimer;
  let retryDelay = INITIAL_RETRY_MS;
  let stopped = false;
  let joined = false;
  let peer = false;
  let peerGeneration = 0;
  let headState;
  let applyQueue = Promise.resolve();
  const pending = new Map();

  function status(phase, message) {
    onStatus({ phase, name: pair?.name, message, connected: phase === "connected" });
  }

  function send(message) {
    if (socket?.readyState !== 1) return false;
    socket.send(JSON.stringify(message));
    return true;
  }

  function resetConnection() {
    joined = false;
    peer = false;
    applyQueue = Promise.resolve();
    for (const timeout of pending.values()) platform.clearTimeout(timeout);
    pending.clear();
    if (role === "phone") {
      headState = undefined;
      onState(null);
    }
  }

  function storePair() {
    try {
      platform.localStorage.setItem(PREFIX + role, JSON.stringify(pair));
    } catch { /* The current session can still operate without browser storage. */ }
  }

  function forgetPair() {
    try {
      platform.localStorage.removeItem(PREFIX + role);
      return true;
    } catch {
      return false;
    }
  }

  function handleMessage(event, current) {
    let packet;
    try {
      packet = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!packet || typeof packet !== "object") return;
    if (packet.type === "ready" && packet.role === role && !joined) {
      joined = true;
      retryDelay = INITIAL_RETRY_MS;
      status("waiting");
    } else if (packet.type === "peer" && joined && typeof packet.connected === "boolean") {
      if (peer !== packet.connected) peerGeneration += 1;
      peer = packet.connected;
      if (!peer && role === "phone") {
        headState = undefined;
        for (const timeout of pending.values()) platform.clearTimeout(timeout);
        pending.clear();
        onState(null);
      }
      if (role === "host" && peer && headState) send({ type: "state", state: headState });
      status(peer && (role === "host" || headState) ? "connected" : "waiting");
    } else if (packet.type === "state" && role === "phone" && joined && peer
      && packet.state && typeof packet.state === "object" && !Array.isArray(packet.state)) {
      headState = packet.state;
      status("connected");
      onState(headState);
    } else if (packet.type === "command" && role === "host" && joined && peer
      && typeof packet.id === "string" && ACTIONS.has(packet.action)) {
      const generation = peerGeneration;
      const currentPeer = () => !stopped && socket === current && peer && generation === peerGeneration;
      applyQueue = applyQueue.then(async () => {
        if (!currentPeer()) return;
        let applied = false;
        try {
          applied = await onCommand(packet.action, packet.value) === true;
        } catch { /* Report a failed action while the headset remains usable. */ }
        if (currentPeer()) send({ type: "receipt", id: packet.id, applied });
      });
    } else if (packet.type === "receipt" && role === "phone" && typeof packet.applied === "boolean"
      && pending.has(packet.id)) {
      platform.clearTimeout(pending.get(packet.id));
      pending.delete(packet.id);
      onReceipt({ id: packet.id, applied: packet.applied });
    }
  }

  function scheduleRetry(message) {
    if (stopped || !pair) return;
    status("reconnecting", message);
    retryTimer = platform.setTimeout(() => {
      retryTimer = undefined;
      openSocket();
    }, retryDelay);
    retryDelay = Math.min(5000, retryDelay * 2);
  }

  function openSocket() {
    if (stopped || !pair || socket) return;
    const url = new URL("/presenter-socket", pair.relay);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    let current;
    try {
      current = new platform.WebSocket(url.href);
    } catch {
      scheduleRetry();
      return;
    }
    socket = current;
    status("connecting");
    current.addEventListener("open", () => {
      if (socket === current) send({ type: "join", token: pair.token });
    });
    current.addEventListener("message", (event) => {
      if (socket === current) handleMessage(event, current);
    });
    current.addEventListener("close", ({ code }) => {
      if (socket !== current) return;
      socket = undefined;
      resetConnection();
      if (code === 4001 || code === 1008) {
        if (code === 4001) forgetPair();
        pair = undefined;
        status("error", code === 4001 ? "Pairing expired. Open a new setup link." : "The relay rejected this connection.");
      } else {
        scheduleRetry(code === 4009 ? "This paired role is open in another tab." : undefined);
      }
    });
  }

  function wake() {
    if (!socket && !stopped && pair && retryTimer !== undefined) {
      platform.clearTimeout(retryTimer);
      retryTimer = undefined;
      openSocket();
    }
  }

  async function begin() {
    try {
      const setup = freshInvite(platform);
      if (setup) {
        status("enrolling");
        const response = await platform.fetch(new URL("/api/presenter/enroll", setup.relay), {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ invite: setup.invite }), cache: "no-store",
          credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
        });
        if (!response.ok) throw new Error("This setup link could not be used. Open a fresh link.");
        const { token, role: assignedRole, name } = await response.json();
        if (assignedRole !== role) throw new Error("Open the setup link for this device’s role.");
        if (typeof token !== "string" || !CREDENTIAL.test(token) || typeof name !== "string" || !name.trim()) {
          throw new Error("The relay returned an invalid enrollment.");
        }
        if (stopped) return;
        pair = { role, relay: setup.relay, token, name };
        storePair();
      } else {
        pair = savedPair(role, platform);
      }
      if (pair) openSocket();
      else status("unpaired");
    } catch (error) {
      if (!stopped) status("error", error.message);
    }
  }

  function close() {
    if (stopped) return;
    stopped = true;
    if (retryTimer !== undefined) platform.clearTimeout(retryTimer);
    const previous = socket;
    socket = undefined;
    resetConnection();
    previous?.close();
    platform.removeEventListener?.("online", wake);
    platform.removeEventListener?.("pageshow", wake);
    status("closed");
  }

  platform.addEventListener?.("online", wake);
  platform.addEventListener?.("pageshow", wake);
  void begin();

  return {
    publish(state) {
      if (role !== "host") return;
      headState = state;
      if (joined && peer) send({ type: "state", state });
    },
    sendCommand(action, value) {
      if (role !== "phone" || !joined || !peer || !headState || !ACTIONS.has(action) || pending.size >= MAX_PENDING) {
        return null;
      }
      const id = platform.crypto.randomUUID();
      if (!send({ type: "command", id, action, value })) return null;
      const timeout = platform.setTimeout(() => {
        if (pending.delete(id)) onReceipt({ id, applied: false, timedOut: true });
      }, 12000);
      pending.set(id, timeout);
      return id;
    },
    close,
    forget() {
      const cleared = forgetPair();
      close();
      return cleared;
    },
  };
}
