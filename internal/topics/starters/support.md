---
title: Support
description: Questions and complaints from customers, each with an answer and a deadline. For a business that is set up with the tool company.
tasks:
- title: Questions and complaints
  when: news
  ask_first: true
  instructions: |
    When a customer writes with a question, a complaint, a return or a request, look in the company database whether a
    case for this conversation exists. Add the message to it, or make a case: the customer, what it is about in a few
    words, how urgent it is, and until when they need an answer. Of a mail keep the connection in account, the thread
    in conversation, the address in sender and the Message-ID in messageId, so that the answer lands in the same
    conversation. Look up what they bought and what was said before.

    Then write the answer into the case as draft, in the customer's language and the owner's tone, with facts only from
    the database and the topic's notes. If a fact is missing, ask the owner for it instead of filling it in. Never
    promise a refund, a discount or a date that the notes do not allow. A mail is answered with case.send: the owner
    reads it and presses the button, and the case is brought up to date by itself.

    Leave out newsletters, advertising, and mail that is not from customers. Tell the owner at once only about
    complaints and urgent cases.

    Needs approval first: sending an answer, and paying or promising money.
- title: Cases that wait
  when: schedule
  repeat: FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR
  at: "11:00"
  ask_first: true
  instructions: |
    Run the command needs of the tool company and take its cases: those somebody has to answer by the next working
    day. Show the owner at most five, the most urgent first, each with its draft. Stay silent if there are none.

    Needs approval first: sending an answer.
- title: What goes wrong
  when: schedule
  repeat: FREQ=MONTHLY;BYDAY=MO;BYSETPOS=1
  at: "11:30"
  ask_first: false
  instructions: |
    Read last month's cases. Which cause came up more than once, what did it cost, and what one change would prevent
    most of them? Answer in at most five lines with the numbers. Stay silent with fewer than three cases.
---
Ask by which addresses and chats customers write, how fast they should get an answer, and what Kami may offer by itself
when something went wrong. Save the answers in the topic.
