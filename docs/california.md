# California: drivers and weekly pickups

Migration 0128. For counsel to read before any of it is turned on. This page says what the app does. It isn't legal advice.

| Switch | What it turns on | Law |
| --- | --- | --- |
| `document_gate` | No stop, offer, or shift without a good license and insurance | Our own rule |
| `health_stipend` | The quarterly health stipend | Business and Professions Code 7454 |
| `driver_incidents` | Accident reports | Supports the insurance 7455 requires |
| `autopilot` | Weekly pickups, from 0126 | Business and Professions Code 17600 to 17606 |

All four are off.

## Documents

Admin, Account, **Driver records**, Documents. It shows every driver's license date, insurance date, and whether Stripe can pay them.

- **Look here before turning the gate on.** It says who it would stop.
- A driver who applied in the app already has dates. For one you added by hand, look at both cards and tap **I've seen their cards**. We keep the dates and who saw them. Never a license number.
- With the gate on, giving that driver a stop is refused, with the reason. A stop on a day after their insurance ends is refused too.
- Stops they already have stay theirs. Ops sees how many, and hands them over.
- Reminders go out 30 days before, 7 days before, on the last day, and the day after. Ops hears from 7 days on.
- Payouts not being set up is shown, and never blocks. They're still owed the money.
- If routing gives a stop to someone the gate stops, that write is refused and says why. Routing should skip drivers whose `papers_board` has a `lack`. That's Grok Build's to add.

## The health stipend

Hours are engaged time, the same as pay: from accepting a stop to finishing it.

| Average engaged hours a week, over the quarter | Stipend |
| --- | --- |
| 25 or more | 82% of the average bronze premium, for each month |
| 15 up to 25 | Half of that |
| Under 15 | None |

| Year | Average monthly premium | Full | Half |
| --- | --- | --- | --- |
| 2026 | $706 | $1,736.76 a quarter | $868.38 |
| 2027 | $792 | $1,948.32 a quarter | $974.16 |

The premiums are Covered California's: [2026](https://hbex.coveredca.com/financial-reports/PDFs/2026/Final%20Release%20-%20Proposition%2022%20Average%20Bronze%20Premium%202026_20250825.pdf) and [2027](https://hbex.coveredca.com/data-research/Final%20Release%20-%20Proposition%2022%20Average%20Bronze%20Premium%202027.pdf). From September 1 each year, Driver records asks for the next one.

1. The driver sees their hours and what's left to the next level, and sends a photo of their card or plan letter.
2. Ops approves it, or sends it back with a reason.
3. Once the quarter is over, the stipend goes in the same ledger as pay, one time, and out with the next payout.

The law gives drivers at least 15 days after the quarter to send proof. We take it for 30. It gives us 15 days to pay after the quarter ends, or after the proof if that's later. The card shows that date.

Photos are in the private `driver-health` bucket. Only admins open them. They're deleted with the account.

The plan has to be the driver's own. One from an employer, Medicare, or Medi-Cal doesn't count (7463). Both screens say so.

**For counsel:** how the stipend is reported for tax.

## Accidents

The driver's screen puts 911 first. Then what happened, who's hurt, where, when, others there, and up to six photos.

- Our records add whether they were online, and which stop they were on. An insurer asks this first.
- Every admin hears right away. The notification never says who's hurt or how.
- What the driver wrote can't be changed or deleted, by anyone. Ops adds steps to it: told the insurer, claim number, closed and how it ended.
- Reports stay if the driver deletes their account.

To show drivers who to call:

```sql
update app_settings set value = value || '{"insurer": "NAME", "insurer_phone": "(949) 555-0100"}' where key = 'driver_incidents';
```

**The insurance itself is yours to buy.** Prop 22 requires occupational accident insurance for drivers. The app doesn't provide it, and doesn't check that you have it.

## Weekly pickups

| The law asks for | What the app does |
| --- | --- |
| Clear terms next to the yes | Four short lines above the button: it repeats, what it costs and when we charge, how to stop, when we remind you |
| A yes to those terms, on its own | A box to check, never checked for them. Changing the day or the bags unchecks it. The server refuses without it |
| Something to keep, with how to stop | The same words in their notifications and on the plan screen, with a button to send themselves a copy |
| Proof kept 3 years, or 1 year after it ends | `private.autopilot_agreements`. It outlives the account, and nothing deletes it |
| Stopping online, at will, right away | One tap on the first card. No questions. It works even if we've turned weekly pickups off |
| 7 to 30 days' notice of a higher price | The server notices when the price goes up, tells them, and books nothing at the new price for 8 days |
| A yearly reminder | How often, how much, and how to stop |

Stopping also takes off a pickup that's booked, unless a driver has it. Then it says so.

**Before a price goes up**, a pickup already booked for the next two days would be charged at the new price. Change the price on a day with none booked, or call those customers.

## Turning them on

```sql
update app_settings set value = value || '{"testers": ["THEIR-USER-ID"]}' where key = 'document_gate';
update app_settings set value = value || '{"enabled": true}' where key = 'document_gate';
```

The same for `health_stipend` and `driver_incidents`. `health_stipend` counts hours from finished stops, so it works with `driver_pay` off.

Redeploy `delete-account` so it also removes health photos.

## Undo

Turn the switch off. `supabase/rollbacks/0128_ca_compliance.sql` refuses to run once a stipend is owed or an accident is on file.
