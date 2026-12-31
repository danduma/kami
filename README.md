<p align="center">
  <a href="https://heykami.com"><img src="assets/brand/readme-hero.svg" width="100%" alt="Hi, I’m Kami. Your chief of staff for work and life."></a>
</p>

<p align="center">
  <a href="https://heykami.com"><b>Website</b></a> &nbsp;·&nbsp;
  <a href="https://heykami.com/docs/"><b>Manual</b></a> &nbsp;·&nbsp;
  <a href="#bring-kami-home"><b>Install</b></a> &nbsp;·&nbsp;
  <a href="https://github.com/kamiagent/kami-plugins"><b>Plugins</b></a> &nbsp;·&nbsp;
  <a href="README.zh-CN.md"><b>简体中文</b></a>
</p>

Kami is an open source assistant that lives on your own computer, an agent like Grok Bot, Muse, Dot and Duet. It remembers what matters to you, gets things ready, and asks before it does anything you can't take back.

<a href="docs/manual/chats.md"><img src="docs/manual/images/chat.png" width="100%" alt="A chat in which Kami finds two overlapping meetings and offers to move one"></a>

## Bring Kami home

Start [Docker](https://www.docker.com/products/docker-desktop/), then paste this into a terminal. On Windows, use [WSL](https://learn.microsoft.com/windows/wsl/install). Docker needs 15 GB of disk, or 40 GB if Kami should also be able to [change its own program](docs/manual/install.md#room-on-the-disk).

```sh
curl -fsSL https://raw.githubusercontent.com/kamiagent/kami/main/scripts/install.sh | bash
cd ~/kami
docker compose up -d
```

Open [localhost:8080](http://localhost:8080), create your account, and give Kami a model: your ChatGPT plan, an API key, or a model on your own computer. [First steps](docs/manual/first-steps.md)

**On a Mac mini that stays on by itself:** after a restart or a power cut, Kami is off until somebody signs in and Docker runs. [How to have it come back by itself](docs/manual/install.md#after-a-restart)

## What it does

<table>
  <tr>
    <td width="25%"><a href="docs/manual/approvals.md"><img src="docs/manual/images/draft-phone.png" alt="An email that Kami wrote, with a Send button"></a></td>
    <td width="25%"><a href="docs/manual/apps.md"><img src="docs/manual/images/app-in-chat-phone.png" alt="A habit tracker inside a chat"></a></td>
    <td width="25%"><a href="docs/manual/agents.md"><img src="docs/manual/images/agents-phone.png" alt="Two agents comparing suppliers and building an app"></a></td>
    <td width="25%"><a href="docs/manual/today.md"><img src="docs/manual/images/today-phone.png" alt="The Today page with three ideas"></a></td>
  </tr>
  <tr>
    <td valign="top"><b>It writes, you send.</b><br>Edit the draft, then press the button.</td>
    <td valign="top"><b>It builds your apps.</b><br>Say what you need. Use it right in the chat.</td>
    <td valign="top"><b>It brings a team.</b><br>Codex, Claude Code and others do the big jobs.</td>
    <td valign="top"><b>It thinks ahead.</b><br>Ideas and news about what you care about.</td>
  </tr>
</table>

- **[Remembers](docs/manual/memory.md)** in plain Markdown notes that you can read, correct and delete.
- **[Connects](docs/connections.md)** to your mail, calendar, files and tasks. A new account starts as read-only.
- **[Keeps watch](docs/manual/plans.md)** on a schedule: "Check the fares every Monday."
- **[Comes along](docs/manual/phone.md)** in the browser, on the desktop, on your phone, and in [Telegram, Slack and Discord](docs/channels.md).
- **[Works for a team](docs/manual/business.md)**, with rules in your own words: "Bob can fully control accounting."

## Your data stays yours

Chats, notes, files and apps stay on your computer. There is no Kami company server. The model you chose gets only what it needs to answer. [What leaves your computer](docs/manual/privacy.md)

## Under the hood

| Part | Job |
| --- | --- |
| **Controller** | Serves the web app and the API, and starts a Host for each account |
| **Host** | One container per account, with the Go agent, its tools and all its data |
| **Redis** | Keeps the accounts and the state of each Host |

[Architecture](docs/architecture.md) · [HTTP API](docs/api.md) · [Configuration](docs/configuration.md) · [Deployment](docs/deployment.md) · [All docs](docs/README.md)

## Make it better

- **Kami itself:** start with [Contributing](CONTRIBUTING.md). No issue needed first.
- **A plugin:** [kami-plugins](https://github.com/kamiagent/kami-plugins)
- **An app for everyone:** [kami-apps](https://github.com/kamiagent/kami-apps)
- **A question or an idea:** [open an issue](https://github.com/kamiagent/kami/issues/new)
- **A security problem:** [report it privately](SECURITY.md)

## Thanks

Kami grew out of [go-bot](https://github.com/xyc999-ai/go-bot) and follows [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). [Hermes Agent](https://github.com/NousResearch/hermes-agent) inspired its memory. [agent-browser](https://github.com/vercel-labs/agent-browser), [OfficeCLI](https://github.com/iOfficeAI/OfficeCLI), [LibreOffice](https://www.libreoffice.org/) and [Gemini API CLI](https://github.com/google-gemini/gemini-api-cli) give it hands.

[AGPL-3.0](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
