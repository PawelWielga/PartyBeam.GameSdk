# Changelog

## Unreleased

- Fix lost `runtime.ready` / `runtime.fatal` on the navigation bridge (hosts without `partybeamRuntimeBridge`, such as stock Android 9 WebViews). A message sent right after `sendReady()` or `reportFatal()` cancelled it; consecutive messages now wait their turn. Port and iframe bridges are unchanged.
- Signals accepted before `dispose()` are still delivered.
- Document that games must dispose on `pagehide`, not `beforeunload`: every navigation bridge message fires `beforeunload`.
- No API or wire change. Games can drop their own delay after `sendReady()`.

## 0.1.0-alpha.7

- Manifest v1: optional `controllerOrientation` (`any` | `portrait` | `landscape`) on controller components, so a host can lock the phone orientation while a game runs. Semantic validation rejects it on `tv` components (`manifest.controllerOrientation`).
- Manifest v1: optional-only capability `gamepad` for games that accept physical gamepads, and `GAMEPAD_INPUT_TYPE`, `parseGamepadState()` and `NEUTRAL_GAMEPAD_STATE` for the `partybeam.gamepad.v1` input. The input is the same for a gamepad on the shared-screen host and on a player's phone. Listing `gamepad` as required is rejected (`manifest.gamepadCapabilityRequired`).
- Compatibility: manifests that omit the field are unchanged. Hosts and catalogs pinned to an older schema reject manifests that set it (or declare `gamepad`), so games should do so only once their target hosts pin a GameSdk version that contains it.

## 0.1.0-alpha.6

- Add `createContinuousInputSender()` for continuous controls: rate-limited latest-state sends with a trailing send, keep-alive, and one-in-flight coalescing on `request` delivery (#28).
- Add `resolveInputTimestamp()` for input event timestamps in the `performance.now()` origin (#28).
- Run the browser client on WebViews without `globalThis` (stock Android 9 / API 28, Chrome 66).
- Additive only: no wire or behaviour change for existing APIs.

## 0.1.0-alpha.5

- Add `sendInput()` / `getInputDelivery()` for low-latency controller input (#24). On hosts with a reliable channel input is fire-and-forget (`controller.input` envelope, no response, not queued behind requests); other hosts transparently keep the serialized `controller.input.send` request.
- Detect the host-injected `window.partybeamRuntimeBridge` WebMessage object and use it for all bridge traffic (#26). Navigation remains the fallback.
- Accept host `runtime.bridge.capabilities` and `contract.batch` envelopes.
- Pipeline up to 32 independent requests on the port bridge (navigation/iframe bridges stay one-at-a-time).
- Stop re-serializing every inbound native event for a size check; use a cheap length bound before UTF-8 encoding (#25).
- Additive only: existing requests, events and the Game Contract wire version 1.0.0 are unchanged.

## 0.1.0-alpha.4

- Avoid ES2022 Object.hasOwn in the browser client for older Android WebViews.
- Preserve own-property validation and Game Contract v1 wire behavior.

## 0.1.0-alpha.3

- Add the Node-only typed `package-tools` API and installed `partybeam package build/check` CLI.
- Build deterministic STORED component/container archives with fixed timestamps and canonical manifest bytes.
- Validate manifest semantics, exact-byte integrity, nested archive safety/bounds and entry points.
- Support optional P-256/P1363 signing and explicit unsigned verification; publisher trust policy stays external.
- Validate packed CLI workflows, independent archive/hash fixtures and three real consumer rebuilds against Platform.
- Node tooling now depends on pinned Ajv for bundled offline schemas; the browser client remains dependency-free.
- Package-v1/wire schemas remain unchanged. New producer output needs a new game release identity; permanent migrations start at G05.

## 0.1.0-alpha.2

- Ship data-only valid/invalid schema, descriptor and integrity vectors.
- Prove real generated Reflex, Grimcellar and active-stack RacingLab packages against the packed SDK; record exact commits and generated manifest/descriptor bytes.
- Add the repaired Catalog LF snapshot without rewriting historical CRLF fixture provenance.
- Add isolated `prove:packages` tooling; no runtime dependency, schema or wire change.

## 0.1.0-alpha.1

- Ship unchanged package-v1 manifest and integrity/signature schemas with pinned provenance.
- Add the Node-only `package-v1` descriptor, SHA-256, safe-path and unsigned-envelope API.
- Test Platform's independent hash vector, historical Catalog bytes and malformed inputs.
- Keep the browser client and package/wire versions unchanged; whole-package build/check remains G04.

## 0.1.0-alpha.0

- Extract Game Contract v1 native URI and browser iframe client from Reflex/Grimcellar.
- Serialize requests, correlate responses, forward events, and expose runtime ready/fatal helpers.
- Bound bridge messages to existing Platform UTF-8 limits and validate response envelopes.
- Add disposal, timeout, immutable queued payloads and parent source/origin checks.
- Provide TypeScript models for the current runtime, controller, timing, storage, capability, network and diagnostic surfaces.
- Add fixtures, Node 20/22 CI, declaration checks and an isolated packed-package Reflex proof.

Game Contract wire version remains `1.0.0`. Package-v1 producer tooling is not included yet.
