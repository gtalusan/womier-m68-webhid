// DKS ("Senior Keys") store — wire 0x22, 40 slots × 50 bytes.
// Decoded from M68.exe FUN_0047d380 (slot builder) and FUN_0047e4a0
// (action-string parser); see notes/19-dks.md.
//
// One slot payload:
//   [0]      mode (1 = DKS; 2 = MT, 3 = TGL — not built here)
//   [1..4]   Value1..Value4: press-top, press-bottom, release-bottom,
//            release-top, in 0.1 mm units (default 15/36/36/15)
//   [5..8]   action A      [9..12]  routing row A
//   [13..16] action B      [17..20] routing row B
//   [21..24] action C      [25..28] routing row C
//   [29..32] action D      [33..36] routing row D
//   [37..49] zero
//
// The 16 routing bytes are a 4×4 matrix (action row × event column):
// a 1 at [action][event] makes that action active at that DKS event.
// The canonical mapping is the identity (A→1, B→2, C→3, D→4); the
// vendor UI's stroke graph lets the user route arbitrarily. A zero
// matrix routes nothing, which makes the key dead (live-verified).
//
// Action bytes (the vendor parser's output, FUN_0047e4a0):
//   none      -> 00 00 00 00
//   key       -> 00 <key> 00 00
//   one mod   -> 13 <mod> <key> 00
//   two mods  -> 13 <mod1> <mod2> <key>
// Modifiers are HID usages 0xE0..0xE7; the parser emits at most two
// (lowest set bit first, then the highest; middle bits are dropped).
import {
  SLOTS,
  FN_SLOT,
  PHYSICAL_KEYS,
  KEY_NAME,
  stockKeymap,
  applyRemaps,
} from "./keymap.js";
import {
  SENIOR_MODES,
  DKS_DEFAULT_STROKES,
  compileDksRouting,
  explainSeniorKey,
  explainSeniorPayload as explainSeniorPayloadFn,
  parseSeniorPayload,
} from "./dks-behavior.js";

export const DKS_SLOTS = 40;
export const DKS_SLOT_BYTES = 50;
export const DKS_ACTION_BYTES = 4;
export const DKS_STORE_ENTRY = 0x17;
export const DKS_MODE = SENIOR_MODES;
export { DKS_DEFAULT_STROKES, SENIOR_MODES, parseSeniorPayload, explainSeniorKey, explainSeniorPayloadFn as explainSeniorPayload };
// Row = action (A..D), column = event (1..4). Identity is the
// canonical DKS mapping: event N runs action N.
export const DKS_DEFAULT_ROUTING = Object.freeze([
  Object.freeze([1, 0, 0, 0]),
  Object.freeze([0, 1, 0, 0]),
  Object.freeze([0, 0, 1, 0]),
  Object.freeze([0, 0, 0, 1]),
]);

// Modifier names -> HID usage. Bare names mean the left-hand key (the
// vendor UI always spells L_/R_ explicitly).
export const MODIFIERS = Object.freeze({
  lctrl: 0xe0, leftctrl: 0xe0, ctrl: 0xe0,
  lshift: 0xe1, leftshift: 0xe1, shift: 0xe1,
  lalt: 0xe2, leftalt: 0xe2, alt: 0xe2,
  lgui: 0xe3, leftgui: 0xe3, win: 0xe3, super: 0xe3, meta: 0xe3,
  rctrl: 0xe4, rightctrl: 0xe4,
  rshift: 0xe5, rightshift: 0xe5,
  ralt: 0xe6, rightalt: 0xe6,
  rgui: 0xe7, rightgui: 0xe7,
});
export const MOD_NAME = Object.freeze({
  0xe0: "LCtrl", 0xe1: "LShift", 0xe2: "LAlt", 0xe3: "LGui",
  0xe4: "RCtrl", 0xe5: "RShift", 0xe6: "RAlt", 0xe7: "RGui",
});

export function modFromName(name) {
  return MODIFIERS[String(name).toLowerCase()];
}

const PHYSICAL_SLOTS = new Set(PHYSICAL_KEYS.map(([slot]) => slot));

function byte(value, what) {
  if (!Number.isInteger(value) || value < 0 || value > 0xff) {
    throw new RangeError(`${what} must be a byte (0..255), got ${value}`);
  }
  return value;
}

/**
 * Encode one action ({ key, mods } or null) to its 4 wire bytes.
 * Mods are deduped and sorted ascending, matching the vendor parser's
 * lowest-bit-first order.
 */
export function encodeAction(action) {
  const out = Buffer.alloc(DKS_ACTION_BYTES);
  if (action == null) return out;
  if (typeof action !== "object") throw new TypeError("action must be null or { key, mods }");
  const key = byte(action.key, "action key");
  const mods = [...new Set(action.mods ?? [])].sort((a, b) => a - b);
  for (const m of mods) {
    if (!Number.isInteger(m) || m < 0xe0 || m > 0xe7) {
      throw new RangeError(`bad modifier 0x${Number(m).toString(16)} (want 0xE0..0xE7)`);
    }
  }
  if (mods.length > 2) {
    throw new RangeError(
      `at most two modifiers per action (got ${mods.length}); the vendor parser keeps only the lowest and highest`
    );
  }
  if (mods.length === 0) {
    out[1] = key;
  } else if (mods.length === 1) {
    out[0] = 0x13;
    out[1] = mods[0];
    out[2] = key;
  } else {
    out[0] = 0x13;
    out[1] = mods[0];
    out[2] = mods[1];
    out[3] = key;
  }
  return out;
}

/** Short display form: "W", "LShift+W", "LCtrl+LShift+A", or "-". */
export function actionLabel(action) {
  if (action == null) return "-";
  const key = KEY_NAME[action.key] ?? `0x${Number(action.key).toString(16).padStart(2, "0")}`;
  const mods = [...new Set(action.mods ?? [])].sort((a, b) => a - b);
  return mods.length
    ? `${mods.map((m) => MOD_NAME[m] ?? `0x${m.toString(16)}`).join("+")}+${key}`
    : key;
}

/**
 * Parse an action spec: "W", "LShift+W", "LCtrl+LShift+A",
 * "-"/""/"none". resolveKey(token) returns a usage byte, or a
 * non-number for media/mouse targets (rejected). Throws on W+A-style
 * two-key chords: they are not representable in the action format.
 */
export function parseAction(spec, resolveKey) {
  if (spec == null) return null;
  const s = String(spec).trim();
  if (!s || s === "-" || s.toLowerCase() === "none") return null;
  const tokens = s.split("+").map((t) => t.trim()).filter(Boolean);
  const mods = [];
  let key;
  for (const token of tokens) {
    const mod = modFromName(token);
    if (mod !== undefined) {
      mods.push(mod);
      continue;
    }
    const resolved = resolveKey(token);
    if (resolved === undefined) throw new Error(`action "${s}": unknown key "${token}"`);
    if (typeof resolved !== "number") {
      throw new Error(`action "${s}": "${token}" is not a keyboard usage`);
    }
    if (key !== undefined) {
      throw new Error(
        `action "${s}": two non-modifier keys — a DKS action is one key + up to 2 modifiers (W+A is not representable)`
      );
    }
    key = resolved;
  }
  if (key === undefined) throw new Error(`action "${s}": needs a non-modifier key`);
  if (mods.length > 2) throw new Error(`action "${s}": at most 2 modifiers (got ${mods.length})`);
  if (new Set(mods).size !== mods.length) throw new Error(`action "${s}": duplicate modifier`);
  byte(key, `action "${s}" key`);
  return { key, mods: mods.sort((a, b) => a - b) };
}

/** Build one 50-byte 0x22 slot payload for DKS (mode 1).
 *  `routing` is the 4×4 action→event matrix; when omitted it is compiled
 *  from `actions` + `repeat` (identity taps, with holds as bars).
 *  `repeat` is a 4-bool array: true = hold from that stage until the next
 *  action (or full release). */
export function buildDksSlot({
  actions = [],
  strokes = DKS_DEFAULT_STROKES,
  routing,
  repeat,
} = {}) {
  let matrix = routing;
  if (matrix === undefined) matrix = compileDksRouting(actions, repeat).routing;
  if (!Array.isArray(matrix) || matrix.length !== 4) {
    throw new RangeError("routing must be a 4×4 matrix (action rows × event columns)");
  }
  const payload = Buffer.alloc(DKS_SLOT_BYTES);
  payload[0] = DKS_MODE.DKS;
  for (let i = 0; i < 4; i++) {
    const row = matrix[i];
    if (!Array.isArray(row) || row.length !== 4) {
      throw new RangeError(`routing row ${i} must have 4 entries`);
    }
    payload[1 + i] = byte(strokes[i] ?? DKS_DEFAULT_STROKES[i], `Value${i + 1}`);
    encodeAction(actions[i] ?? null).copy(payload, 5 + i * 8);
    for (let j = 0; j < 4; j++) {
      payload[9 + i * 8 + j] = byte(row[j], `routing[${i}][${j}]`);
    }
  }
  return payload;
}

/** Build a Senior Key slot for any mode: DKS (1), MT (2), TGL (3). */
export function buildSeniorSlot(binding = {}) {
  const mode = binding.mode ?? DKS_MODE.DKS;
  if (mode === DKS_MODE.DKS) return buildDksSlot(binding);
  const payload = Buffer.alloc(DKS_SLOT_BYTES);
  if (mode === DKS_MODE.MT) {
    payload[0] = DKS_MODE.MT;
    encodeAction(binding.hold ?? null).copy(payload, 1);
    encodeAction(binding.click ?? null).copy(payload, 5);
    const ms = binding.valueTimeMs ?? 150;
    if (!Number.isInteger(ms) || ms < 0 || ms > 2550) {
      throw new RangeError(`MT hold time must be 0..2550 ms, got ${ms}`);
    }
    payload[9] = Math.floor(ms / 10); // vendor wire = ValueTime / 10
    return payload;
  }
  if (mode === DKS_MODE.TGL) {
    payload[0] = DKS_MODE.TGL;
    encodeAction(binding.action ?? null).copy(payload, 1);
    return payload;
  }
  throw new RangeError(`unsupported Senior Key mode ${mode} (want 1, 2 or 3)`);
}

/** True when a non-raw binding has no action at all. */
function isEmptyBinding(binding) {
  const mode = binding.mode ?? DKS_MODE.DKS;
  if (mode === DKS_MODE.DKS) {
    return !(binding.actions ?? []).some((a) => a != null);
  }
  if (mode === DKS_MODE.MT) return binding.hold == null && binding.click == null;
  if (mode === DKS_MODE.TGL) return binding.action == null;
  return false;
}

/**
 * Compile a profile's DKS bindings ({ slot: { actions, strokes } }) to
 * store indices + 40 × 50-byte payloads. Indices are assigned in
 * physical-slot order, matching the app's compile order (the keymap
 * entry's storeIdx is a running 0-based counter, not the item index).
 */
export function compileDks(bindings = {}) {
  if (bindings == null || typeof bindings !== "object" || Array.isArray(bindings)) {
    throw new TypeError("dks bindings must be an object keyed by slot");
  }
  const bound = Object.entries(bindings)
    .map(([slot, binding]) => [Number(slot), binding])
    .sort((a, b) => a[0] - b[0]);
  if (bound.length > DKS_SLOTS) {
    throw new RangeError(`too many DKS bindings: ${bound.length} (max ${DKS_SLOTS})`);
  }
  const entries = {};
  const slots = Array.from({ length: DKS_SLOTS }, () => Buffer.alloc(DKS_SLOT_BYTES));
  const seen = new Set();
  let idx = 0;
  for (const [slot, binding] of bound) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS) {
      throw new RangeError(`bad DKS slot ${slot}`);
    }
    if (seen.has(slot)) throw new Error(`duplicate DKS slot ${slot}`);
    seen.add(slot);
    if (slot === FN_SLOT) throw new Error("the Fn key is not a DKS trigger");
    if (!PHYSICAL_SLOTS.has(slot)) throw new Error(`slot ${slot} is not a physical key`);
    if (binding == null || typeof binding !== "object") {
      throw new TypeError(`DKS slot ${slot}: binding must be an object`);
    }
    const mode = binding.mode ?? DKS_MODE.DKS;
    if (![DKS_MODE.DKS, DKS_MODE.MT, DKS_MODE.TGL].includes(mode)) {
      throw new RangeError(`DKS slot ${slot}: unsupported mode ${mode} (want 1, 2 or 3)`);
    }
    // A binding with no action at all is not a key binding; drop it
    // instead of routing a no-op through a store slot.
    if (typeof binding.raw !== "string" && isEmptyBinding(binding)) continue;
    entries[slot] = idx;
    if (typeof binding.raw === "string") {
      // Firmware-probe escape hatch: a literal 50-byte payload, kept
      // verbatim (mode/K bytes included). Used for vendor probes and
      // matrices our intent compiler cannot express yet; see notes/19.
      const raw = Buffer.from(binding.raw, "hex");
      if (raw.length !== DKS_SLOT_BYTES) {
        throw new RangeError(
          `DKS slot ${slot}: raw payload must be ${DKS_SLOT_BYTES} bytes ` +
          `(${DKS_SLOT_BYTES * 2} hex chars), got ${raw.length}`
        );
      }
      slots[idx] = raw;
    } else {
      slots[idx] = buildSeniorSlot(binding);
    }
    idx++;
  }
  return { entries, slots };
}

/**
 * Build the seg-0 keymap (528 B) and the DKS bank for a profile:
 * { keymap, dks } -> { map, entries, slots }. DKS slots replace their
 * stock keymap entry with `17 <storeIdx> 00 00`.
 */
export function buildProfileKeymap(profile = {}) {
  const remaps = profile.keymap ?? {};
  const bindings = profile.dks ?? {};
  for (const slot of Object.keys(bindings)) {
    if (Object.prototype.hasOwnProperty.call(remaps, slot)) {
      throw new Error(`slot ${slot} has both a remap and a DKS binding — clear one first`);
    }
  }
  const { entries, slots } = compileDks(bindings);
  const map = applyRemaps(stockKeymap(), remaps);
  for (const [slotStr, idx] of Object.entries(entries)) {
    const slot = Number(slotStr);
    map[slot * 4] = DKS_STORE_ENTRY;
    map[slot * 4 + 1] = idx;
    map[slot * 4 + 2] = 0;
    map[slot * 4 + 3] = 0;
  }
  return { map, entries, slots };
}

/**
 * Compile + explain a Senior Key intent binding.
 * Returns the behavior-engine report plus the compiled payload/routing
 * and the original requested binding (so callers can show requested vs
 * compiled).
 */
export function explainSeniorIntent(binding = {}) {
  const payload = buildSeniorSlot(binding);
  const parsed = parseSeniorPayload(payload);
  const warnings = [...(parsed.warnings ?? [])];
  if (parsed.mode === DKS_MODE.DKS) {
    const compiled = compileDksRouting(binding.actions, binding.repeat);
    warnings.push(...compiled.warnings);
    const report = explainSeniorKey({
      mode: parsed.mode,
      actions: compiled.actions,
      routing: compiled.routing,
      strokes: parsed.strokes,
      warnings,
    });
    return {
      ...report,
      payload,
      routing: compiled.routing,
      actions: compiled.actions,
      repeat: compiled.repeat,
      requested: binding,
    };
  }
  const report = explainSeniorKey({ ...parsed, warnings });
  return { ...report, payload, requested: binding };
}
