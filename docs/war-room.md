# The war room

Admin, Account, **War room**. One screen for a live day. Migration 0127. Off until `ops_room` says on.

## Money

With `money_watch` on there is a third tab. See [money-watch.md](money-watch.md).

## Orders

Everything still open, laundry and stores together. What needs someone first is at the top.

| | When |
| --- | --- |
| **Late**, red | Past its time, or Routing says it will be |
| **Due soon**, amber | 45 minutes or less to go. `amber_minutes` in the setting changes it |
| Neither | More time than that, or no set time |

What "due" means, the same as the late alerts:

- A pickup: the end of its own window.
- A return, a store pickup, or a store drop-off: 6 PM.
- A store order nobody has bought yet: the time we promised to start by.
- "Pick up now" has no set time.

The countdown goes by the server's clock and refreshes every 20 seconds. The words say everything the color does.

**Change driver**, then a name. A stop with no driver shows the names right away. A store order's stops all move together. One left open from an earlier day comes to today with its new driver.

## Reports

Every open customer report, low rating, WashHQ flag, and late or failed-payment alert, oldest first, with its photo and the customer's number.

**Send money back** is on any with something left to refund: a reason, an amount, a note, and one last look.

- Never more than the card really paid, less what's gone back already. The database checks, with the order locked, so two people can't pass it together.
- Trying again after a lost answer sends the same refund, not another.
- Who sent it, why, and when are kept, and shown on the report.
- The customer is told once Stripe has it.
- Damage stays at $100 an order for laundry, as published.
- Something missing or broken can also be refunded item by item, on Same-day orders. That still gives back the full price of the item, up to what's left.

Bag counts, rewashes, and damage claims have their own answers, so those open Reports.

## Turning it on

```sql
update app_settings set value = value || '{"testers": ["THEIR-USER-ID"]}' where key = 'ops_room';
update app_settings set value = value || '{"enabled": true}' where key = 'ops_room';
```

`refund-order` and `settle-shop-orders` send the money. Both are already in the deploy list. Laundry refunds also need `admin_console` on.

## Undo

Turn the switch off. `supabase/rollbacks/0127_ops_room.sql` keeps every refund and drops only its reason code.
