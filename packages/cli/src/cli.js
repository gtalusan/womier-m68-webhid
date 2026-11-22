#!/usr/bin/env node
// m68ctl — configure the Womier M68 HE from Linux.
// Verified commands only (notes/09-session-flow.md).
import { M68Session, CMD, HE_PARAM_SUB, buildFrame, checkResponse, hexdump, ascii, EFFECT, keymap, dks, macro as macroLib, profile as profileLib } from "@m68/protocol";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { HidrawTransport } from "./hidraw.js";
import { loadStore, saveStore, takeProfile, PROFILE_COUNT } from "./profiles.js";

const USAGE = `m68ctl — Womier M68 HE configurator (Linux)

usage: m68ctl <command> [args]

  info                     device info: model, firmware, build date, serial
  sn                       serial number
  light modes              available light modes (named)
  light static <RRGGBB>    static color — one commit frame, persists
  light neon [opts]        Neon — brightness/speed sliders + full-color
  light breath [opts]      Breath — same controls as Neon
  light wave [opts]        Wave — same + direction
  light twinkle [opts]     Twinkle — same controls as Neon
  light radar [opts]       Radar — same + direction: clockwise|
  light autoripple [opts]  Auto Ripple — same controls as Neon
  light ripple [opts]       Ripple — same controls as Neon
  light striation [opts]   Striation — same + direction: clockwise|
  light aurora [opts]      Aurora — same + direction: inward|outward
  light reactive [opts]    Reactive — same controls as Neon
  light cross [opts]       Cross — same controls as Neon
  light fireworks [opts]   Fireworks — same controls as Neon
  light speedrespond [opts] Speed Respond — same + direction: up|down
  light custom [opts]      Custom — brightness + fg only (pattern is
                           whatever the device has stored)
    --brightness <0-4>       brightness, 5 steps like the app
                             (default 4 = full; 0 = dark)
    --speed <0-4>            speed, 5 steps like the app: 0 = slowest,
                             4 = fastest (default 3)
    --fg <RRGGBB>            foreground color (default ff0000)
    --bg <RRGGBB>            background color (default 000000)
    --full-color             cycle fg/bg automatically (default off)
    --direction <name>       wave: left|right|up|down|inward|outward;
                             radar, striation: clockwise|counter-clockwise
                             radar: clockwise|counter-clockwise
                             (default right)
  light mode <id|name>     switch mode (keeps current color)
  light off                lights off (Static with brightness 0)
  light config             current light config register
  side config              side light config register (raw)
  side modes               side light modes
  sleep                    sleep time (raw)
  sensitivity [sub]        HE sensitivity (0x21 sub 4; sub 10 = anti-shake)
  rate [get]               polling/report rate (0x21 sub 9): code + Hz
  rate set <1k|2k|4k|8k>   set polling rate (vendor-app values only;
                           live test pending — notes/16)
  layout                   custom layout support flags (raw)
  keymap show              current keymap grid + remaps for a profile
  keymap set KEY=TARGET ..  remap keys: e.g. keymap set PageUp=PrintScreen
  keymap reset             clear all remaps and DKS bindings for a profile
  keymap upload            push a profile's keymap to the board (the
                           app's Download sequence, wire-verified; includes
                           the profile's DKS store)
      --minimal            probe: keymap seg[0] only (no DKS)
      --banks-after        probe: send DKS frames after the keymaps
                           instead of inline (vendor order is inline)
  dks set KEY [--mode dks|mt|tgl] ...
                           bind a Senior Key (DKS/MT/TGL) to a physical
                           key. ACT = key, Mod+key (up to two modifiers;
                           bare Mod = left), or "-" for none
      DKS (default)        --a/--b/--c/--d ACT, --v1..--v4 N (0.1 mm),
                           --repeat a,c (hold stages), --upload
      MT                   --hold ACT --click ACT --time MS (default 150)
      TGL                  --action ACT
      --upload             save then push the full Download sequence
      --banks-after        probe: send store frames after the keymaps
  dks explain KEY         show exactly what the OS will see (and whether
                           a hold will autorepeat), no device needed
  dks explain --payload <100-hex>
                           explain a raw 50-byte Senior Key payload
                           (vendor capture / dks raw)
  dks list                 list a profile's Senior Key bindings + indices
  dks remove KEY           remove a binding
  dks clear                remove all bindings
  dks raw KEY <hex>        firmware probe: store a literal 50-byte 0x22
                           payload (100 hex chars) for KEY
  dks upload [--banks-after]
                           push keymap + Senior Key store to the board
  dks dump                 print a profile's keymap entries + 0x22 frames
                           and behavior reports, without opening the device
  macro list               list this profile's named macros (+ bound keys)
  macro new NAME           create an empty named macro
  macro define NAME [--steps "SPEC ..."] [--step SPEC] [--file FILE.json]
                   [--raw <512-hex>]
                           create/replace a named macro. Steps are
                           [waitMs@]KEY+/- or LMB/RMB/MMB; e.g.
                           "A+ 94@A- 1719@B+ 94@B-" (wait is before the step)
      --raw                literal 256-byte 0x19 slot hex (vendor/capture)
  macro import FILE.json   import a macro, an array, or a profile-store JSON
  macro export NAME|ID [FILE]
                           print or write our macro JSON
  macro rename NAME|ID NEWNAME
  macro delete NAME|ID     delete the macro and unbind it in this profile
  macro bind KEY NAME|ID [--mode once|multiple|continuous|hold]
                           [--repeat N] [--upload]
                           assign a macro to a physical key; clears a
                           remap/DKS binding on that key
  macro unbind KEY         clear a key's macro binding
  macro bindings           list this profile's macro bindings
  macro dump NAME|ID       print the compiled 0x19 slot + five frames
  macro upload [--banks-after]
                           push keymap + macro bank + DKS store
  profile list             profiles 0-2 and their remaps
  profile use <0-2>        set the current profile (default for commands)
  profile current          print the current profile index
  profile import <file>    merge a profile XML's <keyEvent> remaps
  profile export <file>    write a profile's remaps as <keyEvent> XML
  session                  full demo: every verified step, printed

  --profile <0-2> applies to the keymap, dks, macro and profile commands only
  (0-based: CLI 0/1/2 = the app's profiles 1/2/3; default = current
  profile, "profile use" to change). Profiles are an XML concept —
  the board has no profile register and holds whatever keymap was
  last uploaded (notes/12).
`;

function out(obj) {
  console.log(obj);
}

function fail(msg) {
  console.error(`m68ctl: ${msg}`);
  process.exit(1);
}

// --- keymap/profile helpers ---

const ALIASES = {
  prtsc: "PrintScreen", printscreen: "PrintScreen",
  pgup: "PageUp", pageup: "PageUp", pgdn: "PageDown", pagedown: "PageDown",
  ins: "Insert", del: "Delete", bsp: "Backspace", esc: "Esc",
  lshift: "LeftShift", rshift: "RightShift", lctrl: "LeftCtrl",
  lalt: "LeftAlt", ralt: "RightAlt", lwin: "LeftGui", rwin: "RightGui",
  rctrl: "RightCtrl", numlock: "NumLock",
  num1: "Numpad1", num2: "Numpad2", num3: "Numpad3", num4: "Numpad4",
  num5: "Numpad5", num6: "Numpad6", num7: "Numpad7", num8: "Numpad8",
  num9: "Numpad9", num0: "Numpad0", numenter: "NumpadEnter",
  numplus: "NumpadPlus", numminus: "NumpadMinus", nummul: "NumpadMultiply",
  numdiv: "NumpadDivide", numdot: "NumpadPeriod", numdel: "NumpadPeriod",
  menu: "Menu", contextmenu: "Menu",
  up: "Up", down: "Down", left: "Left", right: "Right", space: "Space",
};
// media targets (operateType 3) — "media:N" where N = the app's
// media id 0-15; the wire byte comes from keymap.MEDIA_WIRE (notes/14)
const MEDIA_ALIASES = {
  "vol+": 0, volup: 0, "vol-": 1, voldown: 1, vol: 0, mute: 2,
  "play/pause": 3, playpause: 3, play: 3, pause: 3,
  next: 4, nexttrack: 4, prev: 5, previous: 5, prevtrack: 5, stop: 6,
  player: 8, media: 8, calc: 9, calculator: 9, computer: 10, mycomputer: 10,
  browser: 11, web: 11, email: 12, mail: 12, "brt+": 13, "brt-": 14,
  brightnessup: 13, brightnessdown: 14, search: 15,
};
// mouse targets (operateType 4) — "mouse:N". Names chosen to not
// collide with the arrow-key aliases (Left/Right remain keys).
const MOUSE_ALIASES = {
  leftclick: 0, middleclick: 1, centerclick: 1, rightclick: 2,
  scrollup: 3, scrolldown: 4, wheelup: 3, wheeldown: 4,
  forward: 5, backward: 6, sniper: 7,
};

/** Name/alias → HID keycode (targets); also accepts 0x-hex or decimal.
 *  Media/mouse names → "media:N" / "mouse:N" strings. */
function parseTarget(s) {
  const mname = MEDIA_ALIASES[s.toLowerCase()];
  if (mname !== undefined) return `media:${mname}`;
  const moname = MOUSE_ALIASES[s.toLowerCase()];
  if (moname !== undefined) return `mouse:${moname}`;
  const name = ALIASES[s.toLowerCase()] ?? s;
  const kc = keymap.keycodeFromName(name);
  if (kc !== undefined) return kc;
  const hex = s.match(/^0x([0-9a-f]+)$/i);
  if (hex) return parseInt(hex[1], 16);
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  return undefined;
}

/** Polling-rate spec → the app's wire code (1=1K, 2=2K, 4=4K, 8=8K).
 *  Accepts 1k/2k/4k/8k (optionally suffixed "hz") and 1000/2000/4000/8000. */
const RATE_CODES = Object.freeze({
  "1k": 1, "2k": 2, "4k": 4, "8k": 8,
  1000: 1, 2000: 2, 4000: 4, 8000: 8,
});
function parseRateCode(s) {
  if (s === undefined) return undefined;
  return RATE_CODES[String(s).toLowerCase().replace(/hz$/, "")];
}

/** Physical-key name/alias → matrix slot. */
function slotFromName(s) {
  const name = ALIASES[s.toLowerCase()] ?? s;
  const lc = name.toLowerCase();
  for (const [slot, kc] of keymap.PHYSICAL_KEYS) {
    if ((keymap.KEY_NAME[kc] ?? "").toLowerCase() === lc) return slot;
  }
  return undefined;
}

// --- DKS helpers (notes/19) ---

/** DKS action token → usage. parseTarget returns a number for keys and
 *  "media:N"/"mouse:N" strings for non-keyboard targets (rejected by
 *  dks.parseAction). */
function parseDksAction(spec) {
  return dks.parseAction(spec, parseTarget);
}

/** One-line description of a stored Senior Key binding (any mode). */
function dksSummary(binding) {
  if (typeof binding?.raw === "string") return `RAW ${binding.raw}`;
  const mode = binding?.mode ?? 1;
  if (mode === 2) {
    return `MT hold=${dks.actionLabel(binding.hold ?? null)} ` +
      `click=${dks.actionLabel(binding.click ?? null)} ` +
      `time=${binding.valueTimeMs ?? 150}ms`;
  }
  if (mode === 3) {
    return `TGL action=${dks.actionLabel(binding.action ?? null)}`;
  }
  const actions = (binding.actions ?? []).map((a) => dks.actionLabel(a));
  while (actions.length < 4) actions.push("-");
  const strokes = binding.strokes ?? dks.DKS_DEFAULT_STROKES;
  const holds = (binding.repeat ?? [false, false, false, false])
    .map((v, i) => (v ? "ABCD"[i] : null))
    .filter(Boolean);
  return `DKS strokes ${strokes.join("/")}  A=${actions[0]} B=${actions[1]} C=${actions[2]} D=${actions[3]}` +
    (holds.length ? `  holds=${holds.join(",")}` : "");
}

/** Compact behavior summary for CLI output. */
function behaviorSummary(report) {
  return {
    mode: report.mode,
    summary: report.summary ?? "(no simulation)",
    sequence: report.osSequence ?? undefined,
    typed: report.typedSequence ?? undefined,
    holds: report.holds?.map((h) => `${h.slot} ${h.fromPole}→${h.toPole} ${h.autorepeat}`),
    branches: report.branches?.map((b) => `${b.when}: ${b.action} ${b.kind} (repeat ${b.autorepeat})`),
    warnings: report.warnings?.map((w) => w.message) ?? [],
  };
}

// --- macro helpers (notes/15) ---
function macroResolve(p, ref) {
  const needle = String(ref ?? "");
  const byId = (p.macros ?? []).filter((m) => String(m.id) === needle);
  if (byId.length === 1) return byId[0];
  const byName = (p.macros ?? []).filter(
    (m) => String(m.name ?? "").toLowerCase() === needle.toLowerCase()
  );
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) fail(`macro "${ref}" is ambiguous — use its id`);
  fail(`macro "${ref}" not found in this profile (use \`macro list\`)`);
}

function macroUniqueId(p) {
  let id;
  do { id = randomUUID(); } while ((p.macros ?? []).some((m) => String(m.id) === id));
  return id;
}

function macroCheckName(p, name, exceptId = null) {
  const n = String(name ?? "").trim();
  if (!n) fail("macro name can't be empty");
  if ((p.macros ?? []).some(
    (m) => String(m.id) !== String(exceptId) && String(m.name ?? "").toLowerCase() === n.toLowerCase()
  )) {
    fail(`a macro named "${n}" already exists in this profile`);
  }
  return n;
}

const MACRO_BOOL_FLAGS = new Set(["--upload", "--banks-after", "--json", "--all"]);

/** Parse macro flags; `--step`/`--steps` may repeat. */
function macroParseFlags(rest) {
  const flags = {};
  const steps = [];
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--step" || a === "--steps") {
      const v = rest[++i];
      if (v === undefined) fail(`${a} needs a value`);
      steps.push(v);
      continue;
    }
    if (MACRO_BOOL_FLAGS.has(a)) {
      flags[a] = true;
      continue;
    }
    if (a.startsWith("--")) {
      const v = rest[++i];
      if (v === undefined) fail(`${a} needs a value`);
      flags[a] = v;
      continue;
    }
    positional.push(a);
  }
  return { flags, steps, positional };
}

function macroStepsFromSpec(spec) {
  const resolve = (name) => {
    const t = parseTarget(name);
    return typeof t === "number" ? t : undefined;
  };
  try {
    return macroLib.parseMacroSteps(spec, resolve);
  } catch (e) {
    fail(e.message);
  }
}

function macroValidateOrFail(events) {
  const warnings = macroLib.macroEventWarnings(events);
  if (warnings.length) fail(`macro events: ${warnings.join("; ")}`);
}

function macroNormalizeEvents(events) {
  if (!Array.isArray(events)) fail("macro events must be an array");
  if (!events.length) return [];
  let out;
  try {
    out = events.map((e) => macroLib.normalizeMacroEvent(e));
  } catch (e) {
    fail(e.message);
  }
  if (out[0].waitMs !== 0) out[0] = { ...out[0], waitMs: 0 };
  macroValidateOrFail(out);
  return out;
}

function macroReadJsonFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    fail(`cannot read ${file}: ${e.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    fail(`${file} is not valid JSON: ${e.message}`);
  }
}

function macroRawOrFail(raw, name) {
  const hex = String(raw ?? "").replace(/\s+/g, "").toLowerCase();
  if (!/^[0-9a-f]+$/.test(hex) || hex.length !== macroLib.MACRO_SLOT_BYTES * 2) {
    fail(`macro "${name}" raw slot must be ${macroLib.MACRO_SLOT_BYTES} bytes (${macroLib.MACRO_SLOT_BYTES * 2} hex chars)`);
  }
  return hex;
}

/** Import a macro object into a profile; same-name macros are replaced. */
function macroApplyImported(p, raw, { nameOverride = null } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("bad macro entry in JSON");
  const name = String(nameOverride ?? raw.name ?? "Macro").trim() || "Macro";
  const existing = (p.macros ?? []).find(
    (m) => String(m.name ?? "").toLowerCase() === name.toLowerCase()
  );
  const entry = existing ?? { id: raw.id && !p.macros.some((m) => String(m.id) === String(raw.id)) ? String(raw.id) : macroUniqueId(p), name };
  if (raw.raw !== undefined) {
    entry.raw = macroRawOrFail(raw.raw, name);
    delete entry.events;
  } else {
    entry.events = macroNormalizeEvents(raw.events ?? []);
    delete entry.raw;
  }
  if (!existing) p.macros.push(entry);
  return entry;
}

function macroBindingsFor(p, macroId) {
  return Object.entries(p.macroBindings ?? {})
    .filter(([, b]) => String(typeof b === "string" ? b : b?.macro) === String(macroId))
    .sort((a, b) => Number(a[0]) - Number(b[0]));
}

function macroBindingLine(slot, b, p) {
  const id = typeof b === "string" ? b : b?.macro;
  const m = (p.macros ?? []).find((x) => String(x.id) === String(id));
  const mode = typeof b === "string" ? 0 : macroLib.macroModeFrom(b.mode ?? 0);
  const repeat = Number(typeof b === "string" ? 1 : b.repeat ?? 1);
  return `${keymap.SLOT_NAME[slot] ?? slot} -> ${m?.name ?? id} (${macroLib.macroBindingSummary({ mode, repeat })})`;
}

function macroSummaryObject(p, m) {
  const steps = m.raw ? 0 : (m.events ?? []).length;
  return {
    id: m.id,
    name: m.name,
    steps,
    durationMs: m.raw ? null : macroLib.macroDurationMs(m.events ?? []),
    raw: m.raw ? `${m.raw.length / 2} bytes` : undefined,
    bound: macroBindingsFor(p, m.id).map(([slot, b]) => macroBindingLine(Number(slot), b, p)),
  };
}


async function withSession(fn) {
  const t = new HidrawTransport();
  const s = new M68Session(t);
  try {
    await s.handshake();
    return await fn(s);
  } finally {
    s.close();
  }
}

/** Compile a profile (remaps + DKS) and run the full Download upload.
 *  dksOrder "after" is the probe fallback for the inline DKS order. */
async function uploadProfile(profile, store, { dksOrder = "inline" } = {}) {
  const compiled = profileLib.compileProfile(store.profiles[profile]);
  console.error(
    "m68ctl: uploading full Download sequence (~18 s) — do not interrupt; " +
    "an aborted upload can leave a DKS key dead or a macro slot stale"
  );
  await withSession(async (s) => {
    await s.uploadKeymap(compiled.map, {
      dksSlots: compiled.dks.slots,
      macroSlots: compiled.macro.slots,
      dksOrder,
    });
  });
  return {
    profile,
    uploaded: true,
    remaps: Object.keys(store.profiles[profile].keymap).length,
    dks: Object.keys(compiled.dks.entries).length,
    macroBindings: Object.keys(compiled.macro.entries).length,
    dksOrder,
    note: "full Download sequence (0x18+0x19+0x22; macro and DKS slots " +
      (dksOrder === "after" ? "after the keymaps" : "sent inline") + ")",
  };
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(USAGE);
    return;
  }

  switch (cmd) {
    case "info": {
      await withSession(async (s) => {
        out({
          ...s.info,
          buildDate: s.buildDate?.date?.toISOString() ?? s.buildDate?.raw ?? null,
          serial: (await s.serial()).hex,
        });
      });
      break;
    }

    case "sn": {
      await withSession(async (s) => out((await s.serial()).hex));
      break;
    }

    case "light": {
      const sub = args[0];
      if (sub === "modes") {
        await withSession(async (s) => {
          const list = await s.lightModeList();
          out({
            modes: list.ids.map((id) => ({
              id: id.toString(16).padStart(2, "0"),
              name: EFFECT[id] ?? "?",
            })),
          });
        });
      } else if (sub === "config") {
        await withSession(async (s) => {
          const c = await s.lightConfig();
          out({ ...c, modeName: EFFECT[c.mode] ?? "?" });
        });
      } else if (sub === "static") {
        const rgb = Buffer.from(args[1] ?? "ff0000", "hex");
        if (rgb.length !== 3) fail("light static <RRGGBB>");
        await withSession(async (s) => {
          await s.commitLightMode(0x00, 0x04, 0x03, [rgb[0], rgb[1], rgb[2]]);
          out({ mode: "00", name: "Static", rgb: rgb.toString("hex"), set: true });
        });
      } else if (["neon", "breath", "wave", "twinkle", "radar", "autoripple", "ripple", "striation", "aurora", "reactive", "cross", "fireworks", "speedrespond"].includes(sub)) {
        // Wire ids (all app-register-verified): Neon=0x03, Breath=0x01,
        // Wave=0x02, Twinkle=0x09, Radar=0x04, Auto Ripple=0x0e,
        // Ripple=0x08, Striation=0x0f, Aurora=0x07, Reactive=0x06,
        // Cross=0x0b, Fireworks=0x10, Speed Respond=0x0c. Controls:
        // brightness/speed, fg/bg, full-color. DIRECTION where the app
        // exposes it (values mapped by the .ui button order,
        // app-register-verified):
        //   wave:   left=1 right=0 up=2 down=3 inward=5 outward=4
        //   radar:  clockwise=6 counter-clockwise=7
        //   striation: clockwise=6 counter-clockwise=7
        //   aurora: inward=5 outward=4
        //   speedrespond: up=2 down=3
        // Cross/Fireworks: no direction UI (row hidden); the app
        // commits the stored default (cross=0, fireworks=4).
        // Modes without a direction UI commit the app's stored default
        // (FUN_004a2cb0): neon/breath/twinkle/wave=0, radar=6,
        // autoripple=4, ripple=4, cross=0, fireworks=4.
        const MODES = { neon: 0x03, breath: 0x01, wave: 0x02, twinkle: 0x09, radar: 0x04, autoripple: 0x0e, ripple: 0x08, striation: 0x0f, aurora: 0x07, reactive: 0x06, cross: 0x0b, fireworks: 0x10, speedrespond: 0x0c };
        const DIRECTION_MAP = {
          wave: { left: 1, right: 0, up: 2, down: 3, inward: 5, outward: 4 },
          radar: { clockwise: 6, "counter-clockwise": 7 },
          striation: { clockwise: 6, "counter-clockwise": 7 },
          aurora: { inward: 5, outward: 4 },
          speedrespond: { up: 2, down: 3 },
        };
        const DIRECTION_DEFAULT = { neon: 0, breath: 0, twinkle: 0, wave: 0, radar: 6, autoripple: 4, ripple: 4, fireworks: 4 };
        const modeId = MODES[sub];
        const name = sub[0].toUpperCase() + sub.slice(1);
        const opts = { brightness: 4, speed: 3, fg: "ff0000", bg: "000000", fullColor: false, direction: 0 };
        for (let i = 1; i < args.length; i += 2) {
          const key = args[i];
          if (key === "--full-color") {
            opts.fullColor = true;
            i -= 1; // flag takes no value
            continue;
          }
          const val = args[i + 1];
          if (val === undefined) fail(`light ${sub}: ${key} needs a value`);
          if (key === "--brightness") opts.brightness = parseInt(val, 10);
          else if (key === "--speed") opts.speed = parseInt(val, 10);
          else if (key === "--fg") opts.fg = val;
          else if (key === "--bg") opts.bg = val;
          else if (key === "--direction" && DIRECTION_MAP[sub]) {
            const d = DIRECTION_MAP[sub][val.toLowerCase()];
            if (d === undefined) {
              fail(`light ${sub}: --direction must be ${Object.keys(DIRECTION_MAP[sub]).join("|")}`);
            }
            opts.direction = d;
          }
          else fail(`light ${sub}: unknown option ${key}`);
        }
        const range = (n, key, max) => {
          if (!Number.isInteger(n) || n < 0 || n > max) fail(`light ${sub}: ${key} must be 0-${max}`);
          return n;
        };
        const hex3 = (s, key) => {
          const b = Buffer.from(s, "hex");
          if (b.length !== 3) fail(`light ${sub}: ${key} must be RRGGBB`);
          return [b[0], b[1], b[2]];
        };
        const fg = hex3(opts.fg, "--fg");
        const bg = hex3(opts.bg, "--bg");
        await withSession(async (s) => {
          await s.commitLightEffect({
            mode: modeId,
            brightness: range(opts.brightness, "--brightness", 4),
            speed: range(opts.speed, "--speed", 4),
            fg, bg,
            direction: DIRECTION_MAP[sub] ? opts.direction : DIRECTION_DEFAULT[sub],
            fullColor: opts.fullColor,
          });
          out({
            mode: modeId.toString(16).padStart(2, "0"),
            name,
            brightness: opts.brightness,
            speed: opts.speed,
            fg: opts.fg,
            bg: opts.bg,
            direction: DIRECTION_MAP[sub] ? opts.direction : undefined,
            fullColor: opts.fullColor,
            set: true,
          });
        });
      } else if (sub === "custom") {
        // Custom = mode 0x0a on the wire (app-register-verified:
        // `0a 02 02 00 00 ff 00 00 00 00 00 01`). The app's UI only
        // exposes brightness + fg; speed/bg/full-color keep the
        // profile's stored values (observed: speed=2, fullColor=1 —
        // the app's defaults for a new Custom record, FUN_004a2cb0).
        // The active pattern (alphabet / WASD+Arrows / custom3/4/5) is
        // NOT selected by this commit — it lives in the device's
        // stored custom layer, uploaded by the app as profile XML via
        // the 0x18 onboard-data path (not yet implemented here).
        const opts = { brightness: 2, fg: "ff0000" };
        for (let i = 1; i < args.length; i += 2) {
          const key = args[i];
          const val = args[i + 1];
          if (val === undefined) fail(`light custom: ${key} needs a value`);
          if (key === "--brightness") opts.brightness = parseInt(val, 10);
          else if (key === "--fg") opts.fg = val;
          else fail(`light custom: unknown option ${key}`);
        }
        if (!Number.isInteger(opts.brightness) || opts.brightness < 0 || opts.brightness > 4) {
          fail("light custom: --brightness must be 0-4");
        }
        const b = Buffer.from(opts.fg, "hex");
        if (b.length !== 3) fail("light custom: --fg must be RRGGBB");
        await withSession(async (s) => {
          await s.commitLightEffect({
            mode: 0x0a,
            brightness: opts.brightness,
            speed: 2,
            fg: [b[0], b[1], b[2]],
            bg: [0, 0, 0],
            direction: 0,
            fullColor: true,
          });
          out({
            mode: "0a",
            name: "Custom",
            brightness: opts.brightness,
            fg: opts.fg,
            note: "pattern = whatever the device has stored (alphabet/WASD/custom3-5 selection needs the XML upload)",
            set: true,
          });
        });
      } else if (sub === "custom-stream") {
        // Stream a custom-light pattern from a profile XML via wire 0x0f
        // (the app's live-preview path — usb6.log-verified). The custom
        // layer lives in device RAM: shows while this process streams,
        // lost on power cycle (same as the app).
        //   light custom-stream --xml <file> [--index 0-4] [--color RRGGBB]
        //                     [--brightness 0-4]
        const opts = { index: 0, color: null, brightness: 4 };
        for (let i = 1; i < args.length; i += 2) {
          const key = args[i];
          const val = args[i + 1];
          if (val === undefined) fail(`light custom-stream: ${key} needs a value`);
          if (key === "--xml") opts.xml = val;
          else if (key === "--index") opts.index = parseInt(val, 10);
          else if (key === "--color") opts.color = val;
          else if (key === "--brightness") opts.brightness = parseInt(val, 10);
          else fail(`light custom-stream: unknown option ${key}`);
        }
        if (!opts.xml) fail("light custom-stream --xml <profile.xml>");
        const fs = await import("node:fs");
        const { decode } = await import("@m68/protocol");
        const xmlText = fs.readFileSync(opts.xml, "utf8");
        const items = decode.parseCustomLed(xmlText, opts.index);
        if (!items || items.length === 0) fail(`no customLed index ${opts.index} in ${opts.xml}`);
        let colorOverride = null;
        if (opts.color) {
          const cb = Buffer.from(opts.color, "hex");
          if (cb.length !== 3) fail("light custom-stream: --color must be RRGGBB");
          colorOverride = [cb[0], cb[1], cb[2]];
        }
        const grid = Buffer.alloc(396); // 132 slots × RGB, slot = row*22+col
        for (const it of items) {
          const rgb = colorOverride ?? it.rgb;
          const s = (it.row * 22 + it.col) * 3;
          grid[s] = rgb[0]; grid[s + 1] = rgb[1]; grid[s + 2] = rgb[2];
        }
        await withSession(async (s) => {
          await s.commitLightEffect({
            mode: 0x0a,
            brightness: opts.brightness,
            speed: 2,
            fg: colorOverride ?? [255, 255, 255],
            bg: [0, 0, 0],
            direction: 0,
            fullColor: true,
          });
          out({ streaming: true, items: items.length, color: colorOverride, note: "RAM-only; Ctrl-C to stop" });
          await s.streamGrid(grid, { preamble: true });
          for (;;) {
            await new Promise((r) => setTimeout(r, 1200));
            await s.streamGrid(grid);
          }
        });
      } else if (sub === "mode") {
        const name = (args[1] ?? "").toLowerCase();
        const named = Object.entries(EFFECT).find(([, n]) => n.toLowerCase() === name);
        const id = named ? Number(named[0]) : parseInt(args[1], 16);
        if (Number.isNaN(id)) fail("light mode <id|name>");
        await withSession(async (s) => {
          await s.commitLightMode(id, 0x04, 0x03);
          out({ mode: id.toString(16), name: EFFECT[id] ?? "?", set: true });
        });
      } else if (sub === "off") {
        // no dedicated off mode — dark = Static with brightness 0
        await withSession(async (s) => {
          await s.commitLightMode(0x00, 0x00, 0x03);
          out({ mode: "00", brightness: 0, off: true });
        });
      } else {
        fail("light: unknown subcommand (modes|config|static|neon|breath|wave|twinkle|radar|autoripple|ripple|striation|aurora|reactive|cross|fireworks|speedrespond|custom|custom-stream|mode|off)");
      }
      break;
    }

    case "side": {
      const sub = args[0];
      if (sub === "modes") {
        await withSession(async (s) => out(await s.sideModeList()));
      } else if (sub === "config") {
        await withSession(async (s) => out(await s.sideConfig()));
      } else {
        fail("side: unknown subcommand (modes|config)");
      }
      break;
    }

    case "sleep": {
      await withSession(async (s) => out(await s.sleepTime()));
      break;
    }

    case "sensitivity": {
      // Sub 4 is sensitivity; sub 9 is the polling rate (use `rate`),
      // sub 10 is anti-shake. Keep the raw sub escape hatch.
      const sub = args.length ? Number(args[0]) : HE_PARAM_SUB.SENSITIVITY;
      if (!Number.isInteger(sub)) fail(`invalid HE sub-param "${args[0]}"`);
      await withSession(async (s) => out({ sub, ...(await s.heParam(sub)) }));
      break;
    }

    case "rate": {
      const sub = args[0] ?? "get";
      if (sub === "get") {
        await withSession(async (s) => out(await s.rate()));
      } else if (sub === "set") {
        const spec = args[1];
        const code = parseRateCode(spec);
        if (code === undefined) {
          const hz = String(spec ?? "").toLowerCase().replace(/hz$/, "");
          if (["125", "250", "500"].includes(hz)) {
            fail(`the vendor app exposes only 1K/2K/4K/8K; ${hz} Hz is untested (notes/16)`);
          }
          fail("usage: m68ctl rate set <1k|2k|4k|8k>");
        }
        await withSession(async (s) => out(await s.setRate(code)));
      } else {
        fail(`unknown rate subcommand "${sub}" (use: rate [get] | rate set <1k|2k|4k|8k>)`);
      }
      break;
    }

    case "layout": {
      await withSession(async (s) => out(await s.customLayoutSupport()));
      break;
    }

    case "keymap": {
      const store = loadStore();
      const sub = args[0];
      const { profile, args: rest } = takeProfile(args.slice(1), store);
      if (sub === "show") {
        const compiled = profileLib.compileProfile(store.profiles[profile]);
        const { map } = compiled;
        const p = store.profiles[profile];
        const stock = keymap.stockKeymap();
        const remaps = [];
        for (let r = 0; r < keymap.MATRIX_ROWS; r++) {
          const cells = [];
          for (let c = 0; c < keymap.MATRIX_COLS; c++) {
            const slot = r * keymap.MATRIX_COLS + c;
            if (slot === keymap.FN_SLOT) { cells.push("Fn"); continue; }
            const marker = map[slot * 4];
            const kc = map[slot * 4 + 1];
            if (!marker && !kc) { cells.push("·"); continue; }
            if (marker === dks.DKS_STORE_ENTRY) { cells.push(`DKS${kc}`); continue; }
            if (marker === macroLib.MACRO_ENTRY) {
              const idx = map[slot * 4 + 2];
              const id = compiled.macro.macroIds[idx];
              const m = (p.macros ?? []).find((x) => String(x.id) === String(id));
              const name = m?.name ?? id ?? `#${idx}`;
              cells.push(`Macro#${idx}`);
              remaps.push(`${keymap.SLOT_NAME[slot]} -> macro "${name}"`);
              continue;
            }
            const name = keymap.entryLabel(marker, kc);
            if (marker !== stock[slot * 4] || kc !== stock[slot * 4 + 1]) {
              cells.push(`${name}←${keymap.SLOT_NAME[slot]}`);
              remaps.push(`${keymap.SLOT_NAME[slot]} -> ${name}`);
            } else {
              cells.push(name);
            }
          }
          console.log(cells.join(" "));
        }
        const dksList = Object.entries(compiled.dks.entries).map(([slotStr, idx]) => {
          const slot = Number(slotStr);
          return `${keymap.SLOT_NAME[slot]} -> DKS#${idx} ${dksSummary(store.profiles[profile].dks[slot])}`;
        });
        const macroList = Object.entries(compiled.macro.entries).map(([slotStr, idx]) => {
          const slot = Number(slotStr);
          const id = compiled.macro.macroIds[idx];
          const m = (p.macros ?? []).find((x) => String(x.id) === String(id));
          return `${keymap.SLOT_NAME[slot]} -> macro#${idx} "${m?.name ?? id}" ` +
            macroLib.macroBindingSummary(p.macroBindings[slot]);
        });
        out({
          profile,
          remaps: remaps.length ? remaps : "(stock)",
          dks: dksList.length ? dksList : "(none)",
          macros: macroList.length ? macroList : "(none)",
        });
      } else if (sub === "set") {
        const uploadFlag = rest.includes("--upload");
        const banksAfter = rest.includes("--banks-after");
        const pairs = rest.filter((p) => p !== "--upload" && p !== "--banks-after");
        if (!pairs.length) fail("keymap set KEY=TARGET ... (e.g. keymap set PageUp=PrintScreen)");
        const overrides = {};
        for (const pair of pairs) {
          const [k, t] = pair.split("=");
          if (!k || !t) fail(`keymap set: bad pair "${pair}" (want KEY=TARGET)`);
          const slot = slotFromName(k);
          if (slot === undefined) fail(`keymap set: unknown key "${k}" (physical keys only)`);
          const target = parseTarget(t);
          if (target === undefined) fail(`keymap set: unknown target "${t}"`);
          if (typeof target === "string") {
            const [kind, val] = target.split(":");
            const id = Number(val);
            if (kind === "media" && !(id in keymap.MEDIA_WIRE)) fail(`keymap set: bad media id in "${t}"`);
            if (kind === "mouse" && !(id in keymap.MOUSE_NAMES)) fail(`keymap set: bad mouse id in "${t}"`);
          } else if (target < 0 || target > 0xff) {
            fail(`keymap set: bad target keycode in "${t}"`);
          }
          overrides[slot] = target;
        }
        const changed = [];
        for (const [slot, target] of Object.entries(overrides)) {
          const old = store.profiles[profile].keymap[slot];
          const hadDks = Object.prototype.hasOwnProperty.call(store.profiles[profile].dks, slot);
          const hadMacro = Object.prototype.hasOwnProperty.call(store.profiles[profile].macroBindings, slot);
          if (hadDks) delete store.profiles[profile].dks[slot];
          if (hadMacro) delete store.profiles[profile].macroBindings[slot];
          store.profiles[profile].keymap[slot] = target;
          changed.push(
            `${keymap.SLOT_NAME[slot]} -> ${keymap.targetLabel(target)}` +
            (old !== undefined ? ` (was ${keymap.targetLabel(old)})` : "") +
            (hadDks ? " (removed DKS binding)" : "") +
            (hadMacro ? " (removed macro binding)" : "")
          );
        }
        saveStore(store);
        if (uploadFlag) {
          out({ ...(await uploadProfile(profile, store, { dksOrder: banksAfter ? "after" : "inline" })), changed });
        } else {
          out({ profile, stored: true, changed, note: "use `keymap upload` to push to the board" });
        }
      } else if (sub === "reset") {
        const n = Object.keys(store.profiles[profile].keymap).length;
        const d = Object.keys(store.profiles[profile].dks).length;
        const m = Object.keys(store.profiles[profile].macroBindings).length;
        store.profiles[profile].keymap = {};
        store.profiles[profile].dks = {};
        store.profiles[profile].macroBindings = {};
        saveStore(store);
        out({ profile, reset: true, cleared: n, dksCleared: d, macrosCleared: m });
      } else if (sub === "upload") {
        const minimal = rest.includes("--minimal"); // probe P1: seg[0] only
        const banksAfter = rest.includes("--banks-after");
        if (minimal) {
          if (Object.keys(store.profiles[profile].dks).length) {
            fail("keymap upload --minimal is a keymap-only probe; use the full upload for DKS bindings");
          }
          if (Object.keys(store.profiles[profile].macroBindings).length) {
            fail("keymap upload --minimal is a keymap-only probe; use the full upload for macro bindings");
          }
          await withSession(async (s) => {
            const map = keymap.applyRemaps(keymap.stockKeymap(), store.profiles[profile].keymap);
            await s.uploadKeymapMinimal(map);
          });
          const n = Object.keys(store.profiles[profile].keymap).length;
          out({ profile, uploaded: true, remaps: n, note: "PROBE: 0x18 seg[0] only" });
        } else {
          out(await uploadProfile(profile, store, { dksOrder: banksAfter ? "after" : "inline" }));
        }
      } else {
        fail("keymap: unknown subcommand (show|set|reset|upload)");
      }
      break;
    }

    case "dks": {
      const store = loadStore();
      const sub = args[0];
      const { profile, args: rest } = takeProfile(args.slice(1), store);
      const p = store.profiles[profile];
      if (sub === "set") {
        const keyName = rest.shift();
        if (!keyName) {
          fail("dks set KEY [--mode dks|mt|tgl] ... (see help)");
        }
        const slot = slotFromName(keyName);
        if (slot === undefined) fail(`dks set: "${keyName}" is not a physical key`);
        const existing = p.dks[slot];

        // Parse flags first: flags are mode-specific and must not mix.
        const flags = {};
        let upload = false;
        let banksAfter = false;
        let mode = 1; // `dks set` defaults to DKS; pass --mode for MT/TGL
        for (let i = 0; i < rest.length; i++) {
          const flag = rest[i];
          if (flag === "--upload") { upload = true; continue; }
          if (flag === "--banks-after") { banksAfter = true; continue; }
          if (flag === "--mode") {
            const val = rest[++i];
            if (val === "dks" || val === "1") mode = 1;
            else if (val === "mt" || val === "2") mode = 2;
            else if (val === "tgl" || val === "3") mode = 3;
            else fail("dks set: --mode must be dks, mt or tgl");
            continue;
          }
          const val = rest[++i];
          if (val === undefined) fail(`dks set: ${flag} needs a value`);
          flags[flag] = val;
        }
        const DKS_FLAGS = new Set(["--a", "--b", "--c", "--d", "--v1", "--v2", "--v3", "--v4", "--repeat"]);
        const MT_FLAGS = new Set(["--hold", "--click", "--time"]);
        const TGL_FLAGS = new Set(["--action"]);
        const allowed = mode === 1 ? DKS_FLAGS : mode === 2 ? MT_FLAGS : TGL_FLAGS;
        for (const flag of Object.keys(flags)) {
          if (!allowed.has(flag)) {
            fail(`dks set: ${flag} is not valid for --mode ${mode === 1 ? "dks" : mode === 2 ? "mt" : "tgl"}`);
          }
        }

        let binding;
        if (mode === 1) {
          const base = existing?.mode === 1 ? existing : {};
          const actions = [0, 1, 2, 3].map((i) => base.actions?.[i] ?? null);
          const strokes = [0, 1, 2, 3].map(
            (i) => base.strokes?.[i] ?? dks.DKS_DEFAULT_STROKES[i]
          );
          const repeat = [0, 1, 2, 3].map((i) => !!base.repeat?.[i]);
          const actionFlag = { "--a": 0, "--b": 1, "--c": 2, "--d": 3 };
          const strokeFlag = { "--v1": 0, "--v2": 1, "--v3": 2, "--v4": 3 };
          for (const [flag, val] of Object.entries(flags)) {
            if (flag in actionFlag) {
              actions[actionFlag[flag]] = parseDksAction(val);
            } else if (flag in strokeFlag) {
              const n = Number(val);
              if (!Number.isInteger(n) || n < 0 || n > 255) {
                fail(`dks set: ${flag} must be 0-255 (0.1 mm units)`);
              }
              strokes[strokeFlag[flag]] = n;
            } else if (flag === "--repeat") {
              const spec = String(val).trim().toLowerCase();
              if (spec === "-" || spec === "none") {
                repeat.fill(false);
              } else {
                const next = [false, false, false, false];
                for (const token of spec.split(",").map((t) => t.trim()).filter(Boolean)) {
                  const idx = "abcd".indexOf(token) !== -1
                    ? "abcd".indexOf(token)
                    : /^[1-4]$/.test(token) ? Number(token) - 1 : -1;
                  if (idx === -1) fail(`dks set: --repeat "${token}" is not a stage (a-d or 1-4)`);
                  next[idx] = true;
                }
                repeat.splice(0, 4, ...next);
              }
            }
          }
          if (!actions.some((a) => a !== null)) {
            fail("dks set: at least one of --a/--b/--c/--d must be non-empty");
          }
          if (strokes[0] > strokes[1]) {
            fail("dks set: --v1 (press top) must be <= --v2 (press bottom)");
          }
          if (strokes[3] > strokes[2]) {
            fail("dks set: --v4 (release top) must be <= --v3 (release bottom)");
          }
          binding = { mode: 1, actions, strokes, repeat };
        } else if (mode === 2) {
          const base = existing?.mode === 2 ? existing : {};
          const hold = "--hold" in flags ? parseDksAction(flags["--hold"]) : base.hold ?? null;
          const click = "--click" in flags ? parseDksAction(flags["--click"]) : base.click ?? null;
          const valueTimeMs = "--time" in flags ? Number(flags["--time"]) : base.valueTimeMs ?? 150;
          if (!Number.isInteger(valueTimeMs) || valueTimeMs < 0 || valueTimeMs > 2550) {
            fail("dks set --mode mt: --time must be 0-2550 ms");
          }
          if (!hold && !click) {
            fail("dks set --mode mt: at least one of --hold/--click must be non-empty");
          }
          binding = { mode: 2, hold, click, valueTimeMs };
        } else {
          const base = existing?.mode === 3 ? existing : {};
          const action = "--action" in flags ? parseDksAction(flags["--action"]) : base.action ?? null;
          if (!action) fail("dks set --mode tgl: --action must be non-empty");
          binding = { mode: 3, action };
        }

        const hadRemap = Object.prototype.hasOwnProperty.call(p.keymap, slot);
        const hadMacro = Object.prototype.hasOwnProperty.call(p.macroBindings ?? {}, slot);
        const nextKeymap = { ...p.keymap };
        delete nextKeymap[slot];
        const nextMacroBindings = { ...(p.macroBindings ?? {}) };
        delete nextMacroBindings[slot];
        const nextDks = { ...p.dks, [slot]: binding };
        const compiled = dks.compileDks(nextDks); // validates slot, mode + cap
        const report = dks.explainSeniorIntent(binding);
        p.keymap = nextKeymap;
        p.macroBindings = nextMacroBindings;
        p.dks = nextDks;
        saveStore(store);
        const summary = {
          profile,
          key: keyName,
          slot,
          mode: mode === 1 ? "dks" : mode === 2 ? "mt" : "tgl",
          dksIndex: compiled.entries[slot],
          binding: dksSummary(binding),
          behavior: behaviorSummary(report),
          replacedRemap: hadRemap,
          replacedMacro: hadMacro,
          note: "stored; use `dks upload` (or --upload) to apply",
        };
        if (upload) {
          out({
            ...summary,
            ...(await uploadProfile(profile, store, { dksOrder: banksAfter ? "after" : "inline" })),
            note: "uploaded: full Download sequence (0x18+0x19+0x22; Senior Key slots " +
              (banksAfter ? "after the keymaps" : "sent inline") + ")",
          });
        } else {
          out(summary);
        }
      } else if (sub === "explain") {
        // Offline behavior report for a stored binding or a raw payload.
        let report;
        let keyName = null;
        const payloadIdx = rest.indexOf("--payload");
        if (payloadIdx !== -1) {
          const hex = (rest[payloadIdx + 1] ?? "").toLowerCase();
          if (!/^[0-9a-f]+$/.test(hex) || hex.length !== 100) {
            fail("dks explain --payload needs 100 hex chars (50 bytes)");
          }
          report = dks.explainSeniorPayload(Buffer.from(hex, "hex"));
          report.payload = Buffer.from(hex, "hex");
        } else {
          keyName = rest[0];
          if (!keyName) fail("dks explain KEY | dks explain --payload <100-hex>");
          const slot = slotFromName(keyName);
          if (slot === undefined) fail(`dks explain: "${keyName}" is not a physical key`);
          const binding = p.dks[slot];
          if (!binding) fail(`dks explain: ${keyName} has no Senior Key binding`);
          if (typeof binding.raw === "string") {
            report = dks.explainSeniorPayload(Buffer.from(binding.raw, "hex"));
            report.payload = Buffer.from(binding.raw, "hex");
          } else {
            report = dks.explainSeniorIntent(binding);
          }
        }
        out({
          profile,
          key: keyName ?? undefined,
          ...behaviorSummary(report),
          osSequence: report.osSequence,
          holds: report.holds,
          branches: report.branches,
          caveats: report.caveats,
          payload: report.payload?.toString("hex"),
        });
      } else if (sub === "raw") {
        // Firmware probe: store a literal 50-byte 0x22 payload for a key.
        const keyName = rest[0];
        const hex = (rest[1] ?? "").toLowerCase();
        if (!keyName || !hex) {
          fail("dks raw KEY <100-hex-chars> [--upload] [--banks-after]");
        }
        if (!/^[0-9a-f]+$/.test(hex) || hex.length !== 100) {
          fail("dks raw: payload must be 100 hex chars (50 bytes)");
        }
        const slot = slotFromName(keyName);
        if (slot === undefined) fail(`dks raw: "${keyName}" is not a physical key`);
        const hadRemap = Object.prototype.hasOwnProperty.call(p.keymap, slot);
        const hadMacro = Object.prototype.hasOwnProperty.call(p.macroBindings ?? {}, slot);
        const nextKeymap = { ...p.keymap };
        delete nextKeymap[slot];
        const nextMacroBindings = { ...(p.macroBindings ?? {}) };
        delete nextMacroBindings[slot];
        const nextDks = { ...p.dks, [slot]: { raw: hex } };
        const compiled = dks.compileDks(nextDks);
        p.keymap = nextKeymap;
        p.macroBindings = nextMacroBindings;
        p.dks = nextDks;
        saveStore(store);
        const upload = rest.includes("--upload");
        const banksAfter = rest.includes("--banks-after");
        const summary = {
          profile,
          key: keyName,
          slot,
          dksIndex: compiled.entries[slot],
          raw: true,
          bytes: 50,
          replacedRemap: hadRemap,
          replacedMacro: hadMacro,
          note: "stored raw payload; use `dks upload` (or --upload) to apply",
        };
        if (upload) {
          out({
            ...summary,
            ...(await uploadProfile(profile, store, { dksOrder: banksAfter ? "after" : "inline" })),
            note: "uploaded raw payload: full Download sequence",
          });
        } else {
          out(summary);
        }
      } else if (sub === "list") {
        const bindings = p.dks;
        const slots = Object.keys(bindings).map(Number).sort((a, b) => a - b);
        if (!slots.length) {
          out({ profile, dks: "(none)", max: dks.DKS_SLOTS });
          break;
        }
        const { entries } = dks.compileDks(bindings);
        for (const slot of slots) {
          console.log(`  Senior#${entries[slot]}  ${keymap.SLOT_NAME[slot]}  ${dksSummary(bindings[slot])}`);
        }
        out({ profile, dks: slots.length, max: dks.DKS_SLOTS, note: "store indices are assigned in slot order" });
      } else if (sub === "remove") {
        const keyName = rest[0];
        if (!keyName) fail("dks remove KEY");
        const slot = slotFromName(keyName);
        if (slot === undefined) fail(`dks remove: "${keyName}" is not a physical key`);
        if (!Object.prototype.hasOwnProperty.call(p.dks, slot)) {
          fail(`dks remove: ${keyName} has no DKS binding`);
        }
        delete p.dks[slot];
        saveStore(store);
        out({
          profile,
          key: keyName,
          slot,
          removed: true,
          remaining: Object.keys(p.dks).length,
          note: "use `dks upload` to apply",
        });
      } else if (sub === "clear") {
        const n = Object.keys(p.dks).length;
        p.dks = {};
        saveStore(store);
        out({ profile, cleared: n, note: "use `dks upload` to apply" });
      } else if (sub === "upload") {
        const banksAfter = rest.includes("--banks-after");
        out(await uploadProfile(profile, store, { dksOrder: banksAfter ? "after" : "inline" }));
      } else if (sub === "dump") {
        const { entries, slots } = dks.compileDks(p.dks);
        const bindings = Object.entries(entries).map(([slotStr, idx]) => {
          const slot = Number(slotStr);
          const payload = slots[idx];
          const parsed = dks.parseSeniorPayload(payload);
          const report = dks.explainSeniorPayload(payload);
          const pkt = Buffer.alloc(62);
          pkt[0] = idx; // frame[2]
          pkt[3] = payload.length; // frame[5]
          payload.copy(pkt, 4); // frame[6..55]
          const row = {
            slot,
            key: keymap.SLOT_NAME[slot],
            dksIndex: idx,
            mode: payload[0],
            modeName: payload[0] === 1 ? "dks" : payload[0] === 2 ? "mt" : payload[0] === 3 ? "tgl" : "unknown",
            raw: typeof p.dks[slot].raw === "string" ? true : undefined,
            keymapEntry: Buffer.from([dks.DKS_STORE_ENTRY, idx, 0, 0]).toString("hex"),
            payload: payload.toString("hex"),
            frame: buildFrame(CMD.KEYMAP_AUX, pkt).toString("hex"),
            behavior: behaviorSummary(report),
          };
          if (parsed.mode === 1) {
            row.strokes = parsed.strokes;
            row.actions = parsed.actions.map((a) => dks.actionLabel(a));
            row.values = [...payload.subarray(1, 5)];
            row.actionBytes = [0, 1, 2, 3].map((i) =>
              payload.subarray(5 + i * 8, 9 + i * 8).toString("hex")
            );
            row.routing = parsed.routing;
          } else if (parsed.mode === 2) {
            row.hold = dks.actionLabel(parsed.hold);
            row.click = dks.actionLabel(parsed.click);
            row.valueTimeMs = parsed.valueTimeMs;
            row.valueTimeByte = parsed.valueTimeByte;
            row.actionBytes = [
              payload.subarray(1, 5).toString("hex"),
              payload.subarray(5, 9).toString("hex"),
            ];
          } else if (parsed.mode === 3) {
            row.action = dks.actionLabel(parsed.action);
            row.actionBytes = [payload.subarray(1, 5).toString("hex")];
          }
          return row;
        });
        console.log(JSON.stringify({
          profile,
          bindings,
          note: "keymapEntry = seg-0 4-byte entry; frame = 64-byte wire 0x22 report",
        }, null, 2));
      } else {
        fail("dks: unknown subcommand (set|explain|raw|list|remove|clear|upload|dump)");
      }
      break;
    }

    case "macro": {
      const store = loadStore();
      const sub = args[0];
      const { profile, args: rest } = takeProfile(args.slice(1), store);
      const p = store.profiles[profile];
      const { flags, steps, positional } = macroParseFlags(rest);
      const modeFlag = (value, fallback = 0) => {
        try {
          return macroLib.macroModeFrom(value ?? fallback);
        } catch (e) {
          fail(e.message);
        }
      };
      const repeatFlag = (value, fallback = 1) => {
        const n = Number(value ?? fallback);
        if (!Number.isInteger(n) || n < 1 || n > 255) fail("play number must be 1..255");
        return n;
      };

      if (sub === "list") {
        out({
          profile,
          macros: (p.macros ?? []).map((m) => macroSummaryObject(p, m)),
          bindings: Object.entries(p.macroBindings ?? {})
            .sort((a, b) => Number(a[0]) - Number(b[0]))
            .map(([slot, b]) => macroBindingLine(Number(slot), b, p)),
        });
      } else if (sub === "show") {
        const ref = positional[0];
        if (!ref) fail("macro show NAME|ID [--json]");
        const m = macroResolve(p, ref);
        if (flags["--json"]) {
          console.log(JSON.stringify(m, null, 2));
        } else {
          const events = m.raw ? [] : (m.events ?? []);
          out({
            profile,
            id: m.id,
            name: m.name,
            raw: m.raw ? `${m.raw.length / 2} bytes` : undefined,
            durationMs: m.raw ? null : macroLib.macroDurationMs(events),
            steps: m.raw ? undefined : events.map((raw, i) => {
              const e = macroLib.normalizeMacroEvent(raw);
              return {
                n: i + 1,
                waitMs: e.waitMs,
                action: macroLib.macroEventLabel(e),
                delayAfterMs: i + 1 < events.length
                  ? macroLib.normalizeMacroEvent(events[i + 1]).waitMs
                  : 0,
                ...(e.mark !== undefined ? { mark: e.mark } : {}),
              };
            }),
            bound: macroBindingsFor(p, m.id).map(([slot, b]) =>
              macroBindingLine(Number(slot), b, p)
            ),
          });
        }
      } else if (sub === "new") {
        const nameArg = positional[0];
        if (!nameArg) fail("macro new NAME");
        const name = macroCheckName(p, nameArg);
        const m = { id: macroUniqueId(p), name, events: [] };
        p.macros.push(m);
        saveStore(store);
        out({
          profile,
          created: true,
          ...macroSummaryObject(p, m),
          note: "empty macro; use `macro define NAME --steps ...` or import JSON",
        });
      } else if (sub === "define") {
        const nameArg = positional[0];
        if (!nameArg) {
          fail("macro define NAME [--steps \"SPEC ...\"] [--step SPEC] [--file FILE.json] [--raw HEX]");
        }
        const existing = (p.macros ?? []).find(
          (m) => String(m.name ?? "").toLowerCase() === nameArg.toLowerCase()
        );
        const name = existing ? existing.name : macroCheckName(p, nameArg);
        const m = existing ?? { id: macroUniqueId(p), name, events: [] };
        const raw = flags["--raw"];
        const file = flags["--file"];
        if (raw !== undefined && (file !== undefined || steps.length)) {
          fail("macro define: use either --raw, or --file/--steps — not both");
        }
        if (file !== undefined && steps.length) {
          fail("macro define: use either --file or --steps — not both");
        }
        if (raw !== undefined) {
          m.raw = macroRawOrFail(raw, name);
          delete m.events;
        } else if (file !== undefined) {
          const data = macroReadJsonFile(file);
          if (!data || typeof data !== "object" || Array.isArray(data)) {
            fail("macro define --file must contain one macro object");
          }
          if (data.raw !== undefined) {
            m.raw = macroRawOrFail(data.raw, name);
            delete m.events;
          } else {
            m.events = macroNormalizeEvents(data.events ?? []);
            delete m.raw;
          }
        } else if (steps.length) {
          m.events = macroStepsFromSpec(steps.join(" "));
          macroValidateOrFail(m.events);
          delete m.raw;
        } else if (!existing) {
          m.events = [];
        }
        if (!existing) p.macros.push(m);
        try {
          macroLib.compileMacroBindings(p.macroBindings, p.macros);
        } catch (e) {
          fail(e.message);
        }
        saveStore(store);
        out({
          profile,
          stored: true,
          ...macroSummaryObject(p, m),
          note: "use `macro bind KEY NAME` then `macro upload`",
        });
      } else if (sub === "import") {
        const file = positional[0];
        if (!file) fail("macro import FILE.json [--name NAME]");
        const data = macroReadJsonFile(file);
        let incoming = [];
        let bindings = null;
        if (Array.isArray(data)) {
          incoming = data;
        } else if (data && Array.isArray(data.macros)) {
          incoming = data.macros;
          bindings = data.macroBindings ?? null;
        } else if (data && Array.isArray(data.profiles)) {
          const idx = Math.min(PROFILE_COUNT - 1, Math.max(0, data.current | 0));
          incoming = data.profiles[idx]?.macros ?? [];
          bindings = data.profiles[idx]?.macroBindings ?? null;
        } else if (data && typeof data === "object" &&
                   (Array.isArray(data.events) || data.raw !== undefined)) {
          incoming = [data];
        } else {
          fail("macro import: expected a macro, an array, {macros}, or a profile store");
        }
        if (!incoming.length) fail(`macro import: no macros in ${file}`);
        const nameOverride = flags["--name"] ?? null;
        if (nameOverride && incoming.length !== 1) {
          fail("macro import: --name only works with a single macro");
        }
        const imported = incoming.map((raw) =>
          macroApplyImported(p, raw, { nameOverride })
        );
        const idMap = new Map();
        incoming.forEach((raw, i) => {
          if (raw?.id !== undefined) idMap.set(String(raw.id), imported[i].id);
        });
        if (bindings && typeof bindings === "object" && !Array.isArray(bindings)) {
          for (const [slotStr, rawBinding] of Object.entries(bindings)) {
            const slot = Number(slotStr);
            if (!Number.isInteger(slot) || slot < 0 || slot >= 132) {
              fail(`macro import: bad binding slot ${slotStr}`);
            }
            if (slot === keymap.FN_SLOT) fail("macro import: the Fn key cannot be a macro trigger");
            if (!keymap.PHYSICAL_KEYS.some(([s]) => s === slot)) {
              fail(`macro import: slot ${slot} is not a physical key`);
            }
            let binding = rawBinding;
            if (binding && typeof binding === "object" && idMap.has(String(binding.macro))) {
              binding = { ...binding, macro: idMap.get(String(binding.macro)) };
            }
            p.macroBindings[slot] = binding;
            delete p.keymap[slot];
            delete p.dks[slot];
          }
        }
        try {
          macroLib.compileMacroBindings(p.macroBindings, p.macros);
        } catch (e) {
          fail(e.message);
        }
        saveStore(store);
        out({
          profile,
          imported: imported.map((m) => macroSummaryObject(p, m)),
          note: "stored; use `macro upload` to push",
        });
      } else if (sub === "export") {
        const all = !!flags["--all"];
        const ref = all ? null : positional[0];
        const file = all ? positional[0] : positional[1];
        let data;
        if (all) {
          data = { version: 1, macros: p.macros ?? [] };
        } else {
          if (!ref) fail("macro export NAME|ID [FILE] (or --all [FILE])");
          const m = macroResolve(p, ref);
          data = {
            id: m.id,
            name: m.name,
            ...(m.raw !== undefined ? { raw: m.raw } : { events: m.events ?? [] }),
          };
        }
        const json = JSON.stringify(data, null, 2) + "\n";
        if (file) {
          fs.writeFileSync(file, json);
          out({ profile, exported: file, bytes: json.length });
        } else {
          console.log(json.trimEnd());
        }
      } else if (sub === "rename") {
        const ref = positional[0];
        const newName = positional[1];
        if (!ref || !newName) fail("macro rename NAME|ID NEWNAME");
        const m = macroResolve(p, ref);
        m.name = macroCheckName(p, newName, m.id);
        saveStore(store);
        out({ profile, renamed: { id: m.id, name: m.name } });
      } else if (sub === "delete") {
        const ref = positional[0];
        if (!ref) fail("macro delete NAME|ID");
        const m = macroResolve(p, ref);
        p.macros = (p.macros ?? []).filter((x) => String(x.id) !== String(m.id));
        for (const [slot, b] of Object.entries(p.macroBindings ?? {})) {
          const id = typeof b === "string" ? b : b?.macro;
          if (String(id) === String(m.id)) delete p.macroBindings[slot];
        }
        saveStore(store);
        out({ profile, deleted: m.name, id: m.id });
      } else if (sub === "bind") {
        const keyName = positional[0];
        const ref = positional[1];
        if (!keyName || !ref) {
          fail("macro bind KEY NAME|ID [--mode once|multiple|continuous|hold] [--repeat N] [--upload]");
        }
        const slot = slotFromName(keyName);
        if (slot === undefined) fail(`macro bind: "${keyName}" is not a physical key`);
        const m = macroResolve(p, ref);
        const existing = p.macroBindings[slot];
        const mode = modeFlag(
          flags["--mode"],
          existing ? (typeof existing === "string" ? 0 : existing.mode ?? 0) : 0
        );
        const repeat = repeatFlag(
          flags["--repeat"],
          existing ? (typeof existing === "string" ? 1 : existing.repeat ?? 1) : 1
        );
        const hadRemap = Object.prototype.hasOwnProperty.call(p.keymap, slot);
        const hadDks = Object.prototype.hasOwnProperty.call(p.dks, slot);
        delete p.keymap[slot];
        delete p.dks[slot];
        p.macroBindings[slot] = { macro: m.id, mode, repeat };
        try {
          macroLib.compileMacroBindings(p.macroBindings, p.macros);
        } catch (e) {
          fail(e.message);
        }
        saveStore(store);
        const summary = {
          profile,
          key: keyName,
          slot,
          macro: { id: m.id, name: m.name },
          binding: macroLib.macroBindingSummary({ mode, repeat }),
          replacedRemap: hadRemap,
          replacedDks: hadDks,
          note: "stored; use `macro upload` (or --upload) to apply",
        };
        if (flags["--upload"]) {
          out({
            ...summary,
            ...(await uploadProfile(profile, store, {
              dksOrder: flags["--banks-after"] ? "after" : "inline",
            })),
          });
        } else {
          out(summary);
        }
      } else if (sub === "unbind") {
        const keyName = positional[0];
        if (!keyName) fail("macro unbind KEY");
        const slot = slotFromName(keyName);
        if (slot === undefined) fail(`macro unbind: "${keyName}" is not a physical key`);
        if (p.macroBindings[slot] === undefined) fail(`${keyName} has no macro binding`);
        delete p.macroBindings[slot];
        saveStore(store);
        out({ profile, key: keyName, slot, unbound: true });
      } else if (sub === "bindings") {
        out({
          profile,
          bindings: Object.entries(p.macroBindings ?? {})
            .sort((a, b) => Number(a[0]) - Number(b[0]))
            .map(([slot, b]) => macroBindingLine(Number(slot), b, p)),
        });
      } else if (sub === "dump") {
        const ref = positional[0];
        if (!ref) fail("macro dump NAME|ID");
        const m = macroResolve(p, ref);
        const bound = macroBindingsFor(p, m.id);
        const firstSlot = bound[0] ? Number(bound[0][0]) : null;
        const binding = firstSlot !== null ? p.macroBindings[firstSlot] : null;
        const mode = binding
          ? macroLib.macroModeFrom(typeof binding === "string" ? 0 : binding.mode ?? 0)
          : 0;
        const repeat = binding
          ? Number(typeof binding === "string" ? 1 : binding.repeat ?? 1)
          : 1;
        let index = 0;
        if (binding) {
          const compiled = macroLib.compileMacroBindings(p.macroBindings, p.macros);
          index = compiled.entries[firstSlot] ?? 0;
        }
        const slotPayload = m.raw !== undefined
          ? Buffer.from(m.raw, "hex")
          : macroLib.buildMacroSlot({ mode, repeat, events: m.events ?? [] });
        const frames = [];
        for (let pkt = 0; pkt < 5; pkt++) {
          const off = pkt * 58;
          const len = Math.min(58, macroLib.MACRO_SLOT_BYTES - off);
          const f = Buffer.alloc(64);
          f[0] = 1;
          f[1] = CMD.SENIOR_KEY;
          f[2] = index;
          f[3] = 0;
          f[4] = pkt;
          f[5] = len;
          slotPayload.copy(f, 6, off, off + len);
          frames.push(f.toString("hex"));
        }
        console.log(JSON.stringify({
          profile,
          macro: { id: m.id, name: m.name },
          binding: binding
            ? `${macroBindingLine(firstSlot, binding, p)} bank#${index}`
            : "(unbound; bank#0 defaults)",
          keymapEntry: firstSlot !== null
            ? Buffer.from([
                macroLib.MACRO_ENTRY,
                keymap.PHYSICAL_KEYS.find(([s]) => s === firstSlot)?.[1] ?? 0,
                index,
                0,
              ]).toString("hex")
            : undefined,
          slot: slotPayload.toString("hex"),
          frames,
          parsed: m.raw !== undefined ? undefined
            : macroLib.parseMacroSlot(slotPayload),
        }, null, 2));
      } else if (sub === "upload") {
        out(await uploadProfile(profile, store, {
          dksOrder: flags["--banks-after"] ? "after" : "inline",
        }));
      } else {
        fail("macro: unknown subcommand (list|show|new|define|import|export|rename|delete|bind|unbind|bindings|dump|upload)");
      }
      break;
    }

    case "profile": {
      const store = loadStore();
      const sub = args[0];
      if (sub === "list") {
        for (let i = 0; i < PROFILE_COUNT; i++) {
          const remaps = Object.entries(store.profiles[i].keymap).map(
            ([slot, kc]) => `${keymap.SLOT_NAME[slot]} -> ${keymap.targetLabel(kc)}`
          );
          const dksN = Object.keys(store.profiles[i].dks).length;
          const macroN = Object.keys(store.profiles[i].macroBindings ?? {}).length;
          const macroLibN = (store.profiles[i].macros ?? []).length;
          console.log(`  profile ${i}${i === store.current ? " *" : ""}: remaps=${remaps.length ? remaps.join(", ") : "(none)"} dks=${dksN} macros=${macroLibN} bound=${macroN}`);
        }
        out({ current: store.current });
      } else if (sub === "use") {
        const n = parseInt(args[1], 10);
        if (!Number.isInteger(n) || n < 0 || n >= PROFILE_COUNT) fail(`profile use <0-${PROFILE_COUNT - 1}>`);
        store.current = n;
        saveStore(store);
        out({ current: n });
      } else if (sub === "current") {
        out({ current: store.current });
      } else if (sub === "import" || sub === "export") {
        // Profiles are an XML concept (the app's per-profile XML
        // files). import: merge the file's <keyEvent> items
        // (operateType 0, non-identity) into the profile's remaps.
        // export: write the profile's remaps as an app-shaped
        // <keyEvent> section (best-effort — the app's loader may
        // want the full file; use the app's own XML as a template).
        const { profile, args: rest } = takeProfile(args.slice(1), store);
        const file = rest[0];
        if (!file) fail(`profile ${sub} <file.xml>`);
        const fs = await import("node:fs");
        if (sub === "import") {
          const xml = fs.readFileSync(file, "utf8");
          const keyEvent = xml.match(/<keyEvent>([\s\S]*?)<\/keyEvent>/);
          if (!keyEvent) fail(`${file}: no <keyEvent> section`);
          const items = [...keyEvent[1].matchAll(/<item\s+[^>]*\/>/g)].map((m) => m[0]);
          let added = 0, skipped = 0;
          for (const it of items) {
            const kc = it.match(/keyCode="(-?\d+)"/)?.[1];
            const op = it.match(/operateType="(\d+)"/)?.[1];
            const val = it.match(/Value="(-?\d+)"/)?.[1];
            if (op !== "0" || kc === undefined || val === undefined) { skipped++; continue; }
            const slot = keymap.PHYSICAL_KEYS.find(([, k]) => k === Number(kc))?.[0];
            if (slot === undefined) { skipped++; continue; }
            if (Number(val) === Number(kc)) { skipped++; continue; } // identity item = no-op
            store.profiles[profile].keymap[slot] = Number(val);
            added++;
          }
          saveStore(store);
          out({ profile, imported: true, added, skipped, note: "remaps merged into the profile" });
        } else {
          const items = Object.entries(store.profiles[profile].keymap).map(([slot, kc]) => {
            const keyCode = keymap.stockKeymap()[slot * 4 + 1];
            const keyChar = keymap.KEY_NAME[kc] ?? `0x${kc.toString(16)}`;
            return `<item keyCode="${keyCode}" keyChar="${keyChar}" operateType="0" repeatNum="1" mode="1" Value="${kc}"/>`;
          });
          const xml = `<?xml version="1.0" encoding="UTF-8" ?>\n<Parameters profileIndex="${profile + 1}">\n<config index="${profile + 1}" name="Profile${profile + 1}" proFileAppName="" proFileAppIco="">\n<keyEvent>\n${items.map((i) => "    " + i).join("\n")}\n</keyEvent>\n</config>\n</Parameters>\n`;
          fs.writeFileSync(file, xml);
          const dksN = Object.keys(store.profiles[profile].dks).length;
          out({
            profile,
            exported: true,
            file,
            items: items.length,
            dksNotExported: dksN,
            note: dksN
              ? "app-shaped <keyEvent> section; DKS bindings live in SeniorKeyConfig.xml and are not exported"
              : "app-shaped <keyEvent> section; best-effort",
          });
        }
      } else {
        fail("profile: unknown subcommand (list|use|current|import|export)");
      }
      break;
    }

    case "session": {
      // full verified session, printing every step + response
      const t = new HidrawTransport();
      const s = new M68Session(t);
      try {
        console.log("== 1. device info (0x0D) ==");
        const info = await s.handshake();
        console.log(`   ${JSON.stringify(info.info)}`);
        console.log(`   build date: ${info.buildDate?.raw ?? "n/a"}`);
        console.log("== 2. serial (0x15) ==");
        console.log(`   ${(await s.serial()).hex}`);
        console.log("== 3. mode list (0x0A) ==");
        const modes = await s.lightModeList();
        for (const [i, id] of modes.ids.entries()) {
          console.log(`   ${String(i).padStart(2)}. ${id.toString(16).padStart(2, "0")} ${EFFECT[id] ?? "?"}`);
        }
        console.log("== 4. light config (0x07) ==");
        console.log(`   ${JSON.stringify(await s.lightConfig())}`);
        console.log("== 5. HE parameters (0x21) ==");
        console.log(`   sensitivity: ${JSON.stringify(await s.heParam(HE_PARAM_SUB.SENSITIVITY))}`);
        console.log(`   rate:        ${JSON.stringify(await s.rate())}`);
        console.log(`   anti-shake:  ${JSON.stringify(await s.heParam(HE_PARAM_SUB.ANTI_SHAKE))}`);
      } finally {
        s.close();
      }
      break;
    }

    default:
      fail(`unknown command "${cmd}"`);
  }
}

main().catch((e) => fail(e.message));
