---
title: When something doesn't work
description: Answers to common problems, and where to ask.
---

Try asking Kami first. It can look at its own state and logs.

## Kami does not answer

- **"Set up a model to start chatting":** add one under [Settings → AI → Models](first-steps.md#give-it-a-model).
- **An error from the provider:** check whether your plan is used up or your key has no credit, and try another model in the chat's options.
- **"Host unavailable":** check that Docker is running, then reload the page. If that does not help, run `docker compose up -d` in the `kami` folder.

## Kami is off after the computer restarted

Sign in to that computer and start Docker. Kami comes back with it, unless you had stopped it. If it doesn't, run `docker compose up -d` in the `kami` folder and open Kami. A Mac can also [do this by itself](install.md#let-the-mac-do-it).

## The page does not open

Open [http://localhost:8080](http://localhost:8080) on the computer that runs Kami. If nothing appears, run `docker compose ps` in the `kami` folder. The `controller` line should say `healthy`. `docker compose logs controller` shows what went wrong.

## The phone can't connect

Open the same address in the phone's browser. If that fails too, check that Tailscale is on in both devices. `localhost` and `127.0.0.1` never work on the phone, because there they mean the phone itself.

## I forgot my password

Set a new one on the computer that runs Kami. It signs you out everywhere.

```sh
docker compose exec controller controller password --user alice
```

## Google signs me out every week

Your Google app is in the **Testing** state, and Google ends those sign-ins after seven days. Change its publishing status. [More about this](../connections.md#your-own-oauth-app)

## The bot is silent in a group

- Kami waits for your instructions for that group. Look in your private chat with the bot.
- In Telegram, a bot sees only messages that mention it. Send `/setprivacy` to @BotFather, choose **Disable**, and add the bot to the group again.
- By default it answers only when somebody mentions it.

## A task did not run

Tasks need Kami to be running at that time. A computer that sleeps can't run them. Look under **Plans → Scheduled tasks** for the last delivery.

## Kami remembers something wrong

Tell it, or correct the note under [Memory](memory.md). **Why this?** under an answer shows where it came from.

## Still stuck

- [Problems with the server](../troubleshooting.md), for whoever runs it
- [Ask a question or report a bug](https://github.com/kamiagent/kami/issues/new). Leave out keys and private messages.
