// Macro bank (0x19) tests — notes/15.
// The golden slot/frames are the real vendor-app upload captured in
// ~/Downloads/macro.log (macro bound to W, 30 events, play mode 1/repeat 57).
import test from "node:test";
import assert from "node:assert/strict";
import { M68Session } from "../src/session.js";
import { CMD } from "../src/commands.js";
import * as macro from "../src/macro.js";
import { compileProfile } from "../src/profile.js";

const GOLDEN_EVENTS = [
  { type: "key", key: 0x04, action: "down", waitMs: 0 },    // A↓
  { type: "key", key: 0x04, action: "up", waitMs: 94 },     // A↑
  { type: "key", key: 0x05, action: "down", waitMs: 1719 }, // B↓
  { type: "key", key: 0x05, action: "up", waitMs: 94 },     // B↑
  { type: "key", key: 0xe1, action: "down", waitMs: 5109 }, // Shift↓
  { type: "key", key: 0x04, action: "down", waitMs: 16 },   // A↓
  { type: "key", key: 0x04, action: "up", waitMs: 109 },    // A↑
  { type: "key", key: 0x06, action: "down", waitMs: 2688 }, // C↓
  { type: "key", key: 0x06, action: "up", waitMs: 125 },    // C↑
  { type: "key", key: 0xe1, action: "up", waitMs: 2187 },   // Shift↑
  { type: "mouse", button: "left", action: "down", waitMs: 4531 },
  { type: "mouse", button: "left", action: "up", waitMs: 188 },
  { type: "mouse", button: "left", action: "down", waitMs: 2734 },
  { type: "mouse", button: "left", action: "up", waitMs: 156 },
  { type: "mouse", button: "right", action: "down", waitMs: 4141 },
  { type: "mouse", button: "right", action: "up", waitMs: 188 },
  { type: "mouse", button: "left", action: "down", waitMs: 1640 },
  { type: "mouse", button: "left", action: "up", waitMs: 156 },
  { type: "mouse", button: "left", action: "down", waitMs: 547 },
  { type: "mouse", button: "left", action: "up", waitMs: 344 },
  { type: "mouse", button: "right", action: "down", waitMs: 484 },
  { type: "mouse", button: "right", action: "up", waitMs: 172 },
  { type: "mouse", button: "right", action: "down", waitMs: 172 },
  { type: "mouse", button: "right", action: "up", waitMs: 172 },
  { type: "mouse", button: "left", action: "down", waitMs: 281 },
  { type: "mouse", button: "left", action: "up", waitMs: 110 },
  { type: "mouse", button: "left", action: "down", waitMs: 125 },
  { type: "mouse", button: "left", action: "up", waitMs: 140 },
  { type: "mouse", button: "left", action: "down", waitMs: 63 },
  { type: "mouse", button: "left", action: "up", waitMs: 156 },
];

const GOLDEN_HEX =
  "00010078003900000410005e040006b70510005e050013f5e11000100410006d04000a80061000" +
  "7d0600088be10011b3011100bc01010aae0111009c0101102d021100bc020106680111009c0101" +
  "022301110158010101e4021100ac020100ac021100ac020101190111006e0101007d0111008c01" +
  "01003f0111009c0101000000000000000000000000000000000000000000000000000000000000" +
  "000000000000000000000000000000000000000000000000000000000000000000000000000000" +
  "000000000000000000000000000000000000000000000000000000000000000000000000000000" +
  "00000000000000000000000000000000000000000000";

const W_SLOT = 46;
const W_KEYCODE = 0x1a;

class Recorder {
  constructor() {
    this.frames = [];
  }
  async write(frame) {
    this.frames.push(Buffer.from(frame));
  }
  async read() {
    throw new Error("no response"); // uploadKeymap only drains
  }
  close() {}
}

function goldenMacro(extra = {}) {
  return { id: "m1", name: "Test1", events: GOLDEN_EVENTS, ...extra };
}

test("golden slot: 30 events / mode 1 / play number 57", () => {
  const slot = macro.buildMacroSlot({ mode: 1, repeat: 57, events: GOLDEN_EVENTS });
  assert.equal(slot.length, 256);
  assert.equal(slot.toString("hex"), GOLDEN_HEX);
  assert.equal(slot[1], 1, "play mode 1 = multiple times");
  assert.equal(slot[3], 120, "4 x 30 events");
  assert.equal(slot[5], 57, "play number");
});

test("parse round-trips the captured slot and the UI wait-before model", () => {
  const slot = Buffer.from(GOLDEN_HEX, "hex");
  const parsed = macro.parseMacroSlot(slot);
  assert.equal(parsed.mode, 1);
  assert.equal(parsed.repeat, 57);
  assert.equal(parsed.eventCount, 30);
  assert.equal(parsed.warnings.length, 0);
  assert.deepEqual(
    parsed.events.slice(0, 4).map((e) => [e.type, e.key ?? e.button, e.action, e.waitMs]),
    [
      ["key", 0x04, "down", 0],
      ["key", 0x04, "up", 94],
      ["key", 0x05, "down", 1719],
      ["key", 0x05, "up", 94],
    ],
    "first four UI timings are 0, 94, 1719, 94"
  );
  assert.equal(parsed.events[0].delayAfterMs, 94, "wire delay is AFTER the event");
  assert.equal(parsed.events[29].delayAfterMs, 0, "last event has no trailing delay");
  const rebuilt = macro.buildMacroSlot({
    mode: parsed.mode,
    repeat: parsed.repeat,
    events: parsed.events,
  });
  assert.equal(rebuilt.toString("hex"), GOLDEN_HEX);
});

test("play number is written only for play-multiple; other modes force 1", () => {
  for (const mode of [0, 2, 3]) {
    const slot = macro.buildMacroSlot({ mode, repeat: 57, events: GOLDEN_EVENTS.slice(0, 1) });
    assert.equal(slot[1], mode);
    assert.equal(slot[5], 1, `mode ${mode} forces play number 1`);
  }
  const single = macro.buildMacroSlot({ mode: "multiple", repeat: 2, events: GOLDEN_EVENTS.slice(0, 1) });
  assert.equal(single[1], 1);
  assert.equal(single[5], 2);
});

test("limits: 62 events, 65535 ms waits, first wait must be 0", () => {
  const ev = (i, waitMs = 0) => ({ type: "key", key: 0x04, action: i % 2 ? "up" : "down", waitMs });
  const max = Array.from({ length: 62 }, (_, i) => ev(i));
  assert.doesNotThrow(() => macro.buildMacroSlot({ events: max }));
  assert.throws(
    () => macro.buildMacroSlot({ events: [...max, ev(62)] }),
    /at most 62 events/
  );
  assert.doesNotThrow(() =>
    macro.buildMacroSlot({ events: [ev(0, 0), ev(1, 65535)] })
  );
  assert.throws(
    () => macro.buildMacroSlot({ events: [ev(0, 0), ev(1, 65536)] }),
    /0\.\.65535/
  );
  assert.throws(
    () => macro.buildMacroSlot({ events: [ev(0, 1)] }),
    /first event's waitMs must be 0/
  );
  assert.throws(() => macro.buildMacroSlot({ events: [] }), /at least one event/);
  assert.throws(
    () => macro.buildMacroSlot({ mode: 4, events: [ev(0)] }),
    /play mode/
  );
  assert.throws(
    () => macro.buildMacroSlot({ mode: 1, repeat: 0, events: [ev(0)] }),
    /play number/
  );
  assert.throws(
    () => macro.buildMacroSlot({ events: [{ type: "mouse", button: "wheel", action: "down", waitMs: 0 }] }),
    /mouse button/
  );
  assert.throws(
    () => macro.buildMacroSlot({ events: [{ type: "key", key: 256, action: "down", waitMs: 0 }] }),
    /byte/
  );
});

test("compact step grammar: [wait@]key+/- and LMB/RMB/MMB", () => {
  const events = macro.parseMacroSteps("A+ 94@A- 1719@B+ 94@B- 5109@LShift+ 16@A+ 109@A- 4531@LMB+ 188@LMB-");
  assert.deepEqual(events.slice(0, 3), [
    { type: "key", key: 0x04, action: "down", waitMs: 0 },
    { type: "key", key: 0x04, action: "up", waitMs: 94 },
    { type: "key", key: 0x05, action: "down", waitMs: 1719 },
  ]);
  assert.equal(events.length, 9);
  assert.deepEqual(events[7], { type: "mouse", button: "left", action: "down", waitMs: 4531 });
  assert.deepEqual(events[8], { type: "mouse", button: "left", action: "up", waitMs: 188 });
  assert.throws(() => macro.parseMacroSteps("94@A+"), /first step's wait must be 0/);
  assert.throws(() => macro.parseMacroSteps("Wheel+"), /bad macro step|unknown key/);
});

test("compileMacroBindings resolves names, assigns slots in key order, keeps binding mode", () => {
  const lib = [goldenMacro()];
  const { entries, slots, macroIds } = macro.compileMacroBindings(
    { [W_SLOT]: { macro: "Test1", mode: 1, repeat: 57 } },
    lib
  );
  assert.deepEqual(entries, { [W_SLOT]: 0 });
  assert.deepEqual(macroIds, ["m1"]);
  assert.equal(slots.length, 10);
  assert.equal(slots[0].toString("hex"), GOLDEN_HEX);
  assert.ok(slots.slice(1).every((s) => s.equals(Buffer.alloc(256))));

  // Bare id/name defaults to play once, number 1.
  const bare = macro.compileMacroBindings({ [W_SLOT]: "m1" }, lib);
  assert.equal(bare.slots[0][1], 0);
  assert.equal(bare.slots[0][5], 1);

  // Same macro on two keys -> two slots, each with its own binding mode.
  const two = macro.compileMacroBindings(
    { 46: { macro: "m1", mode: 0, repeat: 1 }, 47: { macro: "m1", mode: 1, repeat: 2 } },
    lib
  );
  assert.deepEqual(two.entries, { 46: 0, 47: 1 });
  assert.equal(two.slots[0][1], 0);
  assert.equal(two.slots[1][1], 1);
  assert.equal(two.slots[1][5], 2);
});

test("compileMacroBindings rejects bad references and capacity/conflicts", () => {
  const lib = [goldenMacro()];
  assert.throws(() => macro.compileMacroBindings({ 46: "missing" }, lib), /not found/);
  assert.throws(() => macro.compileMacroBindings({ 121: "m1" }, lib), /Fn/);
  assert.throws(() => macro.compileMacroBindings({ 0: "m1" }, lib), /not a physical key/);
  const tooMany = {};
  for (let i = 0; i < 11; i++) tooMany[22 + i] = "m1";
  assert.throws(() => macro.compileMacroBindings(tooMany, lib), /max 10/);
  assert.throws(
    () =>
      macro.compileMacroBindings(
        { [W_SLOT]: { macro: "m1", repeat: 0 } },
        lib
      ),
    /play number/
  );
});

test("raw macro slots are copied verbatim", () => {
  const raw = Buffer.alloc(256);
  raw[1] = 2;
  raw[3] = 4;
  raw[5] = 1;
  raw[8] = 0x04;
  raw[9] = 0x10;
  const { slots } = macro.compileMacroBindings(
    { [W_SLOT]: { macro: "raw", mode: 0, repeat: 1 } },
    [{ id: "raw", name: "Raw", raw: raw.toString("hex") }]
  );
  assert.equal(slots[0].toString("hex"), raw.toString("hex"));
});

test("vendor appMacro.xml import/export preserves items, delays and marks", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<Parameters profileIndex="1">
  <macro index="1" name="Test1">
    <item mark="1" delay="0" type="key" keyCode="4" codeName="A" operateExplain="down" />
    <item mark="1" delay="94" type="key" keyCode="4" codeName="A" operateExplain="up" />
    <item mark="2" delay="1719" type="key" keyCode="225" codeName="Shift" operateExplain="down" />
    <item mark="3" delay="16" type="key" keyCode="5" codeName="B" operateExplain="up" />
    <item mark="2" delay="125" type="key" keyCode="225" codeName="Shift" operateExplain="up" />
    <item mark="4" delay="4531" type="mouse" keyCode="513" codeName="Left Click" operateExplain="down" />
    <item mark="4" delay="188" type="mouse" keyCode="514" codeName="Left Click" operateExplain="up" />
  </macro>
</Parameters>`;
  const parsed = macro.parseVendorMacroXml(xml);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].name, "Test1");
  assert.deepEqual(parsed[0].events.slice(0, 3), [
    { type: "key", key: 0x04, action: "down", waitMs: 0, mark: 1 },
    { type: "key", key: 0x04, action: "up", waitMs: 94, mark: 1 },
    { type: "key", key: 0xe1, action: "down", waitMs: 1719, mark: 2 },
  ]);
  assert.equal(parsed[0].events[5].type, "mouse");
  assert.equal(parsed[0].events[5].button, "left");
  assert.equal(parsed[0].events[5].waitMs, 4531);
  const out = macro.vendorMacroXml(parsed);
  assert.match(out, /<macro index="1" name="Test1">/);
  assert.match(out, /codeName="Shift" operateExplain="down"/);
  assert.match(out, /keyCode="513" codeName="Left Click" operateExplain="down"/);
  const round = macro.parseVendorMacroXml(out);
  assert.deepEqual(round[0].events, parsed[0].events);
});

test("macroEventWarnings catches broken pairings and first-wait drift", () => {
  assert.deepEqual(macro.macroEventWarnings(GOLDEN_EVENTS), []);
  assert.match(
    macro.macroEventWarnings([
      { type: "key", key: 4, action: "down", waitMs: 0 },
      { type: "key", key: 5, action: "down", waitMs: 10 },
    ]).join(" | "),
    /never released/
  );
  assert.match(
    macro.macroEventWarnings([
      { type: "key", key: 4, action: "up", waitMs: 0 },
    ]).join(" | "),
    /released without a down/
  );
  assert.match(
    macro.macroEventWarnings([
      { type: "key", key: 4, action: "down", waitMs: 5 },
      { type: "key", key: 4, action: "up", waitMs: 0 },
    ]).join(" | "),
    /first event wait must be 0/
  );
  assert.match(
    macro.macroEventWarnings(Array.from({ length: 63 }, (_, i) => ({
      type: "key", key: 4, action: i % 2 ? "up" : "down", waitMs: 0,
    }))).join(" | "),
    /exceed the 62-event capacity/
  );
});

test("compileProfile overlays remap, DKS and macro entries", () => {
  const profile = {
    keymap: { 82: 0x46 }, // PageUp -> PrintScreen
    dks: {
      47: {
        actions: [{ key: 0x1a, mods: [] }, { key: 0x1a, mods: [0xe1] }, { key: 0x1a, mods: [] }, null],
        strokes: [15, 36, 36, 15],
      },
    },
    macros: [goldenMacro()],
    macroBindings: { [W_SLOT]: { macro: "m1", mode: 1, repeat: 57 } },
  };
  const c = compileProfile(profile);
  assert.deepEqual(c.dks.entries, { 47: 0 });
  assert.deepEqual(c.macro.entries, { [W_SLOT]: 0 });
  // PgUp remap
  assert.equal(c.map[82 * 4], 0x00);
  assert.equal(c.map[82 * 4 + 1], 0x46);
  // DKS E
  assert.deepEqual([...c.map.subarray(47 * 4, 47 * 4 + 4)], [0x17, 0, 0, 0]);
  // Macro W: 10 <keycode> <slot> 00
  assert.deepEqual([...c.map.subarray(W_SLOT * 4, W_SLOT * 4 + 4)], [0x10, W_KEYCODE, 0, 0]);
  assert.equal(c.macro.slots[0].toString("hex"), GOLDEN_HEX);
});

test("compileProfile rejects a key with more than one binding", () => {
  const base = { macros: [goldenMacro()] };
  assert.throws(
    () => compileProfile({ ...base, keymap: { 46: 0x04 }, macroBindings: { 46: "m1" } }),
    /both a remap and a macro/
  );
  assert.throws(
    () => compileProfile({ ...base, dks: { 46: { actions: [{ key: 0x04 }] } }, macroBindings: { 46: "m1" } }),
    /both a DKS and a macro/
  );
});

test("upload: macro slot 0 goes inline before the keymap packet carrying 10 1a 00", async () => {
  const c = compileProfile({
    macros: [goldenMacro()],
    macroBindings: { [W_SLOT]: { macro: "m1", mode: 1, repeat: 57 } },
  });
  const t = new Recorder();
  const s = new M68Session(t);
  await s.uploadKeymap(c.map, { macroSlots: c.macro.slots, paceMs: 0 });

  // 5 inline frames + 9 unused slots x 5 = 50
  const bank = t.frames.filter((f) => f[1] === CMD.SENIOR_KEY);
  assert.equal(bank.length, 50);
  for (let pkt = 0; pkt < 5; pkt++) {
    const expected = Buffer.alloc(64);
    expected[0] = 1;
    expected[1] = CMD.SENIOR_KEY;
    expected[2] = 0; // slot
    expected[4] = pkt;
    const off = pkt * 58;
    const len = pkt === 4 ? 24 : 58;
    expected[5] = len;
    c.macro.slots[0].copy(expected, 6, off, off + len);
    assert.equal(bank[pkt].toString("hex"), expected.toString("hex"), `packet ${pkt}`);
  }
  // Unused slots 1..9 are zero-filled after the keymaps.
  for (let slot = 1; slot < 10; slot++) {
    const frames = bank.filter((f) => f[2] === slot);
    assert.equal(frames.length, 5);
    assert.ok(frames.every((f) => f.subarray(6).every((b) => b === 0)));
  }

  const keymap = t.frames.filter((f) => f[1] === CMD.ONBOARD_DATA && f[2] === 0);
  const packetW = keymap[3]; // slots 42..55
  const off = 6 + (W_SLOT - 42) * 4;
  assert.deepEqual([...packetW.subarray(off, off + 4)], [0x10, W_KEYCODE, 0, 0]);
  assert.ok(
    t.frames.indexOf(bank[0]) < t.frames.indexOf(packetW),
    "macro frames go out before the packet containing their entry"
  );
});

test("upload: macro after-order and missing-payload refusal", async () => {
  const c = compileProfile({
    macros: [goldenMacro()],
    macroBindings: { [W_SLOT]: { macro: "m1", mode: 1, repeat: 57 } },
  });
  const t = new Recorder();
  const s = new M68Session(t);
  await s.uploadKeymap(c.map, {
    macroSlots: c.macro.slots,
    macroOrder: "after",
    paceMs: 0,
  });
  const lastKeymap = t.frames.map((f) => f[1]).lastIndexOf(CMD.ONBOARD_DATA);
  const firstBank = t.frames.findIndex((f) => f[1] === CMD.SENIOR_KEY);
  assert.ok(firstBank > lastKeymap, "bank frames come after both keymaps");
  assert.equal(t.frames.filter((f) => f[1] === CMD.SENIOR_KEY).length, 50);

  const t2 = new Recorder();
  const s2 = new M68Session(t2);
  await assert.rejects(
    () => s2.uploadKeymap(c.map, { macroSlots: [], paceMs: 0 }),
    /references macro bank 0/
  );
  assert.equal(t2.frames.length, 0, "nothing written before validation fails");
});
