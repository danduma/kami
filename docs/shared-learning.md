# Learning from many users

A proposal of 27 December 2026. Nothing here is built, and no Kami sends feedback anywhere.
What is built is the local half: feedback buttons, `feedback.json`, and preference notes.

## What can be learned together

Kami trains no model of its own; the answers come from hosted models. So there are no weights
to average, which is what federated learning frameworks do. What many users can improve is
one small table: **how welcome is a message of this kind, in this situation?** That needs
counts, and adding up counts without seeing anyone's own is called federated analytics.

Example: "new sign-in alert, and the user signed in through Kami just before" is turned down
by nearly everyone. A new user's Kami then starts with that knowledge. The user's own
feedback and notes always outrank the shared table.

## What would leave a Host

Only a number for a cell of a fixed, public list, never a text, name, sender, address or time:

| Field | Values |
| --- | --- |
| Kind | about 20: sign-in alert, delivery, bill, travel change, calendar change, newsletter, … |
| Situation | the user did it themselves, known already, new |
| Verdict | stop, poor, good, ignored, answered |

The Host's model picks the cell, and the settings show exactly what would be sent. Rules for
code or prompts are not shared: they could carry private text.

## Framework

| Choice | For | Against |
| --- | --- | --- |
| [Flower](https://github.com/flwrlabs/flower) (Apache-2.0) | The best-known open framework. Has secure aggregation and differential privacy. | Made for training models, in Python. The Host is Go and has nothing to train. |
| [DAP](https://datatracker.ietf.org/doc/draft-ietf-ppm-dap/) with [Janus](https://github.com/divviup/janus) (MPL-2.0) | Made for counts and histograms. Each report is split between two servers, so neither can read it. In production at [Divvi Up](https://divviup.org/blog/pepr-26/). | Still a draft. Needs two operators who do not work together. |
| Own server with noise added on each Host | One small service. | The noise hides the signal until there are very many users. |

**Recommended: DAP with Janus.** We run one server and ISRG (Divvi Up) the other. In Go,
[CIRCL](https://github.com/cloudflare/circl) has the needed Prio3 histogram, but of an older
draft (VDAF 14) than the current DAP uses, so the client part needs a version check first.
Flower becomes the right choice if Kami ever trains a small ranking model on the Host.

## Conditions

- Off until the user turns it on, with a preview, and one tap to stop.
- A cell is published only when enough Hosts are in it (start with 100), with noise added to
  the total. DAP leaves both choices to whoever runs it.
- One report per Host and week, so that a heavy user does not count more. DAP does not stop
  someone from running many false Hosts, so the table may only move the default a little.
- A shared default never silences a security alert that does not fit what the user did.

## Order

1. Collect local feedback for some weeks and see which kinds really occur.
2. Fix the list of kinds, and show the user their own table.
3. Ship starting values learned from the owner and testers, by hand, with a release.
4. Ask Divvi Up for terms. Their pages do not say whether they take small new projects.
5. Build the sending part when there are enough users for a cell to reach 100.
