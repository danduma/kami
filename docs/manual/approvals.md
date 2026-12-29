---
title: What Kami asks you first
description: Which actions wait for your button, where requests appear and what the lock does not cover.
---

Kami reads, searches, prepares and tidies up by itself. **What can't be undone and could do harm waits until you press a button.** This is not a promise by the AI. The program around it holds the request back, and nothing the AI writes can approve it.

![The bell with two requests waiting](images/bell.png)

| Waits for you | Goes ahead, if the account allows changes |
| --- | --- |
| Sending an email or a message, [posting](posts.md) | Writing a draft |
| Inviting people, publishing, paying | Adding labels, archiving |
| What a [plugin made for you](plugins.md#have-a-plugin-made) changes in your account | What the plugin says can be undone |
| Deleting something in an account | Editing something that keeps its earlier version |
| Deleting an app with what is in it | Undoing the last change to an app |

In a new account Kami only reads. If something needs a change there, it asks you first, every time. You decide [how far Kami may go](../connections.md#access) for each one, and see them all under [What Kami may do](what-kami-did.md#what-it-may-do).

## Answer a request

A request appears in the chat where the work began and under the **bell**, which is there while something waits for you, on all your devices. It says in plain words what will happen, such as "Add 'Dinner with Robin' to your calendar?" with the time, the place and the guests, and the button does exactly that. **Show the exact request** shows what Kami sends, word for word. You can edit a message or a post before it goes out.

You don't have to leave the chat that you are in. When a request waits somewhere else, or its card is out of sight, a line above the message box names it: "Send 'Seed order' to Robin · **Review**". Press it, or the bell, and the request opens over your chat. **Open chat** there leads to the chat it comes from.

You don't have to answer at once. A request waits for days if it has to, also when Kami restarts.

### Always allow events in your calendar

In an account that allows changes, Kami adds an event without guests at once and does not ask. Where it does ask about such an event, for example in an account that is only read or before it replaces your notes, you can choose **Always allow**. From then on it adds and changes events without guests in that account by itself, in every chat.

It still asks before it invites someone, changes an event with guests or deletes one. A scheduled task that you told to ask before every change also goes on asking. You find what you allowed under [What Kami may do](what-kami-did.md#what-it-may-do), where **End** makes Kami ask again. Limiting the account to reading ends it too.

### Always allow it for a scheduled task

When a [scheduled task](plans.md) sends the same people a message each time, you don't have to press the button each time. Choose **Always allow for this scheduled task**. From then on that task may do that one thing without asking: send messages to those people from that account. If someone else is to get the message, or if it has files, Kami asks again. Other tasks still ask.

The button is only there where Kami can tell that the next time will be the same. You never see it for something that pays or deletes, or for [posts](posts.md). A [plugin](plugins.md) can offer it for its own actions.

You find what you allowed under [What Kami may do](what-kami-did.md#what-it-may-do), where **End** makes the task ask again. It also ends when you limit the account to reading or remove it. Everything that is sent this way is in the list of [what Kami did](what-kami-did.md).

### Allow it by typing

If you would rather type, press Kami's picture, open **What Kami may do** and turn on **Typing yes is enough**. A "yes" that you write then allows the request in that chat, if it is the only one that waits there.

What you allowed and refused stays in the list of [what Kami did](what-kami-did.md), with everything that was sent.

If Kami can't tell whether an approved change went through, it says so and doesn't try again by itself.

## What this does not cover

The lock works for everything that goes through Kami's connections. In these cases Kami is only *told* to ask first:

- buttons on websites where you signed in with Kami's browser. Kami leaves the last press that pays, publishes or sends to you, and you can [take over](plugins.md#take-over-the-browser) at any time
- commands that use a sign-in you put on Kami's computer
- a token for which you turned on **Share with command-line tools**
- files on Kami's own computer, for which a chat has [its own setting](chats.md#chat-options)

## In a team

In a business account you can let other people approve things: "Bob can fully control accounting." [How this works](business.md#say-who-may-do-what)
