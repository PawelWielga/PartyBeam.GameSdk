# Game Contract v1 client

SDK package: `@partybeam/game-sdk` **0.1.0-alpha.0**. Wire/API version: **1.0.0**.

The package ships browser-ready ES modules and TypeScript declarations with no runtime dependencies or Platform implementation references. Bundle it into the game's sandboxed surfaces; do not load executable dependencies from the Internet at runtime. `npm pack` produces an installable artifact without requiring an npm account.

```ts
import { createGameContractV1Client } from "@partybeam/game-sdk";

const contract = createGameContractV1Client();
const unsubscribe = contract.subscribe("input", input => {
  // Rules, scoring and interpretation of timing evidence remain game-owned.
  console.log(input.type, input.playerId);
});
const session = await contract.request("session.get");
contract.sendReady();
// On teardown. Not `beforeunload`, see "Navigation bridge" below:
window.addEventListener("pagehide", () => {
  unsubscribe();
  contract.dispose();
});
```

## Host bridges

Top-level native content navigates to `partybeam-runtime://bridge/?message=<encoded JSON>` and receives `partybeam:contract-message` custom events. Iframe content sends `{ type: "partybeam.runtime.bridge", messageJson }` to its parent and accepts `{ type: "partybeam.runtime.contract", messageJson }` only from that parent.

The default postMessage target origin is `*`, matching the existing opaque-origin browser sandbox. When the host origin is known, set `parentOrigin` to its exact origin; this also checks inbound message origin. This client never exposes a trusted shell bridge or implements networking, player binding, reconnect or synchronization.

On the navigation and iframe bridges, requests are serialized: only one request is in flight per client, which prevents native URI navigation loss and keeps the browser shell's per-message POSTs in order. On the reliable, ordered port bridge, up to `MAX_PIPELINED_REQUESTS` (32) independent requests are outstanding at once, and responses may settle out of order. Games that publish one private projection per player can send them with `Promise.all` instead of awaiting each in turn. Its timeout starts on dispatch (default 5 seconds); queued requests wait their turn. IDs are unique across clients within the module instance and bounded to the host's 64-character limit. Create one client per game surface and use that client for readiness/fatal signals.

Payloads must be JSON-compatible objects and are serialized before queueing. The current host limits are 16 KiB UTF-8 for game-to-host messages and 64 KiB for host-to-game messages. Oversized/cyclic outbound payloads fail before dispatch; malformed, oversized, unknown and late inbound responses are ignored. Envelope validation does not validate every event payload or give authority to game-provided data; Platform retains execution/security validation.

`GameContractRequestError` preserves host error code/request ID. SDK failures use `contract.requestTimeout` and `contract.clientDisposed`. Disposal removes both listeners, clears request timers and rejects active/queued requests. `sendReady()`/`reportFatal()` calls accepted before disposal are still delivered. Unsubscribe and dispose are idempotent. Event callbacks run synchronously; games own errors thrown by their callbacks.

### Navigation bridge

Hosts without `window.partybeamRuntimeBridge` (for example the Chrome 66 WebView of stock Android 9) receive every top-level game message as a navigation to `partybeam-runtime://`. This has two consequences:

- **A new navigation cancels one the host has not intercepted yet.** The SDK keeps messages apart: `sendReady()` and `reportFatal()` have no response, so the next message waits 100 ms after them. A signal sent while a request is unanswered also waits 100 ms, then goes ahead of queued requests. Games can send a request right after `sendReady()` without their own delay. The port and iframe bridges have no such wait. The protection is per client, so create only one, and do not navigate the page yourself.
- **Every message fires `beforeunload`, although the page stays open.** Do not dispose the client, stop the game or release resources on `beforeunload`: the first message would shut the game down. Use `pagehide`, which fires only when the page really goes away.

## Low-latency controller input

Controllers should send input with `sendInput` instead of `request("controller.input.send")`:

```ts
button.addEventListener("pointerdown", event => {
  void contract.sendInput("game.press", {}, { peerTimestampMilliseconds: event.timeStamp });
});
```

`sendInput` picks the fastest safe delivery the host supports (`getInputDelivery()`):

- **`fireAndForget`** – the message `{ type: "controller.input", input: { type, payload, peerTimestampMilliseconds? } }` is posted immediately, is not queued behind requests and produces no `contract.response`. The returned promise is already resolved. Used when the host injected `window.partybeamRuntimeBridge` (AndroidX `addWebMessageListener`, a reliable ordered channel) or the browser parent announced `runtime.bridge.capabilities` with `{ fireAndForgetInput: true }`. Inputs sent this way can arrive ahead of requests still waiting in the queue. The navigation bridge always uses the serialized request path.
- **`request`** – fallback for older hosts and for the navigation bridge, where two navigations can cancel each other. Input becomes the serialized `controller.input.send` request exactly as before; the promise settles with the host response.

Host rejections of fire-and-forget input are reported by the host through diagnostics, not per message. Use `event.timeStamp` (same time origin as `performance.now()`) so the timestamp reflects the touch, not the moment the message was built.

### Continuous controls

For steering, sticks and sliders, `createContinuousInputSender(client, options)` decides *when* to call `sendInput` so games do not have to rebuild that logic:

```js
import { createContinuousInputSender, resolveInputTimestamp } from "@partybeam/game-sdk";

const steering = createContinuousInputSender(contract, {
  type: "race.control",
  // optional: minIntervalMilliseconds (16), keepAliveMilliseconds (100, null = off),
  // hasMeaningfulChange(previous, next) for dead zones, onError(error)
});
steering.start({ steering: 0, throttle: 0 });
window.addEventListener("deviceorientation", event => {
  steering.update(readControls(), { timestampMilliseconds: resolveInputTimestamp(event) });
});
throttleButton.addEventListener("pointerdown", event => {
  steering.update(readControls(), { immediate: true, timestampMilliseconds: resolveInputTimestamp(event) });
});
```

- A meaningful change is sent at once, then at most once per `minIntervalMilliseconds`; changes inside that window produce one trailing send of the newest state. `immediate: true` skips the limit (buttons, pedals).
- The keep-alive re-sends an unchanged state with a fresh sample time, so host or game freshness guards do not expire while the player holds still.
- On `request` delivery at most one send is in flight and only the newest state follows it; obsolete samples are never queued. `getStats()` reports `sent`, `coalesced` and `failed`.
- `peerTimestampMilliseconds` is the sample time passed to `update`/`start` (default `now()`); keep-alives use the time they come due, also when they wait behind an in-flight request.
- States are sent as given; pass a new object per update.

`resolveInputTimestamp(event)` returns `event.timeStamp` in the `performance.now()` origin and falls back to `performance.now()` for missing or legacy epoch-based values.

### Physical gamepads

A game that lists `gamepad` under `capabilities.optional` accepts players with a physical gamepad. PartyBeam reads the device and sends `partybeam.gamepad.v1` input, identical for a gamepad connected to the player's phone and one connected to the shared-screen host.

```js
import { GAMEPAD_INPUT_TYPE, NEUTRAL_GAMEPAD_STATE, parseGamepadState } from "@partybeam/game-sdk";

contract.subscribe("input", input => {
  if (input.type !== GAMEPAD_INPUT_TYPE) return;
  const state = parseGamepadState(input.payload);
  if (state) gamepads.set(input.playerId, state); // state.move.x, state.primary, state.rightTrigger, ...
});
contract.subscribe("player.presence", ({ playerId, state }) => {
  if (state !== "connected") gamepads.set(playerId, NEUTRAL_GAMEPAD_STATE);
});
```

- Each message is the complete state. Only changes are sent, so a state holds until the next message: do not apply a freshness timeout to it.
- Detect a press by comparing with the previous state.
- A phone player may use touch and gamepad at the same time; combine both sources instead of letting the last one win.
- A player whose gamepad is connected to the shared-screen host has no phone. The host sends one neutral state for that player at game start. Every action the player needs, including menus, must work from the gamepad, and nothing essential may be shown only in a private projection.
- `gamepad` cannot be required: phones always have to be able to play.

### Port bridge and batching

When `window.partybeamRuntimeBridge` exists, every game → host message is sent as a string with its `postMessage` and host → game text arrives as its `message` event (`onmessage` is used when `addEventListener` is absent). Hosts may deliver several messages in one hop as `{ type: "contract.batch", messages: [...] }`; each item is processed in order, nested batches are ignored. Text from the port and browser bridges is size-checked before parsing; native `contract.event` objects are not re-serialized for a size check because the host already bounds them.

## Current v1 models

Declarations cover the current shared-screen request set and controller input/projection events, presence, lifecycle/resource pressure, timing samples/invalidation, storage/migration, capability availability, mediated WAN requests and diagnostics.

Host-specific support remains authoritative: the Android controller bridge currently accepts `controller.input.send`, not the shared-screen request set. A controller submits only `type`, `payload` and optional `peerTimestampMilliseconds`; sequence and authenticated player identity are host-owned. Diagnostic requests use `eventType`, matching the bridge rather than internal C# model names. Timing models describe evidence from Platform and do not implement synchronization or game fairness.

## Extraction provenance and proof

Fresh GitHub `main` snapshots inspected for this extraction:

- Platform `c30c2531f44688cda82c87e1c6d5f5be7bed837b`: bridge parser, web bridge, models, controller protocol and resource-pressure adapter.
- Reflex `e4942db3bebec429d8ae9eee612de8218643ba7c`: `src/shared/game-contract-v1.js` and existing game/bridge tests.
- Grimcellar `ab8ed074e952d4691d86f7b37ae96a887b3d77a4`: `src/shared/partybeam-runtime.ts`.

Fixtures in `fixtures/contract/v1.json` capture representative current wire shapes. They are inputs for G09 cross-repository conformance, not evidence that Platform already consumes SDK fixtures.

Run `npm ci` then `npm run check`. To verify the packed SDK against an existing fresh Reflex checkout:

```text
npm run prove:reflex -- <Reflex checkout> [origin/main or exact commit]
```

This archives the selected committed source into `.proof/`, installs the actual SDK tarball, replaces the local client only in that isolated snapshot with a package re-export, and runs the entire original Reflex test suite. The original checkout is never changed. The initial proof passed all **94 tests**. This verifies client interchangeability in existing automated tests; it is not a device/browser E2E or completed permanent Reflex migration.

## Migration and versioning

Reflex may retain its factory calls, replacing the local module with a bundled SDK import. Grimcellar should use the same factory's `request`, `subscribe`, `sendReady` and `reportFatal` instead of maintaining its class/standalone signal functions. Its timeout can be retained by setting `requestTimeoutMs: 10000`. The SDK normalizes request IDs/error class and serializes requests; game-owned rules/presentation remain unchanged.

G03/G04 must provide package schemas/build/check before G05 completes the full Reflex infrastructure migration. G06 owns permanent Grimcellar adoption. G09 owns coordinated Platform runtime/fixture convergence. Keep consumer copies until their real migration proof passes, then delete them.

SDK alpha API breaks require a version/changelog/migration update. A wire/API break requires a new contract version plus coordinated Platform/game updates and fixture evidence. SDK package version and `.partybeam` package-schema version are independent of Game Contract version.
