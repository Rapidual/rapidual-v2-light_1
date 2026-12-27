# Every bag, at every hand-off

A bag has its own tag. Two customers' bags can't trade places, because each hand-off scans the tag against the order it belongs to.

| Hand-off | Who scans | What stops a mix-up | Switch |
|---|---|---|---|
| Customer's door | Driver | A tag from another order is refused, and the phone says whose it is. The stop can't finish until every bag is scanned | Always on |
| Into WashHQ | WashHQ | A bag nobody picked up can't come in. The count can't start until every bag is in | Always on |
| Out of the wash | WashHQ | Each clean bag is scanned out | `laundry_care.outtake` |
| Into the driver's car | Driver | A bag that isn't on their route, or isn't clean, stays. The driver can't start a return until every bag for it is in the car | `bag_checks` |
| Customer's door, back | Driver | Same as the first door. Delivered only when every bag is scanned | Always on |

- **A driver can't move a bag without scanning it.** The app always scanned, but the server took the driver's word. Since 0134 it doesn't.
- **Moved to another driver?** They load the bags again. The first driver's scans don't count for them.
- **Something's wrong with a bag?** "Problem?" always works. No scan is needed to report one.
- **No signal?** Scans, photos and finished stops wait on the phone in order and go when it's back. The same checks run on the phone meanwhile. A photo that never arrives doesn't hold up the delivery.
- **Directions** open in Apple Maps, Google Maps, or Waze.

To turn it on: Admin, Account, Switches, **Every bag, into the car**. Do it when drivers have the new build. An older one has no way to load, so it can't start a return.
