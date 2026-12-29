---
title: Install Kami
description: Install Kami on a Mac, Windows or Linux computer with Docker.
---

Kami runs on a computer of yours: a Mac, a Windows PC or a Linux machine, on an Intel, AMD or ARM processor. It works while that computer is on, so one that stays on is best.

## What you need

- [Docker Desktop](https://www.docker.com/products/docker-desktop/), or Docker Engine with the Compose plugin on Linux. Start it before you go on.
- On Windows, [WSL](https://learn.microsoft.com/windows/wsl/install), which gives you a Linux terminal.
- Free room on the disk: 15 GB to use Kami, or 40 GB if Kami should also be able to [change itself](make-it-yours.md#change-kami-itself). [More about room](#room-on-the-disk)
- A way to use an AI model: a ChatGPT plan, or an API key of a provider. You enter it [in the next step](first-steps.md#give-it-a-model).

## Install and start

Paste this into Terminal on a Mac, WSL on Windows, or a terminal on Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/kamiagent/kami/main/scripts/install.sh | bash
cd kami
docker compose up -d
```

Then open [http://localhost:8080](http://localhost:8080) and [create your account](first-steps.md).

The first line makes a folder called `kami` and downloads Kami. The last one starts it. After the computer restarts, run `docker compose up -d` in the `kami` folder again and open Kami.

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
