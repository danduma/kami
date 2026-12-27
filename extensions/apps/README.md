# Apps that come with Kami

Each folder here is a project of an ordinary App. The Host installs it for the owner when
it is first of use, as an App of their own: they can change it by asking Kami, or delete it.
A newer Kami brings a newer version only while the owner's copy is as it was installed, and
one that was deleted does not come back.

| Folder | What it does | Installed |
| --- | --- | --- |
| `posts` | Shows how a post will look on each social network, inside the card in the chat, and lets the owner write in it | With the first account that can post |

A page is plain HTML, CSS and JavaScript in `page/`, without a build step. It uses
`window.kami` as every App does. `posts/page/texts.js` holds its translations.

`"shows": ["post"]` in `kami.json` says that an App can draw a post. The card of a waiting
post then opens it as a widget with the input `{post, version}`. The page reads the post with
`post_read`, saves with `post_edit`, and gets pictures from `post_picture`. It calls
`kami.ui.saving(false)` once the post is drawn; until then the card shows its plain list. The
buttons that post are always Kami's own.

`node frontend/tests/postsAppJourney.cjs` checks the page in a browser.
