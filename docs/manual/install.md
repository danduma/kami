---
title: Install Kami
description: Install Kami on a Mac, Windows or Linux computer with Docker.
---

Kami runs on a computer of yours: a Mac, a Windows PC or a Linux machine, on an Intel, AMD or ARM processor. It works while that computer is on, so one that stays on is best.

## What you need

- [Docker Desktop](https://www.docker.com/products/docker-desktop/), or Docker Engine with the Compose plugin on Linux. Start it before you go on.
- On Windows, [WSL](https://learn.microsoft.com/windows/wsl/install), which gives you a Linux terminal.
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
