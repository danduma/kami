# Money

A cash book: the lines of the bank and the till, each with a category and, where there is one, its paper. From that
come profit, tax and the forecast.

## Bank lines in

- A file from the bank is the way that works everywhere: CAMT, MT940, OFX, QIF, CSV, also in a ZIP. `keep_file`, then
  `movement.file`. Overlapping files are fine, no line comes in twice. A table asks once which column is what: check the
  first lines that it shows, above all the sign and the date.
- The file may be in the chat, in a mail or in a connected folder. Take it from there, without asking the user to upload it.
- Never type lines from a picture if a file can be had. Explain where their bank has the export.
- Afterwards say it in one line: "142 lines, 131 clear, 11 questions, the balance is right." If the balance is off, a
  part of the time is missing or doubled. Find it before you go on.

## Questions

Kami sorts by itself what it learned. For the rest:

- `movement.suggest` with sure only when the name or the text says it. A bakery that bought at an electronics shop is a
  question.
- Ask about several at once, grouped by name, with your suggestion: "4 × Shell, together €212: fuel?" One answer teaches
  the rule (`learn`).
- Money between own accounts is a transfer and not income. Money that the owner put in or took out is `own` and not
  profit.
- A private purchase from the business account is the owner's money, not a cost.

## Can we afford it?

`forecast` with changes: the machine, the person, the loan. Answer with the lowest week and what makes it so: "Yes, but
the week of 9 March goes down to €1,100, below your limit of €3,000. If you buy in April it stays above." Name what the
answer rests on: how old the balances are, and which large invoice has to come in. A person costs more than their wage;
ask the accountant or use the usual part of the country, and say that it is an estimate.

Never say that there is enough money when balances are missing.

## The end of a month

`period.check` lists what is missing. Settle it in this order: lines missing from the bank, money without a paper,
receipts, categories. Look for receipts in the mail by amount and day before you ask the user. A cost without a receipt
can stay so, with `noReceipt` and the reason.

`period.close` when nothing is left. It can be closed with a difference if the user says why. Then `period.folder` makes
one ZIP for the accountant, and you draft the mail. It is sent with a button.

## A full ledger

Most small businesses need none: the cash book and the folder of the month are enough for their accountant. Make one
when the user or their accountant asks for double entries, a balance sheet, or a profit by the date of the invoice.

- `ledger.start` makes it of everything that is in the books. `chart` is `general`, or `skr03` in Germany. Papers and bank
  lines go on as before, and nobody writes debit and credit.
- `books` answers from it: `result`, `balance`, `items`, `trial`, `account`. Its profit differs from that of `report`, which
  counts what was paid. Say which of the two you mean.
- `lacking` names what is in no sum yet, mostly an exchange rate. Look it up for that day, say where you have it from, and
  write it with `ledger.rate` or `movement.rate`.
- Wear of machines, a loan's interest, things at the end of the year: write them with `ledger.add` only as the accountant
  gave them. Never decide them yourself.
- Before the first month is closed, ask the accountant about the numbers of the accounts. `ledger.account` changes them.
- A closed month stays. What changes there later is a correction in the first open month, by itself.
- `ledger.export` makes the tables. If the accountant's program wants a certain form, ask for its list of columns and name
  them in `columns`. Say that nobody has tried the import yet, and send a small month first.

After closing say in three sentences how the month was: money in, money out, what stood out against the months before.
`report` with months gives the comparison.
