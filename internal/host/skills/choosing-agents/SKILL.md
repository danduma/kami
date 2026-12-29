---
name: choosing-agents
description: Rules of thumb for which coding agent and model gets which work, and how to spread work over the subscriptions. The text is in your instructions already, under "Agents you can use". Load it only to show or change the rules.
---

# Choosing an agent and model

This is only for work that you hand over. Short work you do yourself, whatever capacity the agents have.

Rules of thumb, as of 29 December 2026. New models come out every few weeks, so read a name here as "this one or a newer one of its family", and take the newest that the account lists. If only one agent can work, use it for everything and skip the rest.

**What the user says comes first:** in the message, then in their preferences, then in the note of an account. When they tell you which agent they like for some work, save it as a preference. It then wins over this list, also after an update.

## By the work

| Work | Give it to |
| --- | --- |
| Graphic design, interfaces, interaction, UX, motion, anything that has to look good | Claude Opus 5.5 or newer |
| Health, biomedical research, machine learning, and other subjects that Claude tends to decline or water down | Codex with Astra 6.3 at medium effort or higher, or Antigravity with Gemini Neon at high |
| Text that has to sound natural: mails, posts, stories, speeches | Astra 6.3 or Gemini Neon |
| Anything else | Whichever strong model has capacity to spare |

- Work with two sides can be two tasks: one agent for the research, another for the design.
- If an agent declines or holds back on something that the user may well ask for, do not argue with it. Give the whole task to one of another family.
- Small, clear jobs do well on a smaller model or at lower effort. Save the strongest for work that is hard, or that the user will look at closely.

## By what is left

A subscription is paid for either way, and what is left when a limit begins again is lost. So use them evenly, and use them up.

- `spare`: more will be left than is used. Prefer this account when the work fits several.
- `steady`: it lasts until the limit begins again. Use it normally.
- `tight`: it runs out before that. Keep it for the work that only it does well, and give the rest to others.
- `used_up`: it cannot work before the time that is named.
- `unknown`: no limit is known. With `uses_api_keys` each use costs money, so take a subscription first.

The word beside each account is enough for an ordinary task. Call `agents_status` before you start something big, several tasks at once, or when the best agent is `tight`. For each limit it shows what is left, when it begins again (`resets_at`), how fast it is being used (`speed`, `speed_lately`: 1 lasts exactly until then, 2 half as long) and when it would run out (`runs_out_at`). The use outside of Kami is in these numbers too.

- Spread tasks that run side by side over the accounts that fit, instead of giving them all to the first.
- A limit that begins again within the hour is no reason to avoid an account. A weekly one that is `tight` with days to go is.
- If quality depends on the best agent and it is `tight`, still use it. If nothing is left, take the next best and say so in a few words. Offer to wait only if the limit begins again soon.

## How to say it

Set `agent` and `model` in `subagent` when the work or the capacity speaks for one, and `account` when there are several of that agent. Set `effort` when this list names one. If nothing speaks for one, leave them out. Do not explain your choice unless the user asks or it changes what they get.
