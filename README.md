# M68 HE — cross-platform configuration project

Reverse-engineered the Womier M68 HE (VID 0416 / PID 7372, Nuvoton M484,
board `X82HERGB`, FW V1_11_05) config protocol from the vendor's
Windows-only **32-bit Win32** app (`M68.exe` + `witmodSdk.dll`), and
built two working configurators: a **browser web app** (any OS, no
install) and a **Linux CLI**.

## The web app — `web/`

**M68 Light Studio** — live at
<https://gtalusan.github.io/womier-m68-webhid/> — is a full keyboard
configurator that runs in the browser and drives the real board over
WebHID:

- **All 15 light effects** with the vendor app's exact parameter set —
  brightness/speed (5 steps), foreground/background colors, full-color,
  and the per-mode direction buttons
- **Faithful keyboard render** — keycaps drawn from the vendor's own
  per-key geometry (`KeyInfo_X82HERGB.config`): real widths, stagger,
  labels, and the board's exact proportions
- **Key remapping** — click a cap and pick a target from the tray
  (keys, F-row, nav, mods, media, mouse) or click a second cap to
  swap; staged per profile, upload replays the app's byte-verified
  Download sequence
- **Profiles as tabs** — each profile holds its own keymap, light settings
  and named macro library; export/import the store as JSON, or import the
  vendor app's Profile XML. On connect the app selects the first
  profile whose light matches the keyboard; if none matches it uses
  Profile 1 and says so, so a dump can't silently clobber another
  profile.
- **Advanced keys** — Dynamic Keystroke, Mod-Tap and Toggle (DKS/MT/TGL;
  the vendor's "Senior Keys"), edited per key with a live behavior
  preview. The preview comes from the same engine as the upload: it
  shows which actions fire at each depth, whether each is a tap (no
  autorepeat) or a held/repeating key, and why a requested hold becomes
  a tap (same-key reuse after a 3-ended bar, no interval at stages 1–2,
  final event, etc.). Uploads include the 0x22 store inline with the
  keymap, matching the vendor compiler.
- **Macros** — a per-profile named macro library with a **Macro recorder**
  button next to Simulator: record keys and LMB/RMB/MMB clicks with ms
  timings, then drag/reorder steps and fine-tune waits and holds. Keys →
  Macros is the per-key assignment dropdown plus the vendor's four play
  types (Play once, Play multiple times with a Play Number, Continuous
  on/off, While pressed). Uploads include the 0x19 macro bank inline with
  the keymap. Recordings persist in localStorage with the profile.
- **Press-driven effects actually react to typing** — Reactive, Ripple,
  Cross, Fireworks, Speed Respond light up from keypresses on the page
  itself
- **One 64-byte commit per change** (the firmware wedges on any other
  length — enforced), paced at the app's cadence; commits persist
  across power cycles
- **Register readback on connect** — the UI hydrates to whatever the
  keyboard currently has, and locks itself until a board is attached
- **Polling rate** — device-wide 1K/2K/4K/8K, read back on connect and
  applied immediately (the same 0x21 sub 9 command the CLI uses)
- **Debounce + per-key sensitivity** — Debounce 0–7 device-wide; Keys →
  Tune reads/applies press/release sensitivity per key, with per-key,
  all-key, and QT-preserving “apply to all keys” actions
- Effect animations follow the device's verified behavior: fg/bg roles
  per mode, full-color cycling, direction semantics (Wave, Radar,
  Striation, Aurora, Speed Respond)

Run it locally: `cd web && python3 -m http.server 8000`, open
`http://localhost:8000`, click **Connect keyboard**. Chrome or Edge
required (WebHID); GitHub Pages-ready — the workflow in
`.github/workflows/pages.yml` deploys `web/` on every push to `main`.

See `web/README.md` for details, browser support, and asset provenance.

## The CLI — `packages/cli` (Linux)

```
./tools/vm-run.sh light static 0000ff    # blue, persists across power cycles
./tools/vm-run.sh light static ff0000    # red
./tools/vm-run.sh light neon --brightness 4 --speed 3 --fg ff0000 --bg 0000ff
./tools/vm-run.sh light neon --full-color --fg ff0000 --bg 0000ff
./tools/vm-run.sh light mode breath      # switch mode by name
./tools/vm-run.sh light off              # brightness 0
./tools/vm-run.sh info                   # model/FW/serial
./tools/vm-run.sh session                # full verified demo
```

`light neon|breath|wave|twinkle|radar|autoripple|ripple|striation|aurora|
reactive|cross|fireworks|speedrespond|custom` — each with the app's
controls (`--brightness 0-4`, `--speed 0-4`, `--fg/--bg RRGGBB`,
`--full-color`, `--direction` per mode) — plus `light custom-stream`
for live XML-driven custom patterns.

**Key remapping** (wire-verified upload; profiles are an XML concept,
0-based):

```
./tools/vm-run.sh keymap set PageUp=PrintScreen Insert=Play/Pause --profile 0
./tools/vm-run.sh keymap upload --profile 0   # the app's full Download sequence
./tools/vm-run.sh keymap show                 # grid + remaps
./tools/vm-run.sh keymap reset --profile 0    # clear the profile
./tools/vm-run.sh profile list                # 3 profiles, current marked
./tools/vm-run.sh profile import Profile2.xml # the app's own XML
```

Targets: any key name (`PageUp`, `PrtSc`…), `Play/Pause`, `Mute`,
`Vol+/-`, `Next/Prev/Stop`, `ScrollUp/ScrollDown`, `LeftClick/
RightClick/MiddleClick` — full operateType encodings in notes/14.

**Senior Keys — DKS / MT / TGL** — one physical key, three binding modes
(notes/19). The web UI labels them **Dynamic Keystroke**, **Mod-Tap** and
**Toggle**. Each action is one key plus 0–2 modifiers (`LShift+W`); two
normal keys (W+A) are not representable:

```
# Dynamic Keystroke (DKS): four depth events; --repeat holds a stage
./tools/vm-run.sh dks set W --a W --b LShift+W --c W --d - --profile 0 --upload
./tools/vm-run.sh dks set W --a W --repeat a --c A --profile 0 --upload

# Mod-Tap (MT): click vs hold, hold time in ms
./tools/vm-run.sh dks set W --mode mt --hold LShift+W --click W --time 150 --profile 0 --upload

# Toggle (TGL): each tap toggles the action on/off
./tools/vm-run.sh dks set W --mode tgl --action W --profile 0 --upload

# Explain exactly what the OS will see (tap vs hold/repeat) — no device
./tools/vm-run.sh dks explain W --profile 0
./tools/vm-run.sh dks explain --payload <100-hex>

./tools/vm-run.sh dks list --profile 0
./tools/vm-run.sh dks dump --profile 0   # entry + 0x22 frame + behavior, no device
./tools/vm-run.sh dks remove W --profile 0
```

`--v1..--v4` set the DKS press/release trigger points (0.1 mm units;
defaults 15/36/36/15 = 1.5/3.6/3.6/1.5 mm). The engine reports the
autorepeat rules: value 1 taps; 2/3 bars hold/repeat; a `3` keeps the
hold down through its event and releases at the next event (so that
event's action is unshifted). A requested hold becomes a tap when the
next action is adjacent at stages 1–2, when it starts on the final event,
or when a later action reuses its key after a `3`-ended bar. A stage-3
hold with a stage-4 action compiles to a final-1 release. The web app's
**Advanced** tab runs the same engine live. `keymap upload` includes the
profile's Senior Key store; the 0x22 frames are sent inline with the
keymap, matching the vendor compiler (notes/19). Open verification items
are tracked in notes/20.

**Macros** — a named, per-profile library; the play mode and Play Number
belong to the *key binding*, matching the vendor's key item (`mode` /
`repeatNum`), while the macro itself is just name + events (notes/15).
Steps are `[waitMs@]KEY+/-` or `LMB/RMB/MMB+/-`:

```
# Define a macro from the captured 30-event example (wait is before the step)
./tools/vm-run.sh macro define "AB shift clicks" \
  --steps "A+ 94@A- 1719@B+ 94@B- 5109@LShift+ 16@A+ 109@A- \
           2688@C+ 125@C- 2187@LShift- 4531@LMB+ 188@LMB- ..." --profile 0

# Bind it to W; four play types: once, multiple (with --repeat N),
# continuous on/off, while pressed
./tools/vm-run.sh macro bind W "AB shift clicks" --mode multiple --repeat 57 --profile 0 --upload

./tools/vm-run.sh macro list --profile 0
./tools/vm-run.sh macro show "AB shift clicks" --profile 0
./tools/vm-run.sh macro bindings --profile 0
./tools/vm-run.sh macro dump "AB shift clicks" --profile 0   # 0x19 slot + five frames
./tools/vm-run.sh macro unbind W --profile 0
./tools/vm-run.sh macro export --all macros.json --profile 0
./tools/vm-run.sh macro import macros.json --profile 0
```

`macro import` accepts one macro, an array, `{macros}`, or a full profile
store — including the web app's JSON export, so a macro recorded in the
browser can be uploaded from the VM. `macro define --raw <512-hex>` stores
a literal 256-byte 0x19 slot for probe/replay. Macros are sent as the
0x19 bank inline with the keymap; unused slots are zero-filled, then the
DKS store is cleared (notes/15).

To watch what the OS receives while testing, run this in a second
terminal (needs sudo in the VM):

```
./tools/vm-keymon.sh
```

**The commit** — one 64-byte frame:
`[1]=0x07, [5]=0x0E, [6]=mode, [7]=brightness, [8]=speed, [9..11]=fg RGB,
[12..14]=bg RGB, [15]=direction, [16]=full-color, [17]=0` —
full layout in notes/10. Neon = mode `0x03` (app-register-verified;
device renders 0x03 as Neon).

## Platforms

- **macOS**: the **web app** is the route — Chrome/Edge WebHID drives
  the board with no driver (verified live). Native userspace IOKit is
  blocked by Apple's HID driver (notes/07); the Linux CLI runs through
  the Parallels VM (`tools/vm-run.sh`) when needed.
- **Linux**: web app (with the udev rule in `tools/99-m68.rules`) or
  `m68ctl` over hidraw.
- **Windows**: web app (Chrome/Edge) or the vendor app.

## ⏰ The SDK's 2030 time-bomb

The vendor SDK refuses to initialize once the system clock passes
**2030-01-01 00:00 CST** (2029-12-31 16:00 UTC) — after that, the
vendor's Windows app stops seeing the keyboard. `CWitmodHid_Init`
(witmodSdk.dll) gates its device enumeration on the system time.
Ghidra-verified (`ghidra-out/CWitmodHid_Init_10008650.c`):

```c
local_1c = _time64(0);
_Var2 = _time64(&local_1c);
if ((int)_Var2 < 0x70db6800) {   /* 0x70DB6800 = 2029-12-31 16:00:00 UTC */
  DAT_100442b0 = 1;              /* enabled — enumerate and open */
  ...
  return 0;
}
DAT_100442b0 = 0;                /* past the deadline */
return 0xffffffff;               /* Init fails — no device */
```

This project's own tools are unaffected — `m68ctl` and the web app
implement the protocol directly and never load the SDK.

## Target platform & capture method

The vendor software is a **32-bit Win32 app**: `M68.exe` is PE32 GUI
**i386** (Qt 5), `witmodSdk.dll` is 32-bit (preferred image base
`0x10000000`), and it installs under `C:\Program Files (x86)\M68\`.
The RE tooling follows from that — x86 WinDbg, 32-bit RVAs, and
stack-based function arguments.

We captured every config report the app writes by breaking on the SDK's
single report-write wrapper and dumping the buffer through the stack
pointer:

```
bp witmodSdk+343f "db poi(esp+4) L40; g"
```

`+0x343f` is the `call WriteFile` in `FUN_100033d0`; at the breakpoint
the stdcall arguments are on the stack, so `[esp+4]` is `lpBuffer` and
`L40` dumps the 64-byte report. `.logopen` recorded each hit. The
resulting WinDbg transcripts are what the protocol notes cite.
Full method, disassembly, and caveats: **notes/18**.

## Notes

- [01 — Installer & unpacking](notes/01-installer.md)
- [02 — Device identification](notes/02-device-id.md)
- [03 — witmodSdk API surface](notes/03-sdk-api.md)
- [04 — HID protocol map (RE record)](notes/04-hid-protocol.md)
- [05 — Firmware upgrade](notes/05-firmware-upgrade.md)
- [06 — Platform status](notes/06-macos-driver.md)
- [07 — Live capture findings (macOS USB reality)](notes/07-live-capture.md)
- [08 — Live validation history](notes/08-live-validation.md)
- [09 — **Verified protocol (ground truth)**](notes/09-session-flow.md) ← the canonical reference
- [10 — NEON mode: verified frame layout (Ghidra RE)](notes/10-neon-mode.md)
- [11 — Key bindings: verified spec + plan](notes/11-key-remap-plan.md)
- [12 — Keymap CLI: feasibility plan + implementation log](notes/12-keymap-cli-plan.md)
- [13 — Web app: faithful render + remap UI](notes/13-webapp-faithful-render.md)
- [14 — Keymap entry encodings: all operateTypes](notes/14-keymap-entry-encodings.md)
- [15 — Macros: verified wire format, recorder + CLI](notes/15-macros-plan.md)
- [16 — Polling/report rate (0x21 sub 9)](notes/16-polling-rate.md)
- [17 — HE tuning: sensitivity + debounce](notes/17-he-tuning.md)
- [18 — Win32 target & WinDbg capture method](notes/18-win32-windbg-capture.md)
- [19 — Senior Keys (DKS/MT/TGL): model, wire format, behavior engine](notes/19-dks.md)
- [20 — TODO / unimplemented](notes/20-todo-unimplemented.md)
- [21 — Text/emoji key bindings: host-side only](notes/21-text-host-actions.md)

## Software

- `web/` — M68 Light Studio (static site, no deps)
- `packages/protocol/` — verified command table, frame codec, decoders,
  session layer
- `packages/cli/` — `m68ctl` (Node, no deps)
- `tools/vm-deploy.sh` / `tools/vm-run.sh` — run in the Parallels VM
- `tools/vm-keymon.sh` — live evdev key monitor in the VM (DKS verification)
- `tools/` — Ghidra scripts, macOS probe evidence, udev rule
