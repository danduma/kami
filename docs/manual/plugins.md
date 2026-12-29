---
title: Web, browser and plugins
description: Web search, a browser that you can watch and take over, and plugins that teach Kami more.
---

## Search the web

Search works from the start, through Keenable, which needs no key. To use another service, such as Brave, Tavily or Firecrawl, choose it under **Settings → AI → Web search**, enter the key from its site and press **Use provider**. If it fails, Kami searches with Keenable instead. [All services](../providers.md#search)

## Use websites

Kami has a browser of its own. It can open pages, fill in forms and take pictures of what it sees. While it works, a card in the chat shows the page and says what happens on it, such as "Pressing “Search”". What Kami types is never named. This works for the coding agents too that Kami sends out. Press **Open browser** to watch on the full screen.

When a website turns Kami away, it goes on elsewhere until it has what you asked for. Some sites, such as Trip.com and Skyscanner, want to see a person first. If one of them matters, Kami asks you to take over for a moment.

### Take over the browser

Some steps are yours: a password, a code from your phone, the last press that pays. Kami gets the page ready, asks you, and waits.

1. Press **Open browser** on the card, then **Take over**.
2. Use the page as in any browser. On the phone, a tap presses, one finger scrolls and two fingers zoom. The blue button opens the keyboard.
3. Press **Give back**. Kami looks at the page and goes on.

What you type goes only to the page. It is in no chat and no list of what Kami did. Kami can see the page again when you give it back.

You can switch to another app to fetch a code. After ten minutes without you, the browser goes back to Kami by itself. In a drop-down list on a page, use the arrow keys: the open list is not in the picture.

You stay signed in on the websites, separately for each chat and each browser in it. The browser itself closes after ten quiet minutes. If the page is gone when you come, tell Kami to open it again. The sign-ins go when you delete the chat or update Kami.

## Plugins

A plugin teaches Kami to work with something new. Two are there from the start: **agent-browser** for websites and **OfficeCLI** for Word, Excel and PowerPoint. You find more under **Settings → Accounts → Connectors**, such as the [social networks](posts.md) and the Gemini API CLI. Every plugin there says who made it. Press **Install**, and it starts by itself. Some need an account of yours: [how to set them up](../plugin-account-setup.md). To remove one, press **…** and choose **Uninstall**.

:::caution
A plugin's program runs inside Kami's computer. Install only what you trust. When Kami changes something in an account through a plugin's tools, you are asked first.
:::

You can also add tool servers that use MCP, on the same page or as [a connection](../connections.md).

## Have a plugin made

Nothing there for your ERP, your CRM, your shop or your messenger? Ask for it:

> Connect our Odoo. I want to find customers and open invoices, and make a new contact.

Kami reads the documentation of the service, writes the plugin, checks it and installs it. That takes a while, and you can close Kami meanwhile. Then a card in the chat asks for your key and says where you get it. Enter it only there or on the page **Connectors**, never in the chat.

From then on Kami finds things there, and does what you asked for. Before it changes something, a card shows you what it wants to do, unless you allowed that for the account. A server in your own network works too, if Kami's computer reaches it.

The plugin stands with your connectors as **Your own plugin**. Open it to see which servers get your key and what goes ahead without a question. If you want more from it, say so: "Our Odoo plugin should also show the stock." A new version that would send your key to another place, or ask you less often, waits for your approval. "Undo the last change to the Odoo plugin" brings the version before back.

## Publish your plugin

Others may need it too. Under **Settings → Accounts → Connectors**, press **…** beside your plugin and choose **Publish…**. Kami shows you every file that goes out. It also points out what looks private: keys, email addresses, servers in your own network, and names from your connected accounts. Look at those places, enter the name to publish under, and press **Publish**. Nothing goes out before that.

The request then comes from your GitHub account, if Kami is connected with it and may make changes there. The token needs the scope `public_repo`. Without GitHub in Kami, press **Get the file** and attach it to the request page yourself.

The files are public from then on, under the MIT licence unless the plugin brings its own. Each plugin is reviewed before it becomes part of the public plugins. When you publish again, the open request changes to the new version.

## Teach it something yourself

Explain once how you want a thing done and ask Kami to make it a skill: "Remember how we make the monthly report, and do it like that from now on."
