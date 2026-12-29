---
name: chat-themes
description: Make a background and theme for a chat with an image model or as SVG, change one that you made, or explain how chat themes work. Use when the user wants a new look, wallpaper, background or theme for a chat or topic. To only choose one that is there, the tool chat_theme is enough.
---

# Chat themes

A theme is a folder with a `theme.json` and one or two pictures. Those made for the user are in
`/root/harness/workspaces/themes/<name>/`. The tool `chat_theme` checks a theme, puts it there and
gives it to a chat, so you need not write into the folder yourself.

```json
{ "name": "Night train", "color": "#4a5fb0", "picture": "light.jpeg", "darkPicture": "dark.jpeg", "fit": "cover" }
```

- `color` is one color. Kami makes the bubbles, links and the ground from it, for light and dark, so
  that words stay easy to read. Leave it out when you save, and Kami takes the main color of the picture.
- `fit` is `cover`, a picture that fills the chat, or `tile`, a pattern that repeats.
- `darkPicture` is for the dark look. Without it, Kami dims the picture.

## Make one

1. Take the wish as it is and begin. Ask only if you have no idea what they would like.
2. Make the picture:
   - **A scene or texture:** use your image tool if you have one, such as `generateimage`. Otherwise give it to a CLI agent
     that can make pictures, Codex with imagegen or Antigravity with Nano Banana, and have it save a file.
   - **A pattern, or simple shapes:** write an SVG yourself, or have Claude Code do it, and turn it into a PNG:
     `chromium --headless --no-sandbox --hide-scrollbars --default-background-color=00000000 --window-size=920,920 --screenshot=tile.png tile.svg`
3. Look at it. Then call `chat_theme` with `save`, and with `use` for the chat. The user sees it at once.
4. Say in one line that it is there and what you could change. If they want it different, save it again with `replace`.

## What looks good

- **Calm.** It lies behind words. Few details, soft contrast, no text, letters, logos or frames.
- **Cover:** about 1600 × 1600. A phone shows only the middle third, a computer the whole width and less of the
  height, so put what matters in the middle. A second picture of the same scene at night makes a fine `dark_picture`:
  give the first one to the image model as reference.
- **Tile:** a square of about 920 × 920, shown at half that size. Black lines about 3.5 wide on a transparent ground,
  25 to 40 small drawings, evenly spread and turned a little. Only their shape counts, Kami colors them. What crosses an edge
  has to go on at the opposite one.
