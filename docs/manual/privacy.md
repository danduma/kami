---
title: Your data
description: Where your data is, what leaves your computer and who can see it.
---

## Where it is

Your chats, notes, files, apps and the copies of your mail are on the computer that runs Kami. There is no Kami company server in between. Each account has its own separate storage.

## What leaves your computer

| What | Goes to |
| --- | --- |
| Your message, and the notes and files needed to answer it | The AI model you chose |
| The task and what the agent reads for it | The provider of that agent, such as Anthropic or OpenAI |
| What you search for | The search service you chose |
| The names of places for a [map](chats.md#places-on-a-map), and the part of the map you look at | OpenStreetMap and OpenFreeMap |
| Changes you allowed | The service in question, such as Google |
| Your voice | Depends on [your choice](voice.md#who-listens) |

If you use a model on your own computer for chats and agents, those parts stay at home too.

## Passwords and keys

Enter them only where Kami asks for them in Settings, never in a chat. Kami keeps them on your computer and does not show them to the AI. If you turn on **Share with command-line tools** for a connection, commands that Kami runs can use its token.

## Who else can see it

- **People in group chats** get only what you turned on for that chat. [Channels](../channels.md)
- **Other accounts** on the same server see nothing of yours.
- **Whoever runs the computer** can read the files on it. Protect it as you would protect your own mail.

## Delete things

| To delete | Do this |
| --- | --- |
| Something Kami knows | Delete the note under [Memory](memory.md), or tell Kami to forget it |
| A chat | **… → Delete chat** |
| The copy of an account | Remove it under **Connectors**. The account itself stays as it is |
| A bot and its chats | Remove it under **Channels** |
