# Who can see what

`supabase/tests/0133_locks_and_money_watch.sql` proves this on every PR. It fills a database with two customers, two drivers, WashHQ and an admin. Then as a visitor, the other customer, the other driver, and WashHQ, it:

1. Reads every table and view, looking for anything of the first customer's or driver's.
2. Opens every private file bucket, by name and by listing.
3. Tries to change and delete every row that isn't theirs.
4. Calls every function we expose with every id in the database, and searches the answers.

A new table, bucket, or function is in the test without anyone adding it.

| | Visitor | Another customer | Another driver | WashHQ | Admin |
|---|---|---|---|---|---|
| Orders, addresses, gate codes | No | No | Only their own open stops, and 48 hours after | Names, return days, and how to wash them. No addresses or gate codes | Yes |
| Driver license and insurance photos | No | No | No | No | Yes |
| Health plan proof (Prop 22) | No | No | No | No | Yes |
| Store receipts | No | No | No | No | Yes, and the customer whose order it is |
| Incident reports and photos | No | No | No | No | Yes |
| Door photos | No | No | No | No | Yes, and that customer and driver |
| Pay, payouts, prices we pay | No | No | No | No | Yes |

## What we found and fixed in 0133

None of these showed a stranger someone's data. They let someone do more than their job needs.

| What | Fix |
|---|---|
| A driver could point their stop at any store order | Those fields can't change from the app |
| A driver could type their own accepted, arrived, and done times, which set the pay guarantee | The server writes them |
| A driver kept each customer's name, address, photos, and chat for good | Finished stops close after 48 hours |
| WashHQ could open every stop, with the address and gate code | They get a name and a return day |
| A door photo could name someone else's file | It has to be from their own folder |
| Anyone signed in could rate anyone's order | Only the owner, only once it's delivered |
| A customer could backdate an order, or change its ZIP or driver | Those fields can't change from the app |
| Anyone could ask whether a person owes us money | Only the server can |
| Every setting was readable, with tester ids and fraud limits | Only the pickup windows are |
| Visitors could call functions meant for the server, and had write and truncate grants | Taken away |
| 11 private tables had no row security. Nobody could reach them, but nothing else stopped them | On |
| Bag photos had no size or type limit | 10 MB, JPEG or PNG |

These are always on. They have no switch.

## What this doesn't cover

It runs on a local copy. After a deploy, run `pnpm pilot-smoke` to check the hosted project. Nobody outside has tested it, and that's worth buying before a public launch.
