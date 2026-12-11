# Backend

## Migration numbers

`scripts/required-migration-versions.txt` is the list of migration versions. It starts at `0001` and has no missing integers. `scripts/migration_order.py` reads that file. `scripts/apply-migrations.sh` and `scripts/apply_migs.py` both use it, including in `--check-only`. The list is the only source of version numbers and statuses.

A plain line such as `0024` is required. Before a higher number is applied, that version must already be recorded on the target or present as a file in this checkout. A hole that is in neither place is a gap, and check-only exits 1 and names it.

A line such as `0023 retired` keeps that number in the sequence. Gap checks skip a retired number forever. Any file with that number is refused in one line. A retired number is never reused.

A number is never reused or applied out of order once a higher number exists on hosted. A new migration always takes the next number at the end of the list, added in the same commit as its file.

A malformed line, a duplicate number, or an unknown status exits 1 with one line. It does not print a traceback.

`python3 scripts/migration_order.py` checks that the list is contiguous from `0001` and that every file in `supabase/migrations` is on the list and is not retired.
