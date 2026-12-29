# Products and stock

`items` have name, number, unit, price, cost, tax, supplier, and `stock` where `counted` is set. If a shop system counts
already, it is the home, and Kami reads it.

- Count only what is worth counting: what runs out and stops the work, or costs much.
- A count has a day. An answer about stock says how old the count is.

## What to order

1. How much goes per day, over the last 28 days, and over the last 7. If these differ much, look why: one large order is
   no trend, and a week without sales because the shelf was empty is no missing demand.
2. How long it lasts, with the higher of the two. Compare it with how long the supplier takes.
3. If it runs out before a delivery can come, say so plainly. If it lasts for the delivery time and two more weeks, there
   is nothing to do.
4. How much: enough for the delivery time and about 60 days at the 28-day rate, then rounded to the supplier's packs.
   Say what it costs, and check with `forecast` if it is a lot.

For something new or with gaps in its sales say "not enough history", and no date.

An order to a supplier is a paper of kind order and a mail with a button. When the goods come, compare them with the order,
change the count, and expect the bill.

If the business makes things from parts, has several stores, or needs lots and serial numbers, this is more than Kami's
list can do well. That is when to recommend ERPNext or the program usual in their trade.
