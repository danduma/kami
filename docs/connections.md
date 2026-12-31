# Connectors

Connectors give Kami access to your accounts on other services. They are all under
**Settings → Accounts → Connectors**. Search there for a service, or look through the list.
Beside each name you see where it comes from:

- **Built in**: it is part of Kami. Press **Set up**. This page is about these.
- **Plugin by** someone: press **Install** first, and then **Set up**. The [social networks](#social-networks) are such plugins. To remove one, press **…** and choose **Uninstall**. [More about plugins](manual/plugins.md#plugins)

Kami keeps a searchable copy of what you choose, and
can use the service's API within the access you set. IMAP and POP3 mail can only be
read.

![The Connectors page with Bluesky, Google and Stripe connected](manual/images/connections.png)

## Services

| Service | Connect with | Kept searchable |
| --- | --- | --- |
| Google | Your own OAuth app | Gmail, Calendar, Drive (with the text of Docs, Sheets and Slides) |
| Microsoft 365 | Your own Entra app | Outlook mail, Outlook calendar, OneDrive |
| IMAP mail | Mail server, username and password | Mail of the last year, from all folders except spam, trash and drafts |
| POP3 mail | Mail server, username and password | Mail in the inbox |
| Dropbox, Box | Your own app | Files |
| GitHub | Token | Issues, pull requests, repositories |
| GitLab | Token or browser | Projects, issues, merge requests |
| Linear | Key or browser | Issues, projects, documents |
| Trello | Key and token, or browser | Cards |
| Notion | Integration secret or browser | Pages |
| Jira and Confluence | API token or browser | Issues, pages |
| Asana | Token | Tasks assigned to you |
| Todoist | Token or browser | Open tasks |
| ClickUp | Token or browser | Tasks |
| Airtable | Token or browser | Records |
| HubSpot | Service key | Contacts, companies, deals |
| Stripe | Restricted key or browser | Customers, invoices, bank lines of the balance |
| Slack search, Figma, Calendly | Token | No copy; Kami asks the service |
| Monday, Sentry, Intercom | Token or browser | No copy; Kami asks the service |
| Any other service with an MCP server | Address, with a token or browser sign-in | No copy |

"Browser" uses the MCP server that the service itself runs. It needs no setup,
but Kami cannot keep a searchable copy that way. To let Kami take part in Slack
conversations, use [Channels](channels.md).

### Programs of a business

| Program | Connect with | Kept searchable |
| --- | --- | --- |
| Xero | Your own Xero app | Contacts, invoices, bills, credit notes, products, bank lines |
| QuickBooks | Your own Intuit app | Customers, suppliers, invoices, quotes, bills, products, bank lines |
| Shopify | Your own app in the Shopify Dev Dashboard | Customers, orders, products, stock |
| Mailchimp | API key | Newsletter contacts, campaigns |

These are plugins. HubSpot, Stripe and these four also say what their data is: a customer, an
invoice, a payment. Once you say that customers live in HubSpot, or that the accounts are in
Xero, the ready Apps, the reports and Kami's answers use those records.
[Data of the business](company-data.md#one-home-for-each-area) explains how.

### Banks

Kami can only read there. It cannot pay.

| Service | Where | Connect with |
| --- | --- | --- |
| SimpleFIN | United States, Canada | Setup token. SimpleFIN charges a small yearly price |
| Plaid | United States, Canada | Your own Plaid account; the trial has ten bank sign-ins |
| Enable Banking | Europe | Your own application there, linked to your own accounts. For a company's accounts, ask Enable Banking whether you need an agreement |

New lines come in about four times a day, and go to **Money** by themselves. A bank in Europe wants
you to sign in again about every six months. Kami tells you ten days before. Until then, and for
every other bank, a statement as a file works too.

Some sign-ins end on a page of heykami.com that shows an address. Copy it and paste it into Kami.
The page sends nothing anywhere; the address works only together with the keys in your Kami.

### Social networks

| Network | Connect with | Kept searchable |
| --- | --- | --- |
| Bluesky | App password | Your posts, replies and mentions |
| Mastodon | Access token from your server | Your posts, replies and mentions |
| Threads | Token from your own Meta app | Your posts and the replies to them |
| Instagram | Token from your own Meta app. Your account has to be a professional one, which is free | Your posts and the comments on them |
| Facebook Page | Token from your own Meta app | The posts of the Page and the comments on them |
| LinkedIn | Token from your own LinkedIn app, new every 60 days | Nothing; LinkedIn lets such apps only post |
| X | Client ID of your own X app | Nothing; Kami reads there only when you ask, because X charges for it |

The page lists the steps for each one. Kami renews the sign-in itself where the network allows
it. For the others, it shows when the token ends.

Kami can post to a Facebook Page, but not to a personal profile, because Facebook lets no
app do that.

Before a post goes out, you see it as each network will show it, and can change it there.
[How to post](manual/posts.md)

Instagram and Threads fetch the pictures of a post from the web. If your Kami has a public
`https` address, they get them there. Otherwise, connect **Dropbox** with an access that
allows changes: Kami puts the pictures there for the moment of posting and then deletes them.

### Your own OAuth app

Google, Microsoft, Dropbox and Box only let registered apps in, so you register
one for yourself. The settings page lists the steps. They stay on the account under
**Connection setup**, also after it is connected. Use this redirect address:

```text
http://localhost:47215/callback
```

The desktop and mobile apps receive the answer by themselves. In a browser on
another computer, the last page does not load; copy its address and paste it
into Kami.

A Google app whose publishing status is **Testing** loses its sign-in after
seven days. Sign in again, or change the status.

### Mail from other providers

For mail that is not at Google or Microsoft, choose **IMAP mail**. Use **POP3
mail** only if your provider has no IMAP, because POP3 shows only the inbox.

| Field | Enter |
| --- | --- |
| Mail server | The IMAP or POP3 server from your provider's help pages, such as `imap.example.com` |
| Port | 993 for IMAP or 995 for POP3, unless your provider says otherwise |
| Username | Often your full address |
| Password | Your mail password, or an app password if your provider uses two-step sign-in |

The connection is encrypted with TLS from the start, and the server needs a valid
certificate. STARTTLS is not supported. Kami only reads: with IMAP your mail stays
unread, and with POP3 it stays on the server. Kami cannot send, move or delete mail
through these connections.

Kami stores the password with its other credentials and sends it only to the mail
server you entered. Commands and other tools never get it.

Of a message larger than 20 MB, Kami reads the first 20 MB. Attachments are listed
by name.

## Custom websites

Ask Kami in chat to use a website’s JSON API. If it uses a Bearer token or
X-API-Key, Kami can show a **Connect** card. Check the exact API domain against
the provider’s documentation. Select the header the provider requires and
paste a dedicated, limited key into the sheet. Use a secure connection to Kami.
**Add** saves the key and resumes the task. The first request tests whether
the site accepts the key. To replace it, remove the connection in Settings
and ask Kami to connect again. Revoke the old key at the provider too.

The Host signs requests to that exact public HTTPS domain. It follows no
redirects. GET and HEAD count as reads. Other methods require approval by
default. Use a provider-issued read-only key if changes must be impossible.
Custom connections have no shell export, file transfers or searchable copy.

The model gets a connection ID and JSON results. The Host withholds responses
that echo the key directly and drops headers and error bodies. A site receives
the key and can encode it or leak it elsewhere. Only connect trusted sites.

The Host encrypts custom keys with AES-256-GCM in the connector database.
For a separate key store, set `KAMI_CONNECTOR_KEY_FILE` on the Host **before
first use** to a private, persistent file of 32 random bytes outside the data
volume and agent workspaces. Otherwise Kami creates a mode-0600
`.website-key.token` beside the database. A copy of both files permits decryption.
Keep the key out of database backups and back it up separately. Losing or
replacing the file requires reconnecting each website. Existing catalog
credentials are unchanged.

## Access

| Setting | Effect |
| --- | --- |
| Only read (default) | Kami changes nothing by itself. If something needs a change, you get a card that says what will change, and pressing its button allows that one change. For your own calendar events you can also [allow all later ones](manual/approvals.md#always-allow-events-in-your-calendar). Other people and apps from the market can't ask for changes here |
| Ask before what can't be undone | Kami archives, labels or edits by itself. Before it sends, deletes or does anything else that cannot be undone, it shows you what will happen and waits until you press the button |
| Make changes without asking | Kami sends changes directly |

A connection added in Settings can only read, unless you choose otherwise. Social networks start
with **Ask before what can't be undone**, so that Kami can prepare posts.
Google and Microsoft then get a sign-in that cannot change anything, whatever Kami
tries, so there it asks you to sign in again first. One added from a **Connect** card in a chat also starts with a sign-in that
can only read. The first time Kami needs to change something there, a second card
asks you to allow changes, and Kami still asks before what can't be undone.

### Parts of an account

For Google and Microsoft 365 you tick what Kami may use: mail, calendar, files. Kami asks the
service only for those. A Connect card ticks what the task needs, and you can tick
more. Under **Settings → Accounts → Connectors** you can change this at any time:

- **Add a part**: tick it and press **Allow**. Kami keeps using the others until you have signed in.
- **Remove a part**: untick it. Kami stops using it at once and deletes its searchable
  copy. Google and Microsoft may still list the permission until you remove Kami in
  your account there, but Kami does not use it.
- To remove the last part, remove the connection.

If you leave out a part on the service's own page, or take it back there later,
the rest keeps working and Settings shows what is missing.

The same setting covers the tools of a service connected through the browser or
an MCP server. Kami treats every tool as a change unless the service marks it as
read-only.

Kami can send a request only to the service's own addresses, and it never shows
credentials to the model.

## The searchable copy

Kami lists mail and calendars every five minutes and every other source every 30
minutes, up to the newest 5,000 items of each, and reads the ones that changed.
If a few items cannot be read, the others are still updated and Kami tries those
again next time. Items that were deleted from the service are deleted here too.
Spotify allows its personal apps few requests, so Kami reads the library and the 50
top tracks there every 12 hours, also across restarts. It looks up the last 50 played
tracks only when they are needed. A connection made before 31 December 2026 needs
**Sign in again** once for that. When a service names a time to
wait, Kami makes no request for that source until it is over.
It reads the text of web pages, Office and OpenDocument files, and PDFs when
`pdftotext` is installed on the Host. The copy is a SQLite full-text index in the
account's Host data. Removing the connection deletes it.

The agent gets three tools: `connected_search`, `connected_read` and
`connected_api`. The last one calls the service's own API, so Kami can also reach
what is not in the copy. IMAP and POP3 mail have only the copy.

## Skills from OpenClaw and Hermes

Most service integrations of OpenClaw and Hermes Agent are skills: a `SKILL.md`
file that explains how to use a command-line tool or an API with a key from an
environment variable. Kami loads the same format. Turn on **Share with
command-line tools** for a token connection, and commands in your own chats get
the variables that these skills expect, for example `GH_TOKEN`,
`NOTION_API_KEY`, `TRELLO_API_KEY` and `TRELLO_TOKEN`. Command-line tools that a
skill needs must be installed on the Host.

Commands can then use the token without asking, whatever the access setting
says. Channels and other people never get it. The variables are set when a chat
starts, so open a new chat after changing this switch.

## For developers

`thirdparty/accounts` holds the service catalogue, sign-in, HTTP client, listing
and text extraction. `internal/connectors` holds storage, token renewal, the
index, the tools and approvals. To add a service, add an entry to the catalogue
in `thirdparty/accounts/catalog.go`; a service without a lister still gets
`connected_api`. The social networks are plugins in `extensions/accounts`, whose
[README](../extensions/accounts/README.md) says how to write one. `internal/accountplugins`
runs them without network or sign-in, and `internal/connectors/post*.go` holds posts. IMAP and POP3 are in `mail.go`, `imap.go` and `pop3.go` there;
`internal/testsupport/mailserver` runs local servers for their tests. The HTTP interface is in
[the API reference](api.md#channels-and-connections).
