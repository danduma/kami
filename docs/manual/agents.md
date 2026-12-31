---
title: How bigger work gets done
description: Kami hands long work to coding agents, shows what they do and checks the result.
---

You talk to Kami. What takes a few steps, such as making a playlist or adding an event, it does itself. Longer work is done by agents: Claude Code, Codex, Antigravity or OpenCode. Kami picks the one that fits the work, tells it what to do, checks what comes back and reports to you. For a wide search of the internet, such as a place to stay or a comparison of products, it sends all you have at once, and each searches its own part. Kami tells you what each one found as soon as it is back. At the end you get a recommendation: which one it would take and why, what is wrong with each, what it left out, and what to do first. You can go on talking in the meantime.

![Two agents at work in a chat](images/agents.png)

## Follow the work

While an agent works, one line in the chat where you asked says what it is doing. When it is done, only its job is left above the answer: Researcher, App builder, Writer. The small mark beside it shows which agent it is. **Tap the line** to see what it said last, what it has done so far, such as which sites it looked on or which files it changed, and its latest steps. Once it is done, its full report is there too. **Full output** opens everything the agent said and did, in order: each command with what it printed, and each changed file with the lines that are new or gone. The button with the number at the top shows everything that is running, in every chat, and [what is done](what-kami-did.md).

- **To change course, tell Kami:** "Look at Porto instead." It passes this on to the agent. The work then goes on in a new line below your message, also when it is the same agent.
- **The square** at the end of the line stops the work.
- **If an agent has a question**, it appears in the chat and under the bell.

For parts that can be done side by side, an agent can bring in helpers.

## Which agent does what

With more than one agent, Kami chooses by two things:

- **The work.** Claude is good at design and anything that has to look good. Codex and Antigravity are better for health, science and text that should sound natural. Kami comes with such rules of thumb, and they are renewed with its updates.
- **What is left.** Kami sees how much of each subscription is left, when it starts again and how fast you are using it, also outside of Kami. It gives more to an account with plenty left, and saves one that is running out for the work that needs it.

To decide yourself, say so: "Use Codex for this", or for good, "Always use Claude for my website". Ask "How much is left of my subscriptions?" at any time.

## Add an account

Open **Settings → AI → Agents** and press **Add account**.

| Agent | Needs |
| --- | --- |
| Claude Code | A Claude subscription |
| Codex | A ChatGPT subscription |
| Antigravity | A Google account |
| OpenCode | An API key, or an account of many other providers |

Kami shows a link to the provider's own sign-in page. It installs the agent and keeps it up to date.

The first install can take a few minutes. You can close the page meanwhile: when the sign-in page is ready, your phone and the bell tell you. Opening **Agents** again takes you straight back to a sign-in you have not finished.

![Two agent accounts with how much of each is used](images/agent-accounts.png)

You can add several accounts, also of the same kind. When nothing speaks for one, Kami takes them in the order of their numbers, and it goes on to the next when one is used up. You only get a notification about it when no other account can take over. The arrows change the order. Under **Details** you can note what an account is for, such as "Only for work", and Kami takes that into account.

If you saved an API key for [Kami's model](first-steps.md#give-it-an-ai), OpenCode uses it too.

[Everything about agents](../agents.md), for those who want to know exactly.
