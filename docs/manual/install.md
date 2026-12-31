---
title: Install Kami
description: Install Kami on a Mac, Windows or Linux computer with Docker.
---

Kami runs on a computer of yours: a Mac, a Windows PC or a Linux machine, on an Intel, AMD or ARM processor. It works while that computer is on, so one that stays on is best. If that is a Mac mini, read [what happens after a restart](#after-a-restart) first.

## What you need

- [Docker Desktop](https://www.docker.com/products/docker-desktop/), or Docker Engine with the Compose plugin on Linux. Start it before you go on.
- On Windows, [WSL](https://learn.microsoft.com/windows/wsl/install), which gives you a Linux terminal.
- Free room on the disk: 15 GB to use Kami, or 40 GB if Kami should also be able to [change itself](make-it-yours.md#change-kami-itself). [More about room](#room-on-the-disk)
- A way to use an AI model: a ChatGPT plan, or an API key of a provider. You enter it [in the next step](first-steps.md#give-it-an-ai).

## Install and start

Paste this into Terminal on a Mac, WSL on Windows, or a terminal on Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/kamiagent/kami/main/scripts/install.sh | bash
cd ~/kami
docker compose up -d
```

Then open [http://localhost:8080](http://localhost:8080) and [create your account](first-steps.md).

The first line makes the folder `kami` in your home folder and downloads Kami. The last one starts it.

After the computer restarts, Kami comes back with its tasks and bots as soon as Docker runs. A Mac can [start Docker without you](#let-the-mac-do-it).

## After a restart

:::caution[For a Mac mini, or any Mac that stays on by itself]
A Mac restarts now and then: after a power cut, for an update, or when something hangs. **Kami is then off until somebody signs in to that Mac and Docker runs.** Tasks, reminders and bots wait too. You can't do this from your phone, so decide now which of the two ways below you want.
:::

| | Sign in yourself | Let the Mac do it |
| --- | --- | --- |
| After a restart | Somebody signs in at the Mac | Kami comes back within a few minutes |
| The disk | Stays locked with FileVault | FileVault is off |
| If the Mac is stolen | Your data can't be read without your password | **Anyone who has the Mac can read your chats, files and keys** |
| Good for | A Mac that you use or can get to | A Mac in a safe place that you can't always get to |

macOS can't sign in by itself while FileVault is on. That is why you can't have both.

### Sign in yourself

Sign in to the Mac and start Docker. Kami, your tasks and your bots start with it. Docker Desktop can start by itself when you sign in: turn on **Settings → General → Start Docker Desktop when you sign in to your computer**.

Not at the Mac? With Apple silicon, macOS 26 or later and **Remote Login** on, you can [unlock the disk over SSH](https://support.apple.com/guide/deployment/dep82064ec40) from another computer. After that, sign in with Screen Sharing. Turn on both under **System Settings → General → Sharing** and try them before you need them.

### Let the Mac do it

Do this on the Mac that runs Kami, in the Mac account that you installed it with.

1. **Turn off FileVault:** **System Settings → Privacy & Security → FileVault**. Wait until it has finished.
2. **Sign in automatically:** **System Settings → Users & Groups → Automatically log in as**, and choose your account. If you can't choose it, FileVault is still on, or the account uses your Apple Account password. [More from Apple](https://support.apple.com/en-us/102316)
3. **Come back after a power cut:** in **System Settings → Energy**, let the Mac start up after a power failure, and turn on **Prevent automatic sleeping when the display is off**.
4. **Start Docker:** in Docker Desktop, turn on **Settings → General → Start Docker Desktop when you sign in to your computer**. With Colima, run `brew services start colima` once.
5. **Let Docker see only Kami's folder,** so that no question on the screen can hold it up: [how](#what-docker-can-see-of-your-mac).
6. **Try it:** restart the Mac and don't touch it. After a few minutes, open Kami on your phone.

A Kami that you stopped with **Stop Host** stays off after a restart. To lock the disk again, turn FileVault back on, which also ends the automatic sign-in.

## What Docker can see of your Mac

Docker runs in a small machine of its own on your Mac, and your Mac shares folders with it. Kami needs only its folder, `~/kami`, with its settings. Your chats and files are inside Docker.

macOS guards some folders: Desktop, Documents, Downloads, iCloud Drive and other drives. The first time something in Docker looks into one, macOS asks **on the screen of that Mac**. Until somebody answers, everything that Docker shares with the Mac can stand still, and Kami then can't start or update. So on a Mac that nobody sits at:

- **Leave Kami in `~/kami`**, where the installer puts it.
- **Share only what is needed.** If you use Docker for Kami alone, let it see only that folder:

| | How |
| --- | --- |
| Colima | It shares your whole home folder. In `~/.colima/default/colima.yaml`, replace `mounts: []` with the lines below, then run `colima stop` and `colima start`. Kami is off for less than a minute |
| Docker Desktop | **Settings → Resources → File sharing**: take out what no project needs, and leave the folder with `kami` in it |

```yaml
mounts:
  - location: ~/kami
    writable: true
```

If other projects use the same Docker, add their folders too.

**Kami doesn't start, or an update says that Docker can't read its folder?** Look at the screen of the Mac, or open it with Screen Sharing. If macOS asks something there, answer it and try again. An update checks this first, and leaves Kami running if there is no answer.

## Room on the disk

Kami runs inside Docker, and Docker has a disk of its own that can be smaller than the one of your computer. What counts is the room there.

| What you want | Room for Docker | What takes it |
| --- | --- | --- |
| Use Kami | 15 GB | Kami with its computer 5 GB, your chats, files and apps 1 to 5 GB, and a new version beside the old one while it updates |
| Let Kami change its own program too | 40 GB | All of that, the tools to build and check a new Kami 9 GB, and up to three copies of your data |

These are measured values from one installation, rounded up. Add more if you keep large files in Kami, because each copy has them too. Other projects in the same Docker need their own room.

You can start small and give Docker more later:

- **Docker Desktop on a Mac:** **Settings → Resources**, and raise the limit for the disk.
- **Colima:** `colima stop`, then `colima start --disk 60` with the size in GB. It can grow, and not shrink.
- **Windows and Linux:** Docker uses the disk of the computer.

`docker system df` shows what Docker uses. To get room back, run `docker builder prune`. It deletes only what is left over from builds, so the next change of Kami takes longer.

:::caution
Don't use `docker system prune --volumes`, `docker volume prune` or `docker image prune -a`. They can delete your chats and the versions of Kami that you can go back to.
:::

## Stop and start

| To | Do this |
| --- | --- |
| Stop your Kami, and keep everything | **Settings → General → Stop Host** |
| Start it again | Open Kami and sign in |
| Stop the server too | Stop your Kami first, then run `docker compose down` in the `kami` folder |
| Start the server | Run `docker compose up -d` in the `kami` folder |

:::caution
`docker compose down --volumes` also deletes the accounts. Leave `--volumes` out unless you want that.
:::

## Go further

- [Put Kami on your phone](phone.md)
- [Back up and update](backup-and-update.md)
- [All ways to run Kami](../deployment.md), including the cloud
- [Build it from the source code](../deployment.md#source-checkout)
