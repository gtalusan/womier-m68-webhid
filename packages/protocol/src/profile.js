// Combined profile compiler: remaps + DKS store (0x22) + macro bank (0x19).
//
// A profile owns all three binding maps (and its own macro library), so a
// key finds at most one binding:
//   remap  -> keymap entry `00 <target> 00 00`
//   DKS    -> `17 <storeIdx> 00 00`    + 0x22 slot
//   macro  -> `10 <keycode> <slotIdx> 00` + 0x19 bank slot
//
// Macro bindings carry their own play mode / Play Number (vendor model:
// those live on the key item, not in appMacro.xml):
//   profile.macroBindings = { [slot]: { macro, mode, repeat } }
//
// See notes/14, notes/15, notes/19.
import {
  FN_SLOT,
  PHYSICAL_KEYS,
  SLOTS,
  applyRemaps,
  stockKeymap,
} from "./keymap.js";
import * as dks from "./dks.js";
import * as macro from "./macro.js";

const PHYSICAL_BY_SLOT = new Map(PHYSICAL_KEYS);

function assertNoOverlap(profile) {
  const maps = [
    ["remap", profile.keymap ?? {}],
    ["DKS", profile.dks ?? {}],
    ["macro", profile.macroBindings ?? {}],
  ];
  const seen = new Map();
  for (const [kind, map] of maps) {
    if (map == null || typeof map !== "object" || Array.isArray(map)) {
      throw new TypeError(`${kind} bindings must be an object keyed by physical slot`);
    }
    for (const slotStr of Object.keys(map)) {
      const slot = Number(slotStr);
      if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS) {
        throw new RangeError(`bad ${kind} slot ${slotStr}`);
      }
      if (slot === FN_SLOT) throw new Error(`the Fn key cannot have a ${kind} binding`);
      if (seen.has(slot)) {
        throw new Error(
          `slot ${slot} has both a ${seen.get(slot)} and a ${kind} binding — clear one first`
        );
      }
      seen.set(slot, kind);
    }
  }
}

/**
 * Compile a profile into the three banks the Download sequence needs:
 *   { map, dks: { entries, slots }, macro: { entries, slots, macroIds } }
 * `profile.macros` is the profile-scoped named macro library.
 */
export function compileProfile(profile = {}) {
  if (profile == null || typeof profile !== "object" || Array.isArray(profile)) {
    throw new TypeError("profile must be an object");
  }
  assertNoOverlap(profile);
  const dksCompiled = dks.compileDks(profile.dks ?? {});
  const macroCompiled = macro.compileMacroBindings(
    profile.macroBindings ?? {},
    profile.macros ?? []
  );
  const map = applyRemaps(stockKeymap(), profile.keymap ?? {});
  for (const [slotStr, idx] of Object.entries(dksCompiled.entries)) {
    const slot = Number(slotStr);
    map[slot * 4] = dks.DKS_STORE_ENTRY;
    map[slot * 4 + 1] = idx;
    map[slot * 4 + 2] = 0;
    map[slot * 4 + 3] = 0;
  }
  for (const [slotStr, idx] of Object.entries(macroCompiled.entries)) {
    const slot = Number(slotStr);
    const keycode = PHYSICAL_BY_SLOT.get(slot);
    if (keycode === undefined) throw new Error(`slot ${slot} is not a physical key`);
    map[slot * 4] = macro.MACRO_ENTRY;
    map[slot * 4 + 1] = keycode;
    map[slot * 4 + 2] = idx;
    map[slot * 4 + 3] = 0;
  }
  return { map, dks: dksCompiled, macro: macroCompiled };
}
