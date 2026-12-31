<p align="center">
  <a href="https://heykami.com"><img src="assets/brand/readme-hero.svg" width="100%" alt="你好，我是 Kami，你工作和生活中的幕僚长。"></a>
</p>

<p align="center">
  <a href="https://heykami.com"><b>网站</b></a> &nbsp;·&nbsp;
  <a href="https://heykami.com/docs/"><b>使用手册</b></a> &nbsp;·&nbsp;
  <a href="#把-kami-带回家"><b>安装</b></a> &nbsp;·&nbsp;
  <a href="https://github.com/kamiagent/kami-plugins"><b>插件</b></a> &nbsp;·&nbsp;
  <a href="README.md"><b>English</b></a>
</p>

Kami 是住在你自己电脑上的开源助手，与 Grok Bot、Muse、Dot 和 Duet 同属一类智能体。它记得对你重要的事，提前把事情准备好；凡是无法撤回的操作，都会先问你。

<a href="docs/manual/chats.md"><img src="docs/manual/images/chat.png" width="100%" alt="聊天中，Kami 发现两个会议时间冲突，并提议调整其中一个"></a>

## 把 Kami 带回家

先启动 [Docker](https://www.docker.com/products/docker-desktop/)，再把下面的命令粘贴到终端。Windows 请使用 [WSL](https://learn.microsoft.com/windows/wsl/install)。Docker 需要 15 GB 磁盘空间；如果还想让 Kami [修改它自己的程序](docs/manual/install.md#room-on-the-disk)，则需要 40 GB。

```sh
curl -fsSL https://raw.githubusercontent.com/kamiagent/kami/main/scripts/install.sh | bash
cd ~/kami
docker compose up -d
```

打开 [localhost:8080](http://localhost:8080)，创建账号，再给 Kami 选一个模型：你的 ChatGPT 套餐、API Key，或你自己电脑上的模型。[第一步](docs/manual/first-steps.md)

**如果装在无人看管的 Mac mini 上**：重启或断电后，要有人登录并运行 Docker，Kami 才会恢复运行。[如何让它自动恢复](docs/manual/install.md#after-a-restart)

## 它能做什么

<table>
  <tr>
    <td width="25%"><a href="docs/manual/approvals.md"><img src="docs/manual/images/draft-phone.png" alt="Kami 写好的邮件，带有发送按钮"></a></td>
    <td width="25%"><a href="docs/manual/apps.md"><img src="docs/manual/images/app-in-chat-phone.png" alt="聊天里的习惯记录应用"></a></td>
    <td width="25%"><a href="docs/manual/agents.md"><img src="docs/manual/images/agents-phone.png" alt="两个 Agent 正在比较供应商并制作应用"></a></td>
    <td width="25%"><a href="docs/manual/today.md"><img src="docs/manual/images/today-phone.png" alt="“今天”页面上的三个建议"></a></td>
  </tr>
  <tr>
    <td valign="top"><b>它来写，你来发。</b><br>改好草稿，再按下按钮。</td>
    <td valign="top"><b>为你做应用。</b><br>说出需要，直接在聊天里用。</td>
    <td valign="top"><b>带来一支团队。</b><br>大任务交给 Codex、Claude Code 等。</td>
    <td valign="top"><b>想在你前面。</b><br>为你关心的事带来建议和消息。</td>
  </tr>
</table>

- **[记得住](docs/manual/memory.md)**：记忆是普通的 Markdown 笔记，你可以查看、更正和删除。
- **[连得上](docs/connections.md)**：邮件、日历、文件和任务。新连接的账号默认只读。
- **[盯得紧](docs/manual/plans.md)**：按计划执行，例如“每周一查一下机票价格”。
- **[跟着你](docs/manual/phone.md)**：浏览器、桌面、手机，以及 [Telegram、Slack 和 Discord](docs/channels.md)。
- **[能带团队](docs/manual/business.md)**：用一句话定规则，例如“Bob 可以全权管理财务”。

## 数据始终属于你

聊天、笔记、文件和应用都留在你的电脑上，没有 Kami 公司的服务器。你选择的模型只会收到回答所需的内容。[哪些内容会离开你的电脑](docs/manual/privacy.md)

## 内部构造

| 部分 | 职责 |
| --- | --- |
| **Controller** | 提供网页和 API，并为每个账号启动 Host |
| **Host** | 每个账号一个容器，内含 Go Agent、工具和全部数据 |
| **Redis** | 保存账号和各个 Host 的状态 |

[架构](docs/architecture.md) · [HTTP API](docs/api.md) · [配置](docs/configuration.md) · [部署](docs/deployment.md) · [全部文档](docs/README.md)

## 一起做得更好

- **Kami 本身：** 从[贡献指南](CONTRIBUTING.md)开始，无需先提 Issue。
- **插件：** [kami-plugins](https://github.com/kamiagent/kami-plugins)
- **给大家用的应用：** [kami-apps](https://github.com/kamiagent/kami-apps)
- **问题或想法：** [提交 Issue](https://github.com/kamiagent/kami/issues/new)
- **安全问题：** [私下报告](SECURITY.md)

## 致谢

Kami 源自 [go-bot](https://github.com/xyc999-ai/go-bot)，并参照 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 实现。[Hermes Agent](https://github.com/NousResearch/hermes-agent) 启发了它的记忆。[agent-browser](https://github.com/vercel-labs/agent-browser)、[OfficeCLI](https://github.com/iOfficeAI/OfficeCLI)、[LibreOffice](https://www.libreoffice.org/) 和 [Gemini API CLI](https://github.com/google-gemini/gemini-api-cli) 让它能动手做事。

[AGPL-3.0](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md)
