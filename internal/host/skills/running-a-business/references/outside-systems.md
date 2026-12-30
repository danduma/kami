# What the business uses already

## Which way in

1. **A plugin.** Look at the page Connectors with your tools. A connected account is the best way. HubSpot, Stripe, Xero, QuickBooks,
   Shopify and Mailchimp give Kami their records. For bank lines there are SimpleFIN and Plaid (United States and Canada) and
   Enable Banking (Europe).
2. **An MCP server of the service.** Good for questions and single changes.
3. **A plugin that you make.** For a program with an interface and no plugin yet, use the skill plugin-builder.
4. **A file.** Almost every program has an export. Bank statements, contacts and e-invoices are read by commands
   (`movement.file`, `party.file`, `paper.file`). For another table read it with your tools, show the user five rows as
   they would look in Kami, and write it with `write` in groups of up to 100.
5. **The browser.** The user signs in with **Take over**, then you use the export of the program. Copying screen by screen
   is the last way.

## Where the records live

An area has one home. Set it with `setup`: home outside, with the connection and its name. Then:

- Kami's Apps show and count those records, with a link to open each in the program.
- Kami copies the records by itself, all of them at first and then what changed. Connect the account before you set the area.
- `overview` shows `accountsWithRecords`: which connected accounts have records of which kind. `copies` says when each was read
  and what went wrong.
- They are changed in the program, by the plugin's action with its card, and then read again.
- A record keeps in `from` the connection, its number there, the link and the day it was read.

A connected bank brings its lines into Money by itself. For the bank lines in Stripe or an accounting program, run
`area.feed`. If the same bank account comes in twice, from the bank and from the accounting program, keep only one of them.

Without a connection and with an export only, choose together: either the program stays the home and the file is read again
now and then, or Kami becomes the home and the program is left.

## Moving into Kami

1. Import everything, with `from`, so that a second import finds the same records.
2. Compare with `area.compare`: how many on each side, what sum, and who is only on one of them. Without a connected account use
   `query` for Kami's side and the program's own report for the other. Show both side by side.
3. Only if they are equal, or the user knows why they are not, change the home of the area.
4. The old program stays as it is until the user says otherwise. Issued invoices are kept for years, so tell them to keep
   an export before they cancel it.

## A program of its own

Recommend one only for a real need that an App does not meet:

| Need | Program | Note |
| --- | --- | --- |
| A sales team with its own CRM | Twenty | 4 containers, 2 GB of memory |
| Many invoices, a portal and online payment for customers | Invoice Ninja | Free for one's own business, not to be offered as a service |
| Support by several people, chat on the website | Chatwoot | 4 GB of memory |
| Newsletters to many | listmonk | Small; needs a service that delivers the mail |
| Stock with production, full books | ERPNext | About 10 containers, needs somebody who looks after it |

Twenty, Invoice Ninja and listmonk can run beside Kami. Use the tool `program`: `list` shows what each takes and what is
free, and `install` puts it before the user as a card. Say in one sentence why the App is too small, and what the program
will need from them afterwards (`first` in the list). Once it runs and is connected, set the area's home with `setup`.
Chatwoot and ERPNext cannot be installed this way. Recommend their makers' hosted version, or a computer of their own.

Before you remove a program that is the home of an area, offer to bring its records into Kami, as under "Moving into Kami".

If `tight` is set or there is no room, the maker's hosted version is the honest answer. Connect it with the same plugin.
