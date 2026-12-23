"""CI-only. Point record_stripe_mismatch at a lease the event does not hold."""
from pathlib import Path
import sys

path = Path(sys.argv[1])
text = path.read_text()
old = "    lease,\n  };\n  try {\n    const args = chargeRejectArgs(input);"
new = "    lease: \"00000000-0000-4000-8000-000000000099\",\n  };\n  try {\n    const args = chargeRejectArgs(input);"
if old not in text:
    raise SystemExit("mutant anchor missing")
path.write_text(text.replace(old, new, 1))
