#!/usr/bin/env python3
"""Decode DKS / SeniorKey wire data from a WinDbg log (notes/19).

Usage: python3 tools/decode_dks.py <windbg.log>

Prints every nonzero 0x22 slot payload split into mode / Value1..4 /
action bytes / K bytes, the `17 <storeIdx>` keymap entries in both 0x18
segments, and where the first slot's 0x22 frame lands relative to the
seg-0 keymap packets.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from parse_windbg import parse  # noqa: E402


def parse_slot(payload):
    return {
        "mode": payload[0],
        "values": list(payload[1:5]),
        "actions": [payload[5 + i * 8:9 + i * 8].hex() for i in range(4)],
        "k": [payload[9 + i * 8:13 + i * 8].hex() for i in range(4)],
    }


def main(path):
    frames = parse(path)
    print(f"frames: {len(frames)}")

    slots = [f for f in frames if f[1] == 0x22]
    print(f"0x22 frames: {len(slots)}")
    for f in slots:
        if not any(f[6:56]):
            continue
        s = parse_slot(f[6:56])
        print(f"\n0x22 slot {f[2]}  header={f[:6].hex()}  mode={s['mode']} values={s['values']}")
        print(f"  payload={f[6:56].hex()}")
        for i, (action, k) in enumerate(zip(s["actions"], s["k"])):
            print(f"  {chr(65 + i)} action={action}  K={k}")

    for seg in (0, 2):
        pkts = sorted(
            (f for f in frames if f[1] == 0x18 and f[2] == seg),
            key=lambda f: f[4],
        )
        if not pkts:
            continue
        payload = b"".join(p[6:6 + p[5]] for p in pkts)
        print(f"\n0x18 seg{seg}: {len(payload) // 4} entries")
        for slot in range(len(payload) // 4):
            e = payload[slot * 4:slot * 4 + 4]
            if e[0] == 0x17:
                print(f"  slot {slot} -> {e.hex()}  (DKS store {e[1]})")

    order = [(i, f[1]) for i, f in enumerate(frames) if f[1] in (0x18, 0x22)]
    print("\nfirst 0x18/0x22 frames:", [(i, hex(cmd)) for i, cmd in order[:16]])


if __name__ == "__main__":
    main(sys.argv[1])
