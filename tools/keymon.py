#!/usr/bin/env python3
"""Live key-state monitor for the M68 HE on Linux (evdev) — DKS aid.

Reads the kernel's input events for the keyboard (VID 0416 / PID 7372)
and prints every key down/up plus the currently-held set. Run it in one
SSH session while uploading DKS config from another:

    sudo python3 tools/keymon.py

Needs read access to /dev/input/event* (root, or a user in the `input`
group). The DKS behavior we are checking (replace vs add transitions,
partial-release return, empty-event behavior, D release) is visible
here as key up/down transitions.
"""
import os
import re
import select
import struct
import sys
import time

VID = "0416"
PID = "7372"
EV_KEY = 0x01
EVENT = struct.Struct("llHHi")  # struct input_event on 64-bit Linux

# Linux input-event-codes (the ones the DKS tests care about, plus a
# decent keyboard set so unknown keys are not noise).
NAMES = {
    1: "Esc", 2: "1", 3: "2", 4: "3", 5: "4", 6: "5", 7: "6", 8: "7",
    9: "8", 10: "9", 11: "0", 12: "Minus", 13: "Equal", 14: "Backspace",
    15: "Tab", 16: "Q", 17: "W", 18: "E", 19: "R", 20: "T", 21: "Y",
    22: "U", 23: "I", 24: "O", 25: "P", 26: "LeftBrace", 27: "RightBrace",
    28: "Enter", 29: "LCtrl", 30: "A", 31: "S", 32: "D", 33: "F", 34: "G",
    35: "H", 36: "J", 37: "K", 38: "L", 39: "Semicolon", 40: "Apostrophe",
    41: "Grave", 42: "LShift", 43: "Backslash", 44: "Z", 45: "X", 46: "C",
    47: "V", 48: "B", 49: "N", 50: "M", 51: "Comma", 52: "Dot",
    53: "Slash", 54: "RShift", 55: "KpAsterisk", 56: "LAlt", 57: "Space",
    58: "CapsLock", 59: "F1", 60: "F2", 61: "F3", 62: "F4", 63: "F5",
    64: "F6", 65: "F7", 66: "F8", 67: "F9", 68: "F10", 69: "NumLock",
    70: "ScrollLock", 71: "Kp7", 72: "Kp8", 73: "Kp9", 74: "KpMinus",
    75: "Kp4", 76: "Kp5", 77: "Kp6", 78: "KpPlus", 79: "Kp1", 80: "Kp2",
    81: "Kp3", 82: "Kp0", 83: "KpDot", 87: "F11", 88: "F12",
    96: "KpEnter", 97: "RCtrl", 98: "KpSlash", 99: "SysRq", 100: "RAlt",
    102: "Home", 103: "Up", 104: "PageUp", 105: "Left", 106: "Right",
    107: "End", 108: "Down", 109: "PageDown", 110: "Insert",
    111: "Delete", 113: "Mute", 114: "VolDown", 115: "VolUp",
    119: "Pause", 125: "LGui", 126: "RGui", 127: "Compose",
    163: "MediaNext", 164: "MediaPrev", 165: "MediaStop",
    166: "MediaPlayPause", 172: "MediaHome", 173: "MediaRefresh",
    217: "Search", 240: "BrightnessUp", 241: "BrightnessDown",
}


def key_name(code):
    return NAMES.get(code, f"key{code}")


def find_devices():
    """Return (event path, name) for the M68, preferring the kbd node."""
    try:
        text = open("/proc/bus/input/devices", encoding="utf-8", errors="replace").read()
    except OSError as e:
        sys.exit(f"cannot read /proc/bus/input/devices: {e}")
    found = []
    for block in text.split("\n\n"):
        m = re.search(r"Vendor=([0-9a-fA-F]{4}) Product=([0-9a-fA-F]{4})", block)
        if not m or m.group(1).lower() != VID or m.group(2).lower() != PID:
            continue
        name = re.search(r'N: Name="(.*)"', block)
        handlers = re.search(r"H: Handlers=(.*)", block)
        ev = re.search(r"\bevent(\d+)\b", handlers.group(1) if handlers else "")
        if not ev:
            continue
        found.append((
            f"/dev/input/event{ev.group(1)}",
            name.group(1) if name else "?",
            handlers.group(1) if handlers else "",
        ))
    kbd = [d for d in found if " kbd" in f" {d[2]} "]
    return kbd or found


def held_line(held):
    return " ".join(key_name(c) for c in sorted(held)) or "-"


def main():
    devices = find_devices()
    if not devices:
        sys.exit(
            "M68 HE (0416:7372) not found in /proc/bus/input/devices — "
            "attach it to the VM (Parallels USB passthrough) and retry"
        )
    fds = {}
    for path, name, handlers in devices:
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
        except OSError as e:
            sys.exit(f"cannot open {path}: {e} (run with sudo or join the input group)")
        fds[fd] = (path, name)
        print(f"monitoring {path}  {name!r}  [{handlers.strip()}]")
        sys.stdout.flush()
    print("press keys on the M68; Ctrl-C to stop\n")
    sys.stdout.flush()

    held = set()
    t0 = time.monotonic()
    try:
        while True:
            ready, _, _ = select.select(list(fds), [], [], 0.5)
            for fd in ready:
                try:
                    data = os.read(fd, EVENT.size * 128)
                except BlockingIOError:
                    continue
                for off in range(0, len(data) - EVENT.size + 1, EVENT.size):
                    _sec, _usec, etype, code, value = EVENT.unpack_from(data, off)
                    if etype != EV_KEY:
                        continue
                    if value == 1:
                        held.add(code)
                        what = "down"
                    elif value == 0:
                        held.discard(code)
                        what = "up"
                    elif value == 2:
                        what = "repeat"
                    else:
                        continue
                    elapsed = time.monotonic() - t0
                    print(f"[{elapsed:8.3f}] {key_name(code):<12} {what:<6} held: {held_line(held)}")
                    sys.stdout.flush()
    except KeyboardInterrupt:
        print("\nstopped")
    finally:
        for fd in fds:
            os.close(fd)


if __name__ == "__main__":
    main()
