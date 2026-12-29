---
name: plugin-builder
description: Make, repair or extend a Kami plugin that connects the user's account at a service, such as an ERP, a CRM, a shop, a booking system, a messenger or a social network, so that Kami can search its data and act there. Use it when the user wants Kami connected to something that Connectors does not list, or wants more from a plugin of their own.
---

A plugin connects Kami to one service. It says which data Kami keeps searchable, and which actions Kami can take there. The user connects their account on the page Connectors as with any other service.

## In a chat with the user

1. Look whether something lighter does it. If Connectors lists the service, the user connects it there. If the service has an MCP server of its own, the user adds that on the same page. For one request to a public address, no plugin is needed.
2. Call `plugin` with `list`. Go on with a project that exists. Otherwise call `create` with an id and the name of the service.
3. Give the work to `subagent` with projectPath as `cwd`. Pass on what the user wants to find and to do there, in their words, and what they said about their account: the address of their server, the version, the plan. Tell it to use plugin-builder.
4. When it is installed, show a Connect card for the plugin's id. The user enters the key there. Never ask for a key in the chat, and never pass one on.
5. When the account is connected, let the same agent call `plugin` with `try` for each source, and repair what is wrong. Then answer the question that the user began with, out of their data.

The steps below are for the CLI agent.

## Building

Read [the reference](references/plugin.md) once before you start. It has every field and function. The project that `create` made is a small plugin that works; change it.

1. **Read the service's own API documentation** on the web first: how to sign in, addresses, paging, limits, errors. Do not write from memory. If there are several versions, find out which one the user has. If the documentation is behind a sign-in or missing, look for the published OpenAPI file or an official client library, and say what you relied on.
2. **Choose the sign-in with the least rights** that does the job, and that the user can make by themselves in a few minutes. Write the steps in `steps` with the words that stand on the service's buttons.
3. **Choose sources by what the user will ask.** Give each item a title that is understood alone, the date, the person, a link that opens it, and a text with the facts in words. "Invoice 2026-7, Bo Lind" with "40 EUR, open, due 2026-12-15" is good; raw JSON is not. The newest come first.
4. **Say what an item is.** If the service holds customers, invoices, products, orders, bank lines, deals or requests of a company, give the item a `record` as well, see Records in the reference. Kami then works with this data as with its own.
5. **Add an action for each thing the user wants done.** Take what a person knows, such as a customer's name, and look up the number in the program. If several fit, throw an error that names them. Name the fields for the card in `shows`.
6. **Be honest about changes.** `reads` is for actions that change nothing. `undo` is only for what the user can take back completely, such as a label or a draft. Sending, paying, booking, publishing, inviting and deleting never have it. Leave it out if you are not sure: then Kami asks the user first.
7. **Write `examples.json` from the documentation**, with the answers as the service documents them: one for the profile, one for each source with a second page, one for each action, and one where the service refuses. A source with `since` needs one more, with the changes only. Invent the people and amounts.
8. Call `plugin` with `check` and repair until it is ok. Then call `install`.

Kami makes every request, adds the key, and keeps to the hosts in `connector.json`. The program has no network and never sees a key. Do not work around that, and do not put a key, a password or anything about the user into the project.

Raise `version` with every change that you install. After an update, use `try` on what you changed. An action that changes something cannot be tried without an effect in the real account, so leave that to the user's approval card.

Report what the plugin can find and do, what the user has to do now, and what you could not verify.
