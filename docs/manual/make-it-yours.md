---
title: Make it yours
description: Name, look, personality and feedback, and changing Kami itself.
---

## Name and look

Under **Settings → Assistant → Name and look** you choose the name, a color, a shape, an antenna and a signature move. **Surprise me** picks for you. It looks the same on all your devices.

On an Android phone, the app icon has the shape and color of your Kami. It changes when you leave the app after choosing another look.

![Name and look, with colors and shapes](images/look.png)

## Personality

Under **Personality** you choose how Kami talks: balanced, warm, direct, playful or formal. You can also describe it in your own words. **Check-ins** sets how often it writes to you by itself.

![The Personality page](images/personality.png)

## Preferences

Tell Kami once and it holds from then on: "Short answers, please." "No meetings before ten." "In Travel, always give prices in euros." It saves these in its [memory](memory.md), where you can change them.

## Feedback

Press **Give feedback** under a message and choose **More like this**, **Not useful** or **Stop messages like this**. Say why if you like. Kami learns which messages are welcome. Your feedback is listed under **Proactive assistance**.

## Language and colors

**Settings → General** has the language and the light or dark look. Under **Accent color** you choose the color of your own messages, of links and of marks. The slider below sets how strong it is on your messages, from soft to vivid; chats with a theme follow it too. Both are the same on all your devices. The app speaks English, Simplified and Traditional Chinese, Spanish, Japanese, Brazilian Portuguese, French, German and Korean. In a chat, Kami answers in the language you write in.

## Chat themes

Every chat and topic can have its own background and colors. Open the menu of the chat, choose **Chat theme** and tap one: the chat shows it at once. **Apply** keeps it, on all your devices. Close the list, and everything stays as it was.

- **Ready-made themes**: Work, Travel, Health, Home, Family, Money, Food, Learning, Development, Music, Garden and Celebration have a pattern. Hills, Mountains, Dunes and Sea are landscapes, with a night picture for the dark look.
- **Another color**: tap one of the dots. It works with every theme, and without one.
- **Your photo**: choose a picture. Kami takes the color from it.
- **Create with Kami**: say what you would like, such as "a calm night train in the rain" or "a pattern of tiny bicycles". Kami makes the picture and puts it behind the chat. For painted scenes and photos it needs an image service or a [coding agent](agents.md) that can make pictures. Patterns and simple drawings it can always do.

The theme of a topic also holds for the chats in it, until one gets its own. **Standard** takes a theme away again. You can delete the themes that you or Kami made in the same list. You can also just tell Kami: "Give Travel the sea."

![Choosing a theme, with the chat behind it](images/chat-theme.png)

## Change Kami itself

If you miss a button, or want something to work differently, tell Kami in any chat. Or choose **Improve Kami** in the menu of a chat and write one sentence. Kami looks into it in a chat of its own, **Improve Kami** under Development. The chat that you were in only shows a line that says how far it is.

Often there is an easier way: a setting, a preference, [an app](apps.md), a [scheduled task](plans.md#scheduled-tasks) or a [plugin](plugins.md). Then Kami does that at once. If its own program has to change, you decide twice:

1. **Make this change.** The card says what is wrong and what will be different. After you press, a [coding agent](agents.md) makes the change on a copy, and a second one checks it. This can take an hour or more. Your Kami works as usual meanwhile.
2. **Install.** This card says what changed, which checks fail, and whether it touches something that protects you, such as approvals. Kami restarts, which takes about a minute.

Then you have ten minutes to try it and press **Keep**. If you don't, or if something is broken, the version before comes back by itself. Your chats and memories stay.

It needs two things that you don't need for using Kami:

- An account for a [coding agent](agents.md).
- More room on the disk: 40 GB for Docker instead of 15 GB. Kami builds and checks a whole new version of itself, and tries it with a copy of your data. [How to give it more room](install.md#room-on-the-disk)

If there is too little room, Kami tells you before you press **Make this change**. If the disk gets nearly full while it builds, it stops the build, and your Kami goes on as it is.

**In which app do you see it?** The browser, the Mac and Windows app and the phone app look different, so Kami makes a change for all of them unless you want it in only one. Both cards say for each app where to look, or that nothing looks different there. So does the bar with **Keep**, for the app that you have in front of you.

The first time, the phone app and the Mac and Windows app ask whether to show your changes. Choose **Show it** on the phone or **Show them** on the computer. Later changes then appear by themselves. You can turn this off on the phone under **Your changes**, and on the computer with **Use my changed interface** in the menu. The iPhone app doesn't show your changes.

### Your changes

**Settings → General → Your changes** lists everything you changed. The switch turns a change off or on. Under **Versions you can go to** you go back to an earlier one. [Updates of Kami](backup-and-update.md#update) are there too, and keep your changes.

![Two changes with their switches, and the versions to go to](images/your-changes.png)

### If Kami doesn't open any more

On the computer that Kami runs on, open `http://127.0.0.1:8081` and enter your recovery code. There you choose the last version that worked, or Kami as it was released. The code is under **Your changes**. Save it now, outside Kami.
