// `globalThis` needs Chrome 71; stock Android 9 (API 28) WebViews ship Chrome 66.
const globalScope = typeof globalThis === "object" ? globalThis : self;
const CONTRACT_EVENT_NAME = "partybeam:contract-message";
export const GAME_CONTRACT_VERSION = "1.0.0";
/** Name of the host-injected WebMessage bridge object (AndroidX `addWebMessageListener`). */
export const RUNTIME_BRIDGE_OBJECT_NAME = "partybeamRuntimeBridge";
/** Host event announcing optional bridge capabilities. */
export const BRIDGE_CAPABILITIES_EVENT = "runtime.bridge.capabilities";
/** Fire-and-forget controller input envelope type (no `contract.response`). */
export const CONTROLLER_INPUT_MESSAGE_TYPE = "controller.input";
/** Host-to-game envelope carrying several messages delivered in one bridge hop. */
export const CONTRACT_BATCH_MESSAGE_TYPE = "contract.batch";
const RESOLVED = Promise.resolve();
/** Upper bound of concurrently outstanding requests on the reliable port bridge. */
export const MAX_PIPELINED_REQUESTS = 32;
/**
 * How long a navigation without a response owns the navigation bridge. A second navigation started
 * before the host intercepted the first one cancels it, and the host never sees that message.
 */
const NAVIGATION_SETTLE_MS = 100;
export const MAX_REQUEST_BYTES = 16 * 1024;
export const MAX_RESPONSE_BYTES = 64 * 1024;
let nextClientNumber = 1;
const encoder = new TextEncoder();
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function assertIdentifier(value, name, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength
      || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) {
    throw new TypeError(`${name} must be a bounded non-empty string without control characters.`);
  }
}

// UTF-8 needs at least one and at most three bytes per UTF-16 code unit, so most
// messages are classified without encoding. Only the ambiguous band is encoded.
function exceedsBytes(text, maxBytes) {
  if (text.length > maxBytes) return true;
  if (text.length * 3 <= maxBytes) return false;
  return encoder.encode(text).length > maxBytes;
}

function serialize(message, maxBytes = MAX_REQUEST_BYTES) {
  if (!isObject(message)) throw new TypeError("Runtime bridge message must be an object.");
  const json = JSON.stringify(message);
  if (exceedsBytes(json, maxBytes)) throw new RangeError("Game Contract message exceeds the host byte limit.");
  return json;
}

function findPortBridge(hostWindow) {
  let candidate;
  try { candidate = hostWindow?.[RUNTIME_BRIDGE_OBJECT_NAME]; } catch { return null; }
  return candidate && typeof candidate.postMessage === "function" ? candidate : null;
}

export class GameContractRequestError extends Error {
  constructor(code, requestId) {
    super(`Game Contract request '${requestId}' failed with '${code}'.`);
    this.name = "GameContractRequestError";
    this.code = code;
    this.requestId = requestId;
  }
}

export function isPartyBeamRuntimeLocation(locationLike = globalScope.location) {
  return typeof locationLike?.hostname === "string"
    && locationLike.hostname.endsWith(".runtime.partybeam.invalid");
}

export function createRuntimeBridgeUri(message) {
  return `partybeam-runtime://bridge/?message=${encodeURIComponent(serialize(message))}`;
}

export function createGameContractV1Client(options = {}) {
  const hostWindow = options.window ?? globalScope.window;
  const eventTarget = options.eventTarget ?? hostWindow;
  const parent = hostWindow?.parent;
  const portBridge = options.portBridge === undefined ? findPortBridge(hostWindow) : options.portBridge;
  if (portBridge !== null && (typeof portBridge !== "object" || typeof portBridge.postMessage !== "function")) {
    throw new TypeError("portBridge must expose postMessage(string).");
  }
  const useBrowserBridge = !portBridge && !!parent && parent !== hostWindow;
  const navigate = options.navigate ?? ((uri) => hostWindow.location.assign(uri));
  const parentOrigin = options.parentOrigin ?? "*";
  const setTimer = options.setTimer ?? globalScope.setTimeout;
  const clearTimer = options.clearTimer ?? globalScope.clearTimeout;
  const requestTimeoutMs = options.requestTimeoutMs ?? 5_000;
  if (!eventTarget || typeof eventTarget.addEventListener !== "function"
      || typeof eventTarget.removeEventListener !== "function") {
    throw new TypeError("Game Contract client requires an EventTarget-compatible host.");
  }
  if (typeof navigate !== "function" || typeof setTimer !== "function" || typeof clearTimer !== "function") {
    throw new TypeError("Game Contract client requires navigation and timer functions.");
  }
  if (!Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0 || requestTimeoutMs > 2_147_483_647) {
    throw new RangeError("requestTimeoutMs must be a positive timer interval.");
  }
  if (typeof parentOrigin !== "string" || !parentOrigin) throw new TypeError("parentOrigin must be non-empty.");

  const clientId = nextClientNumber++;
  let nextRequestNumber = 1;
  let disposed = false;
  // Navigation can lose a message when two are in flight, so it keeps one request at a time.
  // The port bridge is reliable and ordered, so independent requests are pipelined.
  const maxInFlight = portBridge ? MAX_PIPELINED_REQUESTS : 1;
  const inFlight = new Map();
  const queue = [];
  // Navigation bridge only: signals (ready/fatal) waiting for an earlier navigation, and the timer
  // that keeps the bridge reserved. The timer is always armed while a signal waits.
  const waitingSignals = [];
  let settleTimer;
  const subscribers = new Map();
  // A host-injected port bridge is a reliable ordered channel created only by hosts that
  // understand fire-and-forget input. Other hosts opt in with a capabilities event.
  let fireAndForgetInput = !!portBridge;

  function assertActive() {
    if (disposed) throw new Error("Game Contract client has been disposed.");
  }

  function sendJson(messageJson) {
    if (portBridge) {
      portBridge.postMessage(messageJson);
    } else if (useBrowserBridge) {
      parent.postMessage({ type: "partybeam.runtime.bridge", messageJson }, parentOrigin);
    } else {
      navigate(`partybeam-runtime://bridge/?message=${encodeURIComponent(messageJson)}`);
    }
  }

  function reserveNavigation() {
    settleTimer = setTimer(() => {
      settleTimer = undefined;
      if (waitingSignals.length) sendSignalNow(waitingSignals.shift());
      else dispatchNext();
    }, NAVIGATION_SETTLE_MS);
  }

  function sendSignalNow(messageJson) {
    reserveNavigation();
    sendJson(messageJson);
  }

  // Signals have no response. They go ahead of queued requests, but on the navigation bridge
  // they never start while an earlier navigation may still be pending.
  function sendSignal(messageJson) {
    assertActive();
    if (portBridge || useBrowserBridge) {
      sendJson(messageJson);
    } else if (settleTimer === undefined && !inFlight.size) {
      sendSignalNow(messageJson);
    } else {
      waitingSignals.push(messageJson);
      if (settleTimer === undefined) reserveNavigation();
    }
  }

  function dispatchNext() {
    while (!disposed && settleTimer === undefined && inFlight.size < maxInFlight && queue.length) {
      const request = queue.shift();
      inFlight.set(request.id, request);
      request.timer = setTimer(() => {
        if (inFlight.get(request.id) !== request) return;
        inFlight.delete(request.id);
        request.reject(new GameContractRequestError("contract.requestTimeout", request.id));
        dispatchNext();
      }, requestTimeoutMs);
      try {
        sendJson(request.json);
      } catch (error) {
        // A synchronous host may already have responded and dispatched the next request.
        if (inFlight.get(request.id) !== request) return;
        clearTimer(request.timer);
        inFlight.delete(request.id);
        request.reject(error);
      }
    }
  }

  function receiveText(messageJson) {
    if (disposed || typeof messageJson !== "string" || exceedsBytes(messageJson, MAX_RESPONSE_BYTES)) return;
    let message;
    try { message = JSON.parse(messageJson); } catch { return; }
    receive(message, true);
  }

  // `sizeChecked` is true when the raw text was already bounded. Native CustomEvent
  // events are host-serialized and bounded by the host; responses are still re-checked
  // because they settle promises with arbitrary payloads.
  function receive(message, sizeChecked = false) {
    if (disposed || !isObject(message)) return;
    if (message.type === CONTRACT_BATCH_MESSAGE_TYPE) {
      if (!Array.isArray(message.messages)) return;
      if (!sizeChecked) {
        try { serialize(message, MAX_RESPONSE_BYTES); } catch { return; }
      }
      let firstFailure;
      for (const item of message.messages) {
        if (disposed) break;
        if (!isObject(item) || item.type === CONTRACT_BATCH_MESSAGE_TYPE) continue;
        try {
          receive(item, true);
        } catch (error) {
          // A subscriber failure must not discard responses for other requests.
          firstFailure ??= { error };
        }
      }
      if (firstFailure) throw firstFailure.error;
      return;
    }
    if (!sizeChecked && message.type !== "contract.event") {
      try { serialize(message, MAX_RESPONSE_BYTES); } catch { return; }
    }
    if (message.type === "contract.response") {
      const request = typeof message.requestId === "string" ? inFlight.get(message.requestId) : undefined;
      if (!request || typeof message.ok !== "boolean") return;
      if (message.ok && !Object.prototype.hasOwnProperty.call(message, "payload")) return;
      if (!message.ok && (!isObject(message.error) || typeof message.error.code !== "string")) return;
      inFlight.delete(request.id);
      clearTimer(request.timer);
      if (message.ok) request.resolve(message.payload);
      else request.reject(new GameContractRequestError(message.error.code, request.id));
      dispatchNext();
    } else if (message.type === "contract.event" && typeof message.event === "string"
        && Object.prototype.hasOwnProperty.call(message, "payload")) {
      if (message.event === BRIDGE_CAPABILITIES_EVENT && isObject(message.payload)
          && typeof message.payload.fireAndForgetInput === "boolean") {
        fireAndForgetInput = !!portBridge || (useBrowserBridge && message.payload.fireAndForgetInput);
      }
      for (const handler of [...(subscribers.get(message.event) ?? [])]) handler(message.payload);
    }
  }

  const onNativeMessage = (event) => receive(event?.detail);
  const onBrowserMessage = (event) => {
    if (!useBrowserBridge || event.source !== parent
        || (parentOrigin !== "*" && event.origin !== parentOrigin)
        || !isObject(event.data) || event.data.type !== "partybeam.runtime.contract") return;
    receiveText(event.data.messageJson);
  };
  const onPortMessage = (event) => receiveText(event?.data);
  eventTarget.addEventListener(CONTRACT_EVENT_NAME, onNativeMessage);
  eventTarget.addEventListener("message", onBrowserMessage);
  const portListening = !!portBridge && typeof portBridge.addEventListener === "function";
  if (portListening) portBridge.addEventListener("message", onPortMessage);
  else if (portBridge) portBridge.onmessage = onPortMessage;

  function request(method, payload = {}) {
    assertIdentifier(method, "method", 128);
    if (!isObject(payload)) throw new TypeError("Game Contract request payload must be an object.");
    if (disposed) return Promise.reject(new GameContractRequestError("contract.clientDisposed", ""));
    const id = `sdk-${clientId}-${nextRequestNumber++}`;
    assertIdentifier(id, "requestId", 64);
    // Snapshot before queueing: caller mutation cannot change a later request.
    const json = serialize({ type: "contract.request", requestId: id, method, payload });
    if (!isObject(JSON.parse(json).payload)) throw new TypeError("Serialized request payload must be an object.");
    const result = new Promise((resolve, reject) => queue.push({ id, json, resolve, reject }));
    dispatchNext();
    return result;
  }

  function sendInput(type, payload, inputOptions = {}) {
    assertIdentifier(type, "type", 128);
    if (payload === undefined) throw new TypeError("Controller input payload must be JSON-compatible.");
    if (!isObject(inputOptions)) throw new TypeError("sendInput options must be an object.");
    const timestamp = inputOptions.peerTimestampMilliseconds;
    if (timestamp != null && (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp < 0)) {
      throw new RangeError("peerTimestampMilliseconds must be a finite non-negative number.");
    }
    const input = timestamp == null ? { type, payload } : { type, payload, peerTimestampMilliseconds: timestamp };
    if (disposed) return Promise.reject(new GameContractRequestError("contract.clientDisposed", ""));
    if (!fireAndForgetInput) return request("controller.input.send", input).then(() => undefined);
    // Serialize synchronously so later caller mutation cannot change the sent input.
    const json = serialize({ type: CONTROLLER_INPUT_MESSAGE_TYPE, input });
    try {
      sendJson(json);
    } catch (error) {
      return Promise.reject(error);
    }
    return RESOLVED;
  }

  function subscribe(eventName, handler) {
    assertIdentifier(eventName, "eventName", 128);
    if (typeof handler !== "function") throw new TypeError("Game Contract event handler must be a function.");
    if (disposed) throw new Error("Game Contract client has been disposed.");
    const handlers = subscribers.get(eventName) ?? new Set();
    handlers.add(handler);
    subscribers.set(eventName, handlers);
    return () => {
      handlers.delete(handler);
      if (!handlers.size && subscribers.get(eventName) === handlers) subscribers.delete(eventName);
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    eventTarget.removeEventListener(CONTRACT_EVENT_NAME, onNativeMessage);
    eventTarget.removeEventListener("message", onBrowserMessage);
    if (portListening) portBridge.removeEventListener?.("message", onPortMessage);
    else if (portBridge && portBridge.onmessage === onPortMessage) portBridge.onmessage = null;
    // Signals accepted before disposal are still delivered, so reportFatal() then dispose() works.
    if (settleTimer !== undefined && !waitingSignals.length) {
      clearTimer(settleTimer);
      settleTimer = undefined;
    }
    subscribers.clear();
    for (const request of [...inFlight.values()]) {
      clearTimer(request.timer);
      request.reject(new GameContractRequestError("contract.clientDisposed", request.id));
    }
    inFlight.clear();
    for (const queued of queue.splice(0)) queued.reject(new GameContractRequestError("contract.clientDisposed", queued.id));
  }

  return Object.freeze({
    request, subscribe, dispose, sendInput,
    getInputDelivery: () => (fireAndForgetInput ? "fireAndForget" : "request"),
    sendReady: () => sendSignal(serialize({ type: "runtime.ready" })),
    reportFatal: (message) => {
      assertIdentifier(message, "message", 1024);
      sendSignal(serialize({ type: "runtime.fatal", message }));
    }
  });
}

/**
 * Returns an input event's `timeStamp` in the `performance.now()` time origin. Falls back to
 * `now()` when the event has no usable value or reports a legacy epoch-based one.
 */
export function resolveInputTimestamp(event, now = () => globalScope.performance.now()) {
  const current = now();
  const timestamp = event?.timeStamp;
  return typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0 && timestamp <= current + 1
    ? timestamp
    : current;
}

/** Input type PartyBeam sends for a player's physical gamepad (manifest capability `gamepad`). */
export const GAMEPAD_INPUT_TYPE = "partybeam.gamepad.v1";

const GAMEPAD_BUTTONS = ["primary", "secondary", "tertiary", "quaternary", "leftShoulder", "rightShoulder", "menu"];
const inRange = (value, minimum, maximum) => typeof value === "number" && value >= minimum && value <= maximum;
const parseStick = (value) => isObject(value) && inRange(value.x, -1, 1) && inRange(value.y, -1, 1)
  ? Object.freeze({ x: value.x, y: value.y })
  : null;

/**
 * Validates a `GAMEPAD_INPUT_TYPE` payload. Every message is the complete state and holds until
 * the next one, so do not expire it. Returns null for a malformed payload; unknown extra fields
 * are ignored.
 */
export function parseGamepadState(payload) {
  if (!isObject(payload)) return null;
  const move = parseStick(payload.move);
  const look = parseStick(payload.look);
  if (!move || !look || !inRange(payload.leftTrigger, 0, 1) || !inRange(payload.rightTrigger, 0, 1)) return null;
  const state = { move, look, leftTrigger: payload.leftTrigger, rightTrigger: payload.rightTrigger };
  for (const button of GAMEPAD_BUTTONS) {
    if (typeof payload[button] !== "boolean") return null;
    state[button] = payload[button];
  }
  return Object.freeze(state);
}

export const NEUTRAL_GAMEPAD_STATE = parseGamepadState({
  move: { x: 0, y: 0 }, look: { x: 0, y: 0 }, leftTrigger: 0, rightTrigger: 0,
  primary: false, secondary: false, tertiary: false, quaternary: false,
  leftShoulder: false, rightShoulder: false, menu: false,
});

const isUsableTimestamp = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const sameJson = (previous, next) => Object.is(previous, next) || JSON.stringify(previous) === JSON.stringify(next);

/**
 * Latest-state sender for continuous controls (steering, sticks, sliders). Meaningful changes go
 * out at once through `client.sendInput`, rate limited with a trailing send of the final value;
 * a keep-alive re-sends an unchanged state; on `request` delivery at most one send is in flight
 * and only the newest state follows it. States are sent as given, so treat them as immutable.
 */
export function createContinuousInputSender(client, options) {
  if (!client || typeof client.sendInput !== "function") throw new TypeError("client must expose sendInput().");
  if (!isObject(options)) throw new TypeError("Continuous input sender options are required.");
  assertIdentifier(options.type, "type", 128);
  const type = options.type;
  const minInterval = options.minIntervalMilliseconds ?? 16;
  const keepAlive = options.keepAliveMilliseconds === undefined ? 100 : options.keepAliveMilliseconds;
  if (!(typeof minInterval === "number" && Number.isFinite(minInterval) && minInterval >= 0)) {
    throw new RangeError("minIntervalMilliseconds must be a finite non-negative number.");
  }
  if (!(keepAlive === null || (typeof keepAlive === "number" && Number.isFinite(keepAlive) && keepAlive > 0))) {
    throw new RangeError("keepAliveMilliseconds must be a positive number or null.");
  }
  const hasMeaningfulChange = options.hasMeaningfulChange ?? ((previous, next) => !sameJson(previous, next));
  const now = options.now ?? (() => globalScope.performance.now());
  const setTimer = options.setTimer ?? ((callback, milliseconds) => globalScope.setTimeout(callback, milliseconds));
  const clearTimer = options.clearTimer ?? ((timer) => globalScope.clearTimeout(timer));
  const onError = options.onError;
  if (typeof hasMeaningfulChange !== "function" || typeof now !== "function"
      || typeof setTimer !== "function" || typeof clearTimer !== "function"
      || (onError !== undefined && typeof onError !== "function")) {
    throw new TypeError("Continuous input sender callbacks must be functions.");
  }

  let latest;
  let latestAt = 0;
  let hasLatest = false;
  let started = false;
  let disposed = false;
  let lastSentAt = Number.NEGATIVE_INFINITY;
  let trailingTimer;
  let keepAliveTimer;
  let inFlight = false;
  let pending = false;
  let pendingImmediate = false;
  const stats = { sent: 0, coalesced: 0, failed: 0 };

  const fail = (error) => {
    stats.failed += 1;
    try { onError?.(error); } catch { /* a diagnostics callback must not stop input */ }
  };
  const clearTrailing = () => {
    if (trailingTimer !== undefined) { clearTimer(trailingTimer); trailingTimer = undefined; }
  };
  const clearKeepAlive = () => {
    if (keepAliveTimer !== undefined) { clearTimer(keepAliveTimer); keepAliveTimer = undefined; }
  };

  function armKeepAlive() {
    clearKeepAlive();
    if (keepAlive === null) return;
    keepAliveTimer = setTimer(() => {
      keepAliveTimer = undefined;
      // The held state is still current, so it is sampled now, even if it has to wait for an in-flight send.
      latestAt = now();
      flush();
    }, keepAlive);
  }

  function scheduleTrailing() {
    if (trailingTimer !== undefined) return;
    trailingTimer = setTimer(() => {
      trailingTimer = undefined;
      flush();
    }, Math.max(0, lastSentAt + minInterval - now()));
  }

  /** Sends the latest state now, or marks it to follow the send that is in flight. */
  function flush(immediate = false) {
    if (disposed) return;
    clearTrailing();
    armKeepAlive();
    if (inFlight) {
      pending = true;
      pendingImmediate = pendingImmediate || immediate;
      stats.coalesced += 1;
      return;
    }
    lastSentAt = now();
    const fireAndForget = typeof client.getInputDelivery === "function" && client.getInputDelivery() === "fireAndForget";
    let result;
    try {
      result = client.sendInput(type, latest, { peerTimestampMilliseconds: latestAt });
    } catch (error) {
      fail(error);
      return;
    }
    stats.sent += 1;
    if (fireAndForget) {
      Promise.resolve(result).catch(fail);
      return;
    }
    inFlight = true;
    Promise.resolve(result).catch(fail).finally(() => {
      inFlight = false;
      if (disposed || !pending) return;
      const bypassLimit = pendingImmediate;
      pending = false;
      pendingImmediate = false;
      if (bypassLimit || now() >= lastSentAt + minInterval) flush();
      else scheduleTrailing();
    });
  }

  function record(state, timestampMilliseconds) {
    latest = state;
    latestAt = isUsableTimestamp(timestampMilliseconds) ? timestampMilliseconds : now();
    hasLatest = true;
  }

  return Object.freeze({
    start(state, timestampMilliseconds) {
      if (disposed || started) return;
      started = true;
      record(state, timestampMilliseconds);
      flush();
    },
    update(state, updateOptions = {}) {
      if (disposed) return "disposed";
      if (hasLatest && !hasMeaningfulChange(latest, state)) return "unchanged";
      record(state, updateOptions.timestampMilliseconds);
      if (!started) return "notStarted";
      const immediate = updateOptions.immediate === true;
      if (immediate || now() >= lastSentAt + minInterval) {
        flush(immediate);
        return "sent";
      }
      scheduleTrailing();
      return "deferred";
    },
    getStats: () => Object.freeze({ ...stats }),
    dispose() {
      disposed = true;
      pending = false;
      clearTrailing();
      clearKeepAlive();
    }
  });
}
