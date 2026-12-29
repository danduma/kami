# Quotes, invoices and bills

## Writing one

1. Look the customer up. An invoice needs the legal name and the address, and between firms in the EU the tax number.
2. `paper.save` with kind invoice and the lines. Prices are without tax. A line with an item takes text, unit, price
   and tax from it. `delivered` is the day or the end of the time when it was done, and most countries ask for it.
3. Show the draft in words: who, for what, how much. The App shows the page itself.
4. `paper.issue` gives it the number. After that it never changes. So only do this when the user has said that it is
   right, or asked you to send it.
5. `paper.send` puts the mail before the user, with the PDF and, where there is one, the e-invoice. If
   `missingForEInvoice` lists something, say what is missing and offer to fill it in. The PDF is valid without it where
   the country allows.

Something wrong after issuing: `paper.cancel` makes a credit note, for the whole or for some lines. Then write a new one.
Never tell the user to delete it.

What repeats every month is a `commitment` with flow in and the draft invoice in `template`. `paper.repeat` makes the next draft.

## Who is late

`report` with name open says it. Before a reminder:

- look for money that came in without a match. Reminding somebody who has paid is the worst mistake here;
- several late invoices of one customer make one friendly mail and not four;
- look at how they usually pay. Somebody who is always ten days late and always pays needs no firm words;
- a customer with an open complaint gets an answer to that first.

`paper.send` with reminder gets firmer each time by itself. After the third, suggest a call, then a payment plan, then
what the law of the country offers. Kami adds no fees or interest by itself.

The user can allow for good that reminders to a customer go out by themselves. The mail card offers it.

## Bills that come in

`keep_file`, then `paper.file`. An e-invoice is read exactly. For a picture or an ordinary PDF read it yourself and use
`paper.receive`, with everything that you are not certain of in `unsure`.

Check these four before it is one to pay:

- **Is it new?** The same number of the same sender, also as a reminder or a second copy, is one bill.
- **Did we order it?** An unknown sender, or a directory entry that looks like an invoice, goes to the user.
- **Are the bank details the ones from last time?** If not, the user should call the sender, by a number they had before.
- **Is the amount usual?** Say what it was the last three times.

Which bills to pay now: run `forecast` first. "Paying all six leaves €900 before the wages on the 28th. The two that are
due this week leave €3,400." The user pays in their bank. Kami never pays by itself.
