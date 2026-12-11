#!/usr/bin/env python3
"""Fail if edge or shared source uses a Node global without an explicit node: import.

One checker for the edge graph. It scans supabase/functions and the shared
packages those functions import (packages/shared/src, packages/utils/src).
Tests are skipped. A comment is not code.

process, Buffer, require, __dirname, __filename, setImmediate, and
clearImmediate are allowed only when the same file imports the matching
node: module. A node: import on its own is the opt-in, not a failure.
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
BLOCK = re.compile(r"/\*.*?\*/", re.DOTALL)
NODE_IMPORT = re.compile(r"""(?:from|import)\s*\(?\s*["']node:([a-zA-Z0-9_./-]+)["']""")
GLOBALS = (
    ("process", re.compile(r"\bprocess\s*[.\[]"), ("process",)),
    ("Buffer", re.compile(r"\bBuffer\b"), ("buffer",)),
    ("require", re.compile(r"\brequire\s*\("), ("module",)),
    ("__dirname", re.compile(r"\b__dirname\b"), ("path", "url", "module")),
    ("__filename", re.compile(r"\b__filename\b"), ("url", "path", "module")),
    ("setImmediate", re.compile(r"\bsetImmediate\s*\("), ("timers",)),
    ("clearImmediate", re.compile(r"\bclearImmediate\s*\("), ("timers",)),
)


def code_lines(text: str) -> list[str]:
    stripped = BLOCK.sub("", text)
    lines = []
    for line in stripped.splitlines():
        lines.append(re.split(r"//", line, maxsplit=1)[0])
    return lines


def imported_modules(text: str) -> set[str]:
    return {match.group(1) for match in NODE_IMPORT.finditer(text)}


def main() -> int:
    hits: list[str] = []
    for root in ROOTS:
        if not root.exists():
            continue
        for path in sorted(root.rglob("*.ts")):
            if path.name.endswith(".test.ts") or path.name.endswith(".deno.ts"):
                continue
            text = path.read_text()
            modules = imported_modules(text)
            for number, line in enumerate(code_lines(text), start=1):
                for name, pattern, allowed in GLOBALS:
                    if pattern.search(line) and not modules.intersection(allowed):
                        hits.append(f"{path}:{number}: {name} without a node: import: {line.strip()}")
    if hits:
        print("Node globals need an explicit node: import:", file=sys.stderr)
        print("\n".join(hits), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
