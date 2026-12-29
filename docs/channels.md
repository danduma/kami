# Channels

Kami can take part in Telegram, Slack and Discord chats as the assistant of the
account owner. It has a private chat with you, and it can join groups with other
people. Set it up under **Settings → Accounts → Channels**.

## Connect a bot

| Service | What you create | What Kami needs |
| --- | --- | --- |
| Telegram | A bot with [@BotFather](https://t.me/BotFather) | Bot token |
| Slack | An app with Socket Mode and the bot scopes listed on the settings page | Bot token (`xoxb-`) and app-level token (`xapp-`) |
| Discord | An application with a bot and the Message Content intent | Bot token |

The settings page lists the steps. Kami opens every connection itself, so it
needs no public address or webhook.

When the bot is connected, the page shows a pairing message such as
`/start` followed by a code. Send it to the bot in a private chat. This proves which chat
account is yours. Until then the bot answers nobody.

## Add it to a group

1. Add the bot to a group or channel.
2. Kami asks you privately what you want it to do there.
3. Answer in your own words, for example "answer questions about the launch and
   tell me when someone needs a decision from me". Kami saves the answer as its
   instructions for that group.

Until you answer, Kami does not take requests from other people there. If
someone mentions it, it says once that it is waiting for you. You can read and
change the instructions on the settings page, or by telling Kami in your private
chat.

For every group you can also set:

- **Whom it answers:** anyone who mentions it (default), anyone whenever it can
  help, or only you.
- **What it may use:** your memory and past chats, files and commands on the
  Host, and each [connected account](connections.md). All are off at first, except
  the memory in a business account.
- **Mute**, which keeps the settings but stops all answers.

## What Kami knows in a group

Every turn tells the agent which service and group it is in, that it represents
you, who has written there, and which messages come from you. People are told
apart by their account on the service, so a person who copies your name is still
someone else. The agent is told not to pretend to be you, not to commit you to
anything your instructions do not allow, and not to reveal private information.

These instructions guide the model, but the limits do not depend on them:

- A group session gets only the tools you turned on for that group. Your
  profile, memory and other chats are not in its context.
- With the memory turned on, notes about you (`me/`) and private notes (`private/`)
  still stay out, in every chat where other people take part. Kami can neither read
  nor change them there, does not hear of dates that clash with them, and does not
  see their titles.
- A note that comes from a group names the person who said it. You see that under
  Memory.
- Each chat has its own session and folder.
- Approvals and questions about permissions go to you privately, never to the
  group. In a business account, the people you name can get [a button of their own](#who-may-do-what).
- In a personal account, connected accounts can only be read from a group, also by you. Of an account that
  uses a service's MCP server, only the tools that the service marks as read-only
  work there.

Anything you turn on for a group can be used, and repeated, by everyone in it.
Commands can read everything on the Host, private notes included.

## A business account

An account is personal unless you choose Business when you create it, or later under
General. In a business account:

- New groups may use the memory from the start. When Kami joins one, it tells you so and
  asks whether anyone there is from outside. If you say yes, it stops using the memory
  there. It cannot turn the memory on again; you do that under Channels. Groups that are
  there already keep their setting.
- Somebody who writes to Kami privately gets the same only if they have written in an
  active group that uses the memory. Anyone who finds the bot can write to it, so for all
  other people the memory is off until you turn it on.
- No chat with other people can search your own chats. A group can still look up its own
  history.
- Kami puts pay, hiring, dismissals, health and what you call confidential into private
  notes, and also what you say about a person in the team beyond their job, duties and
  contact details. That is its judgement, so look under Memory from time to time. There you
  can make a note private or stop keeping it private.

## Who may do what

In a business account you can give people a say of their own. Tell Kami in your own chat, for
example "Bob can fully control accounting". Kami shows a card with who Bob is, which connected
accounts this opens and whether Bob also approves what cannot be undone. It holds after you
confirm the card.

| You say | Something that can be undone | Something that cannot be undone |
| --- | --- | --- |
| "Bob can fully control accounting" | Done when Bob asks | Waits for Bob's button |
| "Bob can do accounting, but check with me before paying" | Done when Bob asks | Waits for you |
| Nothing about this person | Not done. Kami offers to pass it on to who decides | The same |

- **You can ask for changes in a group too.** What cannot be undone waits for you in Kami, under
  the bell.
- **Every shared chat waits for the button**, also for an account that is set to make changes
  without asking. That setting is for your own chats.
- **Bob gets the button in the private chat with Kami**, or in the group where they asked if
  there is none. Kami checks the chat account of whoever presses it. A typed yes does nothing.
- **You hear what others approved**, as one line in your main chat. Until somebody answers, the
  request is also under your bell, and you can answer it yourself.
- **A group reaches only the accounts you turned on for it**, because everyone there reads the
  answers. A rule opens its accounts in Bob's private chat, and lets Bob write there.
- **Rights count only for the person who asked.** When several people address Kami at the same
  time, nobody's rights apply to that turn.
- **Limits inside a sentence**, such as "up to €500", guide Kami. They are not a lock. When in
  doubt, it puts the change to you instead of Bob.
- **Bob has not written yet?** The rule waits. When somebody with that name writes, Kami asks you
  whether it is the right person.
- **An end date** works, as in "Maria does accounting until Friday". To end a rule at once, tell
  Kami, or remove it under **Channels → Who may do what**. What waited for that person then waits
  for you.

A rule belongs to the account that was connected when you confirmed it. If you connect a
different one in its place, confirm the rule again. Coding agents get no rights from rules.

The areas of [the business in Kami](company-data.md#in-chats-with-other-people), such as money or support, are opened like
accounts: with a rule for one person, or under **What it may use here** for a whole chat. They are closed at first.

## Limits

- Channels work while the Host runs. After a restart, Kami reads what it missed,
  up to 2,000 messages in each Slack or Discord chat, except replies inside
  Slack threads and messages inside Discord threads.
- With Telegram's privacy mode on, a bot sees only group messages that mention
  it or reply to it. Send `/setprivacy` to @BotFather, choose **Disable**, and
  add the bot to the group again.
- Message text, names and files from these chats are stored on the Host.
  Removing a chat or a bot deletes them.

## For developers

`internal/channels` holds the service: storage, pairing, delivery, the rules for
people (`rules.go`) and the channel prompt. `internal/host/channels.go` builds the restricted agents. Each
service has a protocol client under `thirdparty/`, and an `Adapter` in
`internal/channels/adapters.go` that turns its events into the shared types. The
HTTP interface is in [the API reference](api.md#channels-and-connections).
