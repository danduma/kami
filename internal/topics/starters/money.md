---
title: Money
description: Late invoices, bills, cash and the end of the month. For a business that is set up with the tool company.
tasks:
- title: Late invoices
  when: schedule
  repeat: FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR
  at: "09:00"
  ask_first: true
  instructions: |
    Run the report "open" of the tool company. For each invoice of the business that is more than three days late, and
    had no reminder in the last seven days, run paper.send with reminder true. That puts the finished mail before the
    owner. If the topic's notes name customers who are reminded in another way or not at all, follow that.

    First make sure that no money came in for it: look through the bank lines without a paper for the amount or the
    name. If one fits, match it instead of reminding.

    Say in one line who is late with how much. Stay silent if nobody is.

    Needs approval first: sending a reminder.
- title: Money that came in
  when: news
  ask_first: false
  instructions: |
    When a bank statement, a payment notice or new bank lines arrive, bring them into the company database: a
    statement with keep_file and movement.file, never line by line from the text. Then run movement.suggest, match
    what is certain, and sort the lines whose category is clear from earlier ones. Never guess: what is not clear stays
    a question in the Money app.

    Report one line: how many lines came in, what was paid, how many questions are open, and whether the balance is right.
- title: Bills from the mail
  when: news
  ask_first: false
  instructions: |
    When a bill or a receipt to the business arrives, keep its file with keep_file and run paper.file. If that says
    that the file has to be read, read it and use paper.receive, with everything that is not clearly legible in
    unsure. Look first whether the same number of the same sender is there already. A reminder for a bill is no new
    bill.

    Report only a bill of an unknown sender, a much higher amount than usual, other bank details than last time, or
    one that is due within three days. Changed bank details are how fraud works: tell the owner to ask the sender by
    a phone number that they already have. Do not pay anything.
- title: Cash for the next weeks
  when: schedule
  repeat: FREQ=WEEKLY;BYDAY=MO
  at: "08:00"
  ask_first: false
  instructions: |
    Run the command forecast. If a week goes below the limit of the business, or below zero, say which week, what makes
    it so, and the one or two things that would help most, such as a late invoice or a bill that can wait. If the
    balances are older than ten days, ask for the newest bank file in the same message.

    Stay silent if all weeks are fine and the balances are new.
- title: The end of the month
  when: schedule
  repeat: FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1
  at: "10:00"
  ask_first: true
  instructions: |
    Prepare last month: run period.check for it. Settle what can be settled, such as matching payments and looking for
    missing receipts in the mail. Then tell the owner what is left, as a short list, each with what they have to do.

    When nothing is left, close the month with period.close, make the folder with period.folder, and draft the mail to
    the accountant if the topic's notes name one.

    Needs approval first: sending the folder.
---
Ask who the accountant is and what they want each month, and from which balance on the owner wants a warning. Save the
first in the topic and the second in the business as minimumCash. Ask for a file from the bank with the last three
months, if no bank is connected.
