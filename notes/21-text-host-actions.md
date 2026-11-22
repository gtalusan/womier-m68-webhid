# 21 — Text / emoji key bindings: host-side only (static analysis)

Status: **static analysis, not hardware-captured.** Feasibility question:
can a key be bound to text — specifically emoji? Summary:

- **On the keyboard: NO.** The firmware never receives or stores the text,
  and there is no text bank/command in the Download protocol. A "Text"
  keymap entry only marks the key as a **host action**.
- **With the vendor app running: YES (code path).** The app receives a
  notification report, looks up the text from its profile XML, copies it
  to the Windows clipboard and injects Ctrl+V. That path is Unicode/UTF-8,
  so non-BMP emoji are representable; they are pasted, not sent over HID.
- **With our current keymap-only tools: NO.** Uploading the 0x16 entry by
  itself produces a key that notifies but types nothing.
- **Possible with a new resident host agent** (not a WebHID page): listen
  for the config-interface notification, map the keyCode to a string, and
  type it with macOS `CGEventKeyboardSetUnicodeString` (or pasteboard +
  Cmd+V under Accessibility permission).

## The keymap entry

operateType 6 Text, 7 Assign Profile and 8 Select App all compile to the
same wire entry (`FUN_00471ce0`, Text branch 0x4738c2):

```
16 00 00 <keyCode>
```

`byte3` is the physical key's **own USB HID usage**, clamped to 0xFF — not
a text index. Example: Insert (slot 38, HID 0x49) → `16 00 00 49`. The
three actions are indistinguishable on the wire; the host app
differentiates them via its profile XML. Earlier notes called this byte
`<x>`; it is the keyCode.

The keymap upload has no text data: 2×0x18 keymaps, 10 zero-filled 0x19
macro slots, 40 zero-filled 0x22 Senior-Keys slots. Text lives only in the
host's XML:

```xml
<item keyCode="73" keyChar="..." operateType="6" repeatNum="1" mode="1"
      Value="Hello 😀"/>
```

`Value` is UTF-8 text, capped at 5000 UTF-16 code units in the vendor UI
(`DKeyWithTextPage`, cap at 0x4367ad ~ 2500 non-BMP emoji). The SDK reads
it into the key record at +0x68.

## The runtime path (host app)

1. HID thread `FUN_004190e0` reads 64-byte reports.
2. `FUN_00460630` forwards `report[1] == 0x20` to `FUN_00462c60`.
3. `FUN_00462c60` requires `report[10] != 0`, takes `report[9]` as the
   keyCode, loads the active profile XML and its `Value` for that key.
4. For operateType 6 it calls `FUN_00462fb0`: `QString::fromUtf8`,
   clipboard `setText`, then `keybd_event(Ctrl+V)`.
   (7 switches profile; 8 `ShellExecuteW` opens an app.)
5. Pressing the key with the app absent should type nothing; whether the
   board still emits the `01 20 …` notification without an app session is
   not yet captured.

## Validation experiment (not yet run)

Bind Insert to `A😀B` in the vendor app, Download, capture USB both ways:
expect `16 00 00 49` at slot 38 and **no** `41 F0 9F 98 80 42` anywhere in
the keymap/macro/Senior-Key banks. With the app running, expect an IN
report `01 20 … 49 <nonzero> …` and a clipboard paste of the emoji. With
the app killed, press again and capture whether the notification still
arrives. A host-agent prototype can then map `[9]` to text and type it.

## References

- `notes/14-keymap-entry-encodings.md:28-30` (entry shape; `<x>` = keyCode)
- `notes/11-key-remap-plan.md:118-120` (operateType 6/7/8)
- `notes/04-hid-protocol.md:35-39,64` (command remap, 0x18 upload)
- `FUN_00471ce0` Text branch 0x4738c2; uploader `FUN_0047bc70`
- `DKeyWithTextPage` 0x435900/0x436470/0x436730/0x436910
- report parser `FUN_00460630` 0x460630; dispatcher `FUN_00462c60`
  0x462c60; text paste `FUN_00462fb0` 0x462fb0
- SDK `CWitmodXML_SelectProFileKeyOperateInfo` 0x100238d0 (Value +0x68)

## Caveats

- The `01 20 … [9]=keyCode [10]!=0` notification shape is inferred from
  the host parser; it has not been captured on the wire yet.
- The emoji paste is code-path-supported, not live-tested; elevated
  windows may reject synthetic Ctrl+V, and the clipboard is overwritten.
- No Unicode-over-HID mechanism exists on this board.
