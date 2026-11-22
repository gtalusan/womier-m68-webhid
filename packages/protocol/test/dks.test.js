// DKS wire-format tests — notes/19-dks.md.
import test from "node:test";
import assert from "node:assert/strict";
import * as dks from "../src/dks.js";
import * as keymap from "../src/keymap.js";

// W = 0x1A, A = 0x04, LShift = 0xE1, LCtrl = 0xE0.
const W = 0x1a;

test("canonical auto-sprint slot matches the notes/19 frame", () => {
  const payload = dks.buildDksSlot({
    actions: [
      { key: W, mods: [] }, // A: W
      { key: W, mods: [0xe1] }, // B: LShift+W
      { key: W, mods: [] }, // C: W
      null, // D: release all
    ],
    strokes: [15, 36, 36, 15],
  });
  const expected = Buffer.alloc(50);
  expected.set([0x01, 0x0f, 0x24, 0x24, 0x0f], 0); // mode + Value1..4
  expected.set([0x00, W, 0x00, 0x00], 5); // action A
  expected.set([0x01, 0x00, 0x00, 0x00], 9); // routing A: event 1
  expected.set([0x13, 0xe1, W, 0x00], 13); // action B
  expected.set([0x00, 0x01, 0x00, 0x00], 17); // routing B: event 2
  expected.set([0x00, W, 0x00, 0x00], 21); // action C
  expected.set([0x00, 0x00, 0x01, 0x00], 25); // routing C: event 3
  expected.set([0x00, 0x00, 0x00, 0x00], 29); // action D: empty
  expected.set([0x00, 0x00, 0x00, 0x01], 33); // routing D: event 4
  assert.equal(payload.length, 50);
  assert.deepEqual(payload, expected);
});

test("routing matrix is emitted per action row", () => {
  const routing = [
    [0, 1, 0, 0], // action A at event 2
    [0, 0, 1, 0], // action B at event 3
    [0, 0, 0, 1], // action C at event 4
    [1, 0, 0, 0], // action D at event 1
  ];
  const payload = dks.buildDksSlot({ actions: [], strokes: [1, 2, 3, 4], routing });
  assert.deepEqual(payload.subarray(9, 13), Buffer.from(routing[0]));
  assert.deepEqual(payload.subarray(17, 21), Buffer.from(routing[1]));
  assert.deepEqual(payload.subarray(25, 29), Buffer.from(routing[2]));
  assert.deepEqual(payload.subarray(33, 37), Buffer.from(routing[3]));
  assert.throws(() => dks.buildDksSlot({ routing: [[1, 0, 0, 0]] }), /4×4/);
});

test("action encoding: none / key / one mod / two mods", () => {
  assert.deepEqual(dks.encodeAction(null), Buffer.from([0, 0, 0, 0]));
  assert.deepEqual(dks.encodeAction({ key: W, mods: [] }), Buffer.from([0, W, 0, 0]));
  assert.deepEqual(
    dks.encodeAction({ key: 0x04, mods: [0xe1] }),
    Buffer.from([0x13, 0xe1, 0x04, 0x00])
  );
  // Sorted ascending, matching the vendor parser (lowest bit first).
  assert.deepEqual(
    dks.encodeAction({ key: 0x04, mods: [0xe1, 0xe0] }),
    Buffer.from([0x13, 0xe0, 0xe1, 0x04])
  );
  assert.throws(() => dks.encodeAction({ key: 0x04, mods: [0xe0, 0xe1, 0xe2] }), /at most two/);
});

test("W+A is rejected as an action (two non-modifier keys)", () => {
  const resolve = (name) => keymap.keycodeFromName(name);
  assert.throws(() => dks.parseAction("W+A", resolve), /two non-modifier keys/);
  assert.deepEqual(dks.parseAction("LShift+W", resolve), { key: W, mods: [0xe1] });
  assert.deepEqual(dks.parseAction("LCtrl+LShift+A", resolve), {
    key: 0x04,
    mods: [0xe0, 0xe1],
  });
  assert.equal(dks.parseAction("-", resolve), null);
  assert.throws(() => dks.parseAction("LCtrl+LShift+LAlt+A", resolve), /at most 2/);
});

test("compileDks assigns store indices in physical-slot order", () => {
  const { entries, slots } = dks.compileDks({
    46: { actions: [{ key: W, mods: [] }], strokes: [15, 36, 36, 15] },
    44: { actions: [{ key: 0x04, mods: [] }], strokes: [10, 30, 30, 10] },
  });
  // slot 44 is Tab (the action key is A/0x04); lowest physical slot gets store 0.
  assert.deepEqual(entries, { 44: 0, 46: 1 });
  assert.deepEqual(slots[0].subarray(0, 5), Buffer.from([0x01, 10, 30, 30, 10]));
  assert.deepEqual(slots[1].subarray(0, 5), Buffer.from([0x01, 15, 36, 36, 15]));
});

test("buildProfileKeymap emits 17 <idx> and keeps remaps", () => {
  const { map, entries, slots } = dks.buildProfileKeymap({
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
  });
  assert.deepEqual(entries, { 46: 0 });
  assert.deepEqual(map.subarray(46 * 4, 46 * 4 + 4), Buffer.from([0x17, 0, 0, 0]));
  assert.deepEqual(map.subarray(82 * 4, 82 * 4 + 4), Buffer.from([0x00, 0x46, 0, 0]));
  assert.equal(slots.length, 40);
  assert.deepEqual(slots[0].subarray(13, 17), Buffer.from([0x13, 0xe1, W, 0x00]));
});

test("compileDks accepts a raw 50-byte payload probe", () => {
  const raw = "ab".repeat(50);
  const { entries, slots } = dks.compileDks({ 46: { raw } });
  assert.deepEqual(entries, { 46: 0 });
  assert.equal(slots[0].toString("hex"), raw);
  assert.throws(() => dks.compileDks({ 46: { raw: "00" } }), /50 bytes/);
});

test("buildProfileKeymap rejects remap/DKS conflicts and the Fn slot", () => {
  assert.throws(
    () => dks.buildProfileKeymap({ keymap: { 46: 0x1a }, dks: { 46: { actions: [{ key: W }] } } }),
    /both a remap and a DKS binding/
  );
  assert.throws(
    () => dks.buildProfileKeymap({ dks: { [keymap.FN_SLOT]: { actions: [{ key: W }] } } }),
    /Fn key is not a DKS trigger/
  );
});
