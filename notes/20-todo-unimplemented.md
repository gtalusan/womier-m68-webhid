# 20 — TODO / unimplemented

Living list of open verification and implementation work. The spec and
behavior notes record current knowledge; this file tracks what is not
settled or not built. Add new items here instead of leaving TODO prose
in the notes.

## Protocol

- [ ] Isolate the effect of the 0x17 "sync-ish" frame sent at session
  start and every ~150 chunks.
- [ ] Determine the purpose of the 0x01 keepalive (the device ACKs with
  an echo 0x01).
- [ ] Determine sleep-time (0x14) unit semantics.
- [ ] Determine the HE sensitivity value scale.
- [ ] Characterize the 22 custom-layout flags (0x0E).
- [ ] Characterize the 0x0A mode list's extra dark id 0x11.

## Senior Keys (DKS / MT / TGL)

- [ ] Verify the MT threshold boundary: is the hold branch `>=` or `>`
  ValueTime? The engine reports both branches and the configured
  threshold; the comparison is inferred.
- [ ] Verify a `3` on event 4 (full release): the model releases the
  hold at full release.
- [ ] Verify an isolated empty-event release (a `3` or a single `2` with
  no active hold) is a no-op.
- [ ] Verify same-key actions at a `3`-ended bar's **end** event. The
  engine treats the bar end as still held and downgrades only actions
  after it.
- [ ] Test modifier-only actions (`13 <mod> 00 00`): wire-expressible,
  vendor UI requires a key, firmware behavior unknown.
- [ ] Confirm TGL `status` semantics: the SDK record's status field is
  not in the 0x22 payload; the observed model is tap-to-toggle.
- [ ] Upload the intent compiler's stage-3 hold + stage-4 action path
  (`[0,0,2,1]`) and confirm it matches the vendor XML behavior end to
  end. The routing shape itself is firmware-confirmed.

## Macros / keymap

- [ ] Hardware-test the 0x19 macro content with a real macro (the
  compiler and golden frames are verified; playback modes 2/3 still need
  a live test — notes/15).
- [ ] Hardware-test combo/shortcut/disable/light-event keymap entries.
- [ ] Run `keymap upload --minimal` (seg 0 only) to determine whether
  the FN seg[2] and zero banks are required.
- [ ] Determine whether a keymap read-back command exists.
- [ ] Optional: count/dump post-upload ACKs (informational; the CLI
  drains either way).
- [x] Implement the macro CLI/webapp compilers (notes/15): named
  per-profile library, macro recorder + timeline, per-key play mode,
  0x19 bank inline upload, JSON import/export.
- [ ] Text/emoji key bindings: **host-side only** — the board stores no
  text; the vendor app pastes from the clipboard. Our keymap entry
  `16 00 00 <keyCode>` alone is a dead key. A resident host agent (not
  WebHID) would be needed. Static analysis is in notes/21; the
  notification report shape still needs a USB capture.

## Device settings

- [ ] Characterize what the polling-rate setting throttles (the USB
  endpoint interval does not change) and measure the scan/report cadence
  at 8K vs 1K.
- [ ] Optional: probe whether 125/250/500 are accepted as rate codes.
  The CLI rejects them; restore a known value afterwards.
- [ ] Implement anti-shake/sensitivity **setters** (only read-only
  queries exist for sub 4/10).
- [ ] Live-test the web app's Device → Polling rate row over WebHID.
- [ ] Confirm whether the device ACKs the polling-rate setter.
- [ ] Confirm whether polling rate is device-wide or per-profile.
- [ ] Investigate the app's `rateOfReturnNumDel` slot.

## HE tuning

- [ ] Test per-key sensitivity persistence across a replug.
- [ ] Decode quick-trigger-only (`selMode=12`) and both (`selMode=13`).
- [ ] Re-check the all-keys multi-QT grouping path on hardware.
- [ ] Add multi-key selection (arbitrary subset) to the Tune UI.
- [ ] Prove the exact sub-4 reset-anchor semantics (global default vs
  range anchor).

## Web app

- [ ] Mode-icon UI swap (`web/assets/icons/`, `web/assets/resource-map.json`).
- [ ] Close the remaining cosmetic deltas from the faithful-render work
  (notes/13).
- [ ] Confirm Fn-combo media keys arrive on the Consumer Control
  collection.
- [ ] Capture the vendor's custom-keys page to find the trigger that
  lets key reports reach the app over WebHID.
