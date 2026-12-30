# Branch hours: what's confirmed, and who to call

Checked December 27, 2026, against each retailer's own store page. This goes with [branches.csv](branches.csv).

**The rule.** Hours go in the file only when the retailer's own page showed its normal week, live, on the day we looked. A page that showed holiday hours, or an old saved copy, doesn't count. Those are below with what the page said, so the call takes one minute. **The "last seen" column is a hint for the caller. Don't type it in without asking.**

Even with hours in the file, no driver is sent to a branch until a person ticks its address, hours, and pickup spot in Admin.

## Filled in today

| Branch | Hours | Where it says so |
| --- | --- | --- |
| **Sephora**, 3333 Bristol St Ste 1808, Costa Mesa (launch) | Mon to Thu 10 to 8, Fri and Sat 10 to 9, Sun 11 to 7 | Its page on sephora.com |
| Costco, 27220 Heather Ridge Rd, Laguna Niguel | Mon to Fri 10 to 8:30, Sat 9:30 to 7, Sun 10 to 6 (regular members) | Its page on costco.com, dated that day |
| Nordstrom, 901 Newport Center Dr, Newport Beach | Mon to Sat 10 to 8, Sun 11 to 6 | Its page on nordstrom.com, which lists holiday hours apart |

## Call first: launch branches

Ask: **"What are the front-store hours, not the pharmacy's, for each day of a normal week?"**

| Branch | Phone | Last seen |
| --- | --- | --- |
| **CVS #8881**, 1020 Irvine Ave, Newport Beach 92660 | (949) 642-0122 | Open 24 hours, on a saved copy of its page from August 2025 |
| **CVS #8830**, 2701 Harbor Blvd Bldg B, Costa Mesa 92626 | (714) 438-1110 | 8 AM to 11 PM daily, on a saved copy from July 2025 |
| **CVS #8869**, 6775 Quail Hill Pkwy, Irvine 92603 | (949) 823-8915 | Mon to Sat 7 AM to 10 PM, Sun 7 AM to 9 PM, on a saved copy from a June |
| **Sephora**, 868 Spectrum Center Dr, Irvine 92618 | (949) 316-3990 | Sunday only. The other six days are in the file. Until then it loads as closed on Sunday |

**The eight Target branches** have hours in the file, but they came from a store directory (storelocators.com), not from Target. Check each against target.com before you tick its hours:

13200 Jamboree Rd, 4255 Campus Dr, 900 Spectrum Center Dr, and 3750 Barranca Pkwy in Irvine. 3030 Harbor Blvd and 289 E 17th St in Costa Mesa. 9882 Adams Ave and 19041 Beach Blvd in Huntington Beach.

## Later: retailers that are off

None of these can go on sale until you add the retailer to the launch, so they can wait.

| Branch | Phone | Last seen, and why it isn't in the file |
| --- | --- | --- |
| Kohl's, 14101 Jeffrey Rd, Irvine 92620 | (949) 451-0017 | Its page showed Christmas week |
| Kohl's, 18182 Irvine Blvd, Tustin 92780 | (714) 544-4910 | Mon to Thu 9 to 10, Fri and Sat 9 to 11, Sun 9 to 10, on a saved copy from November 3 |
| Kohl's, 27380 Heather Ridge Rd, Laguna Niguel 92677 | (949) 349-0023 | Its page showed New Year's week |
| Lowe's #2605, 2500 Park Ave, Tustin 92782 | Look it up | Mon to Sat 6 to 10, Sun 7 to 9. Two of its pages agree, and neither is dated |
| Macy's, 101 Newport Center Dr, Newport Beach 92660 | (949) 640-8333 | Its page showed Christmas week. Its normal days said Mon to Wed 10 to 8, Sun 11 to 8 |
| Macy's, 3333 Bristol St Ste 6000, Costa Mesa 92626 | (714) 556-0611 | Longer December hours, on a saved copy from December 14 |
| Nordstrom Rack, 2961 El Camino Real, Tustin 92782 | Look it up | No page we could read |
| Ulta, 427 Newport Center Dr, Newport Beach 92660 | (949) 640-0726 | Every day on its page was marked Special Hours |
| Ulta, 13676 Jamboree Rd, Irvine 92602 | (714) 573-2675 | Every day on its page was marked Special Hours |
| Walgreens, 5695 Alton Pkwy, Irvine 92618 | (949) 726-0716 | Closes at 10 PM. Its own pages disagree on when it opens |
| Walgreens, 19001 Brookhurst St, Huntington Beach 92646 | (714) 593-1352 | Closes at 11 PM. No opening time |
| Big 5, 2324 Harbor Blvd, Costa Mesa 92626 | (714) 545-0047 | No page we could read |
| Big 5, 14280 Culver Dr, Irvine 92604 | (949) 271-4421 | No page we could read |
| Big 5, 18621 Main St, Huntington Beach 92648 | (714) 842-1201 | No page we could read |
| Big 5, 520 E 1st St, Tustin 92780 | (714) 544-9808 | No page we could read |

Nordstrom at 3333 Bristol St Ste 7000 has hours from the same store directory as Target, so check that one too.

## Putting them in

In Admin, open the retailer, tap the branch, tap Change, and type the hours. Or edit the line in `branches.csv` and add the file again: it updates that branch and leaves the rest alone. Hours look like `8:00-22:00`, `0:00-24` for all day, or `closed`. Changing a branch's hours unticks them, so somebody looks once more.

The other hours in the file were read in the last week of December. If a store runs longer or shorter hours for the holidays, its line may be off. Look again after January 4.
