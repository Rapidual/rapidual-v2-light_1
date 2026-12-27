# Buying by branch

Migration 0136. Off until `buyer_queue` says on. It's the **By branch** tab in Admin, **Same-day stores**. The list by order stays as it is.

## What it does

- **One card per branch and delivery time.** Every order there with money held and something still to buy. Test orders get their own card, marked TEST ORDERS.
- **Most urgent first.** An order nobody has started is due when it has to be started. A started one is due at the door: when their laundry gets there, or by 6 PM. Amber at 45 minutes, red when late.
- **Start all.** Starts every order on the card. One someone else has, or that was just canceled, is left out, and it says why.
- **One shelf list.** Two customers wanting the same towel is one line, with how many go to each. **Found** is saved on the server, so two people don't look for the same thing.
- **It's out.** Pick one replacement and every customer who wanted it is asked at once. Each one answers for themselves.
- **A timer on every question.** When it hits zero the item is left out. The server decides that within a minute, not the phone.
- **Check out, one order at a time.** Each customer pays their own receipt, and never more than their own hold, so orders are never bought on one receipt.
- **The receipt has to add up.** Photo first. Then each price, the tax, and the total off the paper. If those don't match, it says by how much, and the card isn't charged. It also says how far the receipt is from the total you checked.

## What it doesn't do

- It doesn't read the receipt from the photo. A person types it, and a second number catches a slip.
- It doesn't place the order on the store's site. A person does, as before.

## Turn it on

1. Apply 0136. No Edge Function changes.
2. Set `buyer_queue` to `{"enabled": true}`, or add your own id to `testers` first.
