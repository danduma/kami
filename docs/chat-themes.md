# Chat themes

Each chat can have a background and colors of its own. Nothing has a theme until somebody chooses one.
For the owner it is described in the [manual](manual/make-it-yours.md#chat-themes).

## A theme is a folder

```json
{ "name": "Night train", "color": "#4a5fb0", "picture": "light.jpeg", "darkPicture": "dark.jpeg", "fit": "cover" }
```

| Where | What |
| --- | --- |
| `internal/themes/shipped/<slug>/` | The themes that come with Kami, inside the Host. `scripts/build-chat-themes.mjs` draws them, the patterns with icons of [Lucide](https://lucide.dev) (ISC license) |
| `/root/harness/workspaces/themes/<slug>/` | Those of the owner: photos, and what Kami made. A folder that is put there by hand works too |
| `.dsh/storages/chat-themes.json` | What each chat chose |

`fit` is `cover` for a picture that fills the chat, or `tile` for lines on a clear ground that repeat.
A folder that is not in order is left out of the list, and the log says why.

**One color makes the rest.** `frontend/src/themes/paint.ts` takes only the hue and the strength of `color`, and
sets the lightness itself for the ground, the bubbles, the accent and the lines of a pattern, for light and
dark. So words are readable on every theme, whoever made it; `frontend/tests/themes.test.ts` checks the contrast.

## Which one a chat shows

1. Its own choice, which can have another color, or be `standard` for none.
2. In a topic, the choice of the topic's lasting chat.
3. None.

A choice of a theme that is gone counts as none. The clients follow `themes.changed`, and keep the last list so that a chat has its look from the first moment.
The quick window has no theme.

## Kami and themes

The tool `chat_theme` lists, uses and saves themes, and the Skill `chat-themes`
(`internal/host/skills/chat-themes`) tells Kami how to make a picture: with its image tool, with a coding agent
that can, or as SVG turned into PNG. The tool can write the folder also when the shell of the chat
may not. It cannot delete, which only the owner does in the list of themes.

## Checks

- `go test ./internal/themes`, and `go test ./internal/host -run Theme`
- `node frontend/tests/themesJourney.cjs [folder]` in a browser, with pictures
- `THEMES_ANDROID_SERIAL=… node mobile/scripts/themes-android-smoke.cjs [folder]` in the test app on a phone
