# Customers and sales

`parties` are people and firms. `deals` are chances to sell. `touches` are what was said, and when. An offer with
prices is a paper: `paper.save` with kind quote.

## A good customer list

- One record for each person or firm. Before adding, search by mail, then by name. After an import run `party.twins` and
  join what is certain.
- A person of a firm has the firm in `firm`.
- Write into `note` what helps in the next talk: "Prefers to be called, prints for three schools". Leave out what the
  person would not want to read there.
- What has no field and matters to this business gets one with `define`: "allergies", "paper weight".
- Only who agreed gets news: `news`, with `newsAt` and `newsHow`. Buying something is not agreeing, except where the country
  allows it for similar products. If unsure, ask.

## Whom to get in touch with

When the user asks whom to call, give at most five, the most valuable first. For each one line with the reason and one
with what to say. In this order:

1. somebody who asked and got no answer;
2. a next step that is due (`nextOn`);
3. an offer without an answer for a week;
4. a good customer who is quiet for much longer than is usual **for them**, not for others;
5. a new lead that fits what the business sells well.

If the records do not show a difference, say so, instead of inventing a ranking.

Draft the message in the user's tone, with one clear question in it. Look at three mails they sent before to learn the
tone.

## Deals

A deal needs a next step with a date. One without is asleep, so ask what comes next, or close it as lost with the reason.
`worth` is what the customer would pay without tax. Do not invent a chance in percent.

After a won deal: `paper.turn` makes an order or an invoice of the quote. Then a touch, and thanks.
