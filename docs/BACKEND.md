# Backend

## Migration numbers

Versions come from the files in `supabase/migrations`. The numbers in that directory must form a contiguous sequence from `0001`. `scripts/migration_order.py` is the check. `scripts/apply-migrations.sh` and `scripts/apply_migs.py` both use it, including in `--check-only`.

`scripts/retired-migration-versions.txt` is the only extra list, and it is rarely edited. A line such as `0023  # retired 2026-12-10, Shop renumbered` names a number the sequence may skip. Gap checks skip a retired number forever. A file that uses a retired number is refused. A retired number is never reused.

`0023` is retired. Shop takes the next free number when its PR opens.

A number is never reused or applied out of order once a higher number exists on hosted. Check-only refuses a pending file whose number is lower than the highest version recorded on the target. It also refuses a recorded version that has no file in this checkout. A missing file such as `0010` is a gap in the checkout, and the refusal names `0010`.

A new migration takes the next number at the end of the sequence, added as `supabase/migrations/NNNN_description.sql`. That PR does not edit a required-version list.

A malformed or duplicate line in the retired file, a malformed migration filename, or two files with the same numeric prefix exits 1 with one line. It does not print a traceback.
