// Senior Keys behavior engine — DKS (mode 1), MT (mode 2), TGL (mode 3).
//
// Explains what the OS will see for a Senior Key configuration: which
// actions fire at each DKS event, which actions stay down (and can
// autorepeat), and why a requested hold won't repeat. The rules are
// pinned to the live probes in notes/19-dks.md; inferred edges are
// labelled so the UI can be honest about what has not been probed.
//
// This module deliberately does not import dks.js (no cycle): it owns
// the shared action codec and the DKS intent compiler, and dks.js
// imports those from here.

import { KEY_NAME } from "./keymap.js";

export const SENIOR_MODES = Object.freeze({ DKS: 1, MT: 2, TGL: 3 });
export const DKS_DEFAULT_STROKES = Object.freeze([15, 36, 36, 15]);
export const DKS_POLES = 4;
export const DKS_SLOT_BYTES = 50;

export const POLE_NAMES = Object.freeze([
  "light press",
  "bottom out",
  "release halfway",
  "full release",
]);
export const SLOT_NAMES = Object.freeze(["A", "B", "C", "D"]);

export const MOD_NAMES = Object.freeze({
  0xe0: "LCtrl",
  0xe1: "LShift",
  0xe2: "LAlt",
  0xe3: "LGui",
  0xe4: "RCtrl",
  0xe5: "RShift",
  0xe6: "RAlt",
  0xe7: "RGui",
});

const MOD_MIN = 0xe0;
const MOD_MAX = 0xe7;

function isModifier(usage) {
  return usage >= MOD_MIN && usage <= MOD_MAX;
}

function usageLabel(usage) {
  return KEY_NAME[usage] ?? `0x${Number(usage).toString(16).padStart(2, "0")}`;
}

function modsOf(action) {
  return [...new Set(action?.mods ?? [])].sort((a, b) => a - b);
}

/** "W", "LShift+W", "LShift (key)", "-" — display form only. */
export function actionLabel(action) {
  if (!action) return "-";
  if (!action.key) {
    return modsOf(action).length
      ? `${modsOf(action).map((m) => MOD_NAMES[m] ?? `0x${m.toString(16)}`).join("+")} (modifier only)`
      : "-";
  }
  const key = isModifier(action.key)
    ? `${usageLabel(action.key)} (key)`
    : usageLabel(action.key);
  const mods = modsOf(action);
  return mods.length
    ? `${mods.map((m) => MOD_NAMES[m] ?? `0x${m.toString(16)}`).join("+")}+${key}`
    : key;
}

// ---------------------------------------------------------------------------
// Action codec and payload parser

function decodeActionBytes(buf, off, warnings) {
  const b0 = buf[off], b1 = buf[off + 1], b2 = buf[off + 2], b3 = buf[off + 3];
  if (b0 === 0 && b1 === 0 && b2 === 0 && b3 === 0) return null;
  if (b0 === 0) {
    if (b2 !== 0 || b3 !== 0) {
      warnings.push({
        code: "BAD_ACTION",
        message: `unexpected action bytes ${[b0, b1, b2, b3].map((b) => b.toString(16)).join(" ")} at payload offset ${off}`,
        confidence: "inferred",
      });
      return null;
    }
    return { key: b1, mods: [] };
  }
  if (b0 === 0x13) {
    if (!isModifier(b1)) {
      warnings.push({
        code: "BAD_ACTION",
        message: `action at payload offset ${off} has marker 0x13 but no modifier`,
        confidence: "inferred",
      });
      return null;
    }
    if (b2 === 0 && b3 === 0) {
      warnings.push({
        code: "MODIFIER_ONLY_ACTION",
        message: "modifier-only action (13 mod 00 00); the vendor UI requires a key and firmware behavior is untested",
        confidence: "inferred",
      });
      return { key: 0, mods: [b1] };
    }
    if (b3 === 0) {
      if (isModifier(b2)) {
        warnings.push({
          code: "BAD_ACTION",
          message: `two modifiers but no key at payload offset ${off}`,
          confidence: "inferred",
        });
        return null;
      }
      return { key: b2, mods: [b1] };
    }
    if (!isModifier(b2)) {
      warnings.push({
        code: "BAD_ACTION",
        message: `two-modifier action at payload offset ${off} has a non-modifier second byte`,
        confidence: "inferred",
      });
      return null;
    }
    return { key: b3, mods: [b1, b2] };
  }
  warnings.push({
    code: "BAD_ACTION",
    message: `unknown action marker 0x${b0.toString(16)} at payload offset ${off}`,
    confidence: "inferred",
  });
  return null;
}

function toBuffer(payload) {
  if (payload instanceof Uint8Array) return Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
  if (Buffer.isBuffer(payload)) return payload;
  throw new TypeError("payload must be a 50-byte Buffer or Uint8Array");
}

/**
 * Parse a 50-byte Senior Key slot payload.
 * Mode 1: {mode, strokes, actions, routing}
 * Mode 2: {mode, hold, click, valueTimeMs, valueTimeByte}
 * Mode 3: {mode, action}
 * Unknown modes return {mode, unsupported: true}.
 */
export function parseSeniorPayload(payload) {
  const buf = toBuffer(payload);
  if (buf.length !== DKS_SLOT_BYTES) {
    throw new RangeError(`Senior Key payload must be ${DKS_SLOT_BYTES} bytes, got ${buf.length}`);
  }
  const mode = buf[0];
  const warnings = [];
  if (mode === SENIOR_MODES.DKS) {
    const actions = [0, 1, 2, 3].map((i) =>
      decodeActionBytes(buf, 5 + i * 8, warnings)
    );
    const routing = [0, 1, 2, 3].map((i) => [...buf.subarray(9 + i * 8, 13 + i * 8)]);
    return {
      mode,
      strokes: [...buf.subarray(1, 5)],
      actions,
      routing,
      warnings,
    };
  }
  if (mode === SENIOR_MODES.MT) {
    const hold = decodeActionBytes(buf, 1, warnings);
    const click = decodeActionBytes(buf, 5, warnings);
    const valueTimeByte = buf[9];
    return {
      mode,
      hold,
      click,
      valueTimeByte,
      valueTimeMs: valueTimeByte * 10,
      warnings,
    };
  }
  if (mode === SENIOR_MODES.TGL) {
    return {
      mode,
      action: decodeActionBytes(buf, 1, warnings),
      warnings,
    };
  }
  return {
    mode,
    unsupported: true,
    warnings: [
      {
        code: "MODE_UNSUPPORTED",
        message: `Senior Key mode ${mode} is not decoded (0 = unused slot)`,
        confidence: "inferred",
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// DKS intent compiler

function normalizeActions(actions) {
  return [0, 1, 2, 3].map((i) => actions?.[i] ?? null);
}

function nextActionStage(actions, i) {
  for (let j = i + 1; j < 4; j++) if (actions[j]) return j;
  return -1;
}

function sameKeyLater(actions, i) {
  const a = actions[i];
  if (!a) return -1;
  for (let j = i + 1; j < 4; j++) {
    if (actions[j] && actions[j].key === a.key) return j;
  }
  return -1;
}

/**
 * Normalize a DKS intent: repeat needs an action, stage 4 cannot hold,
 * a later action reusing the same key forces a tap, and an adjacent
 * next action leaves no interval for a bar (so it taps too).
 * Returns {actions, repeat, warnings}.
 */
export function normalizeDksIntent(actions, repeat) {
  const a = normalizeActions(actions);
  const r = [0, 1, 2, 3].map((i) => !!repeat?.[i]);
  const warnings = [];
  const warn = (code, stage, message, fix, confidence = "verified") => {
    warnings.push({ code, pole: stage == null ? null : stage + 1, slots: stage == null ? [] : [SLOT_NAMES[stage]], message, fix, confidence });
  };

  for (let i = 0; i < 4; i++) {
    if (r[i] && !a[i]) {
      r[i] = false;
      warn("HOLD_NO_ACTION", i, `Stage ${i + 1} has no action to hold`, "Bind an action first");
    }
  }
  if (r[3]) {
    r[3] = false;
    warn("HOLD_FINAL_STAGE", 3, "Full release is the final event; a hold has no next event", "Use a tap");
  }
  for (let i = 0; i < 3; i++) {
    if (!r[i] || !a[i]) continue;
    const j = sameKeyLater(a, i);
    if (j !== -1) {
      r[i] = false;
      warn(
        "SAME_KEY_REUSED",
        i,
        `${actionLabel(a[i])} is reused at stage ${j + 1}; this hold becomes a tap`,
        "Use a different key or keep this stage as a tap"
      );
    }
  }
  for (let i = 0; i < 3; i++) {
    if (!r[i]) continue;
    // A hold at stage 3 may still release at the final event's 1 cell (the
    // vendor XML: C [0,0,2,1] with the D action also at event 4). That 1 is
    // a release cell, not a tap, so the adjacent action does not kill the
    // hold. At stages 1-2 the next event's 1 is non-final and taps instead.
    if (nextActionStage(a, i) === i + 1 && i < 2) {
      r[i] = false;
      warn(
        "NO_HOLD_INTERVAL",
        i,
        "The next stage's action is adjacent; there is no event interval to hold",
        "Leave a stage free between the hold and the next action, or use a tap"
      );
    }
  }
  return { actions: a, repeat: r, warnings };
}

/**
 * Compile a DKS intent to the 4×4 routing matrix.
 * Returns {routing, actions, repeat, warnings, inferred}.
 */
export function compileDksRouting(actions, repeat) {
  const n = normalizeDksIntent(actions, repeat);
  const routing = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];
  const inferred = [];
  for (let i = 0; i < 4; i++) {
    if (!n.repeat[i] || !n.actions[i]) continue;
    const j = nextActionStage(n.actions, i);
    // A stage-3 hold with an action at stage 4 releases at the final
    // event's 1 cell while that action still taps (vendor XML: C
    // [0,0,2,1], D [0,0,0,1] — M repeats at event 3, then `a`).
    if (i === 2 && j === 3) {
      routing[i] = [0, 0, 2, 1];
      continue;
    }
    const end = j === -1 ? 3 : j - 1;
    if (end <= i) continue; // defensive; normalize should have removed this
    routing[i] = [0, 0, 0, 0];
    for (let k = i; k < end; k++) routing[i][k] = 2;
    routing[i][end] = 3;
    if (end === 3) {
      inferred.push({
        code: "INFERRED_EVENT4_END",
        pole: 4,
        slots: [SLOT_NAMES[i]],
        message: `${actionLabel(n.actions[i])} holds through full release; the bar end at event 4 is inferred`,
        fix: null,
        confidence: "inferred",
      });
    }
  }
  return {
    routing,
    actions: n.actions,
    repeat: n.repeat,
    warnings: [...n.warnings, ...inferred],
    inferred,
  };
}

// ---------------------------------------------------------------------------
// DKS simulation

function eventsForPole(events, p) {
  return events[p] ?? (events[p] = []);
}

function seqAdd(seq, p, text) {
  if (!text) return;
  seq[p] = seq[p] ? `${seq[p]} ${text}` : text;
}

function hasLaterEnd(routing, row, p) {
  for (let q = p + 1; q < 4; q++) if (routing[row][q] === 3) return q;
  return -1;
}

/**
 * Explain a DKS slot. `routing` is the wire matrix; `actions` are the
 * decoded actions (null or {key, mods}); `strokes` optional.
 */
export function explainDks({ actions, routing, strokes = DKS_DEFAULT_STROKES, mode = 1, warnings: inputWarnings = [] }) {
  if (!Array.isArray(actions) || actions.length !== 4) {
    throw new TypeError("DKS actions must be 4 entries (null or {key, mods})");
  }
  if (!Array.isArray(routing) || routing.length !== 4) {
    throw new TypeError("DKS routing must be a 4×4 matrix");
  }
  for (let i = 0; i < 4; i++) {
    if (!Array.isArray(routing[i]) || routing[i].length !== 4) {
      throw new TypeError(`routing row ${i} must have 4 entries`);
    }
    for (const v of routing[i]) {
      if (!Number.isInteger(v) || v < 0 || v > 3) {
        throw new RangeError(`routing values must be 0..3 (got ${v})`);
      }
    }
  }

  const warnings = [...inputWarnings];
  const addWarn = (w) => {
    const key = `${w.code}|${w.pole ?? ""}|${(w.slots ?? []).join(",")}`;
    if (!warnings.some((x) => `${x.code}|${x.pole ?? ""}|${(x.slots ?? []).join(",")}` === key)) {
      warnings.push(w);
    }
  };
  const events = [[], [], [], []];
  const seq = ["", "", "", ""];
  const holds = [];
  let active = null;

  // Precompute hold starts and the same-key downgrade.
  const starts = new Map();
  const tapNext = new Map(); // a 2 followed by a 1 at the next non-final event
  for (let i = 0; i < 4; i++) {
    for (let p = 0; p < 4; p++) {
      if (routing[i][p] !== 2) continue;
      if (p > 0 && routing[i][p - 1] === 2) continue; // continuation
      if (!actions[i]) continue;
      starts.set(`${i}:${p}`, { row: i, pole: p, action: actions[i] });
      // A 2 immediately followed by a 1 at a non-final event is a tap,
      // not a hold (vendor: no repeat on events 1/2 for [2,1,...]). A 1
      // at the final event is instead the hold's release cell.
      if (p + 1 < 3 && routing[i][p + 1] === 1) {
        tapNext.set(`${i}:${p}`, { pole: p + 1 });
      }
    }
  }
  const downgraded = new Map(); // startKey -> conflict {pole, row}
  const suppressed = new Set(); // `${row}:${pole}` cells ignored after a downgrade
  for (const [key, start] of starts) {
    const { row, pole, action } = start;
    if (!action) continue;
    let conflict = null;
    const barEnd = hasLaterEnd(routing, row, pole);
    // Same-key downgrade applies to a bar with an explicit `3` end: a
    // later action after that end reusing the key forces the bar to tap
    // (the live probe). A bare 2-run bar is not downgraded — the vendor
    // `LShift+X | LShift+X | x | a` capture shows the event-1..2 hold
    // surviving a same-key X at event 3. While any bar is active, a
    // same-key action is shifted by the held modifier, not a downgrade.
    let lastBarPole;
    if (barEnd !== -1) lastBarPole = barEnd;
    else {
      lastBarPole = pole;
      while (lastBarPole + 1 < 4 && routing[row][lastBarPole + 1] === 2) lastBarPole++;
    }
    if (barEnd !== -1) {
      for (let q = barEnd + 1; q < 4 && !conflict; q++) {
        for (let j = 0; j < 4 && !conflict; j++) {
          const v = routing[j][q];
          if (v !== 1 && v !== 2) continue;
          if (!actions[j] || actions[j].key !== action.key) continue;
          conflict = { pole: q, row: j };
        }
      }
    }
    if (conflict) {
      downgraded.set(key, conflict);
      // Suppress the rest of this bar (the 3 end included); the start cell
      // itself is handled when the simulation reaches it.
      for (let q = pole + 1; q <= lastBarPole; q++) suppressed.add(`${row}:${q}`);
    }
  }

  const finishHold = (record, endPole, autorepeat, reason) => {
    if (!record || record.toPole != null) return;
    record.toPole = endPole + 1;
    record.autorepeat = autorepeat;
    if (reason) record.reason = reason;
  };

  for (let p = 0; p < 4; p++) {
    let eventHadAction = false;
    // A 3 marks the bar end, but the firmware keeps the hold down through
    // that event and releases it at the NEXT event (the vendor capture:
    // X repeats at both events 1 and 2, then M starts at event 3).
    if (active && active.releaseAtPole === p) {
      finishHold(active.record, p, "possible", "released at the next event after the 3 bar end");
      eventsForPole(events, p).push({
        slot: SLOT_NAMES[active.row],
        label: active.label,
        kind: "release",
        key: active.key,
        mods: active.mods,
        reason: "3 bar end released at the next event",
        confidence: "verified",
      });
      active = null;
    }
    for (let i = 0; i < 4; i++) {
      const v = routing[i][p];
      if (v === 0) continue;
      const action = actions[i] ?? null;
      const info = action ? { key: action.key, mods: modsOf(action), label: actionLabel(action) } : null;
      if (!info) continue; // routing a no-op action is harmless

      if (v === 1) {
        if (active && active.row === i && p === 3) {
          // A 1 at the final event in the same row as an active hold is
          // the hold's release cell, not an extra tap (vendor: event 4
          // produced only `a`, not `x a`).
          finishHold(active.record, p, "possible", "released at the final event's 1 cell");
          eventsForPole(events, p).push({
            slot: SLOT_NAMES[i],
            label: info.label,
            kind: "release",
            key: info.key,
            mods: info.mods,
            reason: "final 1 cell releases the hold",
            confidence: "verified",
          });
          active = null;
          continue;
        }
        if (active && active.key === action.key && active.hasEnd && p > active.lastBarPole) {
          finishHold(active.record, p, "no", "same key used by a later action — the hold becomes a tap");
          addWarn({
            code: "SAME_KEY_REUSED",
            pole: p + 1,
            slots: [SLOT_NAMES[i]],
            message: `${info.label} is reused at event ${p + 1}; the earlier hold becomes a tap`,
            fix: "Use a different key or accept the tap",
            confidence: p === active.startPole ? "inferred" : "verified",
          });
          active = null;
        }
        const heldMods = active ? [...active.mods] : [];
        const heldLabel = active ? active.label : undefined;
        eventsForPole(events, p).push({
          slot: SLOT_NAMES[i],
          label: info.label,
          kind: "tap",
          key: info.key,
          mods: info.mods,
          heldMods: heldMods.length ? heldMods : undefined,
          heldLabel,
          shifted: heldMods.length > 0,
          confidence: "verified",
        });
        eventHadAction = true;
        seqAdd(seq, p, info.label);
        continue;
      }

      if (v === 2) {
        const startKey = `${i}:${p}`;
        if (suppressed.has(startKey)) continue; // rest of a downgraded bar
        const isContinuation = active && active.row === i;
        if (isContinuation) {
          // Body of an already-running hold; the held event is added after
          // the pole's rows so it appears once per event.
          continue;
        }

        if (p === 3) {
          addWarn({
            code: "HOLD_FINAL_EVENT",
            pole: 4,
            slots: [SLOT_NAMES[i]],
            message: `${info.label} starts a hold on full release; there is no next event, so it produces nothing`,
            fix: "Use a tap at full release",
            confidence: "verified",
          });
          eventsForPole(events, p).push({
            slot: SLOT_NAMES[i],
            label: info.label,
            kind: "no-output",
            key: info.key,
            mods: info.mods,
            reason: "hold at the final event",
            confidence: "verified",
          });
          seqAdd(seq, p, "—");
          continue;
        }

        const nextTap = tapNext.get(startKey);
        if (nextTap) {
          const heldMods = active ? [...active.mods] : [];
          eventsForPole(events, p).push({
            slot: SLOT_NAMES[i],
            label: info.label,
            kind: "tap",
            key: info.key,
            mods: info.mods,
            heldMods: heldMods.length ? heldMods : undefined,
            heldLabel: active?.label,
            shifted: heldMods.length > 0,
            reason: "a 1 at the next event — tap, not a hold",
            confidence: nextTap.pole === 1 ? "verified" : "inferred",
          });
          holds.push({
            slot: SLOT_NAMES[i],
            label: info.label,
            key: info.key,
            mods: info.mods,
            fromPole: p + 1,
            toPole: p + 1,
            autorepeat: "no",
            reason: "a 1 at the next event turns this 2 into a tap",
            confidence: nextTap.pole === 1 ? "verified" : "inferred",
          });
          addWarn({
            code: "NEXT_EVENT_TAP",
            pole: p + 1,
            slots: [SLOT_NAMES[i]],
            message: `${info.label}'s 2 at event ${p + 1} is followed by a 1 at event ${nextTap.pole + 1}; the firmware taps it instead of holding`,
            fix: "Use a 3 end for a hold",
            confidence: nextTap.pole === 1 ? "verified" : "inferred",
          });
          eventHadAction = true;
          continue;
        }

        const conflict = downgraded.get(startKey);
        if (conflict) {
          eventsForPole(events, p).push({
            slot: SLOT_NAMES[i],
            label: info.label,
            kind: "tap",
            key: info.key,
            mods: info.mods,
            reason: "hold downgraded: same key reused later",
            confidence: conflict.pole === p ? "inferred" : "verified",
          });
          seqAdd(seq, p, info.label);
          holds.push({
            slot: SLOT_NAMES[i],
            label: info.label,
            key: info.key,
            mods: info.mods,
            fromPole: p + 1,
            toPole: p + 1,
            autorepeat: "no",
            reason: `same key reused at event ${conflict.pole + 1} — this hold compiles to a tap`,
            confidence: conflict.pole === p ? "inferred" : "verified",
          });
          eventHadAction = true;
          addWarn({
            code: "SAME_KEY_REUSED",
            pole: conflict.pole + 1,
            slots: [SLOT_NAMES[i], SLOT_NAMES[conflict.row]],
            message: `${info.label} is reused at event ${conflict.pole + 1}; the event-${p + 1} hold becomes a tap`,
            fix: "Use a different key or keep it as a tap",
            confidence: conflict.pole === p ? "inferred" : "verified",
          });
          continue;
        }

        if (p > 0 && info.mods.length && hasLaterEnd(routing, i, p) === -1) {
          // A combo hold with no bar end is a dead bar: the action never
          // engages, and the row's remaining 2s are continuations of the
          // same dead bar, not new starts. Suppress them so the warning
          // and no-output event appear once, at the start.
          for (let q = p + 1; q < 4 && routing[i][q] === 2; q++) suppressed.add(`${i}:${q}`);
          addWarn({
            code: "BARE_COMBO_HOLD",
            pole: p + 1,
            slots: [SLOT_NAMES[i]],
            message: `${info.label} is a combo hold with no bar end (3); it produces nothing`,
            fix: "Add a bar end or use a tap",
            confidence: "verified",
          });
          eventsForPole(events, p).push({
            slot: SLOT_NAMES[i],
            label: info.label,
            kind: "no-output",
            key: info.key,
            mods: info.mods,
            reason: "combo hold without a bar end",
            confidence: "verified",
          });
          seqAdd(seq, p, "—");
          continue;
        }

        if (active) {
          const samePole = active.startPole === p;
          finishHold(
            active.record,
            p,
            samePole ? "no" : "possible",
            samePole ? "superseded by a later hold on the same event" : "released when a new hold starts"
          );
          if (samePole) {
            // The earlier hold never survived this event; it produces no
            // output. The later slot owns the event.
            const ev = eventsForPole(events, p).find(
              (e) => e.slot === active.record.slot && e.kind === "hold"
            );
            if (ev) {
              ev.kind = "no-output";
              ev.reason = "superseded by a later hold on the same event";
            }
            addWarn({
              code: "HOLD_SUPERSEDED",
              pole: p + 1,
              slots: [SLOT_NAMES[active.row], SLOT_NAMES[i]],
              message: `two holds start at event ${p + 1}; only the last action slot (${SLOT_NAMES[i]}) holds`,
              fix: "Move one hold to another event or remove it",
              confidence: "verified",
            });
          }
          active = null;
        }
        const record = {
          slot: SLOT_NAMES[i],
          label: info.label,
          key: info.key,
          mods: info.mods,
          fromPole: p + 1,
          toPole: null,
          autorepeat: "possible",
          reason: "held until the next event or full release",
          confidence: "verified",
        };
        holds.push(record);
        const holdBarEnd = hasLaterEnd(routing, i, p);
        let holdLastPole;
        if (holdBarEnd !== -1) holdLastPole = holdBarEnd;
        else {
          holdLastPole = p;
          while (holdLastPole + 1 < 4 && routing[i][holdLastPole + 1] === 2) holdLastPole++;
        }
        active = {
          row: i, key: info.key, mods: info.mods, label: info.label,
          startPole: p, hasEnd: holdBarEnd !== -1, lastBarPole: holdLastPole,
          bareEndPole: holdBarEnd === -1 && holdLastPole > p ? holdLastPole : null,
          releaseAtPole: null,
          record,
        };
        eventHadAction = true;
        eventsForPole(events, p).push({
          slot: SLOT_NAMES[i],
          label: info.label,
          kind: "hold",
          key: info.key,
          mods: info.mods,
          confidence: "verified",
        });
        seqAdd(seq, p, `${info.label}↻`);
        continue;
      }

      // v === 3
      if (suppressed.has(`${i}:${p}`)) continue;
      if (active && active.row === i) {
        // The 3 marks the bar end but does not release it here: the vendor
        // capture repeats X through event 2 (the 3 cell) and only releases
        // when the next event begins. Schedule the release for event p + 1;
        // a 3 at the final event leaves the hold to the full-release edge.
        if (p + 1 < 4) active.releaseAtPole = p + 1;
      } else {
        addWarn({
          code: "HOLD_END_WITHOUT_START",
          pole: p + 1,
          slots: [SLOT_NAMES[i]],
          message: `a bar end (3) at event ${p + 1} has no active hold`,
          fix: null,
          confidence: "inferred",
        });
      }
    }

    // A hold that started at an earlier event stays down through this
    // event's actions (its modifier applies to them), then releases. This
    // is the bare-bar case: the firmware keeps the held key/modifier down
    // for the first action at the release event (the vendor XML's
    // `X...Mma` capture), then releases it.
    if (active && active.startPole < p && active.releaseAtPole == null &&
        (eventHadAction || (active.bareEndPole != null && p === active.bareEndPole))) {
      const bareEnd = !eventHadAction && active.bareEndPole === p;
      finishHold(
        active.record, p, "possible",
        bareEnd ? "released at the end of the bare 2-run" : "released after the event's actions"
      );
      if (eventHadAction && active.mods.length) {
        addWarn({
          code: "HELD_MODIFIER_RELEASE",
          pole: p + 1,
          slots: [SLOT_NAMES[active.row]],
          message: `${active.label} is still held during event ${p + 1}; its modifier applies to that event's action(s), then it releases`,
          fix: null,
          confidence: "verified",
        });
      }
      if (bareEnd) {
        eventsForPole(events, p).push({
          slot: SLOT_NAMES[active.row],
          label: active.label,
          kind: "release",
          key: active.key,
          mods: active.mods,
          reason: "bare 2-run ended; the repeat stops",
          confidence: "verified",
        });
      }
      active = null;
    }
    // The active hold is down across this event. Add a held marker for
    // events after the one where it started (the start already has "hold").
    if (active && active.startPole < p) {
      eventsForPole(events, p).push({
        slot: SLOT_NAMES[active.row],
        label: active.label,
        kind: "held",
        key: active.key,
        mods: active.mods,
        confidence: "verified",
      });
      seqAdd(seq, p, `${active.label}↻`);
    }
    if (p === 3 && active) {
      finishHold(active.record, 3, "possible", "released at full release");
      if (active.record.toPole === 4) {
        addWarn({
          code: "INFERRED_EVENT4_END",
          pole: 4,
          slots: [SLOT_NAMES[active.row]],
          message: `${active.label} is held through full release; the release edge at event 4 is inferred`,
          fix: null,
          confidence: "inferred",
        });
      }
      active = null;
    }
  }

  for (const record of holds) {
    if (record.toPole == null) {
      record.toPole = 4;
      record.autorepeat = "possible";
      record.reason = "held through full release";
    }
  }
  // Rebuild the compact output line from the final event kinds: a hold
  // that was superseded at its own event was changed to no-output above.
  const osSequence = [0, 1, 2, 3].map((p) => {
    const labels = events[p]
      .filter((e) => e.kind === "tap" || e.kind === "hold" || e.kind === "held")
      .map((e) => (e.kind === "tap" ? e.label : `${e.label}↻`));
    return labels.length ? labels.join(" ") : "—";
  });
  // Case-aware preview: shifted actions stay uppercase, unshifted single
  // letters lowercase — both taps and repeats (the vendor captures:
  // `X...Mma`, lowercase `x`/`m` repeats after an unshifted hold).
  const typedSequence = [0, 1, 2, 3].map((p) => {
    const parts = events[p]
      .filter((e) => e.kind === "tap" || e.kind === "hold" || e.kind === "held")
      .map((e) => {
        const shift = (e.mods ?? []).some((m) => m === 0xe1 || m === 0xe5);
        if (e.kind === "tap") {
          if (e.shifted) return e.label;
          return /^[A-Z]$/.test(e.label) ? e.label.toLowerCase() : e.label;
        }
        if (/^[A-Z]$/.test(e.label) && !shift) return `${e.label.toLowerCase()}↻`;
        return `${e.label}↻`;
      });
    return parts.length ? parts.join(" ") : "—";
  });

  const inferred = warnings.filter((w) => w.confidence === "inferred" || w.code === "INFERRED_EVENT4_END");
  const summaryParts = [];
  for (let p = 0; p < 4; p++) {
    const acts = events[p].filter((e) => e.kind !== "held");
    const held = events[p].filter((e) => e.kind === "held");
    const bits = [];
    for (const e of acts) {
      if (e.kind === "tap") {
        if (e.shifted) bits.push(`${e.label} tap (${e.heldLabel} still held — shifted/uppercase)`);
        else bits.push(`${e.label} tap${e.reason ? ` (${e.reason})` : " — no repeat"}`);
      } else if (e.kind === "hold") {
        const rec = holds.find((h) => h.slot === e.slot && h.fromPole === p + 1);
        if (rec && rec.autorepeat === "no") {
          bits.push(`${e.label} no repeat (${rec.reason})`);
        } else {
          bits.push(`${e.label} held — repeat possible${rec && rec.toPole ? ` until event ${rec.toPole}` : ""}`);
        }
      } else if (e.kind === "no-output") {
        bits.push(`${e.label} no output${e.reason ? ` (${e.reason})` : ""}`);
      } else if (e.kind === "release") {
        bits.push(`${e.label} release (${e.reason})`);
      }
    }
    for (const e of held) bits.push(`${e.label} still held — repeat possible`);
    summaryParts.push(`event ${p + 1} (${POLE_NAMES[p]}): ${bits.length ? bits.join(", ") : "nothing"}`);
  }
  const summary = summaryParts.join("; ") + ".";
  const confidence = inferred.length ? "mixed" : "verified";

  return {
    mode,
    strokes,
    events,
    holds,
    warnings,
    summary,
    osSequence,
    typedSequence,
    caveats: [
      "OS autorepeat starts after the host's typematic delay; a brief physical hold may not reach it.",
    ],
    confidence,
  };
}

// ---------------------------------------------------------------------------
// MT (mode 2)

export function explainMt({ hold, click, valueTimeMs = 150, valueTimeByte, mode = 2, warnings: inputWarnings = [] }) {
  const warnings = [...inputWarnings];
  const byte = valueTimeByte ?? Math.floor(valueTimeMs / 10);
  const ms = valueTimeMs ?? byte * 10;
  const holdLabel = actionLabel(hold);
  const clickLabel = actionLabel(click);
  if (!hold) {
    warnings.push({
      code: "MT_HOLD_EMPTY",
      message: "the hold action is empty; a long press produces nothing",
      fix: "Bind a hold action",
      confidence: "verified",
    });
  }
  if (!click) {
    warnings.push({
      code: "MT_CLICK_EMPTY",
      message: "the click action is empty; a short press produces nothing",
      fix: "Bind a click action",
      confidence: "verified",
    });
  }
  if (!Number.isInteger(ms) || ms < 0 || ms > 2550) {
    warnings.push({
      code: "MT_TIME_RANGE",
      message: `hold time ${ms} ms is outside 0..2550 ms (wire byte ${byte})`,
      fix: "Use 0..2550 ms",
      confidence: "verified",
    });
  }
  warnings.push({
    code: "INFERRED_THRESHOLD",
    message: `the short/long boundary is the stored ${ms} ms value; the exact >= vs > comparison is inferred`,
    fix: null,
    confidence: "inferred",
  });

  const branches = [
    {
      when: `press >= ${ms} ms`,
      kind: hold ? "hold" : "no-output",
      action: holdLabel,
      autorepeat: hold ? "possible" : "none",
      reason: hold
        ? "hold action stays down until release; OS repeat can engage"
        : "hold action is empty",
      confidence: "verified",
    },
    {
      when: `press < ${ms} ms`,
      kind: click ? "tap" : "no-output",
      action: clickLabel,
      autorepeat: click ? "no" : "none",
      reason: click ? "click action taps" : "click action is empty",
      confidence: "verified",
    },
  ];
  const summary = [
    `short press (< ${ms} ms): ${click ? `${clickLabel} tap — no repeat` : "nothing"}`,
    `long press (>= ${ms} ms): ${hold ? `${holdLabel} held — repeat possible` : "nothing"}`,
  ].join("; ") + ".";
  return {
    mode,
    actions: { hold, click },
    timing: { valueTimeMs: ms, valueTimeByte: byte },
    branches,
    warnings,
    summary,
    caveats: ["The firmware decides tap vs hold from how long the key stays pressed; the engine cannot predict your timing."],
    confidence: "mixed",
  };
}

// ---------------------------------------------------------------------------
// TGL (mode 3)

export function explainTgl({ action, mode = 3, warnings: inputWarnings = [] }) {
  const warnings = [...inputWarnings];
  if (!action) {
    warnings.push({
      code: "TGL_ACTION_EMPTY",
      message: "the toggle action is empty; taps produce nothing",
      fix: "Bind an action",
      confidence: "verified",
    });
  }
  warnings.push({
    code: "STATUS_NOT_WIRE",
    message: "the SDK record's status field is not copied into the 0x22 payload; the observed status=1 behavior is a toggle",
    fix: null,
    confidence: "inferred",
  });
  const label = actionLabel(action);
  const branches = [
    {
      when: "tap (toggle on)",
      kind: action ? "hold" : "no-output",
      action: label,
      autorepeat: action ? "possible" : "none",
      reason: action ? "action stays down until toggled off" : "action is empty",
      confidence: "verified",
    },
    {
      when: "tap (toggle off)",
      kind: action ? "release" : "no-output",
      action: label,
      autorepeat: "no",
      reason: action ? "action releases" : "action is empty",
      confidence: "verified",
    },
  ];
  const summary = action
    ? `each tap toggles ${label}: on → held (repeat possible), off → released.`
    : "the toggle action is empty; taps produce nothing.";
  return {
    mode,
    action,
    toggle: true,
    branches,
    warnings,
    summary,
    caveats: ["Toggle state persists until the next tap; OS repeat timing is host-configured."],
    confidence: "mixed",
  };
}

// ---------------------------------------------------------------------------
// Dispatch

export function explainSeniorKey(input = {}) {
  const mode = input.mode ?? SENIOR_MODES.DKS;
  if (mode === SENIOR_MODES.DKS) return explainDks(input);
  if (mode === SENIOR_MODES.MT) return explainMt(input);
  if (mode === SENIOR_MODES.TGL) return explainTgl(input);
  return {
    mode,
    unsupported: true,
    warnings: [
      {
        code: "MODE_UNSUPPORTED",
        message: `Senior Key mode ${mode} is not simulated (0 = unused slot)`,
        confidence: "inferred",
      },
    ],
    summary: `mode ${mode} is not simulated`,
    confidence: "inferred",
  };
}

export function explainSeniorPayload(payload) {
  const parsed = parseSeniorPayload(payload);
  if (parsed.unsupported) {
    return explainSeniorKey({ mode: parsed.mode, warnings: parsed.warnings });
  }
  return explainSeniorKey({ ...parsed, warnings: parsed.warnings });
}
