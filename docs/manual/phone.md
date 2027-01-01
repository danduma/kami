---
title: Kami on your phone
description: Reach Kami from your phone with Tailscale and sign in by scanning a code.
---

The phone talks to the Kami on your computer, so it needs a way to reach it. [Tailscale](https://tailscale.com) is a free private network between your own devices, and works at home and away.

![The main chat on a phone](images/phone-chat.png)

## 1. Connect the two devices

1. Install [Tailscale](https://tailscale.com/download) on the computer and on the phone, and sign in to the same Tailscale account on both.
2. On the computer that runs Kami, run:

   ```sh
   tailscale serve --bg --http=8081 http://127.0.0.1:8080
   ```

3. Copy the address it prints, such as `http://my-computer.example.ts.net:8081`, and open it in the phone's browser. You should see Kami.

You can stop here and use Kami in the browser. If Kami already has an `https` address of its own, use that and leave Tailscale out.

## 2. Install the app

The app runs on Android and iPhone. You build it from the source code, with Node.js 22.13 or newer. Android also needs Android Studio, and iPhone needs Xcode on a Mac. Connect the phone with a cable and run:

```sh
git clone https://github.com/kamiagent/kami.git
cd kami/mobile
npm ci
npm run android -- --device   # or: npm run ios -- --device
```

## 3. Sign in with a code

1. On the computer, open **Settings → General → Connect phone**.
2. Enter the address from step 1 and press **Create code**.
3. In the phone app, scan the code. You can also copy it as text, or type the address, your name and your password.

![The Connect phone page with a code to scan](images/phone.png)

:::caution
The code gives full access to your account. It works once and runs out after five minutes.
:::

## What the phone adds

- **Notifications** say what Kami said or asks, not only that there is something. Open one downwards to read more, then answer right there: with **Reply**, or with one of the answers that Kami offers. The answer to that comes as a notification too. The Mac app does the same.
- **It opens as you left it.** Kami opens where you were, with everything that was there: the chat, the lists, your plans and documents, and what you had begun to write. It brings itself up to date while you read. If Kami cannot be reached just then, for example while it is being updated, it says **Reconnecting…** after a few seconds and goes on by itself. For this, the phone keeps a copy of what the pages showed, and on Android also a picture of the last screen. Android does not back them up, and they go when you sign out.
- **Apps without a connection.** Apps that you pinned or opened are stored on the phone. What you enter there is sent when you are back online.
- **Photos** straight into a chat. Behind the **+** are the camera, your photo gallery, and files.
