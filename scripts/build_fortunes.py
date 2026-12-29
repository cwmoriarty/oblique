#!/usr/bin/env python3
"""Build and validate CC0 fortune decks, .dat indexes, and web deck bundles."""

import argparse
import json
import re
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DECKS = ["field-deck", "tactics-deck"]
WEB_TARGETS = [
    ("field-deck", ROOT / "docs" / "deck-data.js", "FIELD_DECK"),
    ("tactics-deck", ROOT / "docs" / "tactics" / "tactics-data.js", "TACTICS_DECK"),
]


def normalize(text: str) -> str:
    return " ".join(re.sub(r"[^a-z0-9]+", " ", text.lower()).split())


def parse_fortunes(path: Path) -> list[str]:
    lines = path.read_text(encoding="utf-8").splitlines()
    entries: list[str] = []
    buf: list[str] = []
    for line in lines:
        if line == "%":
            entries.append("\n".join(buf))
            buf = []
        else:
            buf.append(line)
    if buf:
        entries.append("\n".join(buf))
    return entries


def build_dat(src_path: Path, version: int = 2) -> bytes:
    """Generate a fortune strfile v2 .dat binary (big-endian)."""
    data = src_path.read_bytes()
    delim = b"%"
    lines = data.splitlines(keepends=True)
    offsets: list[int] = []
    lengths: list[int] = []
    pos = 0
    cur_start = 0
    cur_len = 0
    for line in lines:
        if line.rstrip(b"\r\n") == delim:
            if cur_len > 0 or offsets or pos > 0:
                offsets.append(cur_start)
                lengths.append(cur_len)
            pos += len(line)
            cur_start = pos
            cur_len = 0
        else:
            cur_len += len(line)
            pos += len(line)
    if cur_len > 0:
        offsets.append(cur_start)
        lengths.append(cur_len)
    offsets.append(pos)

    numstr = len(lengths)
    longlen = max(lengths) if lengths else 0
    shortlen = min(lengths) if lengths else 0
    header = struct.pack(">5Ic3x", version, numstr, longlen, shortlen, 0, delim)
    table = struct.pack(f">{len(offsets)}I", *offsets)
    return header + table


def generate_web_deck_js(deck_name: str, global_name: str) -> str:
    entries = parse_fortunes(ROOT / deck_name)
    return f"window.{global_name} = " + json.dumps(entries, indent=2, ensure_ascii=False) + ";\n"


def cmd_build() -> int:
    for deck_name, out_path, global_name in WEB_TARGETS:
        if out_path.parent.exists() and (ROOT / deck_name).exists():
            out_path.write_text(generate_web_deck_js(deck_name, global_name), encoding="utf-8", newline="\n")
    for name in DECKS:
        src = ROOT / name
        dst = ROOT / f"{name}.dat"
        dat = build_dat(src, version=2)
        dst.write_bytes(dat)
        _, numstr, _, _, _, _ = struct.unpack(">5Ic3x", dat[:24])
        print(f"built {name:12s} ({numstr:3d} cards, {len(dat):4d}B .dat)")
    return 0


def cmd_check() -> int:
    errors: list[str] = []

    for deck_name, out_path, global_name in WEB_TARGETS:
        if out_path.parent.exists() and (ROOT / deck_name).exists():
            if not out_path.exists() or out_path.read_text(encoding="utf-8") != generate_web_deck_js(deck_name, global_name):
                errors.append(f"{out_path.relative_to(ROOT)} is out of sync with {deck_name} (run `make`)")

    parsed: dict[str, list[str]] = {}
    for name in DECKS:
        src = ROOT / name
        dat_path = ROOT / f"{name}.dat"
        if not src.exists():
            errors.append(f"missing {name}")
            continue

        raw = src.read_text(encoding="utf-8")
        if "\r" in raw:
            errors.append(f"{name}: contains CRLF line endings")
        if not raw.endswith("\n%\n"):
            errors.append(f"{name}: must end with '\\n%\\n'")

        entries = parse_fortunes(src)
        parsed[name] = entries
        seen: set[str] = set()
        for idx, entry in enumerate(entries, 1):
            if not entry.strip():
                errors.append(f"{name}: empty entry at #{idx}")
            k = entry.strip().lower()
            if k in seen:
                errors.append(f"{name}: duplicate entry #{idx}: {entry!r}")
            seen.add(k)

        expected_dat = build_dat(src, version=2)
        if not dat_path.exists():
            errors.append(f"missing {name}.dat")
        elif dat_path.read_bytes() != expected_dat:
            errors.append(f"{name}.dat is out of sync with {name} (run `make`)")
        else:
            _, numstr, _, shortlen, _, _ = struct.unpack(">5Ic3x", expected_dat[:24])
            if numstr != len(entries):
                errors.append(f"{name}.dat: numstr={numstr} != {len(entries)} entries")
            if shortlen < 2:
                errors.append(f"{name}.dat: suspiciously short entry (shortlen={shortlen})")

    if len(parsed) == 2:
        fd = parsed["field-deck"]
        td = parsed["tactics-deck"]
        fd4 = {tuple(normalize(s).split()[i:i+4]) for s in fd for i in range(len(normalize(s).split()) - 3)}
        overlaps = [s for s in td if any(tuple(normalize(s).split()[i:i+4]) in fd4 for i in range(len(normalize(s).split()) - 3))]
        if overlaps:
            errors.append(f"4-gram overlap between field-deck and tactics-deck: {overlaps}")

    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1

    print(f"OK: validated {len(DECKS)} CC0 fortune decks and .dat indexes.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate decks and .dat files")
    args = parser.parse_args()
    return cmd_check() if args.check else cmd_build()


if __name__ == "__main__":
    raise SystemExit(main())
