# Plugins for accounts

A project has three files. Others, such as a module that main.mjs imports, may stand beside them.

- `connector.json`: everything that needs no code.
- `main.mjs`: the program, one ES module. It runs on Node.js for one job and ends.
- `examples.json`: what `plugin` with `check` tries. It is not needed at run time.

Names that begin with a dot, `node_modules` and links are left out or refused. If you need a library, bundle it into the project, for example with `vite build` or `esbuild`. A plugin has at most 200 files and 20 MB.

## connector.json

Unknown fields are refused, so a typing mistake shows.

| Field | Meaning |
| --- | --- |
| `kami` | `1` |
| `id` | as the folder is called |
| `name`, `about`, `category` | what the user sees on the page Connectors. `about` is one line: what Kami finds and does there |
| `version`, `publisher` | `"1.0.0"`, `"You"` |
| `help` | the web page where the key is made |
| `steps` | how to get the key, one sentence each |
| `fields` | what the user enters: `{id, label, secret, optional, default, placeholder}`. Mark keys and passwords `secret`. `site` is the server |
| `hosts` | names of the servers that get the key, such as `"api.example.com"`. `"{site}"` is the one that the user enters |
| `local` | `true` lets the user enter the address of a server of their own as `site`, also in the office network, with a port, or without encryption: `http://192.168.1.20:8069`. `hosts` can then be empty |
| `header` | headers of every request, such as a version |
| `guide` | for Kami: the paths worth knowing when no action fits, in a few lines. Name the server as `{site}` with `local`, else as `https://{site}` |
| `sources` | `[{id, name}]`: what is kept searchable. The user can switch each one off |
| `actions` | see below |
| `post` | only for a social network: `{limit, count, linkCard, pictures}`. Then `publish` is needed |

### Signing in

Choose one.

- **A key in the header Authorization.** Nothing to write if it is `Bearer {token}` with a field `token`.
- **Another header.** `"sign": {"X-API-Key": "{token}"}`, `"sign": {"Authorization": "token {key}:{secret}"}`, or HTTP Basic with `"sign": {"Authorization": "{basic:user:password}"}`. The names are ids of fields.
- **A key in the address.** `"tokenQuery": "api_key"`.
- **A sign-in that gives a token.** `"session": {"start": {"method": "POST", "url": "/oauth/token", "form": {"grant_type": "client_credentials", "client_id": "{id}", "client_secret": "{secret}"}}, "access": "access_token", "expires": "expires_in"}`. `json` instead of `form` sends JSON, and `header` adds headers. `access`, `refresh` and `expires` name members of the answer, with dots inside. `renew` is a request like `start` that may use `{refresh}` and `{access}`. `seconds` is how long a token lasts if the answer does not say so.
- **OAuth in the browser.** `"oauth": {"authorize": "https://…", "token": "https://…", "redirect": "…", "read": ["scope"], "write": ["scope"], "extra": {}, "secretOptional": false}`, with fields `clientId` and `clientSecret`. The user has to register an application first, so prefer a key where there is one.

### What counts as reading

`GET` and `HEAD` read, and everything else changes something. Where the service is different:

- `"reads": ["/api/search"]`: a `POST` to these paths only looks something up. `*` stands for one part of a path.
- `"readsIf": [{"path": "/jsonrpc", "member": "params.args.4", "values": ["search_read", "read"]}]`: a `POST` with JSON reads if this member has one of the values. For services with one address for everything.
- `"graphql": "/graphql"`: reads unless it has a mutation.
- `"safeGets": ["/api/list"]`: only these `GET` paths read, for a service that changes things by `GET`.
- `"undo": [{"method": "POST", "path": "/api/items/*/archive"}]`: requests that Kami may make through its general tool without asking, because the user can take them back.

The user sees these lines when they connect, and an update with new ones waits for their approval.

### Actions

```json
{
  "id": "create_invoice",
  "name": "Create an invoice",
  "about": "Makes an invoice for a customer and sends it to them",
  "input": { "type": "object", "additionalProperties": false, "required": ["customer", "amount"], "properties": { "customer": { "type": "string", "description": "Name of the customer" }, "amount": { "type": "number" } } },
  "shows": [{ "field": "customer", "label": "Customer" }, { "field": "amount", "label": "Amount" }]
}
```

- `name` is the title of the card: a verb and a thing.
- `about` and `input` are what Kami reads to use it. Kami checks the input before the program starts.
- `reads: true` for one that only looks something up. Kami refuses any change in it.
- `undo: true` for one that the user can take back completely. Otherwise the user is asked.
- `repeats: true` for one that the user may allow for every run of a scheduled task instead of each time, such as adding a row to the same list. Never for one that pays, deletes, publishes or reaches other people. Kami asks each time if its first change is a `DELETE`.
- `message: {"to": "chat", "text": "text"}` for one that sends a message. The user can then edit the text on the card. It works when the input has just these two fields.

Before Kami asks the user, it runs the action up to the first request that changes something, and stops there. The card shows the labelled fields, what `kami.show` said, and that request. After the user allowed it, the action runs again from the start. So look things up first, then change.

## main.mjs

```js
export default {
  async profile({ values }, kami) { return { name, handle, picture } },
  async list({ source, values }, kami) { await kami.items([...]) },
  async act({ action, input, values }, kami) { return { /* what Kami should know of the outcome */ } },
}
```

`values` are the fields that are no secrets. `profile` needs a name or a handle; `picture` is an address and may be left out.

`list` runs again and again. Give all items each time, page by page, the newest first. Kami keeps what is new, and stops asking when it has enough. An item is `{id, version, title, url, author, at, text}`. `id` is a string that never changes. `version` changes when the item does, such as its time of change. `at` is an ISO time. If an item needs a request of its own for its text, make it here.

`kami` offers:

- `kami.fetch(address, {method, query, header, json, text})` returns `{status, header, body}`. An address that begins with `/` is on the user's server. `query` and `header` have strings as values.
- `kami.json(address, options)` does the same, returns the parsed JSON, and throws `kami.Refused` with the words of the service if the status is 300 or more. `error.status` has the number.
- `kami.items(list)` in `list`.
- `kami.show(label, value)` in `act`, before the change: a line for the card, such as the name that belongs to a number.
- `kami.wait(milliseconds)`.

Kami waits by itself when the service asks to slow down, renews tokens, and tells the user when the sign-in ends. What the program prints is only for debugging. Throw errors in plain words, because Kami reads them: `2 customers are called Bo: Bo Lind, Bo Berg`.

The program has no network, no files but its own folder, and no environment variables.

## examples.json

A list of jobs. `check` runs each with the answers in it and compares the outcome.

```json
{
  "name": "open invoices on two pages",
  "do": "list", "source": "invoices",
  "values": { "site": "https://erp.example.com" },
  "answers": {
    "GET /api/invoices?page=1": { "json": { "data": [], "next": 2 } },
    "GET /api/invoices?page=2": { "status": 200, "header": { "X-Total": "3" }, "json": {} }
  },
  "expect": { "items": [{ "id": "7", "title": "Invoice 2026-7, Bo Lind" }] }
}
```

- `do` is `profile`, `list` with `source`, `act` with `action` and `input`, or `signin` for a `session`.
- `answers` have the method and the path, with or without the server and the parameters. `text` instead of `json` gives other text. A request without an answer fails the example.
- `expect.result` for `profile`, `act` and `signin` (`{"access": "…"}`), `expect.items` for `list`. Members that you leave out are not compared; lists need the same length.
- `expect.sent` for `act`: each request that changes something, in order, as `{"request": "POST /api/invoices", "json": {…}}`.
- `expect.error`: words that the error has to have, for an example in which the service refuses.

`check` also reports sources and actions without an example.

## The tool `plugin`

`create`, `check` and `install` as above. `install` puts a copy into use at once; editing the project changes nothing until the next `install`. `list` shows each plugin with its connections, their state and the last error of each source. `try` with `id` and `source` reads the first items with the user's account. `undo` brings the version before back.
