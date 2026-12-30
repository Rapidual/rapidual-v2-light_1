# Order updates and the timeline

Migration 0130. Off until `order_updates` says on.

## The seven steps

| Step | Laundry | Store order | Can wait for 7 AM | Can be turned off |
| --- | --- | --- | --- | --- |
| `order_confirmed` | Pickup booked | We have your order | Yes | Yes |
| `store_purchased` | | Bought, with the total | Yes | Yes |
| `substitution_needed` | | A question, opens the order to answer | No | **No** |
| `driver_en_route` | To pick up, and to bring back | On its way | To pick up, no. Bringing laundry back, yes | Yes |
| `at_washhq` | Scanned in | | Yes | Yes |
| `ready_for_return` | Every bag is clean | | Yes | Yes |
| `delivered_with_photo` | At the door | At the door | Laundry, yes | Yes |

- Each is sent once. The key is the order and the step, so a retry or a second scan can't send another.
- Booked, bought, and clean are new or newly sorted. The rest were already sent, and are now marked with their step.
- Quiet hours are 9 PM to 7 AM. The message is in the app right away, and the phone hears in the morning.
- One they turned off still shows in the app.
- Someone with notifications off now finds every step in the app. Before this, laundry steps weren't kept for them. This needs `send-push` deployed.
- Weekly pickups and "Pick up now" say they're booked in their own words, so they don't get a second one.

## Text and email

When `comms_engine` is on too, the same step is queued for text and email. The dispatcher checks each person's choices first. Texts are off for everyone until they ask. Nothing is queued while it's off, so turning it on doesn't send old news. Two swap questions on one order send one text.

## The timeline

On Track, and on a store order. Every time comes from a scan, a stop, or a receipt. A step nobody recorded has no time, and is never guessed. It looks again every ten seconds while it's on screen, and stops once it's delivered.

## Ops

Admin, Account, **Messages to customers**. What didn't get there is first.

| It says | What it means |
| --- | --- |
| They opened it | They read it in the app |
| Reached their phone | Apple's service took it |
| They don't have notifications on | Call them if it matters |
| Didn't get there | **Send it again** is right there |
| Waiting for morning | Quiet hours |

Sending again is refused when it isn't true anymore, like a question they've answered. Who sent it is kept in `private.update_resends`.

## Turning it on

```sql
update app_settings set value = value || '{"testers": ["THEIR-USER-ID"]}' where key = 'order_updates';
update app_settings set value = value || '{"enabled": true}' where key = 'order_updates';
```

Deploy `send-push` and `comms-dispatcher` first.

## Undo

Turn the switch off, or run `supabase/rollbacks/0130_order_updates.sql`. Messages already sent stay.
