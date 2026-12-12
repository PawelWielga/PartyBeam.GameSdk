import test from "node:test";
import assert from "node:assert/strict";
import {
  createGameContractV1Client, BRIDGE_CAPABILITIES_EVENT, CONTROLLER_INPUT_MESSAGE_TYPE,
  CONTRACT_BATCH_MESSAGE_TYPE, MAX_REQUEST_BYTES, RUNTIME_BRIDGE_OBJECT_NAME
} from "@partybeam/game-sdk";

class Target {
  listeners = new Map();
  addEventListener(name, handler) { const set = this.listeners.get(name) ?? new Set(); set.add(handler); this.listeners.set(name, set); }
  removeEventListener(name, handler) { this.listeners.get(name)?.delete(handler); }
  emit(name, event) { for (const handler of [...(this.listeners.get(name) ?? [])]) handler(event); }
  count() { let n = 0; for (const set of this.listeners.values()) n += set.size; return n; }
}
const noTimers = { setTimer: () => 1, clearTimer: () => {} };

function portSetup() {
  const host = new Target();
  const port = new Target();
  port.sent = [];
  port.postMessage = json => port.sent.push(JSON.parse(json));
  host[RUNTIME_BRIDGE_OBJECT_NAME] = port;
  host.parent = host;
  const navigations = [];
  const client = createGameContractV1Client({ window: host, navigate: uri => navigations.push(uri), ...noTimers });
  const deliver = message => port.emit("message", { data: JSON.stringify(message) });
  return { host, port, client, navigations, deliver };
}

test("port bridge: inputs are fire-and-forget, ordered and never wait for responses", async () => {
  const h = portSetup();
  assert.equal(h.client.getInputDelivery(), "fireAndForget");
  const pendingRequest = h.client.request("session.get");
  const results = [];
  for (let i = 0; i < 100; i++) results.push(h.client.sendInput("race.control", { i }, { peerTimestampMilliseconds: i }));
  await Promise.all(results);
  assert.equal(h.navigations.length, 0);
  assert.equal(h.port.sent.length, 101);
  assert.equal(h.port.sent[0].type, "contract.request");
  h.port.sent.slice(1).forEach((message, i) => assert.deepEqual(message, {
    type: CONTROLLER_INPUT_MESSAGE_TYPE, input: { type: "race.control", payload: { i }, peerTimestampMilliseconds: i }
  }));
  h.deliver({ type: "contract.response", requestId: h.port.sent[0].requestId, ok: true, payload: { ok: 1 } });
  assert.deepEqual(await pendingRequest, { ok: 1 });
  h.client.dispose();
  assert.equal(h.port.count(), 0);
  assert.equal(h.host.count(), 0);
  await assert.rejects(h.client.sendInput("x", {}), { code: "contract.clientDisposed" });
});

test("port bridge: payload is snapshotted and omitted timestamp is not sent", async () => {
  const h = portSetup();
  const payload = { steering: 0.5 };
  await h.client.sendInput("race.control", payload);
  payload.steering = 1;
  assert.deepEqual(h.port.sent[0].input, { type: "race.control", payload: { steering: 0.5 } });
  h.client.dispose();
});

test("port bridge supports onmessage-only objects and send failures reject", async () => {
  const host = new Target(); host.parent = host;
  let fail = false;
  const port = { postMessage: () => { if (fail) throw new Error("port closed"); }, onmessage: null };
  const client = createGameContractV1Client({ window: host, portBridge: port, ...noTimers });
  const seen = [];
  client.subscribe("input", payload => seen.push(payload));
  port.onmessage({ data: JSON.stringify({ type: "contract.event", event: "input", payload: { a: 1 } }) });
  assert.deepEqual(seen, [{ a: 1 }]);
  fail = true;
  await assert.rejects(client.sendInput("x", {}), /port closed/);
  client.dispose();
  assert.equal(port.onmessage, null);
});

test("navigation host without capability falls back to the serialized controller.input.send request", async () => {
  const host = new Target(); host.parent = host;
  const sent = [];
  const client = createGameContractV1Client({
    window: host, ...noTimers,
    navigate: uri => sent.push(JSON.parse(new URL(uri).searchParams.get("message")))
  });
  assert.equal(client.getInputDelivery(), "request");
  const first = client.sendInput("game.press", {}, { peerTimestampMilliseconds: 12.5 });
  const second = client.sendInput("game.press", { n: 2 });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].payload, { type: "game.press", payload: {}, peerTimestampMilliseconds: 12.5 });
  assert.equal(sent[0].method, "controller.input.send");
  host.emit("partybeam:contract-message", { detail: { type: "contract.response", requestId: sent[0].requestId, ok: true, payload: {} } });
  assert.equal(await first, undefined);
  assert.equal(sent.length, 2);
  host.emit("partybeam:contract-message", { detail: { type: "contract.response", requestId: sent[1].requestId, ok: true, payload: {} } });
  await second;
  client.dispose();
});

test("capabilities event enables fire-and-forget on browser bridge and can be withdrawn", async () => {
  const host = new Target();
  const sent = [];
  host.parent = { postMessage: envelope => sent.push(JSON.parse(envelope.messageJson)) };
  const client = createGameContractV1Client({ window: host, ...noTimers });
  const deliver = message => host.emit("message", { source: host.parent, origin: "x", data: { type: "partybeam.runtime.contract", messageJson: JSON.stringify(message) } });
  const announced = [];
  client.subscribe(BRIDGE_CAPABILITIES_EVENT, payload => announced.push(payload));
  deliver({ type: "contract.event", event: BRIDGE_CAPABILITIES_EVENT, payload: { fireAndForgetInput: "yes" } });
  assert.equal(client.getInputDelivery(), "request");
  deliver({ type: "contract.event", event: BRIDGE_CAPABILITIES_EVENT, payload: { fireAndForgetInput: true } });
  assert.equal(client.getInputDelivery(), "fireAndForget");
  await client.sendInput("a", 1); await client.sendInput("b", 2);
  assert.deepEqual(sent.map(m => m.type), [CONTROLLER_INPUT_MESSAGE_TYPE, CONTROLLER_INPUT_MESSAGE_TYPE]);
  deliver({ type: "contract.event", event: BRIDGE_CAPABILITIES_EVENT, payload: { fireAndForgetInput: false } });
  assert.equal(client.getInputDelivery(), "request");
  assert.equal(announced.length, 3);
  client.dispose();
});

test("sendInput validates before sending", () => {
  const h = portSetup();
  for (const type of ["", "a".repeat(129), "bad\ntype", 5]) assert.throws(() => h.client.sendInput(type, {}), TypeError);
  assert.throws(() => h.client.sendInput("x", undefined), TypeError);
  assert.throws(() => h.client.sendInput("x", {}, null), TypeError);
  for (const peerTimestampMilliseconds of [-1, NaN, Infinity, "1"]) {
    assert.throws(() => h.client.sendInput("x", {}, { peerTimestampMilliseconds }), RangeError);
  }
  assert.throws(() => h.client.sendInput("x", "ą".repeat(MAX_REQUEST_BYTES / 2)), RangeError);
  assert.equal(h.port.sent.length, 0);
  h.client.dispose();
});

test("batched host messages are delivered in order on every bridge, nested batches ignored", async () => {
  const h = portSetup();
  const seen = [];
  h.client.subscribe("input", payload => seen.push(payload.n));
  const pending = h.client.request("presence.get");
  const batch = {
    type: CONTRACT_BATCH_MESSAGE_TYPE,
    messages: [
      { type: "contract.event", event: "input", payload: { n: 1 } },
      { type: CONTRACT_BATCH_MESSAGE_TYPE, messages: [{ type: "contract.event", event: "input", payload: { n: 99 } }] },
      null,
      { type: "contract.response", requestId: h.port.sent[0].requestId, ok: true, payload: [] },
      { type: "contract.event", event: "input", payload: { n: 2 } }
    ]
  };
  h.deliver(batch);
  h.host.emit("partybeam:contract-message", { detail: { type: CONTRACT_BATCH_MESSAGE_TYPE, messages: [{ type: "contract.event", event: "input", payload: { n: 3 } }] } });
  h.deliver({ type: CONTRACT_BATCH_MESSAGE_TYPE, messages: "nope" });
  assert.deepEqual(seen, [1, 2, 3]);
  assert.deepEqual(await pending, []);
  h.client.dispose();
});

test("oversized or malformed port text is ignored", () => {
  const h = portSetup();
  const seen = [];
  h.client.subscribe("input", payload => seen.push(payload));
  h.port.emit("message", { data: "{" });
  h.port.emit("message", { data: { type: "contract.event" } });
  h.port.emit("message", { data: JSON.stringify({ type: "contract.event", event: "input", payload: "ą".repeat(40000) }) });
  assert.equal(seen.length, 0);
  h.client.dispose();
});

test("invalid explicit portBridge fails fast", () => {
  assert.throws(() => createGameContractV1Client({ eventTarget: new Target(), portBridge: {} }), TypeError);
});
