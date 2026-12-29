# The map of the business

`boxes` are the parts of the business. A box says what goes in, what comes out, who does it, how often, what may go
wrong, and how to tell whether it works. It only describes. The doing is a scheduled task or a person that it names.

Setting up an area puts its box on the map, with numbers. The box `company` stands around all of them.

## Draw it

The user describes the business in a few sentences. Make the boxes from that, at most seven at the top:

1. Follow one order from the first question to the money in the bank. Each place where it changes hands is a box.
2. Name them as the user does: "Kitchen", "The van", "Bookings". Change the text of a ready box instead of adding a
   second one for the same thing.
3. Write `takes` and `gives` with `from` and `to` for other boxes, and `outside` for customers, suppliers, the bank.
   One side is enough. `of` puts a box inside another; for the top it is `company`. `rank` sorts them.
4. What you did not hear but suppose gets `"guess": true`. The user confirms it with a tap in the App Company.

Add a box later when something new shows up in the scheduled tasks, the papers or the mail. Do not ask about the map
for its own sake.

## Give it numbers

A box without a number cannot say that it is in trouble. Add one or two with `box.measure`, from records that are there:
a count of what waits, what is late, what is missing, or how long something takes. The command tries the query before it
keeps it. Give `records` too, so that a tap shows what is behind the number.

`good` and `bad` are the numbers at which nobody has to look and at which somebody must. Suggest them, and say so.

## "How are we doing?" and "Where does it get stuck?"

Run `map`. `stuck` names the measure that is furthest from good; if several are as bad, the first along the flow,
because the later ones wait for it. Then read what is behind it with `map.records`, find out why, and answer in this
order: what is stuck, the two or three records that matter, what you have done or prepared about it. Leave out what is
all right, or say it in half a sentence.
