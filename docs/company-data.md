# Data of the business

What a business consists of is in the shared database `company`: customers, papers, bank
lines, cases, campaigns, and the map of how it all fits. Kami, its apps, scheduled tasks and
plugins use the same records. [Run your business](manual/company.md) shows it from the
owner's side.

## Shared databases

A shared database belongs to the owner and not to an app (`internal/shared`). It is the folder
`.dsh/shared/NAME` with `records.sqlite` and `files/`, on the data volume of the account, so
backups and a move to another computer take it along. The Host answers searches, lists and sums.

- A **definition** says which fields a collection has: name, title, kind (`text`, `number`,
  `amount`, `date`, `time`, `yesno`, `choice`, `link`, `file`, `group`), choices, and whether it
  is searched. Kami's own are in `internal/company/definitions`. The owner's changes lie over
  them, so a newer Kami does not take them away.
- A value under a name that no definition has is kept in `extra` and is not lost. Once somebody
  defines the field, it is an ordinary one.
- An amount is `{amount, currency}` in whole cents.
- Each change has an author and stays in the history.
- `kami.json` names what an app reads, writes and runs. See
  [Shared databases](apps.md#shared-databases).

## Collections

| Collection | What it holds |
| --- | --- |
| `business` | The business itself, in one record `main` |
| `areas` | What was set up, and where each part lives |
| `parties`, `touches`, `deals` | People and firms, what was said, chances to sell |
| `papers`, `items` | Quotes, orders, invoices, credit notes, bills; what is sold |
| `accounts`, `movements`, `categories`, `rules` | Accounts, bank lines, what they were for, how they are sorted |
| `commitments` | Rent, wages, subscriptions, and invoices that repeat |
| `periods` | Closed months |
| `cases`, `campaigns`, `work` | Questions and complaints; marketing; projects, bookings and hours |
| `boxes` | The map |
| `entries`, `chart` | The ledger, if there is one: double entries, and the accounts that they are kept in |

## Commands

Everything that must be right as a whole is a command and not a change of records: giving a
number to an invoice, matching a payment, closing a month. A model never adds up money. The
commands of an area are in the file of the same name below `internal/company`; `definitions` in
the `company` tool lists them all with their input.

- An issued paper and a closed month refuse ordinary changes. A credit note takes an invoice
  back, and a month can be opened again.
- `once` makes a repeated call harmless.
- A command that reaches outside or cannot be taken back asks with a card when an agent runs
  it. The owner's own tap in an app needs none.
- Nothing here pays. A mail to a customer always waits for **Send**.

## The ledger

`ledger.start` turns the cash book into a full ledger (`internal/company/ledger.go`, `charts.go`, `books.go`). It is made of
the papers, bank lines and balances at the start, so there is nothing to enter twice:

- An invoice or bill counts on its day, and its payment clears what is owed. A bank line without a paper counts on the day
  of payment, by its category. A question stands on an account of its own until it is answered.
- Every entry has a `source`. While a month is open its entries follow the books. `period.close` lets them stay. If the
  books say something else later, the difference is a correction in the first open month.
- `books` works out the ledger anew each time. The records in `entries` are written by `ledger.make`, at the end of a month and
  before an export.
- What needs an exchange rate that nobody has said is in no sum, and stands in `lacking`.
- The accounts have ids that stay, and numbers from `charts.json`: a general chart, and SKR03 for Germany. The owner or the
  accountant changes the numbers. Income has an account for each tax rate.
- Entries by hand (`ledger.add`) are for what no paper shows, such as the wear of a machine.

`ledger_test.go` runs an invented year and compares each month with the bank, the open papers and the report. No accountant has
checked the charts, and no accounting program has read an export so far.

## One home for each area

An area such as Customers lives either in Kami or in one connected program. `areas` says where.
Records from outside have `from` with the connection, the number there and a link, and are
read-only in Kami. That way no two places can disagree about who is right.

A plugin says with `record` what an item is (`accounts.Record`). The connected account keeps
these records in its own table (`internal/connectors/records.go`) with a mark that rises with
each change, also while nobody uses them. `internal/company/mirror.go` copies them, in one of
three ways:

- `theirs`: the area lives there. What the program says replaces what is here. Fields that only
  Kami has stay, and those are the owner's to change.
- `ours`: papers and deals name customers and products. If those live in Kami, they are only
  completed, never replaced.
- `lines`: bank lines go through the same command as a file, so they are matched and sorted, and
  none comes twice.

What has no field goes into `extra`. The collection `copies` says for each program when it was read
and what went wrong. `area.compare` puts both sides beside each other before an area moves. After
it moved to Kami, `from.left` has the day, and the records are the owner's.

A connected account of the category Banks is read without being asked for. An accounting program
or Stripe gives its bank lines after `area.feed`.

## Invoices of a country

`internal/company/invoice` has the rules of the countries that Kami knows: tax rates, what an
invoice must say, how long it is kept, and which e-invoice is used. Its format is EN 16931, as
XRechnung or Peppol BIS. Where the state asks for an approved program, `country` says so, and Kami
offers papers of its own only as quotes and drafts. A country without rules gets an honest note.

## In chats with other people

Agents of shared chats have a smaller tool `company`. It is there only if the owner opened an area in that chat
(**Settings → Channels**), or a rule opens one to the person who writes privately. An area counts like a connected
account, with the id `area:money`. `internal/company/reach.go` says which collections and commands belong to an area:

- There are no SQL queries and no new fields. A command or collection of a closed area is refused.
- Of people in the team it shows name, job and contact details. The rest needs the area `people`, and so do hours and
  absences. Reports about balances, profit and tax, the forecast and the numbers of the map need `money`.
- Whoever has a rule for the area can have records changed. Issuing and sending wait for the button of the person, or
  of the owner if the rule says so. A mail to another address than the saved one always waits for the owner.
- Files come from the folder of that chat, and go there only from records that are open.

## What waits for the owner

The command `needs` counts it in code: `cases`, `bills`, `late`, `lines` and `cash`. Today and the scheduled tasks use
it. A reminder may go out by itself if the owner allowed that for the scheduled task (`letters.go`, `Repeats`): the
words, the address and the files are Kami's, the invoice is late, and the last reminder is a week ago. The same mail
never waits twice, and a reminder that waited is not sent once another one went out or the money came in.

## The map

A box of `boxes` describes a part of the business: what goes in, what comes out, who does it.
Its measures are SQL queries that `box.measure` tries before it keeps them. `map` gives all
numbers and where it gets stuck; `map.records` gives what is behind one.

## The apps

The six apps are in [`extensions/apps`](../extensions/apps/README.md). Each area installs its
own when it is set up. The skill `running-a-business` tells Kami how to use all of this.
