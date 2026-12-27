---
title: Back up and update
description: Save everything Kami knows, bring it back and install a new version.
---

These commands use an account called `alice`. Put your own account name there. Run them in the `kami` folder.

## Back up

Everything of an account is in one Docker volume, `kami-alice-data`. The list of accounts is in `kami_controller-data`.

1. Stop your Kami under **Settings → General → Stop Host**, then run `docker compose down`. Now no file changes meanwhile.
2. Save both volumes as files:

   ```sh
   docker run --rm -v kami-alice-data:/data:ro -v "$PWD":/backup alpine tar czf /backup/kami-alice.tar.gz -C /data .
   docker run --rm -v kami_controller-data:/data:ro -v "$PWD":/backup alpine tar czf /backup/kami-accounts.tar.gz -C /data .
   ```

3. Run `docker compose up -d` and open Kami.

:::caution
These files hold your chats, notes and keys. Keep them somewhere only you can get at.
:::

## Bring a backup back

With Kami stopped, this puts the files back into the volume:

```sh
docker run --rm -v kami-alice-data:/data -v "$PWD":/backup alpine tar xzf /backup/kami-alice.tar.gz -C /data
```

On a new computer, [install Kami](install.md) but don't start it yet. Bring back both files, `kami-accounts.tar.gz` into `kami_controller-data`. Then start Kami.

## Update

```sh
docker pull ghcr.io/danduma/kami-controller:latest
docker pull ghcr.io/danduma/kami-host:latest
docker compose up -d
docker compose exec controller controller host delete --env-file /config/deployment.env --user alice
```

Then open Kami and sign in. The last command replaces only the program. Your data is in the volume and stays. Programs that you installed on Kami's computer outside its data folder have to be installed again.

Coding agents update themselves. Plugins show **Update available** under **Settings → Accounts → Connectors**.
