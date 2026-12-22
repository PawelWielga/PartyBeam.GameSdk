import assert from "node:assert/strict";
import test from "node:test";
import { GAMEPAD_INPUT_TYPE, NEUTRAL_GAMEPAD_STATE, parseGamepadState } from "../src/index.js";

// Exact text produced by Platform GamepadProtocol.Serialize for a driving player.
const wire = JSON.parse('{"move":{"x":-0.5,"y":0},"look":{"x":0,"y":0},"leftTrigger":0,"rightTrigger":1,"primary":false,"secondary":false,"tertiary":true,"quaternary":false,"leftShoulder":false,"rightShoulder":false,"menu":false}');

test("parses the host's gamepad state", () => {
  assert.equal(GAMEPAD_INPUT_TYPE, "partybeam.gamepad.v1");
  assert.deepEqual(parseGamepadState(wire), wire);
  assert.deepEqual(parseGamepadState({ ...wire, paddle: true }), wire, "future fields are ignored");
  assert.equal(NEUTRAL_GAMEPAD_STATE.move.x, 0);
  assert.equal(NEUTRAL_GAMEPAD_STATE.primary, false);
  assert.ok(Object.isFrozen(NEUTRAL_GAMEPAD_STATE));
});

test("rejects malformed gamepad states", () => {
  const { menu: _menu, ...missingButton } = wire;
  for (const payload of [null, [], "x", {}, missingButton,
    { ...wire, move: { x: 1.1, y: 0 } }, { ...wire, move: null }, { ...wire, look: { x: "0", y: 0 } },
    { ...wire, leftTrigger: -0.1 }, { ...wire, rightTrigger: Number.NaN }, { ...wire, primary: 1 }]) {
    assert.equal(parseGamepadState(payload), null);
  }
});
