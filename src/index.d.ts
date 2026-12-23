export const GAME_CONTRACT_VERSION: "1.0.0";
export const MAX_REQUEST_BYTES: number;
export const MAX_RESPONSE_BYTES: number;
export const RUNTIME_BRIDGE_OBJECT_NAME: "partybeamRuntimeBridge";
export const BRIDGE_CAPABILITIES_EVENT: "runtime.bridge.capabilities";
export const CONTROLLER_INPUT_MESSAGE_TYPE: "controller.input";
export const CONTRACT_BATCH_MESSAGE_TYPE: "contract.batch";
/** Maximum outstanding requests on the port bridge (the navigation bridge keeps one). */
export const MAX_PIPELINED_REQUESTS: number;
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export interface PartyBeamPlayer { readonly playerId: string; readonly displayName: string; readonly isConnected: boolean }
export interface PartyBeamSession {
  readonly gameId: string; readonly gameVersion: string; readonly contractVersion: string;
  readonly roster: readonly PartyBeamPlayer[];
}
export interface PartyBeamTimingQuality {
  readonly roundTripMilliseconds: number; readonly jitterMilliseconds: number;
  readonly uncertaintyMilliseconds: number; readonly isTrusted: boolean;
}
export interface PartyBeamPlayerPresence {
  readonly playerId: string; readonly state: "connected" | "reconnecting" | "disconnected";
  readonly timingQuality?: PartyBeamTimingQuality | null;
}
export interface PartyBeamGameInput<T = JsonValue> {
  readonly sequence: number; readonly playerId: string; readonly type: string; readonly payload: T;
  readonly normalizedTimestampMilliseconds?: number | null;
  readonly authorityReceiveTimestampMilliseconds?: number | null;
  readonly timingQuality?: PartyBeamTimingQuality | null;
}
export interface PartyBeamControllerProjection<T = JsonValue> {
  readonly revision: number; readonly type: string; readonly payload: T;
}
export interface PartyBeamResourcePressure {
  readonly active: boolean; readonly code: string; readonly kind: "none" | "memory" | "cpu" | "memoryAndCpu";
}
export type PartyBeamRuntimeSignal =
  | { readonly kind: "resourcePressure"; readonly payload: PartyBeamResourcePressure }
  | { readonly kind: "standby" | "resume" | "connectivityChanged" | "replayRequested" | "returnToCatalogRequested"; readonly payload: JsonValue };
export interface PartyBeamTimingMappingSample {
  readonly mappingId: string; readonly generation: number;
  readonly runtimeRequestTimestampMilliseconds: number;
  readonly authorityRequestTimestampMilliseconds: number; readonly authorityResponseTimestampMilliseconds: number;
}
export interface PartyBeamTimingMappingInvalidated {
  readonly mappingId: string; readonly generation: number; readonly reason: "standby" | "resume";
}
export interface PartyBeamCapabilityResult {
  readonly capability: string; readonly availability: "unknown" | "available" | "denied" | "unavailable";
  readonly reasonCode: string | null;
}
export type PartyBeamCapability = "internetAccess" | "camera" | "microphone" | "location" | "gyroscope" | "accelerometer" | "haptics" | "gamepad";
export interface PartyBeamNetworkRequest {
  readonly method: string; readonly url: string; readonly headers?: Readonly<Record<string, string>>;
  readonly bodyBase64?: string | null; readonly contentType?: string | null;
}
export interface PartyBeamNetworkResponse {
  readonly statusCode: number; readonly contentType: string | null;
  readonly headers: Readonly<Record<string, string>>; readonly bodyBase64: string;
}
export type PartyBeamDiagnosticLevel = "trace" | "information" | "warning" | "error";
export type PartyBeamDiagnosticEvent = { readonly level: PartyBeamDiagnosticLevel } & (
  | { readonly eventType: "lifecycle"; readonly stage: "load" | "ready" | "start" | "finish" | "exit" }
  | { readonly eventType: "phaseTransition"; readonly phaseIndex: number }
  | { readonly eventType: "failure"; readonly category: "gameLogic" | "capability" | "storage" | "connectivity" | "timing" | "runtime"; readonly code: string }
  | { readonly eventType: "timing"; readonly metric: "loadTime" | "frameTime" | "inputLatency" | "roundTripTime" | "jitter" | "uncertainty" | "authorityCueTime" | "normalizedInputTime" | "authorityReceiveTime"; readonly milliseconds: number }
  | { readonly eventType: "decision"; readonly code: string }
);
type Empty = Readonly<Record<string, never>>;
export interface GameContractV1Requests {
  "session.get": { payload: Empty; result: PartyBeamSession };
  "presence.get": { payload: Empty; result: readonly PartyBeamPlayerPresence[] };
  "timing.now": { payload: Empty; result: { readonly timestampMilliseconds: number } };
  "timing.mapping.sample": { payload: { readonly runtimeRequestTimestampMilliseconds: number }; result: PartyBeamTimingMappingSample };
  "session.complete": { payload: { readonly result: JsonValue }; result: Empty };
  "session.end.request": { payload: { readonly reasonCode: string; readonly payload?: JsonValue }; result: Empty };
  "projection.shared.publish": { payload: { readonly type: string; readonly payload: JsonValue }; result: Empty };
  "projection.private.publish": { payload: { readonly playerId: string; readonly type: string; readonly payload: JsonValue }; result: Empty };
  "controller.input.send": { payload: { readonly type: string; readonly payload: JsonValue; readonly peerTimestampMilliseconds?: number | null }; result: Empty };
  "storage.read": { payload: { readonly key: string }; result: { readonly found: boolean; readonly value: JsonValue } };
  "storage.write": { payload: { readonly key: string; readonly value: JsonValue }; result: Empty };
  "storage.delete": { payload: { readonly key: string }; result: Empty };
  "storage.migration.get": { payload: Empty; result: { readonly disposition: "none" | "pending"; readonly fromGameVersion: string | null; readonly targetGameVersion: string } };
  "storage.migration.resolve": { payload: { readonly resolution: "commitCurrentState" | "restoreSnapshot" }; result: Empty };
  "capability.query": { payload: { readonly capability: string }; result: PartyBeamCapabilityResult };
  "network.fetch": { payload: PartyBeamNetworkRequest; result: PartyBeamNetworkResponse };
  "diagnostics.emit": { payload: PartyBeamDiagnosticEvent; result: Empty };
}
export interface GameContractV1Events {
  "input": PartyBeamGameInput;
  "player.presence": PartyBeamPlayerPresence;
  "controller.projection": PartyBeamControllerProjection;
  "runtime.signal": PartyBeamRuntimeSignal;
  "timing.mapping.invalidated": PartyBeamTimingMappingInvalidated;
  "runtime.bridge.capabilities": PartyBeamBridgeCapabilities;
}
export interface PartyBeamBridgeCapabilities { readonly fireAndForgetInput: boolean }
export type GameContractRequestEnvelope = {
  readonly type: "contract.request"; readonly requestId: string; readonly method: string;
  readonly payload: Readonly<Record<string, JsonValue>>;
};
export type GameContractResponseEnvelope<T = JsonValue> =
  | { readonly type: "contract.response"; readonly requestId: string; readonly ok: true; readonly payload: T }
  | { readonly type: "contract.response"; readonly requestId: string; readonly ok: false; readonly error: { readonly code: string } };
export interface GameContractEventEnvelope<T = JsonValue> {
  readonly type: "contract.event"; readonly event: string; readonly payload: T;
}
export interface ControllerInputEnvelope {
  readonly type: "controller.input";
  readonly input: { readonly type: string; readonly payload: JsonValue; readonly peerTimestampMilliseconds?: number };
}
export interface GameContractBatchEnvelope {
  readonly type: "contract.batch";
  readonly messages: readonly (GameContractResponseEnvelope | GameContractEventEnvelope)[];
}
export type RuntimeBridgeMessage = GameContractRequestEnvelope | ControllerInputEnvelope | { readonly type: "runtime.ready" } | { readonly type: "runtime.fatal"; readonly message: string };
/** Shape of the object a host injects with AndroidX `addWebMessageListener`. */
export interface PartyBeamPortBridge {
  postMessage(messageJson: string): void;
  addEventListener?(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  removeEventListener?(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  onmessage?: ((event: { readonly data: unknown }) => void) | null;
}
export interface SendInputOptions { readonly peerTimestampMilliseconds?: number | null }
export class GameContractRequestError extends Error { constructor(code: string, requestId: string); readonly code: string; readonly requestId: string }
export function createRuntimeBridgeUri(message: RuntimeBridgeMessage): string;
export function isPartyBeamRuntimeLocation(locationLike?: { readonly hostname?: string }): boolean;
export interface GameContractV1ClientOptions {
  readonly window?: Window;
  readonly eventTarget?: Pick<EventTarget, "addEventListener" | "removeEventListener">;
  readonly navigate?: (uri: string) => void;
  /** Defaults to '*' for the host's opaque-origin sandbox. Incoming messages always require the parent source. */
  readonly parentOrigin?: string;
  readonly requestTimeoutMs?: number;
  readonly setTimer?: (callback: () => void, milliseconds: number) => unknown;
  readonly clearTimer?: (timer: unknown) => void;
  /** Defaults to `window.partybeamRuntimeBridge` when present; `null` disables detection. */
  readonly portBridge?: PartyBeamPortBridge | null;
}
export interface GameContractV1Client {
  request<M extends keyof GameContractV1Requests>(method: M, ...args:
    GameContractV1Requests[M]["payload"] extends Empty
      ? [payload?: GameContractV1Requests[M]["payload"]]
      : [payload: GameContractV1Requests[M]["payload"]]): Promise<GameContractV1Requests[M]["result"]>;
  subscribe<E extends keyof GameContractV1Events>(event: E, handler: (payload: GameContractV1Events[E]) => void): () => void;
  /**
   * Sends controller input. Resolves immediately on fire-and-forget hosts; otherwise falls back to
   * the serialized `controller.input.send` request and resolves when the host accepts it.
   */
  sendInput(type: string, payload: JsonValue, options?: SendInputOptions): Promise<void>;
  getInputDelivery(): "fireAndForget" | "request";
  /** On the navigation bridge this waits for an earlier message, and later messages wait for it. */
  sendReady(): void;
  /** Same ordering as `sendReady()`. */
  reportFatal(message: string): void;
  /**
   * Call it on `pagehide`, never on `beforeunload`: every navigation bridge message fires
   * `beforeunload` while the page stays open.
   */
  dispose(): void;
}
export function createGameContractV1Client(options?: GameContractV1ClientOptions): GameContractV1Client;
/** `event.timeStamp` in the `performance.now()` origin; falls back to `now()` for missing or legacy epoch values. */
export function resolveInputTimestamp(event: { readonly timeStamp?: number } | null | undefined, now?: () => number): number;
/**
 * Input type PartyBeam sends for a player's physical gamepad, connected to the shared-screen host
 * or to the player's phone. Requires the optional manifest capability `gamepad`.
 */
export const GAMEPAD_INPUT_TYPE: "partybeam.gamepad.v1";
/** Complete logical gamepad state. Sticks are -1..1 with x right and y down, triggers 0..1. */
export interface PartyBeamGamepadState {
  /** Left stick or D-pad. */
  readonly move: { readonly x: number; readonly y: number };
  /** Right stick. */
  readonly look: { readonly x: number; readonly y: number };
  readonly leftTrigger: number; readonly rightTrigger: number;
  /** Bottom face button (A / cross). */
  readonly primary: boolean;
  /** Right face button (B / circle). */
  readonly secondary: boolean;
  /** Left face button (X / square). */
  readonly tertiary: boolean;
  /** Top face button (Y / triangle). */
  readonly quaternary: boolean;
  readonly leftShoulder: boolean; readonly rightShoulder: boolean;
  /** Start / Options. */
  readonly menu: boolean;
}
export const NEUTRAL_GAMEPAD_STATE: PartyBeamGamepadState;
/** Validates a `GAMEPAD_INPUT_TYPE` payload; `null` when it is malformed. */
export function parseGamepadState(payload: unknown): PartyBeamGamepadState | null;
export interface ContinuousInputSenderOptions<T extends JsonValue = JsonValue> {
  /** Game input type passed to `sendInput`. */
  readonly type: string;
  /** Minimum spacing of change-triggered sends; later changes get one trailing send. Default 16. */
  readonly minIntervalMilliseconds?: number;
  /** Re-send interval for an unchanged state, or `null` to disable. Default 100. */
  readonly keepAliveMilliseconds?: number | null;
  /** Default: the JSON forms differ. Use it for dead zones / epsilons. */
  readonly hasMeaningfulChange?: (previous: T, next: T) => boolean;
  readonly now?: () => number;
  readonly setTimer?: (callback: () => void, milliseconds: number) => unknown;
  readonly clearTimer?: (timer: unknown) => void;
  /** Called for send failures; failures never stop later sends. */
  readonly onError?: (error: unknown) => void;
}
export interface ContinuousInputUpdateOptions {
  /** Bypass the rate limit (buttons, pedals). */
  readonly immediate?: boolean;
  /** Sample time in the `performance.now()` origin; defaults to `now()`. */
  readonly timestampMilliseconds?: number;
}
export type ContinuousInputUpdateResult = "sent" | "deferred" | "unchanged" | "notStarted" | "disposed";
export interface ContinuousInputSenderStats { readonly sent: number; readonly coalesced: number; readonly failed: number }
export interface ContinuousInputSender<T extends JsonValue = JsonValue> {
  /** Sends the initial state and starts the keep-alive. */
  start(state: T, timestampMilliseconds?: number): void;
  update(state: T, options?: ContinuousInputUpdateOptions): ContinuousInputUpdateResult;
  getStats(): ContinuousInputSenderStats;
  dispose(): void;
}
export function createContinuousInputSender<T extends JsonValue = JsonValue>(
  client: Pick<GameContractV1Client, "sendInput"> & Partial<Pick<GameContractV1Client, "getInputDelivery">>,
  options: ContinuousInputSenderOptions<T>): ContinuousInputSender<T>;
