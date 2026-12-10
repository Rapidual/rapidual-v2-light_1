# Backend

## Migration numbers

`scripts/required-migration-versions.txt` is the list of migration versions. It starts at `0001` and has no missing integers. `scripts/migration_order.py` reads that file. `scripts/apply-migrations.sh` and `scripts/apply_migs.py` both use it, including in `--check-only`.

A plain line such as `0024` is required. Before a higher number is applied, that version must already be recorded on the target or present as a file in this checkout. A hole that is in neither place is a gap, and check-only exits 1 and names it.

A line such as `0023 reserved shop` holds the number and is not a gap. Gap checks skip it. Check-only refuses a pending file whose number is still reserved, for example `0023_qa_placeholder.sql`. The Shop hold-then-capture PR un-reserves `0023` in the same commit that adds its migration file.

`0025` is required because PR #35 adds `0025_laundry_charge_followups.sql`. This checkout does not contain that file. Check-only only looks at lower gaps, so a pending `0024` is not blocked by `0025` being absent here.

### Adding a version

1. Take the next integer after the last line. Do not skip a number and do not reuse one.
2. Add `supabase/migrations/NNNN_description.sql`.
3. In the same commit, append `NNNN` to `scripts/required-migration-versions.txt`.
4. To reserve a number before its file exists, append `NNNN reserved <why>` and do not add the SQL file. The commit that adds the file removes the word `reserved` from that line.
5. Do not hard-code the highest number in `self_check`. The list itself is the bound, and it must stay contiguous from `0001`. Reserved lines are the only numbers the gap check ignores.

`python3 scripts/migration_order.py` checks that the list is contiguous from `0001`, that every file in `supabase/migrations` is on the list, and that no file uses a number that is still reserved.
