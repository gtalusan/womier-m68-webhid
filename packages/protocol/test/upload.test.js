// Upload-order tests for the Download sequence — notes/19, notes/14.
import test from "node:test";
import assert from "node:assert/strict";
import { M68Session } from "../src/session.js";
import { CMD } from "../src/commands.js";
import * as dks from "../src/dks.js";

const W = 0x1a;

class Recorder {
  constructor() {
    this.frames = [];
  }
  async write(frame) {
    this.frames.push(Buffer.from(frame));
  }
  async read() {
    throw new Error("no response"); // uploadKeymap only drains ACKs
  }
  close() {}
}

function canonicalProfile() {
  return {
    keymap: { 82: 0x46 }, // PageUp -> PrintScreen
    dks: {
      46: {
        actions: [
          { key: W, mods: [] },
          { key: W, mods: [0xe1] },
          { key: W, mods: [] },
          null,
        ],
        strokes: [15, 36, 36, 15],
      },
    },
  };
}

async function run(options) {
  const { map, slots } = dks.buildProfileKeymap(canonicalProfile());
  const t = new Recorder();
  const s = new M68Session(t);
  await s.uploadKeymap(map, { dksSlots: slots, paceMs: 0, ...options });
  return t.frames;
}

test("inline order: 0x22 slot precedes the keymap packet carrying 17 00", async () => {
  const frames = await run();
  const dksFrames = frames.filter((f) => f[1] === CMD.KEYMAP_AUX);
  const keymapFrames = frames.filter((f) => f[1] === CMD.ONBOARD_DATA && f[2] === 0);
  assert.equal(dksFrames.length, 40, "one 0x22 frame per store slot");

  const slot0 = dksFrames.find((f) => f[2] === 0);
  assert.ok(slot0, "store slot 0 frame");
  assert.equal(
    slot0.toString("hex"),
    "012200000032010f24240f001a00000100000013e11a0000010000001a000000" +
      "0001000000000000000001000000000000000000000000000000000000000000"
  );

  // W is slot 46 → keymap packet 3 (slots 42–55), entry offset 16.
  const packetW = keymapFrames[3];
  assert.equal(packetW[6 + 16], 0x17);
  assert.equal(packetW[6 + 16 + 1], 0);
  assert.ok(
    frames.indexOf(slot0) < frames.indexOf(packetW),
    "DKS frame goes out before the packet containing its entry"
  );

  // PgUp is slot 82 → packet 5 (slots 70–83), entry offset 48.
  const packetPgUp = keymapFrames[5];
  assert.equal(packetPgUp[6 + 48], 0x00);
  assert.equal(packetPgUp[6 + 48 + 1], 0x46);
});

test("after order: all 0x22 frames follow the keymaps", async () => {
  const frames = await run({ dksOrder: "after" });
  const lastKeymap = frames.map((f) => f[1]).lastIndexOf(CMD.ONBOARD_DATA);
  const firstDks = frames.findIndex((f) => f[1] === CMD.KEYMAP_AUX);
  assert.ok(firstDks > lastKeymap, "bank frames come after both keymap segments");
  assert.equal(frames.filter((f) => f[1] === CMD.KEYMAP_AUX).length, 40);
});

test("a 17 entry without a payload refuses before any write", async () => {
  const { map } = dks.buildProfileKeymap(canonicalProfile());
  const t = new Recorder();
  const s = new M68Session(t);
  await assert.rejects(
    () => s.uploadKeymap(map, { dksSlots: [], paceMs: 0 }),
    /references DKS store 0/
  );
  assert.equal(t.frames.length, 0);
});
