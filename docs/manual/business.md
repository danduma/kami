---
title: Kami for a business
description: One Kami for the team, in the chats you already have, with rules about who may do what.
---

A business account is one Kami that knows the business and works with the whole team. You are its owner. The others talk to it in Telegram, Slack or Discord, and need no account of their own.

## Set it up

1. [Create an account](accounts.md) and choose **Business**.
2. Tell Kami about the business: what you do, who is on the team, how things are done. It keeps this in its [memory](memory.md).
3. [Connect the accounts](../connections.md) of the business, such as mail, calendar, files and payments.
4. [Add Kami to your team's chat](../channels.md). It asks you privately what it should do there and whether anyone is from outside.

Kami can also do the daily work: customers, invoices, bank lines, complaints. [Run your business](company.md) shows how.

## What the team can ask

Everyone in a chat where the memory is on can ask what Kami knows about the business: "What did we agree with the flour supplier?" They can also ask about the accounts you turned on for that chat.

Some things never reach the team: notes about you, private notes and your own chats. Kami makes notes private by itself when they are about pay, hiring, dismissals, health or something you call confidential. It can misjudge this, so look through [the notes](memory.md) now and then.

## Say who may do what

At first only you can have things changed. To give somebody else a say, tell Kami in your own chat:

> Bob can fully control accounting.

![A card that asks whether Bob may control accounting](images/rule.png)

You get a card that says who Bob is and what this opens. It holds once you press **Confirm**.

| You say | What can be undone | What can't be undone |
| --- | --- | --- |
| "Bob can fully control accounting" | Done when Bob asks | Waits for Bob's button |
| "Bob can do accounting, but check with me before paying" | Done when Bob asks | Waits for you |
| Nothing about this person | Not done. Kami offers to pass it on | The same |

- Bob gets the button in the private chat with Kami. Only Bob's own chat account can press it.
- You get a line in your main chat about what Bob approved.
- A rule can be about a connected account or a part of [the business in Kami](company.md): customers, invoices, money, support. Each part stays closed until you open it. Wages, notes about the team and bank balances belong to parts of their own.
- A rule can have an end: "Maria does the calendar until Friday."
- A limit such as "up to €500" guides Kami, but is not a lock. In doubt, it asks you.

## See and end rules

All rules are under **Settings → Accounts → Channels → Who may do what**. **Remove** ends one at once. You can also tell Kami.

![The list of rules in Settings](images/who-may-do-what.png)

[All details about rules](../channels.md#who-may-do-what)

## Files

Documents that several people work on stay in Google Drive or OneDrive, with the permissions they have there. Kami reads them through [the connection](../connections.md).
