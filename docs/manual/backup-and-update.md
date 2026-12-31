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

**Settings → General → Your changes** says when there is a newer Kami. Press **Update**. Kami fetches it and tries it with a copy of your data, together with [the changes you made](make-it-yours.md#change-kami-itself). Then a card asks whether to install it. Afterwards you have ten minutes to press **Keep**; if you don't, the version before comes back.

The new version needs about 6 GB of [free room in Docker](install.md#room-on-the-disk) and a copy of your data, because the version before stays until you don't need it any more.

Before it stops anything, Kami checks that Docker can still read its folder on your computer. If not, it goes on as it is and says [what to do](install.md#what-docker-can-see-of-your-mac).

Your data stays. Programs that you installed on Kami's computer outside its data folder with something other than `apt` or `pip` have to be installed again.

### Update by hand

If the page says that this Kami has no recovery service, get it once. Run this in the folder that contains `kami`:

```sh
curl -fsSL https://raw.githubusercontent.com/kamiagent/kami/main/scripts/install.sh | bash -s -- --update --dir kami
cd kami
docker compose up -d
docker compose exec controller controller host delete --env-file /config/deployment.env --user alice
```

Then open Kami and sign in. From then on you update from the page. The recovery service needs Docker 26 or newer. With an older one, update like this in the `kami` folder:

```sh
docker pull ghcr.io/kamiagent/kami-controller:latest
docker pull ghcr.io/kamiagent/kami-host:latest
docker compose up -d
docker compose exec controller controller host delete --env-file /config/deployment.env --user alice
```

The last command replaces only the program. Your data is in the volume and stays.

Coding agents update themselves. Plugins show **Update available** under **Settings → Accounts → Connectors**.
