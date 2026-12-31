# Conversations, topics, apps and agents

Status: agreed direction, 24 December 2026, with the owner's corrections of 25 December and the split into personal and business of 27 December; not built yet. It sets one model for four plans:
CLI agents,
memory and topics,
[Kami Apps](kami-apps-plan.md) and chat experience.

## The model

**You talk to Kami, in a place, and Kami gets work done.** Three ideas, each
answering one question:

| Idea | Question | What it is |
| --- | --- | --- |
| Kami | Who am I talking to? | One assistant with one identity and one memory, everywhere in an account. A business can have an account of its own |
| Place | What is this about? | The main chat, a topic, a chat inside a topic, a side chat, or an app's chat. None of them disappears by itself |
| Task | What is being done? | One job, led by a CLI agent that can start helpers. A small animated bot stands for each while it runs |

There are two names for work. An **active task** is what an agent does now. A **scheduled
task** is work Kami does without being asked each time, at set times or when something new comes
in. It belongs to the main chat or a topic. That is what "a marketing team" or "someone in charge of support" becomes.

## Places

| Place | Made by | Its conversation | What it knows from the start |
| --- | --- | --- | --- |
| Main chat | Always there | Anything | About you, and one line per topic |
| Topic: Personal, Work, Travel, Development | Some are there from the start; you add others, or Kami offers one when a subject keeps returning | That part of life, for good | About you, plus the topic's notes and rules |
| Chat in a topic: "Night trains" in Travel | You, with "New chat" in that topic | One specific thing within the topic | The same as its topic |
| Side chat | You, with "New chat" | Anything that belongs to no topic | About you, and one line per topic |
| App | Asking for one | Using and changing that app | About you, the app's own rules and, if it belongs to a topic, that topic's notes and rules |

- **A topic is a project and a chat at once.** Travel is a lasting conversation of its own,
  which `@Travel` brings into any other chat. It also holds chats about specific things,
  listed under it. All of them share the topic's notes and rules.
- **A few topics are there from the start:** Personal, Work, Travel and Development. They can be
  renamed or archived like any other, and an empty one costs nothing.
- **Topics are few and flat.** There are no topics inside topics. Several coding
  projects share Development; each is a folder that tasks work in.
- **Topics organise, they do not wall off.** Kami can look anywhere when leaving
  something out would make the answer wrong. The memory plan defines that test.
- **An app may belong to one topic.** A trip budget made in Travel belongs to
  Travel. Goals and schedules carry the same label, and goals have no
  other category, so a topic's header shows its
  apps, goals and tasks together.
- **An app's chat is a chat like any other.** It opens from the app, and it stands in the
  chat list: under the app's topic, or under Side chats when the app has none. An app asked for
  in a topic belongs to that topic until the owner moves it. The chat has the app's title, moves
  with the app and lasts as long as the app. Unread messages show on both.
- **Chat, thread, session and conversation mean the same thing.** Kami says "chat", and names
  the topic when it sends the owner to one.
- **An app's chat holds its whole history.** Every change to an app is worked on and reported in
  that app's chat, with its Undo, wherever it was asked for. In the chat where you asked, Kami
  answers in one line with a link to the app's chat.
- **Side chats are a group of their own.** "New chat" outside a topic makes one: an empty
  conversation with the same Kami and the same memory. Kami checks for a matching active topic
  only on the first message. After that, the chat stays where it is until the owner moves it
  or makes it a topic.
- **No chat disappears by itself.** Side chats and chats in a topic stay in the list until the
  owner deletes them. The newest come first, and a long list loads more as you scroll.
- **What is said in the wrong place still lands right.** A flight mentioned in
  Work is saved under Travel.

Telegram, Slack and Discord chats are managed in Settings. They involve other people, so
they keep their separate access rules. In a business account they also use the business
memory; see below.

## Personal and business

Agreed on 27 December 2026. The accounts and the memory in the team's chats are built; who may
do what is not. The design is
Personal and business.

- **Two accounts, not two modes.** Personal and business are separate Kami accounts, each with
  its own memory, chats and connections. The app stays signed in to both and switches with one
  tap. Nothing passes between them by itself.
- **The business Kami is the one the team talks to**, in its group chats and privately. It
  uses the business memory there. Notes in `private/` and `me/` are for the owner only.
- **The owner says who may do what.** "Bob can fully control accounting" is a sentence and one
  tap. Bob can then make changes in those accounts, and approve with their own button what
  cannot be undone. The owner sees what Bob approved.
- **The team does not sign in to the business account.** An employee who wants a personal
  assistant gets an account of their own.
- Documents that people read and edit together stay in Google Drive or OneDrive, with the
  permissions they have there.

## Kami evolves with its owner

The owner's wish of 25 December 2026.

**Wanted:** the owner names Kami, designs it and picks a personality in the first setup step.
From there Kami evolves with them, through some built-in self-improvement.

**What the plans already have:** Kami learns rules and preferences from the conversation (Task 7
of the memory plan), and an offline loop improves
its prompts for everyone (Task 20). Neither changes how one owner's Kami is as a character.

**What Kami is told about itself:** `internal/host/prompts/kami.md` is the prompt of every chat with
the owner. The name and personality that the owner chose are filled in at `{{name}}` and
`{{personality}}`. The prompt is the start of every request and stays the same, so that the provider's
cache works. If the owner changes the name or personality, each longer chat goes on from a summary
with the new one, at its next message. The prompt lists the ways in which Kami can change itself, from a saved preference to its own program. The skill
`kami-developer` (`internal/host/skills/kami-developer`) says how it changes the program: on a copy, with
two buttons and a way back ([Changing Kami](changing-kami.md)). Channels, the background Agent and the answer
checker have prompts of their own; the checker's names the same abilities, so that it does not
"correct" a true answer about them.

**What it learns from its mistakes** (built on 29 December 2026, after the owner asked for a skill
for self-reflection and warned that it may learn the wrong thing):

- Once a night, with the daily upkeep, `internal/host/reflection.go` starts a session of its own
  that is not kept. It reads what was said since the last time, the rules, the feedback and what
  became of earlier suggestions. It can only read, and suggest with `propose_lesson`. The method is
  the skill `self-reflection`, which the owner can edit, and which a chat loads when they ask what
  Kami could do better.
- A lesson is a rule, a way of working, or other words for one of them. All are ordinary notes. No
  lesson widens permissions, approvals or connections, or makes a scheduled task.
- Three things stand between a wrong lesson and the notes. The Host compares every quote with the
  chat: it has to be the owner's own message, and there have to be two unless they said outright
  that it should last. A second model then looks for a better reading and can turn it down. Last,
  the owner saves, edits or refuses the card (`internal/host/lesson.go`).
- A refused or undone lesson is not suggested again in the same words. At most three wait at once.
  A card makes no notice on the phone. The undo is in "What Kami did".

What a chat learns directly while the owner corrects it stays as it was: it saves the rule, says so
once, and the owner can change it in Memory.

**Still open:** whether its look, routines or when it speaks up should evolve too. The
personality text the owner chose or wrote stays theirs.

## Functions: marketing, support, finance

A business owner does not want a topic called Marketing for its own sake. They want
marketing handled. Three different needs hide in that:

| Need | Example | In Kami |
| --- | --- | --- |
| Somewhere to think about it | "What should we post for the launch?" | The Marketing topic |
| Someone responsible for it | Draft three posts every Monday, watch two competitors, warn me if sign-ups drop | Scheduled tasks on the Marketing topic |
| Someone other people talk to | Customers asking about an order | Kami on a channel, with its own instructions and access |

**Scheduled tasks.** One says when to act, what to do, and what needs the owner's approval
first. It is set by telling Kami, and listed under Plans and in the topic's header with its
last result and a pause switch. Each is one Markdown note in the memory folder.

**No other face.** In every topic you talk to Kami, with the name and look the owner gave it.

**Tagging.** Typing `@Marketing` in any chat brings that topic's notes and rules into
the conversation. `@` works for apps too. This gives the feel of calling in the right
person, without separate people to keep informed.

**When separate really means separate.** Only when other people talk to it. Then it
needs its own access, its own voice, and no view of the owner's private life.
[Channels](channels.md) already works this way: each has its own instructions, and
memory, files and accounts are off until switched on. In a business account, memory is on
for the team's chats and has to be switched off for one with customers. A Support channel can
belong to the Support topic, where Kami brings questions that need the owner.

### What others do

| Pattern | Who | What separates the agents |
| --- | --- | --- |
| One assistant | OpenAI's dots, the same dot in every channel | Nothing; one memory |
| One agent, set up per channel | Claude Tag in Slack | Memory, tools and access per channel |
| One agent per recurring job | Notion Custom Agents | Triggers, instructions and access |
| A cast of named employees | Sintra, Marblism | Role and prompt; Sintra's helpers share one business profile |
| Several isolated agents, each bound to a channel | OpenClaw, as an option; one agent is the default | Everything |

- For a person's own assistant, the pattern is one agent. For companies it is
  agents with a defined job and their own access. OpenAI separates the two the same
  way: "your dot works on your behalf; specialist dots take on dedicated
  responsibilities within your organization". It also expects people to have several
  dots later, so this may move.
- In one small study, a single interface that picked the right agent scored 86 for
  usability, against 56 when people chose the agent themselves, and finished more
  tasks (71% against 57%). It dates from 2024 and did not test named AI employees.
- Named employees clearly sell. No evidence was found that they work better than one
  assistant with the same knowledge.

If owners turn out to want named employees, a topic with scheduled tasks is already most of one. Separate access could be added to a topic later without
changing the model.

## Agents doing the work

Changed on 29 December 2026: before, Kami handed over even small tasks, which cost minutes
and lost part of what the owner had said. Now Kami, whether its native runtime or a CLI runs
the chat, does a task itself when it can see the whole way and it takes a few calls, such as
making a playlist or adding an event. It hands over what takes many steps, would fill the
conversation, can go on side by side, or suits an agent better. What the owner asks for is
made where they will use it, and a document is no replacement for it.

An agent gets the task and the owner's last three messages word for word, so that a wrong
reading by Kami does not decide the result. To keep a chat light, what a connected account
answers there is cut at 10,000 characters; an agent gets 40,000.

For a wide search, each CLI gets the whole question and a part of its own. Changed on 31 December
2026: before, the chat waited in silence for the last agent, and then named a few prices and a
document. Now it tells each result when it comes, and ends with a recommendation from which the
owner can decide: a pick by their wishes, the catch of every option, what was left out and why,
and a plan. Below the news of a task the Host says what else works for the chat
(`internal/host/task_overview.go`), so that the chat knows when the whole answer is due. The
background Agent sees the tasks of all chats from the last 12 hours, so that it does not start a
search again that a chat has under way.

Kami checks the results of its agents and reports back. The first available CLI in
the owner's order takes the task unless a particular one is needed. OpenCode can work
with a connected subscription or the providers in model settings. If no CLI is ready,
Kami helps connect one. The bots represent Codex, Claude Code, `agy` and OpenCode.

```text
You  ->  Kami, in a chat  ->  Task  ->  Orchestrator, a CLI
                                          |-- helper, a CLI --.
                                          '-- helper, a CLI --'  message each other
```

- **One orchestrator per task that is handed over.** Kami starts it with the request and the topic's
  notes. It plans, does the work, and checks the result before Kami reports it.
- **It works alone by default.** It starts helpers only for parts that can really run
  at the same time or need a different CLI. Most tasks are one agent.
- **Why not one per topic.** A topic lasts for years and holds unrelated work. Its
  orchestrator would carry all of that into every task and could do one thing at a
  time. The topic's lasting knowledge is in its notes, which every task gets. An
  orchestrator starts clean, and ends with its task.
- **Apps are the one long case.** An app keeps its session, so the same agent makes
  the next change to it.

**Agents can talk to each other, and see what the others are doing:**

- `list_peers` shows each agent's job, current step, folder, branch and changed files.
  Kami reads these from the CLI's own events, so keeping them current costs no tokens.
- `send_message` reaches one agent. A busy one gets it after its current turn, and an
  idle one wakes up. The answer arrives later as a message; nobody waits or polls.
- Agents see the others in their own task, and any other task working in the same
  folder or repository, so two tasks do not undo each other's work.
- It is for coordination: "I changed that function's name", "is the schema final?".
  There is no shared room, no round of introductions and no turn-taking. An agent
  that has nothing to say costs nothing.

**What they can touch.** An agent reads what it needs and writes only in its task's
folder, its temporary folder, and the shared folder of installed tools. Helpers get the
task's folder, or their own Git worktree. Work outside that folder is given to
the task when Kami starts it.

**What you see:**

- **A bot is a running agent.** Its look says what kind of work it does and its state
  shows progress. A task shows its orchestrator, with any helpers beside it.
  Messages between them appear in the task's log.
- **A bot is named after its job**, such as "Researcher" or "App builder", not after a person.
  The job decides its shape, antenna tip and movement, so they are always the same. Its color
  varies from task to task. See [Bot avatars](bot-avatars.md#looks-for-jobs).
- **Kami looks like Kami.** Only in the main chat does it take other shapes while it works. In
  topics, side chats and app chats it keeps the look and name the owner gave it.
- **One line for each request.** An agent that gets more work, such as the lasting one of an app,
  shows it on a new line where that was asked for. The line before is over and keeps what was
  done until then. Lists of running work still have one row for the agent.
- **You do not talk to task bots.** To redirect one, tell Kami in the same
  conversation; Kami passes it to the orchestrator mid-task.
- **The orchestrator reports to Kami**, and Kami answers in the place where you asked. Changes to
  an app are reported in the app's chat, and the place where you asked gets a link.
- **Which CLI, account and model** is Kami's choice, or yours when you say so.
  The task shows it in small print.
- **Specialists become skills.** "Review this like a security expert" is a set
  of instructions given to an agent, not a person who has to exist.

### Who runs a chat

Agreed on 27 December 2026 and built by the
selectable orchestrators plan. It
changes the earlier choice that only Kami's native runtime talks with the owner.

- **A chat has a harness, a task has a CLI.** The harness runs the chat's turns: Kami's native
  runtime with a model of the model settings, or a signed-in CLI (Claude Code, Codex, OpenCode or
  `agy`). A task is still separate work that a CLI leads, whichever harness started it.
- **Kami keeps the chat.** The history, titles, search, memory, approvals, files, schedules and
  tasks belong to Kami, whatever harness runs a turn. A CLI that runs a chat gets Kami's prompt and
  Kami's tools over MCP, and its answer is Kami's answer. No second model repeats it.
- **The owner chooses.** Settings hold the account default, which new chats inherit, and the
  fallbacks in order. A chat can be switched on its own. Chats from before keep the native
  runtime. A switch during a turn applies at the next turn.
- **Switching keeps the conversation.** A harness that ran the chat before gets only what it
  missed. A new one gets a handoff from Kami's history: the latest summary, the recent turns as they
  were, running work and open questions. After something is forgotten, no harness resumes a
  session that saw it.
- **Another model keeps it too.** A model or effort chosen within the same account takes effect from
  the next turn: the session closes its CLI and opens it again on the same conversation
  (`Engine.Choose`). Going back to the default names the CLI's usual model and effort, since a
  resumed conversation would otherwise keep the ones before.
- **Who answers next is in view.** The desktop shows it at the message box, and the phone in a line
  above it. A changed choice is saved however the picker closes, and only Cancel (or Escape) drops it.
- **Work goes on when an account fails.** A used-up, signed-out or broken route moves the turn to
  the next permitted one, and the chat says why. The preference stays, so the next turn tries it
  first again. If nothing can work, the request waits and goes on after a sign-in, a quota reset or
  a new choice. Kami warns ahead of time when a quota runs low.
- **Questions do not hold a turn.** A CLI asks through Kami's question tool. The card shows on every
  device, the turn ends, and the answer comes back as a message, even after a restart or a switch.
- **Channels, scheduled tasks and the background Agent** keep the native coordinator. When no native model
  is set up, a one-off CLI session does their turn under the same grants.

What is known of providers: the CLIs carry images, files, Kami's tools and their own resume. None
of them asks a question in the middle of a turn through the bridge, which is why the question tool
exists. Quotas are known for Claude Code and Codex; OpenCode and API keys are opaque, so Kami
relies on their warnings and actual failures there.

### What happens to Teams

Teams were group chats with a coordinator and permanent Bots with identities. Each
message could set off several bots, which spent tokens keeping one another informed.
They are removed. What was useful in them has a better home:

| In Teams | Now |
| --- | --- |
| The room and its instructions | A topic with scheduled tasks |
| Bot roles and built-in teams | Skills, and topic starters such as "Marketing" and "Competitor watch" |
| The coordinator | One orchestrator per task, a real CLI |
| Bots writing to each other | Agent messages, only when the work needs them |

The texts of the built-in teams and roles are in Git history, in
`internal/team/definitions/builtin` before the commit that removed Teams.

## Approvals and the bell

**What cannot be undone and can do harm waits for the owner to press a button.** The
Host enforces this outside the model. Nothing Kami or a worker writes or calls can
approve it.

| Waits for the button | Goes ahead, once the connection allows changes |
| --- | --- |
| Send an email or message, invite people, publish, pay, delete something in an account | Label, archive, write a draft, edit something that keeps its earlier version |
| Delete an app with its records, or many records at once; forget something for good | Undo an app's last change; correct a note |

- **The Host decides which kind it is**, from a fixed list per service. The model does
  not. What the list does not know waits for the button.
- **The card says what will happen, not how.** For the entry of a calendar that is its title, time, place
  and guests, and how it was before a change. For another request it is the fields, one per line, all read by the
  Host from the request itself. The exact request is one tap away.
- **The owner can allow some things for good.** Adding and changing events that have no guests can be allowed in
  every chat, and the same message or plugin action for every run of a scheduled task. What pays, deletes or
  reaches somebody else outside a scheduled task is asked for each time.
- **The button sends exactly what the card shows.** Kami draws the card itself; neither the
  model nor an app can make one that counts. The answer must come from the owner's
  signed-in app. Planned for business accounts: also from someone the owner named for those
  accounts, by a button in their chat app. The Host checks who pressed it.
- **A check asks; it does not just refuse.** Where one of Kami's own checks stops work that is the
  owner's to decide, it makes such a card, and the work goes on once it is allowed. So a change in
  an account that is only read waits for the button, and a scheduled task can propose a change to
  Kami itself. What the owner allowed is not refused by a later check. A check still refuses what
  no button may allow: other people or apps reaching the owner's data, Kami's own records and
  secrets, and input that is wrong. Whoever gave the work then reads the reason, also when an
  agent does not start.
- **"Typing yes is enough"** is a setting, off by default. When it is on, the Host itself
  looks for a plain "yes" typed by the owner in that chat after the request, when it is the
  only one waiting there. Only the owner can change this setting, or the access of a connection.
  It is under **What Kami may do**, with every other permission that is in force. Each is
  changed there through the part that owns it.
- A connection added in Settings starts on "Only read", where every change waits for the button. One added from a chat reads first
  and asks once more before its first change. "Make changes without asking" stays
  as a choice per connection that only the owner can make.
- **Where it appears:** in the chat that started the work, whoever does it: Kami, a CLI
  worker, a scheduled task or an app's job. In the owner's Telegram, Slack or Discord, a line
  says that something is waiting in Kami.
- **The chat gets a mark, and a bell lists everything waiting for the owner**, from
  every chat: approvals, questions, and sign-ins that need them. An item opens its chat
  at that point. Answering on one device clears it on all.
- **It can wait for days.** The request is saved on the Host and survives a restart.
  The work goes on with other things or waits, and the outcome arrives as a message.
- **It happens once.** The Host makes the approved change itself. If it stops in the
  middle and cannot tell whether the change was made, it says so and does not try again.
- Channels used by other people are read-only. In a business account, the owner and whoever they
  named can [have changes made there](channels.md#who-may-do-what). What cannot be undone always
  waits for a button, even on a connection set to "Make changes without asking".

**What this lock does not cover.** The Host sees requests that go through Kami. It cannot
judge a button pressed on a website where the owner signed Kami's browser in, a command
that uses a login the owner put in the shared home (such as `git push` or `gh`), a token
shared through "Share with command-line tools", or files on the Host's own disk. Kami's
instructions say to ask first there, but that is a request to a model, not a lock.
Settings says so beside each of these.

## Screens

**Five places, on every device:** Chats, Today, Plans, Documents, Apps. Today holds ideas
and the feed. Plans holds goals and scheduled tasks. Everything else is in Settings, in five
groups: General, Assistant, AI, Accounts and Memory.

- **Chat** opens on the main chat. Pinned apps sit in one row at its top, as
  icons with a short live line such as "€420 left" or "3 due". The row folds away
  while scrolling. A topic shows its own pinned apps the same way.
- **Chat list:** the main chat under the name the owner gave the bot, then Topics, then
  Side chats. Unread marks on each. A topic that holds no other chat is a chat in the list. With
  more it is a folder, which only opens and closes; its lasting chat is the first one in it. So a
  row does one thing: a folder shows what is in it, a chat opens. "+" on the topic makes one more.
- **Running work:** a bot in the chat that asked, and one "2 working" button in the
  header that opens the sheet about Kami, from any place. On the phone the bell takes its
  place while something waits, with the running work as its last row.
- **The sheet about Kami** opens from its picture, over the page that is there. It is not a
  sixth place. It has one line about now, the running tasks, what Kami did, the next three
  scheduled tasks and what Kami may do. Each row leads to its place in the chat. The list
  comes from the Host (`internal/activity`): finished tasks and answered requests are read
  where they are kept, and a small log adds scheduled answers, changes that nobody was asked
  about, and sites where Kami filled something in. Regular runs of apps are not in it.
- **Bell:** in the header of every screen, with the number of things waiting.
- **Documents:** what Kami made, from every chat and agent, the newest first, with a link
  to its chat. Google Drive, OneDrive and other connected storage stand beside it, and
  their files open at their service. It is a view: files stay where they are. Search comes
  next. The file system of the Host is a developer's tool and stays apart from it.
- **Apps:** grid, search, filter by topic, "Ask Kami for an app", market.

**On a wide screen** (`frontend/src/layout`, `panel`, `day`, `quick`; a phone has none of it):

- **One sidebar** holds search, the places, topics and side chats. Closed, it leaves a strip
  of icons. Search also finds documents and apps, and asks Kami when nothing fits.
- **The side panel** shows documents and apps from the chat in tabs, and "At work": what
  waits, active tasks, what just finished and what comes next. While it shows what waits, the
  bell and the line above the message box do not say it again. A selected passage goes along
  with a message as its first lines (`chat/about.ts`), so Kami reads it as the owner does.
- **The day** stands in the main chat until the owner has written there that day: what
  waits, the rest of today and what to go on with. It is no message, and nothing in it is
  made by a model.
- **One line of work** above an answer says what Kami looked at. The steps are behind it.
- **The quick window** of the desktop app is its own small page (`/quick`) in a panel over
  other apps. It shows only what is said since it was opened, and marks nothing older as
  read. Until something is said there it is only the message box: requests, questions and
  the state of the connection stay in Kami. `desktop/electron/front-window.cjs` tells it the
  name of the app in front, on macOS only, and the title of its window only if Kami may
  already use this computer. Both go along only if the owner adds them with the plus.

## One example

> In **Travel**: "Make me a budget app for Lisbon."
>
> Kami makes the app's chat and answers in Travel with one line and a link to it. There, an app
> builder bot is at work. It is Claude Code, working in the app's folder.
>
> When the app is ready, Travel gets it as a card. It belongs to Travel, and gets pinned to
> the main chat.
>
> Inside the app, you say "group it by day". The **app's conversation** opens
> over it, Kami sends the change to the same worker, and the app updates.
>
> In the **main chat** a week later: "How much have we spent?" Kami reads the
> app's records and answers there.

## How it is stored

A place is an ordinary Kami session with a label. No new conversation system:

- the main session, as today;
- a topic's session, named in its `topic.md`, as the memory plan says;
- a chat in a topic: a session with that `topic`; a side chat: a session without one;
- an app's session, saved with the app, and an optional `topic` on the app.

An app's design rules ("always dark", "amounts in euros") live in `AGENTS.md` in
its source folder, which every CLI reads by itself. Kami adds that file to the
app's conversation. Facts about your life go to the memory folder, under their
subject, so apps need no folder there.

Each app keeps one CLI session for its changes, so the worker remembers the code.
A second request while one is running joins it, using the mid-task messages the CLI
plan already has.

## What changes in the other plans

**CLI agents**: updated to match this document.

**Memory and topics**

| Where | Change |
| --- | --- |
| Decisions | "Helper Bots are outside this plan" becomes "Bots are tasks; see this document" |
| Memory folder | No folder per app; its rules are in its source. An app's topic decides which notes its chat starts with |
| Recall | `Turn` also carries the app, so its chat gets the topic's rules |
| Tasks 8, 9 | `topic` on chats and channels as well as goals and schedules; the Apps plan adds it to apps. Scheduled tasks and topic starters. `@` brings in a topic |
| Tasks 13, 15 | Sidebar is the main chat, Topics with their chats, Side chats. "New chat", "Move to a topic" and "Make this a topic". No chat leaves the list by itself |
| Tasks 4, 22 | No migration: the owner has never used Kami |
| Task 21 | There are no real Kami chats to test on. Gmail still works; chats need another source |

**Chat experience**: long work goes to a CLI task, approvals follow this document, and
its cards share one implementation with the task and sign-in cards.

## Order

The build plan puts all tasks of the four plans in one
order, and names who builds each shared part. All four are released together.

## Decided by the owner

- No data to carry over: the owner has never used Kami.
- One main chat, for good.
- Topics are projects that are also chats. Some are there from the start, the owner makes others, each can be tagged, and each holds chats about specific things.
- Side chats are a group of their own and never disappear by themselves (25 December).
- Changes to an app show in that app's chat; elsewhere Kami gives a link to it (25 December).
- Bots have a fixed look for their job, with a color that varies, and are named after the job (25 December).
- Kami takes other shapes only in the main chat. Elsewhere it looks as the owner designed and named it (25 December).
- Messages show a bot's picture only in chats with several bots: a still picture, with its name at the top (25 December).
- The introduction asks what the account is for and which AI to use, instead of showing what Kami can do (30 December).
- Topics with scheduled tasks replace Teams entirely. No tokens spent on bots chatting in rooms.
- Work is done by CLIs, led by an orchestrator that is also a CLI. One per task, not per topic, is the working choice.
- Agents can message each other and see each other's work.
- Agents have bounded access to files.
- `@` brings a topic into any chat.
- What cannot be undone and can do harm needs a button press, enforced outside the model. It is asked in the same chat, which gets a mark, and a bell lists everything waiting.
- Typing "yes" can be allowed as an option, off by default.
- Accuracy and completeness of memory come before speed. A fitting emoji in the typing bubble covers the wait.
- All four plans are built and released together.
- Customer support is separate: Kami on its own channel, with its own access.
- Personal and business are separate accounts, open side by side, not profiles in one account (27 December).
- The business Kami uses its memory in the team's chats, except what is private to the owner (27 December).
- The owner says in a sentence who may do what, and confirms it with one tap. Those people approve with a button in their chat app (27 December).

## Sources

- OpenAI: [introducing dots](https://openai.com/index/introducing-dots/),
  [dots guide](https://learn.chatgpt.com/docs/dots)
- [Claude Tag](https://claude.com/tag),
  [Notion Custom Agents](https://www.notion.com/help/custom-agent),
  [OpenClaw multi-agent](https://docs.openclaw.ai/concepts/multi-agent)
- Sintra: [review quoting its documentation](https://www.positioniseverything.net/sintra-ai-review-features-pricing-credits-and-limitations/)
- Study: [One Agent Too Many](https://arxiv.org/abs/2401.07123)
