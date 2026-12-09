#!/usr/bin/env python3
"""Build and validate Oblique Strategies fortune files and .dat indexes."""

import argparse
import re
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EDITIONS = ["oblique-ed1", "oblique-ed2", "oblique-ed3", "oblique-ed4", "oblique-ed5"]
ALL_DECKS = EDITIONS + ["oblique-all"]

# Priority order when deduplicating variants for oblique-all (prefers Ed 5, then 3, 2, 1, 4)
DEDUP_ORDER = ["oblique-ed5", "oblique-ed3", "oblique-ed2", "oblique-ed1", "oblique-ed4"]

SPELLING_MAP = {
    "emphasise": "emphasize",
    "humanise": "humanize",
    "mechanicalise": "mechanicalize",
    "colour": "color",
    "centre": "center",
    "judgement": "judgment",
    "honour": "honor",
}


def normalize(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()
    words = [SPELLING_MAP.get(w, w) for w in s.split()]
    return " ".join(words)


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


def generate_all_content() -> str:
    seen: dict[str, str] = {}
    for name in DEDUP_ORDER:
        for entry in parse_fortunes(ROOT / name):
            key = normalize(entry)
            if key and key not in seen:
                seen[key] = entry.strip()
    entries = sorted(seen.values(), key=lambda s: s.lower())
    return "\n%\n".join(entries) + "\n%\n"


def cmd_build() -> int:
    all_path = ROOT / "oblique-all"
    all_path.write_text(generate_all_content(), encoding="utf-8", newline="\n")
    for name in ALL_DECKS:
        src = ROOT / name
        dst = ROOT / f"{name}.dat"
        dat = build_dat(src, version=2)
        dst.write_bytes(dat)
        ver, numstr, longlen, shortlen, flags, delim = struct.unpack(">5Ic3x", dat[:24])
        print(f"built {name:12s} ({numstr:3d} strategies, {len(dat):4d}B .dat)")
    return 0


def cmd_check() -> int:
    errors: list[str] = []

    # Verify oblique-all is up to date
    expected_all = generate_all_content()
    actual_all = (ROOT / "oblique-all").read_text(encoding="utf-8")
    if actual_all != expected_all:
        errors.append("oblique-all is out of sync with editions (run `make`)")

    for name in ALL_DECKS:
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
        seen: set[str] = set()
        for idx, entry in enumerate(entries, 1):
            if not entry.strip():
                errors.append(f"{name}: empty fortune at entry #{idx}")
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

    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1

    print(f"OK: validated {len(ALL_DECKS)} fortune decks and .dat indexes.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate decks and .dat files")
    args = parser.parse_args()
    return cmd_check() if args.check else cmd_build()


if __name__ == "__main__":
    raise SystemExit(main())
