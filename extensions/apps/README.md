# Apps that come with Kami

Each folder here is a project of an ordinary App. The Host installs it for the owner when
it is first of use, as an App of their own: they can change it by asking Kami, or delete it.
A newer Kami brings a newer version only while the owner's copy is as it was installed, and
one that was deleted does not come back.

| Folder | What it does | Installed |
| --- | --- | --- |
| `posts` | Shows how a post will look on each social network, inside the card in the chat, and lets the owner write in it | With the first account that can post |
| `customers` | People, firms, open deals and what was said | When the area Customers is set up |
| `invoices` | Quotes, invoices, reminders, bills | When the area Invoices is set up |
| `money` | Bank lines, receipts, the end of a month, the cash ahead | When the area Money is set up |
| `support` | Questions and complaints with their answers | When the area Support is set up |
| `marketing` | Campaigns, the calendar, who gets news | When the area Marketing is set up |
| `map` | Places on a real map in the chat, with prices, cards to swipe and links; and the maps from before | With the first map that Kami shows |
| `company` | The map of the business and where it gets stuck | With the first area |

## The Apps of a business

They have no data of their own. All six work on the shared database `company`
([Data of the business](../../docs/company-data.md)), and share the kit
`build/apps/sdk/company`: lists, forms out of the definitions, amounts, dates, languages.

Their source is TypeScript here, and `build/apps/ready.mjs` makes the finished pages while
the image of the Host is built, into `/kami/apps/ready`. It builds `map` as well. No built page is in Git. To see one:

```sh
node frontend/tests/businessApps.cjs work/tmp/pictures customers money
```

That opens them with the real commands over an invented print shop (`tests/business`). A new
text needs its translation in every file of `src/words`; `node build/apps/words.mjs` says
what is missing. `./scripts/ci.sh changed --only business-apps` runs types, languages and a
journey through each.

## Map

The tool `show_map` (`internal/host/show_map_tool.go`) looks up places without a position in OpenStreetMap, measures the
distances to the landmarks, installs the App when it is first needed, also after it was deleted, and shows it with the
places as its input. The page draws them with MapLibre GL. The streets come from OpenFreeMap through `app.fetch`, only
those on the screen, and are kept on the device where the page may. In a chat, one finger scrolls the chat and two move
the map. Without a network the pins stand on plain paper, and without WebGL the places are a row of cards.

By itself the App only lists the maps from before, which the tool keeps in its collection `maps`. So it is `Quiet`
(`internal/apps/shipped.go`): unlike other Apps it is not pinned above the chats, unless the owner pins it.

`maplibre-gl` is a development package of `build/apps`: the finished page holds it, and the image does not carry it a
second time. `node --test frontend/tests/mapApp.cjs` checks the page in a browser with empty streets; with `LIVE=1` and
`SHOTS=folder` it takes pictures with the real ones.

## Posts

The page is plain HTML, CSS and JavaScript in `page/`, without a build step. It uses
`window.kami` as every App does. `posts/page/texts.js` holds its translations.

`"shows": ["post"]` in `kami.json` says that an App can draw a post. The card of a waiting
post then opens it as a widget with the input `{post, version}`. The page reads the post with
`post_read`, saves with `post_edit`, and gets pictures from `post_picture`. It calls
`kami.ui.saving(false)` once the post is drawn; until then the card shows its plain list. The
buttons that post are always Kami's own.

`node frontend/tests/postsAppJourney.cjs` checks the page in a browser.
