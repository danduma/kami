# Programs beside Kami

Some businesses outgrow Kami's own apps. For them Kami can install larger open-source programs on its own
computer: with one button on the page **Connectors**, or after a card in the chat. It keeps them running, copies their
data every night, updates them and connects itself to them.

| Program | For | Up to memory | Disk | Licence |
| --- | --- | --- | --- | --- |
| listmonk 6.2.0 | Newsletters to many | 0.5 GB | 0.7 GB | AGPL |
| Twenty 2.76.0 | A sales team with its own CRM | 2.9 GB | 2.2 GB | AGPL, some parts need a paid licence |
| Invoice Ninja 5.14.3 | Many invoices, a page for customers, online payment | 2 GB | 5.5 GB | Elastic License: free for one's own business, not to be offered as a service |

Memory is the limit that a program gets. Most take less. The page shows what is free, and says so if it is tight.
The owner may still go on. A program that does not start is taken away again with everything it brought.

They need Docker with the [recovery service](changing-kami.md#the-recovery-service). On Alibaba Cloud ECI there is
none, and the page says that programs cannot be installed there.

## What a program may do

- It has containers, a network and volumes of its own. It cannot see Kami's network, data or accounts.
- Kami's Host shares one internal network with the program's web server and with nothing else of it.
- It has no Docker access, no additional rights and no privileged mode, and a limit of memory and processes.
- Its images are named by their digest in [the list](../internal/programs/catalog), so a changed tag changes nothing.
- The recovery service enforces this itself. Whatever a Host asks for, it cannot get a mount of the computer, a
  privileged container or another port.

Its passwords are random for each installation. They are in Kami's private data, on the page for the owner, and
never in a chat or a tool's answer.

## Its address

A program gets a port between 8090 and 8189 on the address that Kami itself listens at, and keeps it. If Kami listens
only on its own computer, so does the program. To use it from other devices, lead a name of your own to that port, for
example with Tailscale Serve or a proxy, and enter the name under **Its own address**. The program then restarts with
that address, because its links and sign-in depend on it.

## Copies

Once a night the program stops for a moment, and its volumes are packed into one file. The last three are kept in
Kami's private data under `programs/<id>`, so they are in [the backup of Kami](manual/backup-and-update.md).
**Put back** replaces the data with a copy. If its version differs, the copy's version is installed first and then updated.

An update makes a copy first. If the new version does not answer, the old one comes back with that copy.

**Remove** keeps a last copy, unless the owner deletes everything. A later installation goes on from it.

## The connection

Each program has a plugin for accounts. listmonk and Invoice Ninja make a key during the installation, and Kami
connects itself. In Twenty only its owner can make one, so **Connect Kami to it** opens the form with the steps.
If the owner removes the connection, Kami does not make it again.

## For developers

| Part | Where |
| --- | --- |
| The list: images, limits, values, first steps | `internal/programs/catalog/*.json` |
| What the owner wants, secrets, copies, connection | `internal/programs` |
| Containers, networks, volumes, ports, recovery after a crash | `internal/keeper/programs*.go` |
| The plugins | `extensions/accounts/{listmonk,twenty,invoice-ninja}` |
| The tool `program` for agents | `internal/host/programs_tool.go` |
| The page | `frontend/src/settings/Programs.tsx`, `mobile/src/connections/Programs.tsx` |

In a list entry, `{{db}}` is a secret that is made for the installation, `{{address}}` the public address,
`{{email}}` the mail address of the first account and `{{port}}` the port. `door` is the part that the
owner opens. To add a program or a version, write the entry with the images by digest, and try it on real Docker:

```bash
make image-keeper # an image with this code's recovery service
RUN_DOCKER_INTEGRATION=1 KEEPER_TEST_IMAGE=ghcr.io/kamiagent/kami-keeper:latest KEEPER_TEST_PROGRAMS=listmonk go test ./internal/keeper -run DockerProgramsOfTheList -v -timeout 30m
```
