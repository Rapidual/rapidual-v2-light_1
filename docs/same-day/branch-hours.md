# Stores to call for their hours

Checked December 27, 2026. These 24 are the only ones left. Every other branch in [branches.csv](branches.csv) has its normal week, from the retailer's own site.

Ask: **"What are your store hours for each day of a normal week, not a holiday week?"** At CVS and Target, say you mean the store, not the pharmacy.

"Last seen" is a hint for you. It's old, partial, or from a holiday week, so it isn't in the file. Don't type it in without asking.

## Launch stores: 12 calls

| Store | Number | Phone | Last seen |
| --- | --- | --- | --- |
| **CVS**, 1020 Irvine Ave, Newport Beach | 8881 | (949) 642-0122 | Open 24 hours, August 2025 |
| **CVS**, 2701 Harbor Blvd Bldg B, Costa Mesa | 8830 | (714) 438-1110 | 8 AM to 11 PM daily, July 2025 |
| **CVS**, 6775 Quail Hill Pkwy, Irvine | 8869 | (949) 823-8915 | 7 AM to 10 PM, Sunday to 9 PM, no year |
| **Target**, 13200 Jamboree Rd, Irvine | 1238 | (714) 838-1209 | Closes at 11 PM, no date |
| **Target**, 4255 Campus Dr Ste A150, Irvine | 3233 | (949) 988-6230 | 8 AM to 10 PM daily in January. Another of its pages says 9 PM |
| **Target**, 900 Spectrum Center Dr, Irvine | 2128 | (949) 885-0114 | Closes at 10 PM, no date |
| **Target**, 3750 Barranca Pkwy, Irvine | 336 | (949) 857-8337 | Closes at 10 PM, no date |
| **Target**, 3030 Harbor Blvd Ste A, Costa Mesa | 1293 | (714) 979-0372 | 7 AM to 10 PM daily, in a November |
| **Target**, 289 E 17th St, Costa Mesa | 3391 | (949) 763-2392 | 8 AM to 10 PM, no date |
| **Target**, 9882 Adams Ave, Huntington Beach | 2051 | (714) 849-1814 | 8 AM to 10 PM, no date |
| **Target**, 19041 Beach Blvd, Huntington Beach | 3422 | (714) 274-6902 | Closes at 10 PM. Its pages say both 7 and 8 AM |
| **Sephora**, 868 Spectrum Center Dr, Irvine. Only Sunday | 1230 | (949) 316-3990 | Nothing for Sunday. It's closed that day in the file until you ask |

## Later: retailers that are off

None of these can go on sale until you add the retailer to the launch.

| Store | Number | Phone | Last seen |
| --- | --- | --- | --- |
| Kohl's, 14101 Jeffrey Rd, Irvine | 598 | (949) 451-0017 | Holiday hours only |
| Kohl's, 18182 Irvine Blvd, Tustin | 1382 | (714) 544-4910 | 9 AM to 10 PM, Sunday to 9 PM, no date. An older page has later nights |
| Kohl's, 27380 Heather Ridge Rd, Laguna Niguel | 618 | (949) 349-0023 | Holiday hours only |
| Lowe's, 2500 Park Ave, Tustin | 2605 | (714) 913-2663 | Opens at 6, Sunday at 7. Its pages disagree on closing: 9 or 10, Sunday 8 or 9 |
| Macy's, 101 Newport Center Dr, Newport Beach | 528 | (949) 640-8333 | Mon to Thu 10 to 8, Fri and Sat 10 to 9, Sun 11 to 7, no date |
| Macy's, 3333 Bristol St Ste 6000, Costa Mesa | 523 | (714) 556-0611 | Mon to Sat 10 to 9, Sun 11 to 8, no date |
| Ulta, 427 Newport Center Dr, Newport Beach | 620 | (949) 640-0726 | Special hours every day through January 1 |
| Ulta, 13676 Jamboree Rd, Irvine | 736 | (714) 573-2675 | Special hours every day through January 1 |
| Big 5, 2324 Harbor Blvd, Costa Mesa | 19 | (714) 545-0047 | Holiday hours only |
| Big 5, 14250 Culver Dr, Irvine | 517 | (949) 271-4421 | Holiday hours only |
| Big 5, 18621 Main St, Huntington Beach | 431 | (714) 842-1201 | Holiday hours only |
| Big 5, 520 E 1st St, Tustin | 23 | (714) 544-9808 | Mon to Thu 10 to 8:30, Fri 9:30 to 9, Sat 9 to 8:30, Sun 9:30 to 8, marked holiday |

Macy's and Kohl's numbers are the ones in their web addresses. The phone works without them.

## Putting them in

In Admin, open the retailer, tap the branch, tap Change, and type the hours. Or edit its line in `branches.csv` and add the file again. Hours look like `8:00-22:00`, `0:00-24` for all day, or `closed`. Then tick them. No driver is sent to a branch until its address, hours, and pickup spot are all ticked.
