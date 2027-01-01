# Stores to call for their hours

Checked December 31, 2026 and January 1, 2027. These 12 are the only ones left, and only two are at launch stores. Every other branch in [branches.csv](branches.csv) has its normal week, from the retailer's own site. The `source` column is the page each line came from.

Ask: **"What are your store hours for each day of a normal week, not a holiday week?"** At CVS, say you mean the store, not the pharmacy.

"Last seen" is a hint for you. It's old, partial, or from a holiday week, so it isn't in the file. Don't type it in without asking.

## Launch stores: Fridays at two CVS stores

CVS listed 8 AM to 9 PM for Friday at both, the week of New Year's Day, and longer hours every other day. That's probably the holiday, so Friday is blank. Look at their pages again after January 2, or call.

| Store | Number | Phone | Last seen |
| --- | --- | --- | --- |
| **CVS**, 2701 Harbor Blvd Bldg B, Costa Mesa. Only Friday | 8830 | (714) 438-1110 | 8 AM to 9 PM on New Year's Day. The other six days are 8 AM to 11 PM |
| **CVS**, 6775 Quail Hill Pkwy, Irvine. Only Friday | 8869 | (949) 823-8915 | 8 AM to 9 PM on New Year's Day. Most other days are 7 AM to 10 PM |

## What we read, and where

| Stores | What the page showed on December 31 |
| --- | --- |
| Target, all eight | Two weeks, day by day, with New Year's marked as an event. The file has January 3 to 9, which has no event days |
| Target, 3750 Barranca Pkwy, Irvine | Store Pickup, and no Drive Up. The other seven list both, so only this pickup note changed |
| CVS 8881 | Open 24 hours, seven days |
| Sephora, Irvine Spectrum | The normal week, Sunday too, and where curbside is |
| Lowe's, Tustin | The next seven days. Friday was New Year's, so it's blank |
| Ulta, Newport Beach and Irvine | The normal week. Its New Year's hours were marked "Special Hours" and aren't in the file |

## Later: retailers that are off

None of these can go on sale until you add the retailer to the launch.

| Store | Number | Phone | Last seen |
| --- | --- | --- | --- |
| Kohl's, 14101 Jeffrey Rd, Irvine | 598 | (949) 451-0017 | Holiday hours only |
| Kohl's, 18182 Irvine Blvd, Tustin | 1382 | (714) 544-4910 | 9 AM to 10 PM, Sunday to 9 PM, no date. An older page has later nights |
| Kohl's, 27380 Heather Ridge Rd, Laguna Niguel | 618 | (949) 349-0023 | Holiday hours only |
| Lowe's, 2500 Park Ave, Tustin. Only Friday | 2605 | (714) 913-2663 | 9 AM to 6 PM on New Year's Day. Other weekdays and Saturday are 6 AM to 9 PM |
| Macy's, 101 Newport Center Dr, Newport Beach | 528 | (949) 640-8333 | Mon to Thu 10 to 8, Fri and Sat 10 to 9, Sun 11 to 7, no date |
| Macy's, 3333 Bristol St Ste 6000, Costa Mesa | 523 | (714) 556-0611 | Mon to Sat 10 to 9, Sun 11 to 8, no date |
| Big 5, 2324 Harbor Blvd, Costa Mesa | 19 | (714) 545-0047 | Holiday hours only |
| Big 5, 14250 Culver Dr, Irvine | 517 | (949) 271-4421 | Holiday hours only |
| Big 5, 18621 Main St, Huntington Beach | 431 | (714) 842-1201 | Holiday hours only |
| Big 5, 520 E 1st St, Tustin | 23 | (714) 544-9808 | Mon to Thu 10 to 8:30, Fri 9:30 to 9, Sat 9 to 8:30, Sun 9:30 to 8, marked holiday |

Macy's and Kohl's numbers are the ones in their web addresses. The phone works without them.

## Putting them in

In Admin, open the retailer, tap the branch, tap Change, and type the hours. Or edit its line in `branches.csv` and add the file again. Hours look like `8:00-22:00`, `0:00-24` for all day, or `closed`. Then tick them. No driver is sent to a branch until its address, hours, and pickup spot are all ticked.
