# 15 — Macros: verified wire format + implementation plan

Status: **wire format CAPTURE-VERIFIED 2026-11-21** against
`~/Downloads/macro.log` (a real vendor-app Download with a macro bound to
**W**), and asm-verified against M68.exe `FUN_0047c4d0` (the 0x19 packet
builder), `FUN_0047c460`, and FUN_00471ce0 (the Download compiler).
Implemented and tested: the protocol compiler (golden slot/frames),
CLI named-macro commands, and the web Macro Studio/recorder + per-key
binding UI. Hardware playback verification is pending.

## The capture

- Macro key: **W** = matrix slot 46 (`r2c2`, HID usage `0x1a`).
- Keymap seg 0 entry: `10 1a 00 00` — marker `0x10`, the key's own
  keycode, macro-bank slot index, pad. Seg 2 (the pristine map) is stock.
- Bank slot 0 = five frames `01 19 <slot> 00 <pkt> <len> ...` with
  payload lengths **58/58/58/58/24** (256 bytes total).
- The user cycled the four play modes; five uploads were captured. Only
  the header changed; the 30-event stream was byte-identical every time:

  | upload | header `[6..13]` | play mode | play number |
  |---|---|---|---|
  | 1 | `00 01 00 78 00 39 00 00` | 1 = multiple times | 57 |
  | 2 | `00 02 00 78 00 01 00 00` | 2 = continuous on/off | 1 |
  | 3 | `00 03 00 78 00 01 00 00` | 3 = while pressed | 1 |
  | 4 | `00 00 00 78 00 01 00 00` | 0 = play once | 1 |
  | 5 | `00 01 00 78 00 39 00 00` | 1 = multiple times | 57 |

## Packet-0 header (wire frame offsets)

```
[6]=0  [7]=playMode  [8]=0  [9]=4×eventCount  [10]=0
[11]=playNumber  [12]=0  [13]=0
[14..63] = content[0..49]
```

Packets 1–3 carry content[50..107], [108..165], [166..223] at `[6..63]`;
packet 4 carries content[224..247] at `[6..29]` (len `0x18`). The 256-byte
slot buffer is exactly the concatenation `header(8) + content(248)`, so it
can be chunked 58/58/58/58/24.

### playMode

The earlier "`[7]=repeatNum−1`" reading in notes/14 was wrong. `[7]` is the
vendor XML's **`mode`** attribute (play type); `[11]` is **`repeatNum`**
(the UI's **Play Number**). Capture evidence:

- The five uploads map the user's mode cycling to `1,2,3,0,1` and the
  user chose Play Number **57** for "multiple times"; `0x39` appears only
  where `[7]=1`. Therefore **1 = Play multiple times**.
- The DMacroCmdPage radio handlers (M68.exe `0x439580/0x4395b0/0x4395e0/
  0x439610`) set a 1-based UI state: playOne=1, playMany=2,
  playKeyPressRelStop=3, playWhellKeyPress=4, and call the XML writer with
  that value (playMany passes the Play Number). The wire `mode` is that
  value minus 1, giving:

  | mode | vendor UI label | meaning |
  |---|---|---|
  | 0 | Play once | one run per press |
  | 1 | Play multiple times | run Play Number times |
  | 2 | Continous playback on/off | press to start, press again to stop |
  | 3 | Play while assigned key is pressed | run while held, stop on release |

  The Play Number field is a `QIntValidator(1, 0xff)`; the compiler forces
  it to 1 for every mode except 1 (matches the capture exactly).
  Hardware semantics of modes 2/3 still need a live test.

### Events

Each event is 4 bytes `[value][flags][delay_hi][delay_lo]`:

- **value**: keyboard = HID usage id (`a`=0x04 … `LShift`=0xE1); mouse =
  `1` left, `2` right, `4` middle.
- **flags**: bit4 = down(1)/up(0); bit0 = mouse(1)/key(0). So key down
  `0x10`, key up `0x00`, mouse down `0x11`, mouse up `0x01`.
- **delay**: 16-bit **big-endian milliseconds after the event**, until the
  next event. The last event's delay is always 0.
- The vendor UI shows a **delay before** each event with the first one
  always 0; the compiler drops the first field. So wire delay of event *i*
  = UI timing of event *i+1*. The user's `0, 94, 1719, 94` for events 1–4
  produced wire delays `94, 1719, 94, 5109` — capture-confirmed.
- No per-event modifier mask: Shift is explicit down/up steps. Only the
  three mouse buttons; no wheel, movement, or text.
- Capacity: 248 content bytes = **62 events maximum**; delays 0–65535 ms;
  **10 bank slots** (the compiler zero-fills from its macro counter to 9).

### The captured macro (30 events)

```
 1  A↓@0        2  A↑@94       3  B↓@1719    4  B↑@94
 5  LShift↓@5109  6 A↓@16      7  A↑@109     8  C↓@2688
 9  C↑@125     10 LShift↑@2187 11 LMB↓@4531 12 LMB↑@188
13  LMB↓@2734  14 LMB↑@156    15 RMB↓@4141 16 RMB↑@188
17  LMB↓@1640  18 LMB↑@156    19 LMB↓@547  20 LMB↑@344
21  RMB↓@484   22 RMB↑@172    23 RMB↓@172  24 RMB↑@172
25  LMB↓@281   26 LMB↑@110    27 LMB↓@125  28 LMB↑@140
29  LMB↓@63    30 LMB↑@156
```
(`@N` = UI wait before the event.)

Golden 256-byte slot (mode 1 / multiple, play number 57):
```
00010078003900000410005e040006b70510005e050013f5e11000100410006d04000a80061000
7d0600088be10011b3011100bc01010aae0111009c0101102d021100bc020106680111009c0101
022301110158010101e4021100ac020100ac021100ac020101190111006e0101007d0111008c01
01003f0111009c0101000000000000000000000000000000000000000000000000000000000000
000000000000000000000000000000000000000000000000000000000000000000000000000000
000000000000000000000000000000000000000000000000000000000000000000000000000000
00000000000000000000000000000000000000000000
```
Rebuilding this slot from the event model above and chunking it
58/58/58/58/24 reproduces all five captured frames byte-for-byte.

## Named macros + key bindings (the app's model)

The vendor keeps macros in a named, device-independent library
(`/appMacro.xml`) and profiles bind macro names to keys. A real
`appMacro.xml` (2026-11-21) confirms the exact shape:

```xml
<Parameters profileIndex="1">
  <macro index="1" name="Test1">
    <item mark="1" delay="0" type="key" keyCode="4" codeName="A"
          operateExplain="down" />
    <item mark="1" delay="94" type="key" keyCode="4" codeName="A"
          operateExplain="up" />
    ...
    <item mark="3" delay="5109" type="key" keyCode="225"
          codeName="Shift" operateExplain="down" />
    ...
    <item mark="6" delay="4531" type="mouse" keyCode="513"
          codeName="Left Click" operateExplain="down" />
  </macro>
</Parameters>
```

- `delay` is the **wait before** the item in ms — exactly our canonical
  `waitMs`; the first item is 0.
- `mark` groups the down/up pair (and any held span, e.g. Shift) for one
  recorded gesture. Marks are **not on the wire**, but are useful for the
  recorder UI / drag-reorder; preserved in our JSON.
- `type` = key|mouse; key `keyCode` = decimal HID usage; mouse keyCode =
  Windows messages 513/514 left, 516/517 right, 519/520 middle.
- **Play mode and Play Number are not in appMacro.xml** — they are
  attributes of the key binding (`mode`, `repeatNum` on the profile's
  key item). So they belong to the **binding**, not the macro definition:
  the same recorded macro can play once on one key and 57× on another.

Our model (per the user's requirement: macros live at the same scope as a
profile, persisted with it):

- **Library (per profile, saved in the profile store / localStorage):**
  `profile.macros[]`, each `{ id, name, events, raw? }` (no mode/repeat).
  Names are user-facing; `id` is stable so renames don't break bindings.
  Switching profiles switches the library, exactly like keymap/DKS/light.
- **Binding (per profile):**
  `profile.macroBindings: { "<physicalSlot>": { macro: "<id>", mode, repeat } }`.
  A key carries at most one binding among remap / DKS / macro. Bank slot
  indices are assigned at **upload time**, in physical-slot order, from
  the current profile's bindings (0..9). The same macro bound to two keys
  is sent twice, with two bank slots, potentially with different modes.
- **Capacity:** a profile may hold any number of macros in its library;
  it can bind at most **10** (the 0x19 bank). A macro can be renamed or
  deleted without touching the wire format.

This gives the vendor DMacroCmdPage flow: a named macro library at the
top (record, name, fine-tune) and, for each key, a **macro dropdown + play
type** choice (plus the Play Number when "multiple" is selected). There is
no per-key step editor and no drag-to-bind.

## Upload order

- During seg-0 keymap compilation, each `10` entry sends its macro slot's
  five 0x19 frames inline, after the previous keymap packet and before the
  keymap packet containing that entry (same pattern as DKS `17` entries).
- Seg 2 is the stock map and carries no macro entries.
- After both keymaps: `Sleep(400)`, then zero-fill unused macro slots from
  the macro counter to slot 9; then the 0x22 DKS zero-fill.
- Our tools pace bank frames at 100 ms (the vendor's Sleep(400) sits before
  the zero-fill passes, not between frames).

## Implementation plan

### 1. `packages/protocol/src/macro.js` (new)

```js
export const MACRO_SLOTS = 10;
export const MACRO_SLOT_BYTES = 256;      // header 8 + content 248
export const MACRO_MAX_EVENTS = 62;
export const MACRO_MODES = { once: 0, multiple: 1, continuous: 2, hold: 3 };
export const MACRO_MODE_NAMES = ["Play once", "Play multiple times",
  "Continous playback on/off", "Play while assigned key is pressed"];
export const MACRO_MOUSE = { left: 1, right: 2, middle: 4 };

buildMacroSlot({ mode, repeat, events }) -> Buffer(256)
parseMacroSlot(payload256) -> { mode, repeat, events, warnings }
compileMacroBindings(bindings, macros) -> { entries, slots, macroIds }
```

Canonical event model (stores the vendor UI semantics):

```js
{ type: "key",   key: 0x04, action: "down"|"up", waitMs: 0 }
{ type: "mouse", button: "left"|"right"|"middle", action, waitMs }
```

`waitMs` is the delay **before** the event (like the app's UI). `events[0]`
must be 0; the last event's `waitMs` is ignored (never transmitted). The
compiler emits `events[i+1].waitMs` as event *i*'s wire delay.

Validation: mode 0–3 (accept names), repeat 1–255 (written as 1 unless mode
1), 1–62 events, key 0–255, valid mouse button, wait 0–65535, first wait 0.
Bindings may also be `{ raw: "<512 hex>" }` for a literal 256-byte slot
(firmware probe / exact vendor replay), mirroring `dks raw`.

Compilation mirrors `compileDks`: `bindings` is `{ physicalSlot: macroId }`,
`macros` is the named library (array or id→macro map); resolve each id,
sort bindings by physical slot, assign bank indices 0.. in slot order,
require physical keys (Fn excluded), cap at 10, reject overlaps with
remaps and DKS. Keymap entry overlay is
`10 <stock keycode of the physical key> <idx> 00` (not the current remapped
keycode).

### 2. `packages/protocol/src/profile.js` (new)

`compileProfile(profile)` centralizes the combined bank (the macro library
is `profile.macros`, saved with the profile):

```js
{ map, dks: { entries, slots }, macro: { entries, slots, macroIds } }
```

- conflict-check `profile.keymap` / `profile.dks` / `profile.macroBindings`
- resolve bindings against `profile.macros`
- compile both stores, apply remaps to `stockKeymap()`
- overlay DKS `17 <idx> 00 00` and macro `10 <keycode> <idx> 00`
- `dks.buildProfileKeymap` stays for back-compat/tests.

### 3. `M68Session.uploadKeymap`

Add options `macroSlots = []`, `macroOrder = "inline" | "after"`:

- validate every `10` entry (`entry[2]` is the slot index) has a 256-byte
  payload **before writing anything**
- `sendMacroSlot(idx, payload)` = 5 frames via the existing 58-byte chunker
  (58/58/58/58/24), cmd `0x19`, `[2]=idx`, `[3]=0`, `[4]=pkt`
- during seg 0, send each referenced slot inline before the keymap packet
- after both keymaps, zero-fill slots not sent inline (or all 10 when no
  macros are supplied); `macroOrder:"after"` is the probe fallback
- keep the 0x22 zero-fill after the macro zero-fill (vendor order)

### 4. CLI (`m68ctl`)

Store: add `macros[]` and `macroBindings: {}` to every profile (migrate
old stores). Macros are profile-scoped, like keymap/DKS/light. Commands:

```
macro list                              # this profile's library + bindings
macro show NAME|ID [--json]             # definition, duration, bound keys
macro new NAME
macro define NAME [--step SPEC ...|--steps "SPEC ..."]
                    [--file FILE.json] [--raw <512-hex>]
                                        # create/replace a named definition
macro import FILE.json [--name NAME]   # one macro, an array, or a profile store
macro export NAME|ID [FILE]             # JSON; --all [FILE] exports the library
macro rename NAME|ID NEWNAME
macro delete NAME|ID                    # unbinds it from this profile
macro bind KEY NAME|ID [--mode ...] [--repeat N] [--upload]
macro unbind KEY
macro bindings [--profile N]
macro dump NAME|ID                      # offline: compiled slot + frames
macro upload [--banks-after]            # keymap + macros + DKS
```

Step grammar (one token per step, whitespace-separated):

```
[<waitMs>@](<KEY>+| <KEY>- | LMB+ | LMB- | RMB+ | RMB- | MMB+ | MMB-)
```

Example reproducing the capture as a named macro, then binding it with the
captured play settings:

```
m68ctl macro define "AB shift clicks" \
  --steps "A+ 94@A- 1719@B+ 94@B- 5109@LShift+ 16@A+ 109@A- \
           2688@C+ 125@C- 2187@LShift- 4531@LMB+ 188@LMB- \
           2734@LMB+ 156@LMB- 4141@RMB+ 188@RMB- 1640@LMB+ 156@LMB- \
           547@LMB+ 344@LMB- 484@RMB+ 172@RMB- 172@RMB+ 172@RMB- \
           281@LMB+ 110@LMB- 125@LMB+ 140@LMB- 63@LMB+ 156@LMB-"
m68ctl macro bind W "AB shift clicks" --mode multiple --repeat 57 --profile 0
m68ctl macro upload --profile 0
```

Integrate: `keymap show` (`Macro:name`), `keymap set` clears a macro on
the slot, `keymap reset` clears bindings, `dks set`/`dks raw` clear a macro,
`macro bind` clears remap/DKS on the slot, `uploadProfile` uses
`compileProfile(profile)`, `keymap upload --minimal` refuses
when bindings exist, and all upload notices mention macros.

### 5. Web app — Macro Studio + per-key assignment (implemented)

- Store: per-profile `macros[]` + `macroBindings`, persisted in the
  existing localStorage profile store; JSON export/import is web ↔ CLI
  compatible; "Restore stock keymap" clears bindings, not the library.
- **Entry point:** a **Macro recorder** button in the header, next to
  Simulator, opens the **Macro Studio** modal. The studio is scoped to the
  current profile and shows its numbers.
- **Macro Studio (modal, library view):**
  - library list: name, steps, duration, bound-key badges, per-row delete
  - *Record macro*, *Import JSON*, *Export JSON*
  - selected macro: rename, timeline, bound keys, delete
  - event capacity counter: `n/62` in the recorder, warn in the last 10
    events; at capacity recording stops and waits for *Finish & name*
    (focus is not moved automatically)
  - timeline is grouped into the vendor's `mark` gestures:
    - start time (leftmost column, absolute ms) and hold/release are
      editable; editing the start rewrites the relative wait, the first
      step is fixed at 0
    - simple taps/clicks are draggable to reorder (held modifiers such as
      Shift stay anchored)
    - moving the last step out of a held gesture's press→release span
      collapses it to a plain hold — the editor confirms first
    - a step can be deleted; validation warns on unmatched down/up,
      >62 events, or out-of-range waits
- **Recorder view (same modal):**
  - captures `window` keydown/keyup and overlay mousedown/mouseup for
    LMB/RMB/MMB; `preventDefault`, ignore `event.repeat`
  - `KeyboardEvent.code` → HID usage (KeyA..Z, Digit, punctuation, F-row,
    nav, numpad, modifiers; Backquote 0x35 included)
  - `waitMs` before each event = time since the previous event, rounded;
    the first event is 0. Anything still held when Stop/Esc is pressed gets
    a synthesized **up** event.
  - stop via the button or Esc (Esc itself is not recorded); cap at 62
    events / 65535 ms waits and warn; live count, elapsed, and a tail of
    the last events; a focus-loss hint.
  - after Stop: name the macro and Save; saving returns to the library.
    Assign it to a key in **Keys → Macros**.
- **Keys → Macros tab (per-key assignment, the vendor DMacroCmdPage flow):**
  - click a key on the board to select it
  - **Macro** dropdown: `(none)` + this profile's macros (with a hint when
    the library is empty)
  - **Play type** buttons: Play once / Multiple / Continuous on/off /
    While pressed
  - **Play number** (1–255) shown only for Multiple
  - Unbind key / Edit macro (opens the studio on that macro) / Upload
  - choosing a macro binds it and clears a remap/DKS binding on that key;
    mode and Play Number are stored per binding
- **Board marks:** macro-bound keys get a purple dashed outline, uploaded
  bindings turn green, keys bound to the studio-selected macro get the
  accent outline, and the Keys-selected key gets the amber outline.
- Compile: `macroBuildSlot` / `parseMacroSlot` / `compileMacroBindings`
  mirrored from the protocol; the download builder scans the seg-0 map:
  `17` → DKS frame, `10` → five 0x19 frames (`entry[2]` is the index)
  before the containing keymap packet; after both keymaps it zero-fills
  macro slots not sent inline, then the DKS zero-fill (110 frames total for
  ≤10 bindings). Missing macro ids/payloads are rejected before writing.
- Simulator mode uses the same upload path (the old `!dev` check was
  relaxed to `!dev && !simulated`), so the full sequence is exercised
  without hardware.

### 6. Tests

New `packages/protocol/test/macro.test.js`:

- **Golden capture**: build the 30-event model above (mode 1/repeat 57) →
  exact 256-byte slot and all five 63-byte frames from the log.
- Header for modes 0/2/3 (repeat forced to 1) and mode 1 with play number N.
- Wait-before → wire-delay shift; first wait enforced 0; last wait ignored;
  mouse flags/values; Shift down/up steps.
- parse↔build round-trip; 62 events ok / 63 rejected; delay 65535 ok /
  65536 rejected; repeat 1–255; invalid mode/key/button.
- compile: resolve named ids, contiguous indices in physical-slot order,
  shared macros bound twice, max 10 bindings, Fn rejected, remap/DKS
  conflicts rejected, missing macro id rejected, raw payload verbatim.
- upload: `10` entry sends five 0x19 frames inline before the containing
  keymap packet; unused slots zero-filled; missing payload refuses before
  any write; `--banks-after`/`macroOrder:"after"` sends them after seg 2.
- Extend `upload.test.js` with a combined remap + DKS + macro profile.
- CLI smoke-tested offline with a temp `HOME`: `macro define --steps`,
  `bind`, `bindings`, `keymap show`, `dump` (golden slot/frames), `export`,
  `import`, `delete`, `unbind`, raw define.

Recorder-specific checks (browser/manual, since there is no DOM test
harness): keydown/keyup pairing, ignore autorepeat, mouse buttons,
held-key ups synthesized on stop, first wait 0, 62-event cap, Esc stop
not recorded, name-after-stop flow, and a recorded macro compiling to the
expected slot.

### 7. Docs

- Fix notes/14's macro header line (mode vs repeatNum, ms units) and point
  here.
- Update README (CLI examples + web feature list), `web/README.md`, and
  notes/20 checkboxes once implemented.

### 8. Hardware verification (VM + board)

1. Replay the exact capture: `macro define "golden" --raw <512-hex>`,
   `macro bind W "golden" --mode multiple --repeat 57 --upload` → press W
   under `tools/vm-keymon.sh`: expect A, B, Shift+A, C, then the mouse
   clicks; mode 1 should repeat 57 times. (The web Macros tab can also
   import the same raw slot.)
2. Record a small macro in the web recorder, bind it to a key, upload, and
   compare the OS output/timing with the recording.
3. Small builds (play number 2) for each mode:
   - 0: one run per press
   - 1: exactly 2 runs per press
   - 2: first press starts, second press stops
   - 3: runs while held, stops on release
4. Compiler build `A+ 94@A-` (mode 0) → keymon timestamps show the 94 ms gap.
5. Limits: 10 bindings per profile; 63 events rejected; 65535 ms accepted.
6. Conflicts: remap/DKS/macro mutual exclusion on one key.

## Risks / open items

- Mode 2/3 runtime semantics are app-derived (radio names + user cycling),
  not yet observed on hardware.
- Playback timing jitter/precision is firmware-dependent; delays are ms.
- The vendor `appMacro.xml` shape informed the model (named macros, marks,
  wait-before delays) but importing/exporting it is **out of scope** —
  our JSON is the interchange format. JSON import/export covers the web,
  the CLI, profile backups and sharing.
- Browser recording cannot capture OS-reserved chords (Alt+Tab, Win, …)
  and some browser shortcuts; the overlay prevents default where it can.
- 10 bank slots per profile is the decoded cap; the library itself is
  unlimited. >10 bindings in one profile is rejected by our compilers (the
  vendor may misbehave).
