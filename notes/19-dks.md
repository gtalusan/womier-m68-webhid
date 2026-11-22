# 19 — Senior Keys (DKS / MT / TGL) — decoded model + wire format + behavior engine

Status: **binary-decoded + vendor capture + live-verified (2026-11-21).**
Sources: M68.exe `FUN_0047d380` (the 0x22 store builder), `FUN_00471ce0`
(Download compiler, 0x28 branch), the SeniorKey page handlers, and
witmodSdk.dll's `CWitmodXML_SeniorKey_*` XML functions (record layout, XML
schema, defaults). The capture confirmed the keymap entry (`17 00 00 00` at
W/slot 46), the 0x22 frame layout, the inline order, and decoded the K bytes
as the **4×4 action→event routing matrix**. Live probes then verified the
identity routing, tap/hold (2/3) behavior, the same-key no-repeat rule, and
MT/TGL behavior. The protocol now builds and explains all three modes
(DKS/MT/TGL); the **behavior engine** section below records the rules and
marks the few inferred edges. The web UI labels this section **Advanced**
(vendor name: Senior Keys).

## What the vendor app calls it

"Senior Keys" is an umbrella for three binding types (operateType
0x28 for all of them):

| keyType / mode | UI name | model |
|---|---|---|
| 1 | **DKS** | 4 actions at 4 press-depth trigger points |
| 2 | **MT** | hold-vs-click (mod-tap); 2 actions + hold duration |
| 3 | **TGL** | toggle; 1 action + status |

The DKS UI says: "The key can achieve four functions: 1 to 4
functions can be bound according to four different pressing degrees."
Four action buttons are labeled **A, B, C, D**, laid over a 1–4 mm
travel graph; the stroke editor is "Trigger points for DKS actions".

## The four events (standard DKS order)

Matches the standard DKS model (Wooting/ROG):

| Event | When it fires | Record field | Default |
|---|---|---|---|
| **A** | press past the first (top) point | Value1 | 15 (1.5 mm) |
| **B** | press past the second (bottom) point | Value2 | 36 (3.6 mm) |
| **C** | release back past the second point | Value3 | 36 (3.6 mm) |
| **D** | release back past the first point | Value4 | 15 (1.5 mm) |

Values are **0.1 mm units** (UI display = value/10; the app's slider
max is 0x24 = 36 = 3.6 mm). A/D are the same physical top point and
B/C the same bottom point, hence the symmetric defaults. The stroke
popup we traced (DStrokeConfigView, `FUN_0058c630`) writes
**Value1 and Value4 together** (the top pair). No writer for
Value2/Value3 was found in that path — newly created items keep the
3.6 mm defaults. The earlier UI trace found no bind/clear handler writing
K1A..K4D for a **new** item (they default to zero), but the stroke-graph
mouse handlers do edit the K grid, and the SDK XML load supplies real K
values — a vendor item with nonzero `K1A..K4A` is documented below. The
"K fields are never written" wording in the first trace was wrong.

## What a DKS slot can express

A DKS slot is **one physical key + four events**. The events are
independent: each binds its own action, and neither the action key nor
its modifiers must repeat across events (C does not have to mirror A,
D does not have to be empty). `Value1..Value4` are per-slot too.

Each action is exactly one of:

| form | XML `keyCode` string | wire (4 bytes) |
|---|---|---|
| none | `""` | `00 00 00 00` |
| single key | `"<usage>"` | `00 <usage> 00 00` |
| modifier(s) + key | `"<mask>,<usage>"` | `13 <mod1> [<mod2>] <usage> [00]` |

- `<usage>` is a decimal HID usage id, 0..255 (W = 26/0x1A, A = 4/0x04,
  B = 5/0x05, C = 6/0x06). The vendor app offers its keyboard-key list;
  the wire byte itself is unvalidated.
- `<mask>` bits 0..7 are LCtrl, LShift, LAlt, LWin, RCtrl, RShift,
  RAlt, RWin. `FUN_0047e4a0` emits **at most two** modifier codes. With
  more than two bits set it keeps the lowest and the highest (e.g.
  mask 7 = LCtrl+LAlt; LShift is silently dropped), so our builder
  should reject >2 bits rather than truncate.
- Therefore one event = **one non-modifier key + 0–2 modifiers**.
  Modifier-only (`13 <mod> 00 00`) is wire-expressible, but the vendor
  UI requires a key; firmware behavior is untested.

Consequences:

- Any physical key can be the trigger (its keymap entry becomes
  `17 <storeIdx> 00 00`; W is slot 46).
- Any event can use any key and any 0–2 modifiers, independently.
  For example, a DKS on physical W can run the key sequence
  **W → A → B → C** (these are key names, not event labels):

  | event | fires | action | wire |
  |---|---|---|---|
  | A | press past 1.5 mm | W | `00 1A 00 00` |
  | B | press past 3.6 mm | A | `00 04 00 00` |
  | C | release past 3.6 mm | B | `00 05 00 00` |
  | D | release past 1.5 mm | C | `00 06 00 00` |

  Any of those can take modifiers instead, same rules: e.g. event B =
  LShift+key A → `13 E1 04 00`; event D = LCtrl+LShift+key C (mask 3) →
  `13 E0 E1 06`. Full 64-byte frame for the unmodified W/A/B/C
  sequence at store slot 0:

  ```
  off  bytes
  00   01 22 00 00 00 32 01 0F 24 24 0F 00 1A 00 00 01
  10   00 00 00 00 04 00 00 00 01 00 00 00 05 00 00 00
  20   00 01 00 00 00 00 00 00 00 00 01 00 00 00 00 00
  30   00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
  ```

- Limits: one action key per event, so a chord of two normal keys
  (W+A) is **not** representable; at most two modifiers; exactly four
  events; no time field in DKS (MT mode has the only one:
  `ValueTime/10`, default 150 ms).
- **Live behavior (2026-11-21):** value `1` actions are taps at their
  crossing (down/up ~1 ms), not holds; the same-key rule downgrades an
  earlier hold whose action key is reused later; empty events are no-ops;
  the physical trigger key itself emits nothing. Holds need `2`/`3`
  routing — see "Behavior engine (autorepeat model)" for the full model
  and the few inferred edges.

## The 416-byte SDK item record

```
+0x000 int  index                     (senior-key id, 1-based)
+0x004 char name[256]                 (XML attribute name=)
+0x104 int  mode                      1=DKS, 2=MT, 3=TGL
+0x108 char keyCode1[16]              action A (DKS) / hold (MT) / action (TGL)
+0x118 char keyCode2[16]              action B / click (MT)
+0x128 char keyCode3[16]              action C
+0x138 char keyCode4[16]              action D
+0x148 int  K1A, K2A, K3A, K4A        per-action A routing (0 for new items)
+0x158 int  K1B..K4B                  per-action B
+0x168 int  K1C..K4C                  per-action C
+0x178 int  K1D..K4D                  per-action D
+0x188 int  Value1                    top press point   (0.1 mm)
+0x18C int  Value2                    bottom press point
+0x190 int  Value3                    bottom release point
+0x194 int  Value4                    top release point
+0x198 int  ValueTime                 MT hold duration in ms (wire = /10)
+0x19C int  status                    TGL
```

XML (file `/SeniorKeyConfig.xml`):

```xml
<Parameters>
  <configDKS name="SeniorKeyDKS" keyType="1">
    <item index="1" name="Key1" keyCode1="26" K1A="0" K2A="0" K3A="0" K4A="0"
          keyCode2="2,26" K1B="0" K2B="0" K3B="0" K4B="0"
          keyCode3="26" K1C="0" K2C="0" K3C="0" K4C="0"
          keyCode4="" K1D="0" K2D="0" K3D="0" K4D="0"
          Value1="15" Value2="36" Value3="36" Value4="15"/>
  </configDKS>
  <configMT ...> <configTGL ...>
  <strokeNum>
    <DKSValue Value1="15" Value2="36" Value3="36" Value4="15"/>
  </strokeNum>
</Parameters>
```

Action strings are parsed at Download time (not at save):
- `"26"` → single key: `00 1A 00 00` on the wire.
- `"2,26"` → combo: first token is the modifier **bitmask**
  (bit0 LCtrl, bit1 LShift, bit2 LAlt, bit3 LWin, bit4 RCtrl,
  bit5 RShift, bit6 RAlt, bit7 RWin), second token is the HID
  usage; parsed by `FUN_0047e4a0`. One mod → `13 <mod> <key> 00`;
  two mods → `13 <mod1> <mod2> <key>`. The parser keeps at most two
  modifier bits.
- `""` → `00 00 00 00` (no key).

## The keymap entry

A key bound to senior key N compiles to the 4-byte keymap entry:

```
17 <storeIdx> 00 00
```

`storeIdx` is **not** the senior-key id — it is a running 0-based
slot in the 0x22 bank, assigned by `++field_7c0` during the Download
compile (`FUN_00471ce0` 0x28 branch → `FUN_0047d380`). The counter
starts at -1 per Download and runs across both keymap segments
(base seg0, Fn seg2), max 40.

## The 0x22 store frame (wire)

One 64-byte report per slot, sent inline while the keymap is
compiled; unassigned slots are zero-filled (mode 0) after both
segments from the current counter up to slot 39.

```
[0]=01  [1]=22 (wire; app cmd 0x2A)  [2]=storeIdx  [3]=0  [4]=0
[5]=0x32 (50-byte payload)  [6..55]=payload  [56..63]=0
```

Payload (50 B):

```
off  len  field
 0    1   mode (1 = DKS)
 1    4   Value1..Value4                 (each clamped to a byte)
 5    4   action A  (keyCode1 encoding)
 9    4   routing row A (K1A..K4A = events 1..4)
13    4   action B
17    4   routing row B (K1B..K4B)
21    4   action C
25    4   routing row C (K1C..K4C)
29    4   action D
33    4   routing row D (K1D..K4D)
37   13   0
```

Mode 2 (MT): payload = `02` + action1(4B) + action2(4B) +
`(ValueTime/10)` (one byte) — fields at payload[1..9], rest zero.
Mode 3 (TGL): payload = `03` + action1(4B) only; the record's
`status` field is not copied into the 0x22 frame by this builder.

## K bytes = 4×4 action→event routing matrix (decoded 2026-11-21)

The 16 K bytes are a matrix: **row = action A–D, column = DKS
event 1–4**. A 1 at `[action][event]` makes that action active at
that event. The vendor UI's stroke graph edits this matrix (the item
widget's mouse handlers `FUN_0056b4b0`/`FUN_0056c470` write the K grid
at widget `+0x170..+0x1ac`), and the SDK XML stores it as
`K<event><action>` — K1A = action A at event 1, etc.

The vendor capture (`SeniorKeyConfig.xml` + `dks.log`) had:

```
keyCode1=26 (W)  keyCode2=225 (LShift)  keyCode3=26 (W)  keyCode4=26 (W)

         ev1 ev2 ev3 ev4
A(W)      1   0   0   0
B(LSft)   1   1   0   0
C(W)      1   0   0   0
D(W)      0   0   0   1
```

Live behavior matches the matrix exactly: bottoming out (event 2)
has only action B routed, and Windows saw W release + LShift press.
The UI had stored LShift as action B (not LShift+W) and routed
several actions onto event 1 — that is why the config felt broken.

The canonical mapping is the identity:

```
         ev1 ev2 ev3 ev4
A         1   0   0   0
B         0   1   0   0
C         0   0   1   0
D         0   0   0   1
```

`dks.buildDksSlot()` defaults to this identity routing. A **zero
matrix routes nothing** — that was our first live frame; the key is
dead, exactly as observed. `DKS_DEFAULT_ROUTING` is exported, and
`dks raw` remains the way to probe other matrices.

The same capture confirms the keymap entry (`17 00 00 00` at W/slot
46) and the inline order (0x22 slot-0 between seg-0 packets 2 and 3).
`tools/decode_dks.py <windbg.log>` prints the payload and the
per-action routing rows from a capture.

## Vendor mode samples (2026-11-21)

A second vendor `SeniorKeyConfig.xml` (user-configured MT/TGL plus a
DKS attempt) gives the authoritative per-mode shapes:

- **DKS item:** `keyCode1="26"` (W) with `K1A..K4A="1,1,1,1"`;
  `keyCode2="225"` (LShift) with `K1B..K4B="0,1,1,0"`; keyCode3/4
  empty. Live: four `w` taps at the four poles, no uppercase.
  Action A (W) is routed at every pole, action B (LShift alone) at
  poles 2/3, and every routed action is a tap. The UI's DKS "Key
  Combination" capture again stored LShift only; the correct combo
  string is the MT sample's `"2,26"`.
- **MT item:** `keyCode1="2,26"` (hold = LShift+W),
  `keyCode2="26"` (click = W), `ValueTime="150"`. Correct mod-tap
  encoding. Live (2026-11-21): the hold action is **held and
  OS-repeats** — a second MT item with hold `2,4` (LShift+A) and
  click `2,17` (LShift+N), `ValueTime="620"`, produced repeating
  uppercase `A` while held and a single `N` tap. MT is the
  firmware-native mode for a held/repeating combo; DKS actions tap.
- **TGL item:** `keyCode1="26"` (W), `status="1"`. Live (user):
  tapping W toggles autorepeat on/off.
- **DKS one-action-per-pole sample:** A=`26` (W) at pole 1,
  C=`5` (B) at pole 2, D=`27` (X) at pole 3, B=`2,4` (LShift+A) at
  pole 4, all routing values `1`. Live output on full travel:
  **`wbxA`**. This confirms rows = actions / columns = poles and that
  a combo alone at a pole applies its modifier correctly. It also
  confirms all-`1` routing is taps. (The earlier "LShift lost" case
  used value-`2` holds, not taps; see the multi-action sample below.)
- **DKS multi-action sample:** A=`26` (W) routed at **all four
  poles**, C=`5` (B) at pole 2, D=`27` (X) at poles 3+4, B=`2,4`
  (LShift+A) at pole 4, all `1`. Live output per keystroke:
  **`wwbwxwAx`** — exactly the slot-order concatenation (pole 4:
  W, then LShift+A, then X). This confirms multiple actions on one
  pole all fire as taps; the earlier dropped LShift was specific to
  value-`2` hold interactions, not a general multi-action limit.
- **Modifiers do not leak between actions:** A=`2,26` (LShift+W) at
  all four poles plus D=`27` (X) at poles 2+3, all `1`, emits
  **`WWxWxW`**. The combo's Shift applies only to its own W tap and
  is released before the separate X action fires, so X is lowercase.
  Give X its own `2,27` combo if uppercase X is wanted.

This confirms the routing matrix orientation: **rows = action slots
(keyCode1..4), columns = poles (events 1..4)**; `1` = tap/active at
that pole. The live probes add `2` = hold/bar body and `3` = bar end
(not a hold). The same-key rule is refined in "Behavior engine": a
later same-key action after a `3`-ended bar forces it to tap, while a
same-key action during a bare 2-run is shifted by the held modifier.

## Live behavior (2026-11-21)

The canonical identity routing works on hardware: full travel emits
`w` (event 1, action A), `Shift+W` (event 2, action B), `w` (event 3,
action C), then release. Each action is a **tap**, not a hold:
keymon shows key-down then key-up ~1 ms later at the event crossing,
even while the physical key is held at that depth. Consequently the
OS typematic repeat never engages. This answers test #1 below.

DKS has no per-action repeat parameter in the decoded format. The
macro bank (0x19) has `repeatNum`, but a key is either a DKS binding or
a macro binding, not both. The routing values are now decoded: `2`/`3`
bars hold/repeat, `1` taps, and the behavior engine section (below)
records the same-key, final-pole, bare-combo, and exclusivity rules.

Two-stage hold chains are **not possible** in DKS: a fresh W action
at a later pole (needed to restart host typematic repeat after a
modifier change) makes the earlier W actions tap, so at most one pole
can repeat per configuration. Full release and a new keystroke work
normally. The vendor modes split the behaviors: MT is tap-vs-hold
(`2,26` hold / `26` click), TGL with `status=1` toggles autorepeat.

**Different keys per pole do repeat.** Live (2026-11-21), with
one action per pole and routing `2`: A=W pole 1, C=B pole 2, D=X
pole 3 produced host-repeating `w... b... x...` on a single press.
Each pole's fresh key becomes the host repeat target, so the
same-key conflict does not apply. Routing `2` on the **final** pole
produced no output (a hold with no next pole); routing `1` there
gives a single release tap — so the same layout with B=`2,4` and
`K4B=1` emits `w... b... x... A`. This is the cleanest demonstration
that multiple different keys can auto-repeat from one keystroke.

**Hold slots are exclusive per pole.** Live: with two value-`2`
actions on one pole, only the last slot's action holds; the earlier
one is dropped. Two separate value-`2` actions `LShift` + `E` at
pole 2 produced only repeating lowercase `e` (LShift lost); a
value-`2` `LShift+E` combo plus a value-`2` `E` hold produced only
`e` as well. Multiple value-`1` actions on a pole all fire (see the
`wwbwxwAx` sample), but a value-`2` combo **with no `3` end** fires
nothing. A `[2,3]` combo bar can hold/repeat and keep its modifier down
(later probes, below), so a held Shift+key **is** expressible in DKS;
MT remains the timing-based tap/hold mode.

**Combos with value 2.** A combo `2` that **starts at event 2** with no
prior 2/3 and no later `3` produces **no event** (raw probe: `LShift+E`
at pole 2, K2=2 only → nothing). A combo bar that starts at event 1 —
whether it ends with a `3` or is a bare 2-run — holds/repeats; the vendor
XML captures are `X...Mma` and `LShift+X | LShift+X | x | a`. A value-`1`
combo taps and applies its modifier (pole 4 of the `wwbwxwAx` sample
produced `A`).

**UI hold bars (2026-11-21).** The vendor UI represents a hold as a
horizontal bar in the stroke graph: the paint function
`FUN_0056dc40`/`FUN_0056de70` reads the K cells per action row and
draws a rounded rectangle for each `2`/`3` cell, extending it across
consecutive `2`s. The graph handlers write `2` at the bar start/body
and `3` at the moving end.

**Bar behavior follows the same-key rule.** Live:
- Bar `[2,3]` on `2,27` (LShift+X) at poles 1–2 **plus a single W
  at pole 3**: X is not repeated later, so the bar holds/repeats
  uppercase X; the pole-3 W repeats lowercase `w`.
- The same X bar **plus a single X at pole 3**: the later X action
  forces the earlier X bar to tap (`X X`, no uppercase repeat);
  the pole-3 X holds/repeats lowercase `x`. The physical DKS
  trigger key (W) is irrelevant; only the action keys' sameness
  matters.
- Bar `[2,3]` on `2,26` (LShift+W) plus a single W at pole 3:
  same-key W, so the bar taps (`W W`) and the pole-3 W repeats
  lowercase `w`.
- A single-key bar holds/repeats (a bar on `27` X alone repeats
  `x`).
- A bare value-`2` combo with no `3` end fires nothing.

So combo bars *can* hold/repeat unless a later action uses the same
key. MT remains the mode for time-based tap/hold. (Earlier note: the
trigger-key explanation was wrong — the same-key rule explains the
W-vs-X samples.)

## Behavior engine (autorepeat model, 2026-11-21)

`packages/protocol/src/dks-behavior.js` turns a slot payload or an intent
into an OS-facing report: which actions fire at each event, which stay down
(repeat possible), which produce nothing, and why. The same rules drive
`m68ctl dks explain`, the `dks set` summary, and the web **Advanced** tab.
Confidence labels: **verified** = observed on the board in the probes above;
**inferred** = follows the bar model but has not been separately probed.

### DKS (mode 1)

1. A `1` is a tap at its event: down then up ~1 ms later; no OS repeat.
   Multiple `1`s on one event all fire in action-slot order (verified).
2. A `2` starts/continues a hold. It stays down until the **event after**
   a `3` bar end (the `3` event itself still repeats), a later hold at a
   subsequent event takes over (the previous releases), a bare 2-run's
   **last 2 event** (the repeat stops there), a bare 2-run's next event
   has actions (it releases after those actions), or full release. A
   single `2` (run length 1) persists until the next
   hold/action/full release. Two special cells were firmware-confirmed:
   a `2` immediately followed by a `1` at the **next non-final** event is
   a tap (no hold — no repeat on events 1/2); a `1` at the **final**
   event in the same row as an active hold is the release cell (no extra
   tap). Holds are the only DKS state where OS repeat can engage
   (verified for the observed layouts).
3. A `3` is a bar-end marker, not a release at that event: the hold stays
   down through the `3` event and releases when the **next event begins**
   (before that event's actions), or at full release if the `3` is on
   event 4. A `3` with no active hold is a no-op (inferred). Vendor
   capture: `[2,3,0,0]` repeats X at events 1 **and** 2; event 3's M
   starts with LShift already released (lowercase `m`).
4. **Same-key rule (refined):** a later action whose *key usage* equals a
   bar's action key forces that bar to tap **when the bar has an explicit
   `3` end and the action is after that end** (live probe: `[2,3]` bar +
   X at event 3). A same-key action **while a bare 2-run bar is still
   active** does not downgrade it: the held modifier applies to that
   action (vendor `LShift+X | LShift+X | x | a`). Applied modifiers are
   ignored; the physical trigger key is irrelevant; later events are
   verified.
5. **Hold exclusivity per event:** if two rows start a `2` on one event,
   only the last action slot's hold survives; the earlier start is dropped
   (verified).
6. A single-key `2` at a non-final event can hold without a `3` (verified
   for the observed multi-pole layouts). A bare run of **two or more**
   `2`s ends at its **last** `2` event (the current vendor config: the X
   hold from event 2 stops at event 3). A **combo** `2` that starts at
   event 1 can hold/repeat without a `3` (the vendor 2,2 variants), but a
   combo `2` that starts at event 2 or later with no preceding 2/3 and no
   later `3` produces nothing (raw probe). A `2` starting on full release
   produces nothing (verified).
7. A hold that starts at event 1 and has no later action ends at full
   release; the `3` at event 4 is **inferred**.
8. A modifier usage used as an action key (e.g. `00 E1 00 00`, LShift as a
   key) is a key press, not a modifier held for another action (verified by
   the vendor capture).
9. Modifiers apply only to their own action and release before the next
   action, except during a hold. A **bare 2-run** keeps the modifiers down
   through its last 2 event's actions; the first action there is shifted
   (uppercase M/X in the vendor captures), then the modifiers release
   (verified). A **`3`-ended bar** releases at the start of the next event,
   before that event's actions, so its modifier does **not** carry into
   them (vendor: event 3's M repeats lowercase `m` after the `[2,3]`
   LShift+X bar). A `[2,3]` combo bar can hold/repeat (the later probes
   supersede the earlier "holds the modifier and taps the key" wording).
10. The physical trigger key itself emits nothing; only the routed actions
    do.
11. The intent compiler (`compileDksRouting`) uses an identity base and
    encodes a requested hold as a bar before the next action: `2` from the
    start through the event before the next action, `3` at that last hold
    event (`end` = next action event - 1, or event 4 if none). An adjacent
    next action at stages 1–2 leaves no interval, so the hold compiles to a
    tap (`NO_HOLD_INTERVAL`). The exception is a **stage-3 hold with a
    stage-4 action**: it compiles to `[0,0,2,1]`, because the event-4 `1`
    is the hold's release cell and the stage-4 action still taps — exactly
    the vendor XML (`C [0,0,2,1]`, `D [0,0,0,1]`).

### MT (mode 2)

Payload: `02`, hold action, click action, `ValueTime/10`; rest zero.

- Short press (< ValueTime): the click action taps; no repeat (verified).
- Long press (>= ValueTime): the hold action is held and OS-repeats; the
  click action does not fire (verified with `LShift+A` / `LShift+N`,
  ValueTime 620 ms).
- The exact `>=` vs `>` boundary is inferred.
- A held combo's modifiers stay down for the hold (verified: repeating
  uppercase `A`).

### TGL (mode 3)

Payload: `03` + action; rest zero. The SDK record's `status` field is
**not copied** into the 0x22 payload.

- Each trigger tap toggles the action: first tap holds it (OS repeat
  possible), next tap releases it (verified with the vendor
  `keyCode1="26"`, `status="1"` item).
- The status semantics are not in the wire payload; the observed toggle
  behavior is what the engine models.

### Reporting

`explainSeniorKey` returns per-event actions (a tap carries
`heldMods`/`heldLabel`/`shifted` when an active hold's modifier applies to
it), `holds` (fromPole/toPole, `autorepeat: possible|no|none`, reason,
confidence), warnings with one-line fixes, a human summary, `osSequence`,
and `typedSequence` (case-aware: shifted actions uppercase, unshifted
single letters lowercase — taps and repeats; the vendor
`LShift+X | LShift+X | x | a`, `X...Mma`, and current
`X... | X... | m... | a` captures). A `2` followed by a `1` at the next non-final event
is a tap (`NEXT_EVENT_TAP`); a `1` at the final event in the same row as
an active hold is emitted as a `kind:"release"` event, not a tap.
`HELD_MODIFIER_RELEASE` warns when a hold's modifier applies to the
actions at its release event (the bare 2-run case). A `3`-ended bar is
released at the start of the next event, before that event's actions, so it
does not shift them. `explainSeniorIntent` compiles the intent
first, so the UI can show "requested hold → compiled tap". The OS
typematic delay is host configured; the engine reports held vs tap and
does not predict timing.

## Vendor XML variants (2026-11-21)

The vendor app's `SeniorKeyConfig.xml` from the user's Windows setup gives
the authoritative K matrices. Several DKS variants were read during the
session; the tap, current, 2,2, and 2,1 variants were confirmed against the
board.

### Tap variant (firmware-confirmed)

`keyCode1="2,27" K1A=1; keyCode2="27" K2B=1; keyCode3="16" K2C=1
K3C=1; keyCode4="4" K4D=1`, Values `15/36/36/15`.

- `"2,27"` = LShift+X; `"27"` = X; `"16"` = decimal HID usage 0x10 =
  **M** (not S; S is usage 22); `"4"` = A.
- Bound to W: light press → **LShift+X tap**; bottom out → **X tap, then
  M tap** (action-slot order B→C); release halfway → **M tap**; full
  release → **A tap**.
- All routing cells are `1`: every action is a tap, no holds, no
  autorepeat. Firmware-confirmed by the user (2026-11-21). The engine
  fixture "vendor XML tap variant" pins it; this also confirms that a
  standalone `1` at event 2 can fire (our earlier intent-compiled probe
  that missed event 2 was a different/transient state, not a rule).

### Hold variant (vendor-described, timing refined by firmware)

`keyCode1="2,27" K1A=2 K2A=3; keyCode4="4" K3D=2`; B/C empty.

- LShift+X is held/repeats at event 1 **and event 2**; the `K2A=3` bar
  end does not release at bottom out. The hold releases when event 3
  begins.
- A is held/repeats from event 3 (the upward stroke) through full
  release.
- Engine fixture "vendor XML hold variant": hold A 1→3 `possible`, D 3→4;
  the A hold's event-4 end is inferred.

### Current variant (firmware-confirmed: `X... | X... | m... | a`)

`keyCode1="2,27" K1A=2 K2A=3; keyCode3="16"` (M) `K3C=2 K4C=1;
keyCode4="4" K4D=1`; Values `15/36/36/15`.

- Event 1: LShift+X hold/repeat (`X...`, uppercase).
- Event 2: LShift+X **still** holds/repeats; the `K2A=3` bar end is not a
  release at its own event.
- Event 3: the LShift+X hold releases at the start of the event; the M
  hold starts with no Shift, so it repeats lowercase (`m...`). This is the
  new evidence that a `3` releases at the **next** event, before that
  event's actions.
- Event 4: the same-row `K4C=1` releases the M hold (no extra `m`); the D
  action taps `a`.
- Engine: `LShift+X↻ | LShift+X↻ | M↻ | A`, typed
  `LShift+X↻ | LShift+X↻ | M↻ | a`; holds A 1→3, C 3→4; no warnings.
  Firmware confirmed by the user (2026-11-21).
- This variant also exposed the compiler exception: the stage-3 M hold
  with the stage-4 A action compiles to `[0,0,2,1]`, not a
  `NO_HOLD_INTERVAL` tap.

### 2,2 bar variant (firmware-confirmed: `LShift+X | LShift+X | x | a`)

`keyCode1="2,27" K1A=2 K2A=2` (no `3` end); `keyCode3="27"` (X) `K2C=1
K3C=1; keyCode4="4" K4D=1`. Values `15/36/36/15`.

- LShift+X is held/repeats from event 1 through event 2. The second `2`
  is the bar body, not a dead cell.
- The event-2 X action reuses the hold's action key (X), but because it
  happens **while the bar is still active**, the firmware does not apply
  the same-key downgrade: the held LShift applies to that X tap. The
  firmware output is `LShift+X | LShift+X | x | a` (the second
  LShift+X is the event-2 X tap with Shift still down).
- The bar releases after the event-2 actions; event 3's X tap is
  lowercase `x`, event 4's A is `a`.
- Engine: `LShift+X↻ | X | X | A` (typed `LShift+X↻ | X | x | a`),
  hold A 1→2 `possible`, `HELD_MODIFIER_RELEASE` warning; no
  `SAME_KEY_REUSED`.
- The earlier same-key probe used a bar with an explicit `3` end
  (`K2A=3`) and a later X at event 3; that one **is** downgraded to a
  tap. The downgrade applies after a `3`-ended bar, not to a same-key
  action during a bare 2-run.

### 2,2 bar + M variant (firmware-confirmed: `X...Mma`)

`keyCode1="2,27" K1A=2 K2A=2; keyCode3="16"` (M) `K2C=1 K3C=1;
keyCode4="4" K4D=1`.

- The LShift+X bar holds/repeats while pressing to bottom-out.
- The event-2 M tap is shifted (uppercase `M`) because LShift is still
  down; the bar releases after the event-2 actions.
- Event-3 M is lowercase `m`; event-4 A is `a`.
- Engine: `LShift+X↻ | M | M | A` (typed `LShift+X↻ | M | m | a`), hold
  A 1→2, `HELD_MODIFIER_RELEASE`.

### 2,1 + 2,2 variant (firmware-confirmed: `LShift+X | LShift+X | x...stops | a`)

`keyCode1="2,27" K1A=2 K2A=1; keyCode3="27" K2C=2 K3C=2; keyCode4="4"
K4D=1`.

- Event 1: LShift+X **tap**, no repeat. The `2` is followed by a `1` at
  event 2 (a non-final event), which downgrades the `2` to a tap.
- Event 2: the `K2A=1` LShift+X tap; row C's X hold starts (no Shift),
  so the X repeat is lowercase.
- Event 3: the bare 2-run's last `2`; the X repeat stops.
- Event 4: A tap (lowercase `a`; the X hold has released).
- Engine: `LShift+X | LShift+X X↻ | — | A` (typed
  `LShift+X | LShift+X X↻ | — | a`); holds A no (1→1), C 2→3;
  `NEXT_EVENT_TAP` warning.
- Confirms the **2-followed-by-1 tap** rule and the bare-run
  end-at-last-2 rule.

### 2,1 + 0,0,2,1 variant (firmware-confirmed: `LShift+X | LShift+X | x repeats | a`)

`keyCode1="2,27" K1A=2 K2A=1; keyCode3="27" K3C=2 K4C=1; keyCode4="4"
K4D=1`.

- Event 1: LShift+X tap, no repeat (the `2` is followed by a `1` at
  event 2, a non-final event).
- Event 2: LShift+X tap.
- Event 3: the X `2` holds/repeats (the following `1` is at the **final**
  event, so it does not downgrade the hold).
- Event 4: the same-row `1` is the hold's **release** cell; it does not
  emit an extra X tap. The A action still taps (`a`).
- Engine: `LShift+X | LShift+X | X↻ | A` (typed
  `LShift+X | LShift+X | X↻ | a`); holds A no (1→1), C 3→4;
  `NEXT_EVENT_TAP` warning.
- Confirms the **final-1 release** rule: a `1` at event 4 in the same row
  as an active hold ends it instead of tapping.

### Dead combo start at event 2 (raw probe)

A combo `2` that **starts at event 2 or later** with no preceding 2/3
and no later `3` produces nothing (the earlier raw probe: `LShift+E` at
event 2, K2=2 only → nothing). The engine warns `BARE_COMBO_HOLD` once
at the start and suppresses the continuation cells. A combo bar that
starts at event 1 is valid (the two variants above).

The XML's other items match the mode samples above: MT hold `2,4`
(LShift+A) / click `2,17` (LShift+N), `ValueTime=620`; TGL W (`26`),
`status="1"`.

## Mapping the "W → walk/sprint" goal

| Event | Point | Action | Wire action bytes |
|---|---|---|---|
| A light press | Value1=15 (1.5 mm) | W | `00 1A 00 00` |
| B full press | Value2=36 (3.6 mm) | LShift+W | `13 E1 1A 00` |
| C partial release | Value3=36 | W | `00 1A 00 00` |
| D full release | Value4=15 | (empty; expected to release all) | `00 00 00 00` |

Physical W is slot **46** (row 2, col 2; HID 0x1A). Its keymap entry
becomes `17 00 00 00` for store slot 0:

```
full 0x22 frame, slot 0 (64 bytes):
off  bytes
00   01 22 00 00 00 32 01 0F 24 24 0F 00 1A 00 00 01
10   00 00 00 13 E1 1A 00 00 01 00 00 00 1A 00 00 00
20   00 01 00 00 00 00 00 00 00 00 01 00 00 00 00 00
30   00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00
```

Routing rows: A=`[1,0,0,0]`, B=`[0,1,0,0]`, C=`[0,0,1,0]`,
D=`[0,0,0,1]` (event N runs action N).

This is the canonical DKS example (Wooting's own DKS doc uses exactly
light-press W / bottom-out Shift+W). It is a sensible goal.

## Hardware verification status (2026-11-21)

The keymap entry, frame layout, inline order, and routing-matrix meaning are
vendor-confirmed; the canonical identity routing and the `2`/`3` hold rules
are live-verified above. The behavior engine encodes those rules and marks
the remaining inferred edges.

1. **Is A held?** Verified: value `1` actions tap (~1 ms down/up), even
   while the physical key stays at that depth; OS repeat does not engage.
2. **A→B transition:** Verified for the identity config: both are taps;
   there is no held-key replace edge to observe with all-tap routing.
3. **B→C:** Verified for the identity config: `W` taps at the release
   crossing.
4. **D empty:** The canonical full-travel sequence ends with everything up;
   the isolated empty-D release is still marked inferred.
5. **Routing:** Verified: the identity matrix works; a non-diagonal vendor
   matrix behaves as its rows/columns say. `m68ctl dks explain --payload`
   reports any raw matrix.
6. **Order:** Verified: the vendor capture and our upload put each used
   0x22 slot inline before the keymap packet carrying its `17` entry.
7. **Replace semantics with distinct keys:** Verified in the live samples:
   different-key step sequences and holds fire in slot order. The
   same-key rule is now precise: a `3`-ended bar is downgraded by a later
   same-key action, a bare 2-run bar is not (vendor `LShift+X | LShift+X |
   x | a`), and a same-key action during a bar is shifted by the held
   modifier.

Still open / inferred (the engine labels these): a bar ending at event 4
(`3` at full release), an isolated empty-event release, same-key actions
at a `3`-ended bar's end event, the exact MT `>=` vs `>` boundary, and the
TGL status semantics (status is not in the 0x22 payload).

## Recon artifacts (for the next agent)

- **Store builder:** `ghidra-out/FUN_0047d380_47d380.c` — the whole
  0x22 frame layout above, including the K-field interleave and the
  mode 2/3 branches.
- **Download compiler / 0x28 branch:** `ghidra-out/FUN_00471ce0_471ce0.c`
  — the 0x28 entry (`17 storeIdx 00 00`) around lines 871–886, the
  senior-key item load around lines 357–430, and the zero-fill of the
  remaining DKS slots around lines 1226–1264.
- **SDK XML/record:** `ghidra-out/dks/CWitmodXML_SeniorKey_*.c`
  (`SelectAllInfoItem`, `AddInfoItem`, `GetDKSStrokeStuInfo`,
  `ModifyDKSStrokeStuInfo`); tag-name bytes in
  `ghidra-out/dks/tags_3f3e0.txt` and `tags_ee90.txt`.
- **Vendor UI:** `FUN_0057d450` (Senior Keys retranslate; A–D
  buttons, 1–4 mm graph labels), `FUN_0058bc90` + `FUN_0058c630`
  (`DStrokeConfigView`; edits Value1+Value4), `FUN_0058a790`
  (explain dialog), `FUN_00573d40`/`FUN_005752a0`/`FUN_00577ec0`
  (action-slot bind/clear/combo handlers).
- **K-field proof (superseded):** `tools/FindDisp.java` — scans
  memory-operand displacements; only `FUN_0058c630` touches the item
  record's Value1/Value4, and none of the UI bind/clear handlers write
  K1A..K4D. That is still true — but the K values arrive via the SDK's
  XML load (`SelectAllInfoItem`), and a real DKS capture shows nonzero
  K bytes. Absence of UI writes is not absence of K data.
- **Ghidra project:** `ghidra-work/m68.rep`, headless project name
  `m68` (see memory `m68-ghidra-workflow`).
- **State:** binary-verified + vendor WinDbg Download capture
  (2026-11-21). Live: canonical identity routing, `2`/`3` holds, the
  same-key no-repeat rule, and MT/TGL behavior are verified; the behavior
  engine section labels the remaining inferred edges. The first live
  upload's zero-K frame left W dead, which is why the identity base
  matters.

## Implementation (CLI + web, 2026-11-21)

- `packages/protocol/src/dks.js` — action parser/encoder, 50-byte slot
  builders for all three modes (`buildSeniorSlot`: DKS/MT/TGL),
  `compileDks()` (store indices assigned in physical-slot order, 40-slot
  cap, Fn/empty-slot guards, all-null bindings filtered), and
  `buildProfileKeymap()` (patches `17 <storeIdx> 00 00` into seg 0).
  DKS bindings may carry `repeat: [bool×4]`; the routing is compiled by
  `compileDksRouting()`.
- `packages/protocol/src/dks-behavior.js` — the behavior engine:
  payload/action decoder, intent compiler, DKS simulator, MT/TGL branch
  explainers, warning catalog and confidence labels. `explainSeniorKey`,
  `explainSeniorPayload`, and `explainSeniorIntent` (the last in `dks.js`)
  produce the OS-facing report used by the CLI and the web preview.
- `packages/protocol/src/session.js` `uploadKeymap(map, { dksSlots })`
  — sends each 0x22 slot inline before the keymap packet that carries its
  `17` entry (matching `FUN_00471ce0`), then zero-fills the unused store
  slots after the 0x19 bank.
- `packages/cli` — `dks set --mode dks|mt|tgl` (DKS `--a..--d` and
  `--repeat a,c`; MT `--hold/--click/--time`; TGL `--action`),
  `dks explain KEY` / `dks explain --payload <100-hex>`,
  `dks list/remove/clear/raw/upload/dump`; bindings persist per profile in
  `~/.m68/profiles.json`. A key carries either a remap or a Senior Key
  binding, not both. `dks raw` stores a literal 50-byte payload;
  `dks dump` prints the entry + 64-byte frame + behavior report offline.
- **Web app** — the Keys panel has an **Advanced** tab (DKS/MT/TGL mode
  selector, four DKS stage cards with hold toggles and depths, MT
  hold/click/time, TGL action, live behavior preview/warnings, staged
  bindings, upload). It mirrors the behavior engine and the Download
  frame builder, including the inline 0x22 order; the upload sends the
  whole profile. Remap assignment replaces a Senior Key binding, while
  "reset this key" leaves it alone; swaps prompt first.
- **Profile hydration** — on the first register readback of a connection,
  the web app selects the first profile whose light matches the keyboard;
  if none matches it selects Profile 1, writes the dump there, and shows
  a warning. This prevents the next light edit from clobbering whichever
  profile was selected last.
- `tools/decode_dks.py <windbg.log>` — splits a vendor capture into
  mode/Values/action/K groups and prints the `17` keymap entries.
- Tests: `packages/protocol/test/dks.test.js` (canonical auto-sprint
  frame, action encodings, W+A rejection, store-index order, raw payload,
  conflict guards) and `test/dks-behavior.test.js` (DKS live fixtures,
  MT/TGL payloads and branches, mode dispatch, inferred edges, 50-byte
  parse/round-trip) plus `test/upload.test.js` (inline vs after frame
  order, 40 bank frames, canonical 64-byte frame, pre-write validation).

## Live verification session (2026-11-21, board attached)

Board attached to the Ubuntu VM (`0416:7372`,
`/dev/input/event12-15`). Profile 1 was cleared and the canonical identity
binding uploaded:

```
m68ctl dks set W --a W --b LShift+W --c W --d - --profile 1 --upload
```

The behavior engine predicts all taps: `W` / `LShift+W` / `W`, nothing at
full release, no autorepeat. The keymon capture is pending user input.

Remaining live checks for this session:

1. Canonical identity: confirm the taps and no repeat.
2. `--a W --repeat a --c A`: W held/repeats from light press until bottom
   out, then A taps at release halfway.
3. `--a W --repeat a --c W`: same-key downgrade — W taps at light press and
   again at release halfway; no repeat.
4. MT `--mode mt --hold LShift+W --click W --time 150`: short tap → W;
   hold past 150 ms → held/repeating `LShift+W`, click does not fire.
5. TGL `--mode tgl --action W`: each tap toggles W held/repeating on/off.

After the session, restore profile 0's saved state with
`m68ctl keymap upload --profile 0` (the VM store backup is
`~/.m68/profiles.json.pre-advanced-test`).
