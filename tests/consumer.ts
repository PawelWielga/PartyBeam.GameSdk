import {
  createContinuousInputSender, createGameContractV1Client, resolveInputTimestamp,
  type ContinuousInputUpdateResult, type PartyBeamSession, type PartyBeamRuntimeSignal
} from "@partybeam/game-sdk";
import { buildPackageDescriptor, createUnsignedIntegrityEnvelope, type DescriptorComponent } from "@partybeam/game-sdk/package-v1";
import { buildPackage, checkPackage, type PackageManifest } from "@partybeam/game-sdk/package-tools";
declare const producerManifest: PackageManifest;
const produced = buildPackage({ manifest: producerManifest, components: { tv: { "index.html": new Uint8Array() } } });
const checkedProfile: "signed" | "unsigned" = checkPackage(produced.bytes, { allowUnsigned: true }).profile;
const verifiedComponentHash: string = checkPackage(produced.bytes, { allowUnsigned: true }).manifest.components[0]!.sha256;
void verifiedComponentHash;
void checkedProfile;
const components: readonly DescriptorComponent[] = [{ kind: "tv", artifactPath: "tv.zip", sha256: "a".repeat(64) }];
const descriptor: Uint8Array = buildPackageDescriptor("a".repeat(64), components);
const schemaVersion: 1 = createUnsignedIntegrityEnvelope(descriptor, components).schemaVersion;
void schemaVersion;
const client = createGameContractV1Client();
const session: Promise<PartyBeamSession> = client.request("session.get");
void session;
void client.request("projection.private.publish", { playerId: "p1", type: "game.state", payload: { phase: "playing" } });
void client.request("controller.input.send", { type: "game.press", payload: {}, peerTimestampMilliseconds: 1 });
void client.request("timing.mapping.sample", { runtimeRequestTimestampMilliseconds: 1 });
void client.request("diagnostics.emit", { level: "information", eventType: "timing", metric: "inputLatency", milliseconds: 2 });
// @ts-expect-error the current bridge uses eventType, not the internal model's type property
void client.request("diagnostics.emit", { level: "information", type: "timing", metric: "inputLatency", milliseconds: 2 });
client.subscribe("runtime.signal", (signal: PartyBeamRuntimeSignal) => {
  if (signal.kind === "resourcePressure") { const active: boolean = signal.payload.active; void active; }
});
client.subscribe("input", input => { const playerId: string = input.playerId; void playerId; });
// @ts-expect-error host sequences controller input; the game does not set sequence
void client.request("controller.input.send", { type: "game.press", payload: {}, sequence: 0 });
// @ts-expect-error required private target
void client.request("projection.private.publish", { type: "game.state", payload: {} });
// @ts-expect-error typed v1 surface rejects shell/native services
void client.request("shell.launch", {});
// @ts-expect-error timing sample requires its payload
void client.request("timing.mapping.sample");
// @ts-expect-error method-specific payload rejects unrelated fields
void client.request("session.get", { playerId: "p1" });
const control = createContinuousInputSender<{ steering: number }>(client, {
  type: "race.control",
  keepAliveMilliseconds: null,
  hasMeaningfulChange: (previous, next) => Math.abs(next.steering - previous.steering) > 0.01,
});
control.start({ steering: 0 }, resolveInputTimestamp(undefined));
const controlResult: ContinuousInputUpdateResult = control.update({ steering: 1 }, { immediate: true });
const controlSent: number = control.getStats().sent;
void controlResult; void controlSent;

import { GAMEPAD_INPUT_TYPE, NEUTRAL_GAMEPAD_STATE, parseGamepadState, type PartyBeamGamepadState } from "@partybeam/game-sdk";
client.subscribe("input", (input) => {
  const gamepad: PartyBeamGamepadState = (input.type === GAMEPAD_INPUT_TYPE && parseGamepadState(input.payload)) || NEUTRAL_GAMEPAD_STATE;
  const steering: number = gamepad.move.x;
  void steering;
});
