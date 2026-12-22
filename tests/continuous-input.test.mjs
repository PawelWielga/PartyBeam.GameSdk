import test from "node:test";
import assert from "node:assert/strict";
import {
  createContinuousInputSender, createGameContractV1Client, resolveInputTimestamp,
  CONTROLLER_INPUT_MESSAGE_TYPE, RUNTIME_BRIDGE_OBJECT_NAME
} from "@partybeam/game-sdk";

function clock() {
  let now = 1000;
  let id = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimer: (callback, ms) => { timers.set(++id, { callback, at: now + ms }); return id; },
    clearTimer: (timer) => { timers.delete(timer); },
    pending: () => timers.size,
    async advance(ms) {
      const target = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].callback();
        await flushMicrotasks();
      }
      now = target;
    },
    set: (value) => { now = value; },
  };
}

async function flushMicrotasks() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

function fakeClient(delivery = "fireAndForget") {
  const sent = [];
  const settles = [];
  return {
    sent,
    settles,
    getInputDelivery: () => delivery,
    sendInput(type, payload, options) {
      sent.push({ type, payload, timestamp: options?.peerTimestampMilliseconds });
      if (delivery === "fireAndForget") return Promise.resolve();
      return new Promise((resolve, reject) => settles.push({ resolve, reject }));
    },
  };
}

function sender(client, c, extra = {}) {
  return createContinuousInputSender(client, {
    type: "race.control", now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer, ...extra,
  });
}

test("resolveInputTimestamp keeps monotonic event times and falls back otherwise", () => {
  const now = () => 500;
  assert.equal(resolveInputTimestamp({ timeStamp: 480.25 }, now), 480.25);
  assert.equal(resolveInputTimestamp({ timeStamp: 501 }, now), 501, "within 1 ms of now is accepted");
  assert.equal(resolveInputTimestamp({ timeStamp: 1_700_000_000_000 }, now), 500, "legacy epoch value");
  assert.equal(resolveInputTimestamp({ timeStamp: 0 }, now), 500);
  assert.equal(resolveInputTimestamp({ timeStamp: Number.NaN }, now), 500);
  assert.equal(resolveInputTimestamp({}, now), 500);
  assert.equal(resolveInputTimestamp(undefined, now), 500);
});

test("start sends at once; changes are rate limited with one trailing send of the final value", async () => {
  const c = clock();
  const client = fakeClient();
  const s = sender(client, c);
  s.start({ steering: 0 }, 990);
  assert.deepEqual(client.sent, [{ type: "race.control", payload: { steering: 0 }, timestamp: 990 }]);

  await c.advance(20);
  assert.equal(s.update({ steering: 0.1 }, { timestampMilliseconds: 1019 }), "sent");
  await c.advance(4);
  assert.equal(s.update({ steering: 0.2 }, { timestampMilliseconds: 1023 }), "deferred");
  await c.advance(4);
  assert.equal(s.update({ steering: 0.3 }, { timestampMilliseconds: 1027 }), "deferred");
  assert.equal(client.sent.length, 2, "nothing extra before the interval ends");
  await c.advance(8);
  assert.equal(client.sent.length, 3);
  assert.deepEqual(client.sent[2], { type: "race.control", payload: { steering: 0.3 }, timestamp: 1027 },
    "only the newest state, with its own sample time");
});

test("immediate updates bypass the rate limit", async () => {
  const c = clock();
  const client = fakeClient();
  const s = sender(client, c);
  s.start({ throttle: 0 });
  assert.equal(s.update({ throttle: 1 }, { immediate: true }), "sent");
  assert.equal(s.update({ throttle: 0 }, { immediate: true }), "sent");
  assert.deepEqual(client.sent.map(item => item.payload.throttle), [0, 1, 0]);
});

test("keep-alive re-sends an unchanged state with a fresh sample time and is pushed back by sends", async () => {
  const c = clock();
  const client = fakeClient();
  const s = sender(client, c, { keepAliveMilliseconds: 100 });
  s.start({ steering: 0.5 }, 1000);
  await c.advance(60);
  s.update({ steering: 0.6 }, { timestampMilliseconds: 1060 });
  await c.advance(99);
  assert.equal(client.sent.length, 2, "keep-alive restarted by the change");
  await c.advance(1);
  assert.equal(client.sent.length, 3);
  assert.deepEqual(client.sent[2], { type: "race.control", payload: { steering: 0.6 }, timestamp: 1160 });
  await c.advance(100);
  assert.equal(client.sent.length, 4);
});

test("keep-alive can be disabled", async () => {
  const c = clock();
  const client = fakeClient();
  const s = sender(client, c, { keepAliveMilliseconds: null });
  s.start({ x: 1 });
  await c.advance(10_000);
  assert.equal(client.sent.length, 1);
  assert.equal(c.pending(), 0);
});

test("unchanged states are not sent; hasMeaningfulChange supports dead zones", async () => {
  const c = clock();
  const client = fakeClient();
  const s = sender(client, c, {
    keepAliveMilliseconds: null,
    hasMeaningfulChange: (previous, next) => Math.abs(next.steering - previous.steering) > 0.05,
  });
  s.start({ steering: 0 });
  await c.advance(50);
  assert.equal(s.update({ steering: 0.03 }), "unchanged");
  assert.equal(s.update({ steering: 0.1 }), "sent");
  await c.advance(50);
  assert.equal(s.update({ steering: 0.1 }), "unchanged");
  assert.equal(client.sent.length, 2);
});

test("updates before start are remembered but not sent", () => {
  const c = clock();
  const client = fakeClient();
  const s = sender(client, c);
  assert.equal(s.update({ steering: 1 }), "notStarted");
  assert.equal(client.sent.length, 0);
  s.start({ steering: 0.5 });
  assert.deepEqual(client.sent.map(item => item.payload), [{ steering: 0.5 }]);
});

test("request delivery keeps one send in flight and follows it with only the newest state", async () => {
  const c = clock();
  const client = fakeClient("request");
  const s = sender(client, c, { minIntervalMilliseconds: 0, keepAliveMilliseconds: null });
  s.start({ steering: 0 });
  s.update({ steering: 0.1 });
  s.update({ steering: 0.2 });
  s.update({ steering: 0.3 });
  assert.equal(client.sent.length, 1, "no stale queue behind the in-flight request");
  assert.deepEqual(s.getStats(), { sent: 1, coalesced: 3, failed: 0 });
  client.settles[0].resolve();
  await flushMicrotasks();
  assert.deepEqual(client.sent.map(item => item.payload.steering), [0, 0.3]);
  client.settles[1].resolve();
  await flushMicrotasks();
  assert.equal(client.sent.length, 2);
});

test("a keep-alive waiting for an in-flight request keeps its own sample time", async () => {
  const c = clock();
  const client = fakeClient("request");
  const s = sender(client, c);
  s.start({ steering: 0.5 }, 1000);
  await c.advance(250);
  assert.equal(client.sent.length, 1);
  client.settles[0].resolve();
  await flushMicrotasks();
  assert.deepEqual(client.sent[1], { type: "race.control", payload: { steering: 0.5 }, timestamp: 1200 },
    "the last keep-alive was sampled at 1200, not at the original 1000");
  s.dispose();
});

test("a state sent after an in-flight request counts towards the rate limit and is not repeated", async () => {
  const c = clock();
  const client = fakeClient("request");
  const s = sender(client, c, { keepAliveMilliseconds: null });
  s.start({ steering: 0 }, 1000);
  await c.advance(16);
  s.update({ steering: 0.1 });
  await c.advance(4);
  s.update({ steering: 0.2 });
  await c.advance(1);
  client.settles[0].resolve();
  await flushMicrotasks();
  assert.deepEqual(client.sent.map(item => item.payload.steering), [0, 0.2]);
  client.settles[1].resolve();
  await flushMicrotasks();
  await c.advance(4);
  assert.equal(s.update({ steering: 0.3 }), "deferred", "1025 is within 16 ms of the send at 1021");
  await c.advance(11);
  assert.equal(client.sent.length, 2, "nothing before 1037, and no duplicate of the state sent at 1021");
  await c.advance(1);
  assert.deepEqual(client.sent.map(item => item.payload.steering), [0, 0.2, 0.3]);
});

test("an immediate update behind an in-flight request is sent as soon as it settles; others wait", async () => {
  for (const [immediate, expected] of [[true, 1005], [false, 1016]]) {
    const c = clock();
    const client = fakeClient("request");
    const at = [];
    const send = client.sendInput;
    client.sendInput = (...args) => { at.push(c.now()); return send(...args); };
    const s = sender(client, c, { keepAliveMilliseconds: null });
    s.start({ throttle: 0 });
    await c.advance(2);
    s.update({ throttle: 1 }, { immediate });
    await c.advance(3);
    client.settles[0].resolve();
    await flushMicrotasks();
    await c.advance(30);
    assert.deepEqual(at, [1000, expected]);
  }
});

test("send failures are counted and reported without stopping later sends", async () => {
  const c = clock();
  const client = fakeClient("request");
  const errors = [];
  const s = sender(client, c, { minIntervalMilliseconds: 0, keepAliveMilliseconds: null, onError: e => errors.push(e.message) });
  s.start({ n: 0 });
  client.settles[0].reject(new Error("host rejected"));
  await flushMicrotasks();
  s.update({ n: 1 });
  assert.equal(client.sent.length, 2);
  assert.deepEqual(errors, ["host rejected"]);
  assert.equal(s.getStats().failed, 1);

  const throwing = { getInputDelivery: () => "fireAndForget", sendInput() { throw new RangeError("too large"); } };
  const t = sender(throwing, c, { keepAliveMilliseconds: null, onError: e => errors.push(e.message) });
  t.start({ n: 0 });
  assert.deepEqual(t.getStats(), { sent: 0, coalesced: 0, failed: 1 });
  assert.deepEqual(errors, ["host rejected", "too large"]);
});

test("dispose stops trailing sends, keep-alive and resends", async () => {
  const c = clock();
  const client = fakeClient();
  const s = sender(client, c);
  s.start({ x: 0 });
  assert.equal(s.update({ x: 1 }), "deferred");
  s.dispose();
  assert.equal(c.pending(), 0, "trailing and keep-alive timers cleared");
  await c.advance(1000);
  assert.equal(s.update({ x: 3 }), "disposed");
  assert.deepEqual(client.sent.map(item => item.payload), [{ x: 0 }], "the deferred state is not sent after dispose");
});

test("options are validated", () => {
  const client = fakeClient();
  assert.throws(() => createContinuousInputSender({}, { type: "x" }), TypeError);
  assert.throws(() => createContinuousInputSender(client, { type: "" }), TypeError);
  assert.throws(() => createContinuousInputSender(client, { type: "x", minIntervalMilliseconds: -1 }), RangeError);
  assert.throws(() => createContinuousInputSender(client, { type: "x", keepAliveMilliseconds: 0 }), RangeError);
  assert.throws(() => createContinuousInputSender(client, { type: "x", hasMeaningfulChange: 1 }), TypeError);
});

test("with a real client on the port bridge, sends are controller.input envelopes", async () => {
  const listeners = new Set();
  const port = {
    sent: [],
    postMessage(json) { this.sent.push(JSON.parse(json)); },
    addEventListener(_type, handler) { listeners.add(handler); },
    removeEventListener(_type, handler) { listeners.delete(handler); },
  };
  const host = { [RUNTIME_BRIDGE_OBJECT_NAME]: port, addEventListener() {}, removeEventListener() {} };
  host.parent = host;
  const client = createGameContractV1Client({ window: host, setTimer: () => 1, clearTimer: () => {} });
  const c = clock();
  const s = sender(client, c, { keepAliveMilliseconds: null });
  s.start({ steering: 0.25 }, 900.5);
  assert.deepEqual(port.sent, [{
    type: CONTROLLER_INPUT_MESSAGE_TYPE,
    input: { type: "race.control", payload: { steering: 0.25 }, peerTimestampMilliseconds: 900.5 },
  }]);
  s.dispose();
  client.dispose();
});
