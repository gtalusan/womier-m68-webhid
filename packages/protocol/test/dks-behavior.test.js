// Senior Keys behavior engine tests — DKS/MT/TGL, notes/19-dks.md.
import test from "node:test";
import assert from "node:assert/strict";
import * as dks from "../src/dks.js";
import * as behavior from "../src/dks-behavior.js";

const W = 0x1a;
const X = 0x1b;
const A = 0x04;
const B = 0x05;
const E1 = 0xe1;

const NO_ROUTING = [
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
];

function report(actions, routing) {
  return behavior.explainDks({ actions, routing });
}

function warningsOf(r) {
  return r.warnings.map((w) => w.code);
}

test("parseSeniorPayload decodes the canonical DKS payload", () => {
  const payload = dks.buildSeniorSlot({
    actions: [
      { key: W, mods: [] },
      { key: W, mods: [E1] },
      { key: W, mods: [] },
      null,
    ],
  });
  const parsed = dks.parseSeniorPayload(payload);
  assert.equal(parsed.mode, 1);
  assert.deepEqual(parsed.strokes, [15, 36, 36, 15]);
  assert.deepEqual(parsed.actions, [
    { key: W, mods: [] },
    { key: W, mods: [E1] },
    { key: W, mods: [] },
    null,
  ]);
  assert.deepEqual(parsed.routing, [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ]);
  assert.deepEqual(parsed.warnings, []);
});

test("parseSeniorPayload decodes MT and TGL payloads", () => {
  const mt = dks.buildSeniorSlot({
    mode: 2,
    hold: { key: W, mods: [E1] },
    click: { key: W, mods: [] },
    valueTimeMs: 150,
  });
  assert.equal(mt.toString("hex").slice(0, 20), "0213e11a00001a00000f");
  const p = dks.parseSeniorPayload(mt);
  assert.equal(p.mode, 2);
  assert.deepEqual(p.hold, { key: W, mods: [E1] });
  assert.deepEqual(p.click, { key: W, mods: [] });
  assert.equal(p.valueTimeByte, 15);
  assert.equal(p.valueTimeMs, 150);

  const tgl = dks.buildSeniorSlot({ mode: 3, action: { key: W, mods: [] } });
  assert.equal(tgl.toString("hex").slice(0, 10), "03001a0000");
  const t = dks.parseSeniorPayload(tgl);
  assert.equal(t.mode, 3);
  assert.deepEqual(t.action, { key: W, mods: [] });
});

test("compileDksRouting: identity taps, bars, adjacent and same-key rules", () => {
  const id = behavior.compileDksRouting([{ key: W }, null, null, null], [false, false, false, false]);
  assert.deepEqual(id.routing, [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ]);

  // Hold A until C (the next action is stage 3): 2 at stage 1, 3 at stage 2.
  const bar = behavior.compileDksRouting(
    [{ key: W }, null, { key: A }, null],
    [true, false, false, false]
  );
  assert.deepEqual(bar.routing[0], [2, 3, 0, 0]);
  assert.deepEqual(bar.routing[2], [0, 0, 1, 0]);

  // Hold A with no later action: through full release (inferred end).
  const open = behavior.compileDksRouting([{ key: W }, null, null, null], [true, false, false, false]);
  assert.deepEqual(open.routing[0], [2, 2, 2, 3]);
  assert.deepEqual(open.warnings.map((w) => w.code), ["INFERRED_EVENT4_END"]);

  // Hold C with no later action: only events 3-4.
  const late = behavior.compileDksRouting([null, null, { key: W }, null], [false, false, true, false]);
  assert.deepEqual(late.routing[2], [0, 0, 2, 3]);

  // A stage-3 hold with a stage-4 action releases at the final 1 cell;
  // the adjacent action still fires (vendor XML C [0,0,2,1], D [0,0,0,1]).
  const finalBar = behavior.compileDksRouting(
    [null, null, { key: W }, { key: A }],
    [false, false, true, false]
  );
  assert.deepEqual(finalBar.routing[2], [0, 0, 2, 1]);
  assert.ok(!finalBar.warnings.some((w) => w.code === "NO_HOLD_INTERVAL"));

  // Adjacent next action leaves no interval: tap, with a warning.
  const adjacent = behavior.compileDksRouting(
    [{ key: W }, { key: A }, null, null],
    [true, false, false, false]
  );
  assert.deepEqual(adjacent.routing[0], [1, 0, 0, 0]);
  assert.ok(adjacent.warnings.some((w) => w.code === "NO_HOLD_INTERVAL"));

  // A later action reusing the same key forces a tap.
  const sameKey = behavior.compileDksRouting(
    [{ key: W }, null, { key: W }, null],
    [true, false, false, false]
  );
  assert.deepEqual(sameKey.routing[0], [1, 0, 0, 0]);
  assert.ok(sameKey.warnings.some((w) => w.code === "SAME_KEY_REUSED"));
});

test("DKS: canonical auto-sprint is all taps (no autorepeat)", () => {
  const r = report(
    [
      { key: W, mods: [] },
      { key: W, mods: [E1] },
      { key: W, mods: [] },
      null,
    ],
    [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ]
  );
  assert.deepEqual(r.osSequence, ["W", "LShift+W", "W", "—"]);
  assert.deepEqual(r.holds, []);
  assert.deepEqual(warningsOf(r), []);
  assert.equal(r.confidence, "verified");
});

test("DKS: a later same-key action downgrades the earlier bar", () => {
  // Bar LShift+X at events 1-2, then X (single-key hold) at event 3.
  const r = report(
    [{ key: X, mods: [E1] }, { key: X }, null, null],
    [
      [2, 3, 0, 0],
      [0, 0, 2, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]
  );
  assert.deepEqual(r.osSequence, ["LShift+X", "—", "X↻", "X↻"]);
  const first = r.holds.find((h) => h.slot === "A");
  const later = r.holds.find((h) => h.slot === "B");
  assert.equal(first.autorepeat, "no");
  assert.equal(later.autorepeat, "possible");
  assert.ok(warningsOf(r).includes("SAME_KEY_REUSED"));
  assert.match(r.summary, /hold becomes a tap|hold downgraded/);
});

test("DKS: a different-key bar holds/repeats", () => {
  const r = report(
    [{ key: X, mods: [E1] }, { key: W }, null, null],
    [
      [2, 3, 0, 0],
      [0, 0, 2, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]
  );
  assert.deepEqual(r.osSequence, ["LShift+X↻", "LShift+X↻", "W↻", "W↻"]);
  assert.deepEqual(
    r.holds.map((h) => [h.slot, h.fromPole, h.toPole, h.autorepeat]),
    [
      ["A", 1, 3, "possible"],
      ["B", 3, 4, "possible"],
    ]
  );
  assert.ok(!warningsOf(r).includes("SAME_KEY_REUSED"));
});

test("DKS: LShift+W bar plus a later W taps the bar, holds the later W", () => {
  const r = report(
    [{ key: W, mods: [E1] }, { key: W }, null, null],
    [
      [2, 3, 0, 0],
      [0, 0, 2, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]
  );
  assert.deepEqual(r.osSequence, ["LShift+W", "—", "W↻", "W↻"]);
  assert.equal(r.holds.find((h) => h.slot === "A").autorepeat, "no");
  assert.equal(r.holds.find((h) => h.slot === "B").autorepeat, "possible");
  assert.ok(warningsOf(r).includes("SAME_KEY_REUSED"));
});

test("DKS: sequential single-key holds + a final tap", () => {
  const r = report(
    [{ key: W }, { key: A, mods: [E1] }, { key: B }, { key: X }],
    [
      [2, 0, 0, 0],
      [0, 0, 0, 1],
      [0, 2, 0, 0],
      [0, 0, 2, 0],
    ]
  );
  assert.deepEqual(r.osSequence, ["W↻", "B↻", "X↻", "LShift+A"]);
  assert.deepEqual(
    r.holds.map((h) => [h.slot, h.fromPole, h.toPole, h.autorepeat]),
    [
      ["A", 1, 2, "possible"],
      ["C", 2, 3, "possible"],
      ["D", 3, 4, "possible"],
    ]
  );
  assert.ok(r.events[3].some((e) => e.kind === "tap" && e.label === "LShift+A"));
});

test("DKS: final-event hold and bare combo hold produce nothing", () => {
  const final = report([{ key: W }, null, null, null], [
    [0, 0, 0, 2],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ]);
  assert.deepEqual(final.osSequence, ["—", "—", "—", "—"]);
  assert.ok(warningsOf(final).includes("HOLD_FINAL_EVENT"));

  const bare = report([{ key: X, mods: [E1] }, null, null, null], [
    [0, 2, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ]);
  assert.deepEqual(bare.osSequence, ["—", "—", "—", "—"]);
  assert.ok(warningsOf(bare).includes("BARE_COMBO_HOLD"));
});

test("DKS: taps on one pole all fire in slot order", () => {
  const r = report([{ key: W }, { key: A }, null, null], [
    [1, 0, 0, 0],
    [1, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ]);
  assert.deepEqual(r.osSequence, ["W A", "—", "—", "—"]);
  assert.deepEqual(r.events[0].map((e) => e.label), ["W", "A"]);
});

test("DKS: two holds on one pole — only the last survives", () => {
  const r = report([{ key: W }, { key: A }, null, null], [
    [2, 0, 0, 0],
    [2, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ]);
  assert.deepEqual(r.osSequence, ["A↻", "A↻", "A↻", "A↻"]);
  assert.ok(warningsOf(r).includes("HOLD_SUPERSEDED"));
  assert.equal(r.holds.find((h) => h.slot === "A").autorepeat, "no");
  assert.equal(r.holds.find((h) => h.slot === "B").autorepeat, "possible");
});

test("DKS: multi-action taps concatenate in slot order", () => {
  const r = report(
    [{ key: W }, { key: A, mods: [E1] }, { key: B }, { key: X }],
    [
      [1, 1, 1, 1],
      [0, 0, 0, 1],
      [0, 1, 0, 0],
      [0, 0, 1, 1],
    ]
  );
  assert.deepEqual(r.osSequence, ["W", "W B", "W X", "W LShift+A X"]);
  assert.deepEqual(r.holds, []);
});

test("DKS: modifiers do not leak between actions", () => {
  const r = report(
    [{ key: W, mods: [E1] }, null, null, { key: X }],
    [
      [1, 1, 1, 1],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 1, 1, 0],
    ]
  );
  assert.deepEqual(r.osSequence, ["LShift+W", "LShift+W X", "LShift+W X", "LShift+W"]);
});

test("DKS: modifier usages as action keys are key presses, not mods", () => {
  const r = report(
    [{ key: W }, { key: E1 }, { key: W }, { key: W }],
    [
      [1, 0, 0, 0],
      [1, 1, 0, 0],
      [1, 0, 0, 0],
      [0, 0, 0, 1],
    ]
  );
  assert.deepEqual(r.osSequence, [
    "W LeftShift (key) W",
    "LeftShift (key)",
    "—",
    "W",
  ]);
});

test("MT: branches and payload", () => {
  const report = dks.explainSeniorIntent({
    mode: 2,
    hold: { key: W, mods: [E1] },
    click: { key: W, mods: [] },
    valueTimeMs: 150,
  });
  assert.equal(report.mode, 2);
  assert.equal(report.payload.toString("hex").slice(0, 20), "0213e11a00001a00000f");
  assert.equal(report.branches[0].kind, "hold");
  assert.equal(report.branches[0].autorepeat, "possible");
  assert.equal(report.branches[1].kind, "tap");
  assert.equal(report.branches[1].autorepeat, "no");
  assert.ok(report.warnings.some((w) => w.code === "INFERRED_THRESHOLD"));
});

test("MT: empty actions warn and produce no output branches", () => {
  const report = dks.explainSeniorIntent({ mode: 2, hold: null, click: null, valueTimeMs: 150 });
  assert.equal(report.branches[0].kind, "no-output");
  assert.equal(report.branches[1].kind, "no-output");
  assert.ok(report.warnings.some((w) => w.code === "MT_HOLD_EMPTY"));
  assert.ok(report.warnings.some((w) => w.code === "MT_CLICK_EMPTY"));
});

test("TGL: toggle branches, status warning and payload", () => {
  const report = dks.explainSeniorIntent({ mode: 3, action: { key: W, mods: [] } });
  assert.equal(report.mode, 3);
  assert.equal(report.payload.toString("hex").slice(0, 10), "03001a0000");
  assert.equal(report.branches[0].kind, "hold");
  assert.equal(report.branches[0].autorepeat, "possible");
  assert.equal(report.branches[1].kind, "release");
  assert.ok(report.warnings.some((w) => w.code === "STATUS_NOT_WIRE"));
});

test("explainSeniorPayload parses a raw payload and dispatches by mode", () => {
  const raw = dks.buildSeniorSlot({
    actions: [{ key: W, mods: [] }, { key: W, mods: [E1] }, { key: W, mods: [] }, null],
  });
  const report = dks.explainSeniorPayload(raw);
  assert.equal(report.mode, 1);
  assert.deepEqual(report.osSequence, ["W", "LShift+W", "W", "—"]);

  const mt = dks.buildSeniorSlot({
    mode: 2,
    hold: { key: W, mods: [E1] },
    click: { key: W, mods: [] },
    valueTimeMs: 620,
  });
  assert.equal(dks.explainSeniorPayload(mt).mode, 2);
  assert.equal(dks.explainSeniorPayload(mt).timing.valueTimeMs, 620);
  assert.equal(dks.explainSeniorPayload(mt).timing.valueTimeByte, 62);
});

test("compileDks stores all three modes in slot order and skips empty bindings", () => {
  const { entries, slots } = dks.compileDks({
    46: { mode: 2, hold: { key: W, mods: [E1] }, click: { key: W, mods: [] }, valueTimeMs: 150 },
    44: { mode: 3, action: { key: A, mods: [] } },
    68: { mode: 1, actions: [null, null, null, null] },
  });
  assert.deepEqual(entries, { 44: 0, 46: 1 });
  assert.equal(slots[0][0], 3);
  assert.equal(slots[1][0], 2);
  assert.deepEqual(dks.buildProfileKeymap({
    dks: { 46: { mode: 2, hold: { key: W }, click: { key: A }, valueTimeMs: 150 } },
  }).map.subarray(46 * 4, 46 * 4 + 4), Buffer.from([0x17, 0, 0, 0]));
});

// Vendor XML variants (SeniorKeyConfig.xml). These are the ground-truth
// configs the user built in the vendor app; the tap variant was confirmed
// against firmware on 2026-11-21.

test("vendor XML tap variant: LShift+X / X M / M / A", () => {
  const r = report(
    [
      { key: X, mods: [E1] }, // keyCode1="2,27"
      { key: X, mods: [] },   // keyCode2="27"
      { key: 0x10, mods: [] },// keyCode3="16" (decimal 16 = 0x10 M)
      { key: A, mods: [] },   // keyCode4="4"
    ],
    [
      [1, 0, 0, 0], // K1A=1
      [0, 1, 0, 0], // K2B=1
      [0, 1, 1, 0], // K2C=1, K3C=1
      [0, 0, 0, 1], // K4D=1
    ]
  );
  assert.deepEqual(r.osSequence, ["LShift+X", "X M", "M", "A"]);
  assert.deepEqual(r.holds, []);
  assert.deepEqual(r.warnings, []);
});

test("vendor XML hold variant: LShift+X hold, then A hold", () => {
  const r = report(
    [
      { key: X, mods: [E1] }, // keyCode1="2,27"
      null,
      null,
      { key: A, mods: [] },   // keyCode4="4"
    ],
    [
      [2, 3, 0, 0], // K1A=2, K2A=3
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 2, 0], // K3D=2
    ]
  );
  assert.deepEqual(r.osSequence, ["LShift+X↻", "LShift+X↻", "A↻", "A↻"]);
  assert.deepEqual(
    r.holds.map((h) => [h.slot, h.fromPole, h.toPole, h.autorepeat]),
    [
      ["A", 1, 3, "possible"],
      ["D", 3, 4, "possible"],
    ]
  );
});

test("vendor XML current variant: 3 bar end releases at the next event", () => {
  // keyCode1="2,27" K1A=2 K2A=3; keyCode3="16" K3C=2 K4C=1;
  // keyCode4="4" K4D=1. Firmware: X repeats at events 1 and 2, then M
  // repeats at event 3, then `a` at event 4.
  const r = report(
    [
      { key: X, mods: [E1] },
      null,
      { key: 0x10, mods: [] }, // M
      { key: A, mods: [] },
    ],
    [
      [2, 3, 0, 0], // K1A=2, K2A=3
      [0, 0, 0, 0],
      [0, 0, 2, 1], // K3C=2, K4C=1
      [0, 0, 0, 1], // K4D=1
    ]
  );
  assert.deepEqual(r.osSequence, ["LShift+X↻", "LShift+X↻", "M↻", "A"]);
  assert.deepEqual(r.typedSequence, ["LShift+X↻", "LShift+X↻", "m↻", "a"]);
  assert.deepEqual(
    r.holds.map((h) => [h.slot, h.fromPole, h.toPole, h.autorepeat]),
    [
      ["A", 1, 3, "possible"],
      ["C", 3, 4, "possible"],
    ]
  );
  assert.deepEqual(r.warnings, []);
});

test("vendor XML current variant compiles from intent to the same behavior", () => {
  const r = dks.explainSeniorIntent({
    mode: 1,
    actions: [
      { key: X, mods: [E1] },
      null,
      { key: 0x10 },
      { key: A },
    ],
    repeat: [true, false, true, false],
  });
  assert.deepEqual(r.routing[0], [2, 3, 0, 0]);
  assert.deepEqual(r.routing[2], [0, 0, 2, 1]);
  assert.deepEqual(r.osSequence, ["LShift+X↻", "LShift+X↻", "M↻", "A"]);
  assert.deepEqual(r.typedSequence, ["LShift+X↻", "LShift+X↻", "m↻", "a"]);
  assert.deepEqual(
    r.holds.map((h) => [h.slot, h.fromPole, h.toPole, h.autorepeat]),
    [
      ["A", 1, 3, "possible"],
      ["C", 3, 4, "possible"],
    ]
  );
  assert.deepEqual(r.warnings, []);
});

test("vendor XML 2,2 variant: X repeats, shifted M, then m/a", () => {
  // keyCode1="2,27" K1A=2 K2A=2 (no 3 end), keyCode3="16" K2C=1
  // K3C=1, keyCode4="4" K4D=1. Firmware output: X...Mma.
  const r = report(
    [
      { key: X, mods: [E1] }, // keyCode1="2,27"
      null,
      { key: 0x10, mods: [] },// keyCode3="16" (M)
      { key: A, mods: [] },   // keyCode4="4"
    ],
    [
      [2, 2, 0, 0], // K1A=2, K2A=2, no 3 end
      [0, 0, 0, 0],
      [0, 1, 1, 0], // K2C=1, K3C=1
      [0, 0, 0, 1], // K4D=1
    ]
  );
  assert.deepEqual(r.osSequence, ["LShift+X↻", "M", "M", "A"]);
  assert.deepEqual(r.typedSequence, ["LShift+X↻", "M", "m", "a"]);
  assert.deepEqual(
    r.holds.map((h) => [h.slot, h.fromPole, h.toPole, h.autorepeat]),
    [["A", 1, 2, "possible"]]
  );
  const shifted = r.events[1].find((e) => e.kind === "tap" && e.label === "M");
  assert.equal(shifted.shifted, true);
  assert.deepEqual(shifted.heldMods, [E1]);
  assert.equal(r.events[2].find((e) => e.kind === "tap" && e.label === "M").shifted, false);
  assert.ok(r.warnings.some((w) => w.code === "HELD_MODIFIER_RELEASE"));
  assert.ok(!r.warnings.some((w) => w.code === "BARE_COMBO_HOLD"));
});

test("vendor XML 2,2 + same-key X during the bar: hold survives, X tap shifted", () => {
  // Current vendor XML: keyCode1="2,27" K1A=2 K2A=2; keyCode3="27"
  // (X) K2C=1 K3C=1; keyCode4="4" K4D=1.
  // Firmware output: LShift+X | LShift+X | x | a — the same-key action
  // at event 2 happens while the bar is still active, so it is shifted,
  // not a downgrade.
  const r = report(
    [
      { key: X, mods: [E1] }, // keyCode1="2,27"
      null,
      { key: X, mods: [] },   // keyCode3="27"
      { key: A, mods: [] },   // keyCode4="4"
    ],
    [
      [2, 2, 0, 0], // K1A=2, K2A=2
      [0, 0, 0, 0],
      [0, 1, 1, 0], // K2C=1, K3C=1
      [0, 0, 0, 1], // K4D=1
    ]
  );
  assert.deepEqual(r.osSequence, ["LShift+X↻", "X", "X", "A"]);
  assert.deepEqual(r.typedSequence, ["LShift+X↻", "X", "x", "a"]);
  assert.deepEqual(
    r.holds.map((h) => [h.slot, h.fromPole, h.toPole, h.autorepeat]),
    [["A", 1, 2, "possible"]]
  );
  const x2 = r.events[1].find((e) => e.kind === "tap" && e.label === "X");
  assert.equal(x2.shifted, true);
  assert.deepEqual(x2.heldMods, [E1]);
  assert.equal(r.events[2].find((e) => e.kind === "tap" && e.label === "X").shifted, false);
  assert.ok(r.warnings.some((w) => w.code === "HELD_MODIFIER_RELEASE"));
  assert.ok(!r.warnings.some((w) => w.code === "SAME_KEY_REUSED"));
});

test("vendor XML 2,1 + 2,2: A taps (no repeat), X hold stops at event 3", () => {
  // keyCode1="2,27" K1A=2 K2A=1; keyCode3="27" K2C=2 K3C=2;
  // keyCode4="4" K4D=1.
  // Firmware: LShift+X | LShift+X | x repeats stop | a — no repeats on 1/2.
  const r = report(
    [
      { key: X, mods: [E1] }, // keyCode1="2,27"
      null,
      { key: X, mods: [] },   // keyCode3="27"
      { key: A, mods: [] },   // keyCode4="4"
    ],
    [
      [2, 1, 0, 0], // K1A=2, K2A=1
      [0, 0, 0, 0],
      [0, 2, 2, 0], // K2C=2, K3C=2
      [0, 0, 0, 1], // K4D=1
    ]
  );
  assert.deepEqual(r.osSequence, ["LShift+X", "LShift+X X↻", "—", "A"]);
  assert.deepEqual(r.typedSequence, ["LShift+X", "LShift+X x↻", "—", "a"]);
  assert.deepEqual(
    r.holds.map((h) => [h.slot, h.fromPole, h.toPole, h.autorepeat]),
    [
      ["A", 1, 1, "no"],
      ["C", 2, 3, "possible"],
    ]
  );
  assert.ok(r.events[2].some((e) => e.kind === "release" && e.label === "X"));
  assert.ok(r.warnings.some((w) => w.code === "NEXT_EVENT_TAP"));
});

test("vendor XML 2,1 + 0,0,2,1: X hold 3→4, final 1 releases it, a at 4", () => {
  // Current vendor XML: keyCode1="2,27" K1A=2 K2A=1; keyCode3="27"
  // K3C=2 K4C=1; keyCode4="4" K4D=1.
  // Firmware: LShift+X | LShift+X | x repeats | a (no x tap at event 4).
  const r = report(
    [
      { key: X, mods: [E1] }, // keyCode1="2,27"
      null,
      { key: X, mods: [] },   // keyCode3="27"
      { key: A, mods: [] },   // keyCode4="4"
    ],
    [
      [2, 1, 0, 0], // K1A=2, K2A=1
      [0, 0, 0, 0],
      [0, 0, 2, 1], // K3C=2, K4C=1
      [0, 0, 0, 1], // K4D=1
    ]
  );
  assert.deepEqual(r.osSequence, ["LShift+X", "LShift+X", "X↻", "A"]);
  assert.deepEqual(r.typedSequence, ["LShift+X", "LShift+X", "x↻", "a"]);
  assert.deepEqual(
    r.holds.map((h) => [h.slot, h.fromPole, h.toPole, h.autorepeat]),
    [
      ["A", 1, 1, "no"],
      ["C", 3, 4, "possible"],
    ]
  );
  assert.ok(r.events[3].some((e) => e.kind === "release" && e.label === "X"));
  assert.ok(!r.events[3].some((e) => e.kind === "tap" && e.label === "X"));
  assert.ok(r.events[3].some((e) => e.kind === "tap" && e.label === "A"));
  assert.ok(r.warnings.some((w) => w.code === "NEXT_EVENT_TAP"));
});

test("DKS: a combo hold starting at event 2 with no bar end is dead", () => {
  // The earlier raw probe: LShift+E at event 2, K2=2 only -> nothing.
  const r = report(
    [{ key: 0x08, mods: [E1] }, null, null, null],
    [
      [0, 2, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]
  );
  assert.deepEqual(r.osSequence, ["—", "—", "—", "—"]);
  assert.deepEqual(r.holds, []);
  assert.equal(r.warnings.filter((w) => w.code === "BARE_COMBO_HOLD").length, 1);
});
