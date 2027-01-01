"""Version numbers on stdin, one a line. Prints the ones a deploy could reach, comma-separated: everything below the first number that's missing and not retired."""
import sys
from migration_order import load_retired

have = {line.strip() for line in sys.stdin if line.strip()}
retired = load_retired()
out = []
for n in range(1, int(max(have, default="0")) + 1):
    v = f"{n:04d}"
    if v in have:
        out.append(v)
    elif n not in retired:
        break
print(",".join(out))
