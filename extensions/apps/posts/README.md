# Posts

Shows a post for social networks as each network will show it, and lets the owner write in it.

- `page/index.html`, `page/posts.css`: the page. How each network looks is in the CSS, under its name.
- `page/posts.js`: reads, draws and saves. `networks` says what differs between them.
- `page/texts.js`: the words in each language.

There is nothing to build. Publish the folder `page`.

The input is `{post, version}` in a chat, or nothing when the App is opened by itself: then it lists the posts. With `{"example": true}` it shows an invented post.
Only Kami's own buttons post something.
