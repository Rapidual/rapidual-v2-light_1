#!/usr/bin/env python3
"""Fail if edge function source uses Node-only globals.

Scans supabase/functions and the shared packages those functions import.
Tests are skipped. Comments are not treated as code.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOTS = (
    Path("supabase/functions"),
    Path("packages/shared/src"),
    Path("packages/utils/src"),
)
PATTERNS = (
    ("Buffer", re.compile(r"\bBuffer\b")),
    ("process", re.compile(r"\bprocess\s*[.\[]")),
    ("require", re.compile(r"\brequire\s*\(")),
    ("__dirname", re.compile(r"\b__dirname\b")),
    ("__filename", re.compile(r"\b__filename\b")),
    ("node import", re.compile(r"""(?:from|import)\s*\(?\s*["']node:""")),
)
BLOCK = re.compile(r"/\*.*?\*/", re.DOTALL)


def code_lines(text: str) -> list[str]:
    stripped = BLOCK.sub("", text)
    lines = []
    for line in stripped.splitlines():
        code = re.split(r"//", line, maxsplit=1)[0]
        lines.append(code)
    return lines


def main() -> int:
    hits: list[str] = []
    for root in ROOTS:
        for path in sorted(root.rglob("*.ts")):
            if path.name.endswith(".test.ts"):
                continue
            lines = code_lines(path.read_text())
            for number, line in enumerate(lines, start=1):
                for name, pattern in PATTERNS:
                    if pattern.search(line):
                        hits.append(f"{path}:{number}: {name}: {line.strip()}")
    if hits:
        print("Node-only globals are not allowed in the edge graph:", file=sys.stderr)
        print("\n".join(hits), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
