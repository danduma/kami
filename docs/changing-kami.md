# Changing Kami

The owner of a Kami can have its program changed from a chat: "Show the time next to every message."
Kami looks into it, a coding agent writes the change, and two buttons decide: **Make this change** and
**Install**. If the changed Kami does not work, or nobody presses **Keep** within ten minutes, the version
before comes back by itself. The [manual](manual/make-it-yours.md#change-kami-itself) shows how to use
it. This page says how it works and how to get out of trouble.

## What can be changed

| Part | Changed this way |
| --- | --- |
| Host: chats, tools, memory, schedules | Yes, for the account that asks |
| Web interface and Controller | Yes. All accounts share them, so only the owner of the installation can change them |
| App for Mac and Windows | Its pages, which are those of the web interface. Windows, menus and tray need [a new build](../desktop/README.md) |
| Android app | Its pages. Permissions, widgets and other native code need [a new build](../mobile/README.md) |
| iPhone app | No. It needs [a new build](../mobile/README.md) |
| Recovery service | No. It comes only from releases |

It needs a Docker installation with the recovery service and [enough room](#room-on-the-disk), and an account of a coding CLI under
**Settings → AI → Agents**. On Alibaba Cloud ECI there is no recovery service, and Kami says that it cannot
change itself there.

## Room on the disk

A Kami that changes itself needs far more room than one that is only used: 40 GB for Docker instead of 15 GB.
The [manual](manual/install.md#room-on-the-disk) says how to give Docker more. Measured on 29 December 2026, on ARM64:

| What | Size | When |
| --- | --- | --- |
| Host, Controller, recovery service and Redis | 5 GB | Always |
| Data of an account | 1 to 5 GB and more | Always |
| Image for the checks | 2.6 GB | From the first change on |
| Caches of the checks | 1 GB | From the first change on |
| Build cache with Go, Node and the packages of the web and phone pages | 3.5 GB | From the first change on; `docker builder prune` empties it |
| Packages that the checks install | 1.5 GB | During the checks |
| Each changed version | 0.1 to 0.3 GB, and 4 GB if it changes the system below the Host | While it can be gone back to |
| Copies of the data | Two that stay and one for the trial, each as large as the data | From the first change on |
| Images of a newer release | Up to 6 GB | At an update |

- `change_kami` tells Kami if there is too little room, and Kami tells the owner before they press **Make this change**.
- A build begins only with 9 GB and room for a copy of the data, or 4 GB once the image for the checks is there.
- When less than 1 GB is free, the recovery service stops the build. The data of Kami is on the same disk, and
  a full one harms everything that runs in this Docker.

A new build of the Android app itself is not among this, because Kami cannot make one. The computer of
somebody who builds it needs about 20 GB more, outside Docker: the Android SDK with the NDK 8 GB, the
caches of Gradle up to 10 GB, and 2 GB for the project.

## The way of a change

1. **Asked.** The wish goes from any chat to the chat **Improve Kami** under Development, together with
   the messages it is about. The chat that asked shows one line with the state.
2. **Looked into.** Kami looks for the cause first. A setting, a preference, a skill, a scheduled task, an
   App or a plugin does it at once and survives every update, so they come before a change of the program.
   A wrong fact is corrected right away in the chat where it was said.
3. **Allowed.** A card says what is wrong and what would be different. Nothing is written before the button.
4. **Made.** A coding agent changes a copy of the source and tests what it touched. A second agent looks at
   the result.
5. **Built and tried.** The recovery service runs the project's checks for the files that changed, builds the
   images and starts them once with a copy of the data, without a connection to anything outside. The
   version that runs now then opens that copy too: if it cannot, the card says that going back brings the
   data back as it was before.
6. **Installed.** The second card names what changed, the checks that fail now and did not before, what the
   second agent found, and any part that protects the owner: approvals, sign-in, sandbox, recovery, saved
   data, checks. Failing checks do not forbid the installation. A version that does not build or start cannot
   be installed.
7. **Kept.** A bar on every screen asks for **Keep**.

Both cards need a press. Typing yes is not enough, also where that is switched on.

## Where a change shows

The browser and the app for Mac and Windows share their pages (`frontend`). The phone app has its own (`mobile`)
and uses the code of `frontend/src` that draws nothing. A change can therefore show in one app and not in the other, so Kami
says it at each step:

- Every message tells Kami in which app it was written (`X-Client-App`). A plan names the apps in which the owner
  will see the change, which are all of them unless there is a reason.
- The coding agent ends with a line for each app that says where to look. The files of the change have to agree. If an
  app of the plan is missing, the agent is sent back once.
- Both cards and **Your changes** name every app, also one in which nothing looks different. The bar with
  **Keep** says it for the app that it is in: where to look, or in which other app to look.

The apps have their own copy of the pages. They get the changed ones from the server that they are signed in to:

- They ask `/v1/interface` when they start, when the owner comes back to them, and when Kami runs another version.
- **The owner decides once for each server**, because the pages can do all that the app can. An app never shows the pages
  of one server for an account on another.
- **The Android app** gets a script and its images, compares them with the hashes in the list, and starts its pages
  anew. It waits while a message is being written or spoken. If the new pages do not start twice, and after each update of the app, it
  shows its own. They must need the same native parts as the installed app has
  (`mobile/scripts/native-parts.cjs`); otherwise the app says that both have to be updated.
- When the owner goes back or turns the change off, the apps return to their own pages.

## The recovery service

`keeper` is a small container beside the Controller, and the only part that installs versions. Kami cannot
replace it. It talks to each Host through a Unix socket that only that Host can see, and it offers a
page of its own at `http://127.0.0.1:8081`.

- **Before each switch it copies the data.** Without room for a copy, nothing is switched, and Kami says
  how much is missing. A copy takes as much room as the data. The two newest stay, and those that a version
  may still need.
- **It goes back by itself** when the new version does not become ready within 3 minutes, shows an empty page
  or an error in the browser, or is not kept within 10 minutes. After Keep, a program that ends again and
  again, or does not answer for 5 minutes, gives way to the last version that worked, and in the end to the one that
  the installation came with.
- **What was written after a switch stays** when it goes back. Only if the older version cannot read the data
  does it take the copy from before the switch. The data of that moment is copied as well, so nothing is lost.
- After a crash or a power cut it finishes the step that it was at.
- When Docker or the computer starts again, it starts the Hosts and the Controller that ran before. What the owner
  had stopped stays off.

### When Kami does not open

Open `http://127.0.0.1:8081` on the computer that runs Kami and enter the recovery code. The code is under
**Settings → General → Your changes**, or:

```sh
docker compose exec keeper keeper code
```

Save the code outside Kami. If that page does not open either, use the script in the installation's folder.
It needs only Docker:

```sh
./recover.sh --last-working
./recover.sh --factory
```

`--factory` starts Kami as it was released, with added plugins and scheduled tasks paused. Chats, memories and
settings stay in both cases.

### Commands

```sh
docker compose exec keeper keeper status  --user alice
docker compose exec keeper keeper owner   --user alice                # may change what all accounts share
docker compose exec keeper keeper choose  --user alice --version ID   # go to a version that was there before
docker compose exec keeper keeper restore --user alice --copy NAME    # an older copy in place of the data
```

With one account, that account is the owner. With several, name one with `owner`; until then nobody can change
the Controller.

`KAMI_RECOVERY_PORT` chooses another port than 8081. The page is reachable only from the computer itself.

It needs Docker 26 or newer. On an older one Kami works, but cannot change itself.

### On an installation from before

`./install.sh --update` in the installation's folder brings the recovery service and keeps `.env`. If there is
no `install.sh` in it, download it as for a [new installation](deployment.md#default-local-docker) and add
`--update`. Then run `docker compose up -d`, and stop and start Kami once in Settings, so that its Host gets
its socket.

## Updates

The recovery service looks once a day for a newer release, and when the owner presses
**Look for a newer version**. Nothing is fetched before **Update**. The changes that are on are put on the new
release: what it already has is left out and marked as done, and what does not fit goes to a coding agent, which fits it. The
result is checked, tried and offered on a card like any change. After **Keep**, the release before stays under
**Versions you can go to**.

Updating by hand with `docker pull` still works. Then changes that are on belong to the version before, and
Kami offers to put them on the new one.

`./install.sh --update` renews the recovery service itself. Kami says so if a release needs it.

## Where things are

| Place | What it holds |
| --- | --- |
| `.dsh/self` in the account's data | The list of changes, their patches and the folders that agents work in |
| `/kami/source` in the Host image | The source that this Host was built from |
| Volume `keeper-data` | Versions, copies of the data, the recovery code |
| Volume `keeper-doors` | The sockets between the recovery service and the Hosts |
| Images `kami-version/*`, `kami-factory/*`, `kami-mine/*` | The versions of each account, the release, and what runs |

The Host's part is `internal/selfchange`, the service `internal/keeper` and `cmd/keeper`. The rehearsals on real
Docker are `tests/integration/keeper*_docker_test.go`.

## What this does not protect against

- **A changed Host is the program that asks.** Once it runs, its approvals are only as good as the change. The
  press on **Install** is therefore the one that protects; read its card when it names approvals, sign-in or the
  sandbox.
- **A changed Controller controls Docker,** and with it the computer. It could remove the recovery service and
  the images to go back to.
- **An agent that reviews can miss something.** It reads the change with the same kind of model that wrote it.

[A backup](manual/backup-and-update.md) on another disk helps where all of this does not.
