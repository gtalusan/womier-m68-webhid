// Macros — wire 0x19, 10 slots x 256 bytes.
// Decoded and capture-verified from the vendor's Download path
// (`~/Downloads/macro.log`) and M68.exe FUN_0047c4d0; see notes/15.
//
// One 256-byte slot = 8-byte header + 248 bytes of 4-byte events:
//   [0]=0 [1]=playMode [2]=0 [3]=4*eventCount [4]=0
//   [5]=playNumber (repeatNum) [6]=0 [7]=0
//   then events: [value][flags][delay_hi][delay_lo]
//
// Play modes (the vendor XML's `mode`; capture-confirmed):
//   0 = Play once
//   1 = Play multiple times  (playNumber = the UI's Play Number)
//   2 = Continuous playback on/off (press to start, press again to stop)
//   3 = Play while the assigned key is pressed
//
// Event flags: bit4 = down, bit0 = mouse. Mouse values: 1 left / 2 right /
// 4 middle. Delays are big-endian MILLISECONDS AFTER the event; the
// vendor UI shows the delay BEFORE each event, so the canonical model
// stores `waitMs` before the event and the first event's wait is 0
// (dropped by the vendor compiler).
import {
  PHYSICAL_KEYS,
  FN_SLOT,
  KEY_NAME,
  keycodeFromName,
} from "./keymap.js";

export const MACRO_SLOTS = 10;
export const MACRO_SLOT_BYTES = 256;
export const MACRO_CONTENT_BYTES = 248;
export const MACRO_MAX_EVENTS = 62; // 248 / 4
export const MACRO_ENTRY = 0x10; // keymap marker: 10 <keyCode> <slotIdx> 00

export const MACRO_MODES = Object.freeze({
  once: 0,
  multiple: 1,
  continuous: 2,
  hold: 3,
});

export const MACRO_MODE_NAMES = Object.freeze([
  "Play once",
  "Play multiple times",
  "Continous playback on/off",
  "Play while assigned key is pressed",
]);

export const MACRO_MOUSE = Object.freeze({ left: 1, right: 2, middle: 4 });
export const MACRO_MOUSE_NAMES = Object.freeze({ 1: "left", 2: "right", 4: "middle" });

const MODE_ALIASES = new Map(
  Object.entries({
    once: 0,
    "play once": 0,
    one: 0,
    single: 0,
    multiple: 1,
    "multiple times": 1,
    "play multiple times": 1,
    loop: 1,
    continuous: 2,
    "continuous on/off": 2,
    "continuous playback on/off": 2,
    "continous playback on/off": 2, // vendor spelling
    toggle: 2,
    stop: 2,
    "press to execute, press again to stop": 2,
    hold: 3,
    "while pressed": 3,
    "play while assigned key is pressed": 3,
    "press and hold": 3,
    "press and hold to continue execution": 3,
  })
);

const PHYSICAL_BY_SLOT = new Map(PHYSICAL_KEYS);

// Friendly names accepted by the default step resolver (the CLI passes its
// own resolver; these keep bare `LShift`/`Shift` working in tests/scripts).
const STEP_KEY_ALIASES = Object.freeze({
  shift: "LeftShift",
  lshift: "LeftShift",
  rshift: "RightShift",
  ctrl: "LeftCtrl",
  lctrl: "LeftCtrl",
  rctrl: "RightCtrl",
  alt: "LeftAlt",
  lalt: "LeftAlt",
  ralt: "RightAlt",
  win: "LeftGui",
  gui: "LeftGui",
  lwin: "LeftGui",
  rwin: "RightGui",
  meta: "LeftGui",
  super: "LeftGui",
});

function defaultStepKey(token) {
  const name = STEP_KEY_ALIASES[String(token).toLowerCase()] ?? token;
  return keycodeFromName(name);
}

function byte(value, what) {
  if (!Number.isInteger(value) || value < 0 || value > 0xff) {
    throw new RangeError(`${what} must be a byte (0..255), got ${value}`);
  }
  return value;
}

function word(value, what) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
    throw new RangeError(`${what} must be 0..65535, got ${value}`);
  }
  return value;
}

/** "multiple" | 1 | "Play multiple times" -> 0..3. */
export function macroModeFrom(value) {
  if (Number.isInteger(value)) {
    if (value < 0 || value > 3) throw new RangeError(`play mode must be 0..3, got ${value}`);
    return value;
  }
  const key = String(value ?? "").trim().toLowerCase();
  if (key === "") return 0;
  if (/^[0-3]$/.test(key)) return Number(key);
  const mode = MODE_ALIASES.get(key);
  if (mode === undefined) {
    throw new RangeError(
      `unknown play mode "${value}" (want once, multiple, continuous or hold)`
    );
  }
  return mode;
}

export function macroModeName(mode) {
  return MACRO_MODE_NAMES[macroModeFrom(mode)] ?? `mode ${mode}`;
}

function actionOf(event) {
  if (event.action === "down" || event.action === true || event.down === true) return "down";
  if (event.action === "up" || event.action === false || event.down === false) return "up";
  throw new Error(`event action must be "down" or "up"`);
}

/**
 * Normalize one canonical event:
 *   { type:"key",   key: 0x04, action: "down"|"up", waitMs, mark? }
 *   { type:"mouse", button: "left"|"right"|"middle", action, waitMs, mark? }
 * `value`/`button: 1|2|4` aliases are accepted when reading older JSON.
 * `mark` is the vendor appMacro.xml gesture group (not sent on the wire);
 * it is preserved for the recorder timeline / drag-reorder UI.
 */
export function normalizeMacroEvent(event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    throw new TypeError("macro event must be an object");
  }
  const type =
    event.type ??
    (event.button !== undefined && event.key === undefined ? "mouse" : "key");
  const action = actionOf(event);
  const waitMs = word(event.waitMs ?? event.wait ?? 0, "waitMs");
  let mark;
  if (event.mark !== undefined) {
    if (!Number.isInteger(event.mark) || event.mark < 1) {
      throw new RangeError(`event mark must be a positive integer, got ${event.mark}`);
    }
    mark = event.mark;
  }
  if (type === "key") {
    const key = byte(event.key ?? event.value, "event key");
    return mark === undefined
      ? { type: "key", key, action, waitMs }
      : { type: "key", key, action, waitMs, mark };
  }
  if (type === "mouse") {
    let button = event.button ?? event.value;
    if (typeof button === "string") button = MACRO_MOUSE[button.trim().toLowerCase()];
    if (button === undefined || !(button in MACRO_MOUSE_NAMES)) {
      throw new RangeError(
        `mouse button must be left, right or middle (or 1/2/4), got ${event.button ?? event.value}`
      );
    }
    return mark === undefined
      ? { type: "mouse", button: MACRO_MOUSE_NAMES[button], action, waitMs }
      : { type: "mouse", button: MACRO_MOUSE_NAMES[button], action, waitMs, mark };
  }
  throw new RangeError(`unknown macro event type "${type}" (want key or mouse)`);
}

function normalizeRepeat(value) {
  const n = Number(value ?? 1);
  if (!Number.isInteger(n) || n < 1 || n > 255) {
    throw new RangeError(`play number must be 1..255, got ${value}`);
  }
  return n;
}

/**
 * Build one 256-byte 0x19 slot payload.
 * @param {{
 *   mode?: number|string,
 *   repeat?: number,
 *   events: Array<object>
 * }} macro
 */
export function buildMacroSlot({ mode = 0, repeat = 1, events = [] } = {}) {
  if (!Array.isArray(events)) throw new TypeError("macro events must be an array");
  const playMode = macroModeFrom(mode);
  const playNumber = normalizeRepeat(repeat);
  if (events.length < 1) throw new RangeError("a macro needs at least one event");
  if (events.length > MACRO_MAX_EVENTS) {
    throw new RangeError(
      `a macro can hold at most ${MACRO_MAX_EVENTS} events (got ${events.length})`
    );
  }
  const evs = events.map(normalizeMacroEvent);
  if (evs[0].waitMs !== 0) {
    throw new RangeError(
      "the first event's waitMs must be 0 — the vendor UI's first timing is dropped"
    );
  }
  const out = Buffer.alloc(MACRO_SLOT_BYTES);
  out[0] = 0;
  out[1] = playMode;
  out[2] = 0;
  out[3] = evs.length * 4;
  out[4] = 0;
  out[5] = playMode === MACRO_MODES.multiple ? playNumber : 1;
  out[6] = 0;
  out[7] = 0;
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    const value = e.type === "mouse" ? MACRO_MOUSE[e.button] : e.key;
    const flags = (e.action === "down" ? 0x10 : 0) | (e.type === "mouse" ? 1 : 0);
    // wait-before model -> delay-after wire field (last event = 0)
    const after = i + 1 < evs.length ? evs[i + 1].waitMs : 0;
    const off = 8 + i * 4;
    out[off] = value;
    out[off + 1] = flags;
    out[off + 2] = (after >> 8) & 0xff;
    out[off + 3] = after & 0xff;
  }
  return out;
}

/**
 * Parse a 256-byte 0x19 slot into the canonical event model.
 * Each event carries both `waitMs` (delay before, UI semantics) and
 * `delayAfterMs` (the raw wire field), so the round-trip is lossless.
 */
export function parseMacroSlot(payload) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload ?? []);
  if (buf.length !== MACRO_SLOT_BYTES) {
    throw new RangeError(`macro slot must be ${MACRO_SLOT_BYTES} bytes, got ${buf.length}`);
  }
  const warnings = [];
  const mode = buf[1];
  if (mode > 3) warnings.push({ code: "BAD_MODE", message: `unknown play mode ${mode}` });
  if (buf[3] % 4 !== 0) {
    warnings.push({ code: "BAD_COUNT", message: `event byte count ${buf[3]} is not a multiple of 4` });
  }
  const count = Math.min(Math.floor(buf[3] / 4), MACRO_MAX_EVENTS);
  if (buf[3] / 4 > MACRO_MAX_EVENTS) {
    warnings.push({
      code: "TOO_MANY_EVENTS",
      message: `${buf[3] / 4} events exceed the ${MACRO_MAX_EVENTS}-event capacity; showing the first ${MACRO_MAX_EVENTS}`,
    });
  }
  const events = [];
  let prevAfter = 0;
  for (let i = 0; i < count; i++) {
    const off = 8 + i * 4;
    const value = buf[off];
    const flags = buf[off + 1];
    const delayAfterMs = (buf[off + 2] << 8) | buf[off + 3];
    const action = flags & 0x10 ? "down" : "up";
    const waitMs = i === 0 ? 0 : prevAfter;
    if (flags & 1) {
      const button = MACRO_MOUSE_NAMES[value];
      if (!button) {
        warnings.push({ code: "BAD_MOUSE", message: `unknown mouse value ${value} at event ${i + 1}` });
      }
      events.push({
        type: "mouse",
        button: button ?? value,
        action,
        waitMs,
        delayAfterMs,
      });
    } else {
      events.push({ type: "key", key: value, action, waitMs, delayAfterMs });
    }
    prevAfter = delayAfterMs;
  }
  return { mode, repeat: buf[5], events, eventCount: count, warnings };
}

export function macroEventLabel(event) {
  const dir = event.action === "down" ? "↓" : "↑";
  if (event.type === "mouse") {
    const name = { left: "LMB", right: "RMB", middle: "MMB" }[event.button] ?? `M${event.button}`;
    return `${name}${dir}`;
  }
  const name = KEY_NAME[event.key] ?? `0x${Number(event.key).toString(16).padStart(2, "0")}`;
  return `${name}${dir}`;
}

/** Human one-liner for a macro definition (name/events; no binding mode). */
export function macroSummary(macro = {}) {
  const events = Array.isArray(macro.events) ? macro.events : [];
  const parts = [`${events.length} step${events.length === 1 ? "" : "s"}`];
  const ms = macroDurationMs(events);
  if (ms > 0) parts.push(`${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)}s`);
  if (macro.raw) parts.push("raw slot");
  return parts.join(" · ");
}

/** Human one-liner for a binding: "Play multiple times ×57". */
export function macroBindingSummary(binding = {}) {
  const mode = macroModeFrom(binding.mode ?? 0);
  if (mode === MACRO_MODES.multiple) {
    return `${macroModeName(mode)} ×${normalizeRepeat(binding.repeat ?? 1)}`;
  }
  return macroModeName(mode);
}

export function macroDurationMs(events = []) {
  return events.reduce((sum, e) => sum + (Number(e?.waitMs) || 0), 0);
}

/**
 * Sanity-check a macro's event sequence (pairing, capacity, first wait).
 * `buildMacroSlot` stays permissive for vendor/raw data; the CLI and web
 * use this before saving/uploading so a malformed macro can't leave a
 * key stuck down on the host.
 */
export function macroEventWarnings(events = []) {
  const warnings = [];
  if (!Array.isArray(events)) return ["events must be an array"];
  if (!events.length) warnings.push("no events");
  if (events.length > MACRO_MAX_EVENTS) {
    warnings.push(`${events.length} events exceed the ${MACRO_MAX_EVENTS}-event capacity`);
  }
  if (events.length && Number(events[0]?.waitMs ?? events[0]?.wait ?? 0) !== 0) {
    warnings.push("first event wait must be 0");
  }
  const active = new Map();
  events.forEach((raw, i) => {
    let e;
    try {
      e = normalizeMacroEvent(raw);
    } catch (err) {
      warnings.push(`event ${i + 1}: ${err.message}`);
      return;
    }
    const token = e.type === "mouse" ? `m:${e.button}` : `k:${e.key}`;
    if (e.action === "down") {
      if (active.has(token)) {
        warnings.push(`event ${i + 1}: ${macroEventLabel(e)} pressed while already down`);
      }
      active.set(token, i + 1);
    } else {
      if (!active.has(token)) {
        warnings.push(`event ${i + 1}: ${macroEventLabel(e)} released without a down`);
      }
      active.delete(token);
    }
  });
  for (const [token, at] of active) {
    warnings.push(
      `${token.startsWith("m:") ? "mouse button" : `key 0x${token.slice(2)}`} ` +
      `pressed at event ${at} is never released`
    );
  }
  return warnings;
}

/** Compact CLI/display form: "A+ 94@A- 1719@B+ …". */
export function macroStepsSpec(events = []) {
  return events
    .map((raw, i) => {
      const e = normalizeMacroEvent(raw);
      const token =
        e.type === "mouse"
          ? { left: "LMB", right: "RMB", middle: "MMB" }[e.button] + (e.action === "down" ? "+" : "-")
          : (KEY_NAME[e.key] ?? `0x${e.key.toString(16)}`) + (e.action === "down" ? "+" : "-");
      return (i > 0 && e.waitMs ? `${e.waitMs}@` : "") + token;
    })
    .join(" ");
}

/**
 * Parse the compact step grammar used by the CLI:
 *   [<waitMs>@](<KEY>+| <KEY>- | LMB+ | LMB- | RMB+ | RMB- | MMB+ | MMB-)
 * `resolveKey(token)` returns a HID usage number (or undefined). Tokens may
 * be separated by whitespace, commas or semicolons.
 */
export function parseMacroSteps(spec, resolveKey = defaultStepKey) {
  const tokens = String(spec ?? "")
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (!tokens.length) throw new Error("no macro steps given");
  const events = tokens.map((token, i) => {
    const m = token.match(/^(?:(\d+)@)?(.+?)([+-])$/);
    if (!m) {
      throw new Error(
        `bad macro step "${token}" (want e.g. A+ or 94@A-, LMB+, RMB-)`
      );
    }
    const waitMs = m[1] === undefined ? 0 : Number(m[1]);
    if (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > 0xffff) {
      throw new RangeError(`step "${token}": wait must be 0..65535 ms`);
    }
    if (i === 0 && waitMs !== 0) {
      throw new RangeError(`step "${token}": the first step's wait must be 0`);
    }
    const action = m[3] === "+" ? "down" : "up";
    const name = m[2];
    const mouse = { lmb: "left", rmb: "right", mmb: "middle" }[name.toLowerCase()];
    if (mouse) return { type: "mouse", button: mouse, action, waitMs };
    const key = resolveKey(name);
    if (typeof key !== "number") {
      throw new Error(`step "${token}": unknown key "${name}"`);
    }
    return { type: "key", key, action, waitMs };
  });
  return events;
}

function normalizeLibrary(macros) {
  if (Array.isArray(macros)) return macros;
  if (macros && typeof macros === "object") return Object.values(macros);
  return [];
}

function resolveMacro(library, ref) {
  const needle = String(ref ?? "");
  const byId = library.filter((m) => String(m?.id ?? "") === needle);
  if (byId.length === 1) return byId[0];
  const byName = library.filter(
    (m) => String(m?.name ?? "").toLowerCase() === needle.toLowerCase()
  );
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    throw new Error(`macro name "${ref}" is ambiguous — use its id`);
  }
  throw new Error(`macro "${ref}" was not found in the library`);
}

/**
 * Resolve a profile's bindings against its named macro library and compile
 * bank slots in physical-slot order.
 *
 * A binding is either `{ macro: id|name, mode?, repeat? }` (canonical) or a
 * bare id/name for convenience (mode 0, play number 1). Play mode and Play
 * Number belong to the binding, matching the vendor XML (they live on the
 * key item, not in appMacro.xml). Raw macros ({ raw: "<512 hex>" }) are
 * copied verbatim — their header already carries a mode.
 */
export function compileMacroBindings(bindings = {}, macros = []) {
  if (bindings == null || typeof bindings !== "object" || Array.isArray(bindings)) {
    throw new TypeError("macro bindings must be an object keyed by physical slot");
  }
  const library = normalizeLibrary(macros);
  const bound = Object.entries(bindings)
    .map(([slot, binding]) => [Number(slot), binding])
    .sort((a, b) => a[0] - b[0]);
  if (bound.length > MACRO_SLOTS) {
    throw new RangeError(
      `too many macro bindings: ${bound.length} (max ${MACRO_SLOTS} per profile)`
    );
  }
  const entries = {};
  const macroIds = [];
  const slots = Array.from({ length: MACRO_SLOTS }, () => Buffer.alloc(MACRO_SLOT_BYTES));
  let idx = 0;
  const seen = new Set();
  for (const [slot, rawBinding] of bound) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= 132) {
      throw new RangeError(`bad macro binding slot ${slot}`);
    }
    if (slot === FN_SLOT) throw new Error("the Fn key is not a macro trigger");
    if (!PHYSICAL_BY_SLOT.has(slot)) throw new Error(`slot ${slot} is not a physical key`);
    if (seen.has(slot)) throw new Error(`duplicate macro binding slot ${slot}`);
    seen.add(slot);
    const binding =
      typeof rawBinding === "string" || typeof rawBinding === "number"
        ? { macro: rawBinding, mode: 0, repeat: 1 }
        : rawBinding ?? {};
    if (typeof binding !== "object" || Array.isArray(binding)) {
      throw new TypeError(`macro binding for slot ${slot} must be an object`);
    }
    const macroRef = binding.macro ?? binding.id ?? binding.name;
    if (macroRef === undefined) {
      throw new Error(`macro binding for slot ${slot} needs a macro id/name`);
    }
    const macro = resolveMacro(library, macroRef);
    const mode = macroModeFrom(binding.mode ?? 0);
    const repeat = normalizeRepeat(binding.repeat ?? 1);
    if (typeof macro.raw === "string") {
      const hex = macro.raw.replace(/\s+/g, "").toLowerCase();
      if (!/^[0-9a-f]+$/.test(hex) || hex.length !== MACRO_SLOT_BYTES * 2) {
        throw new RangeError(
          `macro "${macro.name ?? macro.id}" raw slot must be ${MACRO_SLOT_BYTES} bytes ` +
          `(${MACRO_SLOT_BYTES * 2} hex chars)`
        );
      }
      slots[idx] = Buffer.from(hex, "hex");
    } else {
      slots[idx] = buildMacroSlot({ mode, repeat, events: macro.events });
    }
    entries[slot] = idx;
    macroIds[idx] = macro.id ?? macro.name;
    idx++;
  }
  return { entries, slots, macroIds };
}

// ---------------------------------------------------------------------------
// Vendor appMacro.xml bridge
//
// <Parameters profileIndex="1">
//   <macro index="1" name="Test1">
//     <item mark="1" delay="0" type="key" keyCode="4" codeName="A"
//           operateExplain="down" />
//     ...
//     <item mark="6" delay="4531" type="mouse" keyCode="513"
//           codeName="Left Click" operateExplain="down" />
//   </macro>
// </Parameters>
//
// `delay` is wait-before in ms (our waitMs); `mark` groups a down/up pair
// (not on the wire); mouse keyCodes are Windows messages 513-520.
const MOUSE_FROM_WIN = Object.freeze({
  513: "left",
  514: "left",
  516: "right",
  517: "right",
  519: "middle",
  520: "middle",
});
const MOUSE_TO_WIN = Object.freeze({
  left: Object.freeze({ down: 513, up: 514 }),
  right: Object.freeze({ down: 516, up: 517 }),
  middle: Object.freeze({ down: 519, up: 520 }),
});
const VENDOR_KEY_NAMES = Object.freeze({
  0xe0: "Ctrl",
  0xe1: "Shift",
  0xe2: "Alt",
  0xe3: "Win",
  0xe4: "Ctrl",
  0xe5: "Shift",
  0xe6: "Alt",
  0xe7: "Win",
});

function xmlAttrs(tag) {
  const out = {};
  for (const m of String(tag).matchAll(/([A-Za-z_][\w.-]*)\s*=\s*"([^"]*)"/g)) {
    out[m[1]] = m[2];
  }
  return out;
}

function xmlEscape(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function vendorKeyName(key) {
  return VENDOR_KEY_NAMES[key] ?? KEY_NAME[key] ?? `0x${Number(key).toString(16)}`;
}

function mouseCodeName(button) {
  return { left: "Left Click", right: "Right Click", middle: "Middle Click" }[button] ?? "Mouse";
}

/**
 * Parse one or more vendor `<macro>` elements into
 * `{ name, events, mark }` definitions (ids are assigned by the caller).
 */
export function parseVendorMacroXml(xml) {
  const text = String(xml ?? "");
  const macros = [];
  for (const m of text.matchAll(/<macro\b([^>]*)>([\s\S]*?)<\/macro>/g)) {
    const attrs = xmlAttrs(m[1]);
    const name = attrs.name ?? `Macro ${macros.length + 1}`;
    const events = [];
    for (const im of m[2].matchAll(/<item\b([^>]*?)\/?>/g)) {
      const a = xmlAttrs(im[1]);
      const keyCode = Number(a.keyCode);
      if (!Number.isInteger(keyCode)) {
        throw new Error(`macro "${name}": item has no numeric keyCode`);
      }
      const action = a.operateExplain === "up" ? "up" : "down";
      const waitMs = Number(a.delay ?? 0);
      if (!Number.isInteger(waitMs) || waitMs < 0 || waitMs > 0xffff) {
        throw new Error(`macro "${name}": bad delay "${a.delay}" (want 0..65535 ms)`);
      }
      const mark = a.mark === undefined ? undefined : Number(a.mark);
      if (mark !== undefined && (!Number.isInteger(mark) || mark < 1)) {
        throw new Error(`macro "${name}": bad mark "${a.mark}"`);
      }
      if (a.type === "mouse") {
        const button = MOUSE_FROM_WIN[keyCode];
        if (!button) {
          throw new Error(`macro "${name}": unsupported mouse keyCode ${keyCode}`);
        }
        events.push({ type: "mouse", button, action, waitMs, ...(mark ? { mark } : {}) });
      } else {
        if (keyCode < 0 || keyCode > 0xff) {
          throw new Error(`macro "${name}": keyCode ${keyCode} is not a HID usage byte`);
        }
        events.push({ type: "key", key: keyCode, action, waitMs, ...(mark ? { mark } : {}) });
      }
    }
    if (!events.length) throw new Error(`macro "${name}" has no <item> events`);
    if (events[0].waitMs !== 0) {
      // The vendor UI always writes 0; normalize defensively for round-trips.
      events[0] = { ...events[0], waitMs: 0 };
    }
    macros.push({ name, events });
  }
  if (!macros.length) throw new Error("no <macro> elements found in the XML");
  return macros;
}

/** Assign vendor-style marks: each down starts a mark; its up reuses it. */
function assignMarks(events) {
  let nextMark = 1;
  const active = new Map();
  return events.map((raw) => {
    const e = normalizeMacroEvent(raw);
    const token = e.type === "mouse" ? `m:${e.button}` : `k:${e.key}`;
    if (e.mark !== undefined) {
      if (e.action === "down") active.set(token, e.mark);
      else active.delete(token);
      return e;
    }
    if (e.action === "down") {
      const mark = nextMark++;
      active.set(token, mark);
      return { ...e, mark };
    }
    const mark = active.get(token) ?? nextMark++;
    active.delete(token);
    return { ...e, mark };
  });
}

/**
 * Render the profile's macros as the vendor's appMacro.xml.
 * Marks are taken from the events when present, otherwise synthesized as
 * down/up pairs (held keys keep the mark of their down).
 */
export function vendorMacroXml(macros = [], { profileIndex = 1 } = {}) {
  const list = normalizeLibrary(macros);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8" ?>',
    `<Parameters profileIndex="${Number(profileIndex) || 1}">`,
  ];
  list.forEach((macro, i) => {
    const events = assignMarks(macro.events ?? []);
    lines.push(
      `    <macro index="${i + 1}" name="${xmlEscape(macro.name ?? `Macro ${i + 1}`)}">`
    );
    for (const e of events) {
      const type = e.type;
      const keyCode =
        e.type === "mouse" ? MOUSE_TO_WIN[e.button][e.action] : e.key;
      const codeName = e.type === "mouse" ? mouseCodeName(e.button) : vendorKeyName(e.key);
      lines.push(
        `        <item mark="${e.mark}" delay="${e.waitMs}" type="${type}" ` +
        `keyCode="${keyCode}" codeName="${xmlEscape(codeName)}" ` +
        `operateExplain="${e.action}" />`
      );
    }
    lines.push("    </macro>");
  });
  lines.push("</Parameters>");
  return lines.join("\n") + "\n";
}
