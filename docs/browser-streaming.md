# Live browser previews

Each Agent Session has its own `AGENT_BROWSER_SOCKET_DIR`. The executor derives
a stable short directory under `/tmp/agent-browser/` and writes `owner.json` with
its full `agentSessionId`. The shortened directory keeps named Unix sockets
within Linux's path limit; ownership is checked before reuse. Different Agents,
including children and the background Agent, do not share their default browser
directories. Ordinary Shell commands inherit the directory automatically.
Restricted Shell commands retain their existing sandbox override.

A task of a CLI agent has a browser of its own. Its directory is derived from the
task, `owner.json` names the chat that the task works for, and
`AGENT_BROWSER_SESSION` holds a name per task, so the chat shows several browsers
side by side. A helper's browser belongs to the chat of its orchestrator. Tasks from
channels with other people have none of this.

Browsers open as wide as a phone (`AGENT_BROWSER_ARGS=--window-size=500,1000`), which
keeps the page readable in a chat. An Agent that needs the desktop version of a site
uses `agent-browser set viewport 1280 800`.

They are ordinary windows (`AGENT_BROWSER_HEADED=1`), not headless ones. Websites turn a
headless Chromium away without saying so: on 29 December 2026 the same Booking.com address
showed it “0 properties” and a window 54, and Agoda showed it an error instead of 3,668
hotels. There is no screen in the container, so `build/chromium/kami` has Chromium draw the
windows in memory (`--ozone-platform=headless`). It is a file of the image and not an
argument, because an Agent that passes `--args` replaces those of Kami. Kami does not hide
that a program controls the browser and does not solve captchas: those are for the owner.

A coding agent's limits let it list `/proc` (`ListProcesses` in `internal/executor`),
without which Chromium 156 ends at once. `TestAnAgentCanStartTheBrowser` checks that in the image.

The skill `finding-on-the-web` (`internal/host/skills`) tells Kami and the coding agents what
to do when a site shows nothing or an error, with addresses that worked. Correct them there
when a site changes.

The agent-browser plugin owns discovery, upstream daemon WebSockets, reconnection,
and browser cleanup. It scans the owned directories for `.stream`/`.pid`, attaches
the directory's Agent identity to observations and configures the daemon's native
10 minute idle timeout. Agent CLI commands can close browsers explicitly. Plugin
disposal closes browsers in each known directory. Small owner records remain so
still-running Agent environments continue to work after plugin reactivation.
The Host does not poll or connect to browser daemons.

## Transport

Plugin notifications use the existing Unix socket JSON-RPC and `/v1/host/stream`
SSE, forwarded by the Controller. The RPC limit is 16 MiB including the envelope.
A `plugin.event` contains `plugin`, `instanceId`, `channel: "browser"` and a
plugin-owned `message`:

```json
{
  "type": "session.event",
  "agentSessionId": "harness-session-id",
  "browserSession": "default",
  "event": { "type": "command", "id": "operation-id", "action": "navigate" }
}
```

The plugin forwards daemon events unchanged. `agentSessionId` is the owning
Harness Session, `browserSession` is the CLI name inside its isolated directory,
and `event.id` pairs an operation with its result. No chat/turn data is added to
the upstream browser protocol.

There is no `initial()` registration. Opening an SSE connection never asks the
browser plugin for a list. A chat that comes on the screen does, with `show`
(below), because Kami may have asked its owner to use a browser before that. `session.added` is still
pushed when a daemon is discovered or reconnected, and is idempotent. A real
operation can create state before `session.added`; no business ordering or replay
is required. Pending frames may be coalesced, queues are bounded and discovery
can miss the first command.

## Frontend state and timeline

The existing SSE receiver forwards messages to mounted chat listeners. Each chat
has its own `SessionBrowserState` and only processes its own `agentSessionId`.
The receiver holds no global browser registry. Browser data and page placements
are transient presentation state and never enter journals or model context.

| Incoming message | State and card behavior |
| --- | --- |
| `session.added` | Create missing state only; existing state is preserved; do not insert a card |
| Actual browsing `command` / `result` | Create state if needed; insert a missing card on the visible owning page, otherwise update its latest operation |
| `frame`, `frame_clear` | Update the existing state's image; never insert a card |
| `tabs`, `url`, `status`, connection changes | Update existing state; never insert a card |
| Stream configuration, credentials and daemon introspection commands | Do not create cards or replace the latest browsing operation |
| `session.removed` / `stream.closed` | Remove matching state and cards |

The first real operation inserts a browser card at the current content-block
boundary in the chat timeline. Display-block grouping respects that boundary while keeping a single Assistant
reply and avatar; later steps render after the inline card. The card stays at that position;
new messages follow it. There is no separate browser region. Hidden pages do not
create cards. Returning to a chat brings back the card of a browser that is still open, after the
last message, and never one from old history. Dismissal suppresses that operation's late result;
a new operation can show the card again.

State keeps only `latestOperation` and the names of the elements that the last
snapshots found; there is no operation history list. Results
update their matching current operation and cannot overwrite a newer command.
A result received as the first observed operation can still create a card.
The tested upstream CLI 0.45.0 misreports `result.success` for successful actions,
so cards never infer failure from that flag.
Original Shell tool records remain unchanged.

## Card and browser detail

The card has the site's name, a sentence about the latest operation, the live page and
an **Open browser** button. The page keeps its shape: a phone's page stands upright and
is cut below, a desktop page lies and makes the card wider.

`sentenceOf` in `frontend/src/browser/store.ts` writes the sentence from the command's
`action` and `params`: “Opening example.com”, “Pressing ‘Reserve’”, “Reading the page”.
The names behind references such as `@e12` come from `data.refs` of snapshot results.
What an Agent types is never part of a sentence, because it can be a password; only the
name of the field is. A sentence stays after its operation ended, and at least 0.7
seconds, so that it can be read.

`useBrowserFrames` keeps the old picture until the next one is drawn, so the page never
flickers. The first picture of another page fades in, unless the owner prefers less
motion.

Clicking opens a browser detail view with every tab, the active URL and full live
page. Selecting a tab really switches that browser, including pages that have
not been previewed yet. Web/Desktop support zoom controls and scrolling; native
supports zoom controls, pinch/pan and dismissal. There is no operation history
in the detail view either.

Tab selection uses the generic plugin stream request capability:

```json
POST /v1/host/plugins/streams/request
{"instanceId":"agent-browser","channel":"browser","message":{"action":"select-tab","agentSessionId":"harness-session-id","browserSession":"default","tabId":"t1"}}
```

Host/Controller forward this to the channel's optional SDK `request` callback.
Only the browser plugin understands the action: it validates the known owned
browser and live tab, then calls the CLI with that directory. This does not
create an Agent tool call or conversation event. It can change the active tab,
so a person viewing tabs and an Agent operating the same browser see the same
page. It does not expose arbitrary CLI execution.

`{"action":"show","agentSessionId":"…"}` returns what a client would have seen of the
open browsers of one chat: for each its `browserSession`, whether it is `held`, and the
last `command`, `url`, `tabs` and `frame` event.

## Pictures share the line

A picture is about 35 KB and a browser makes four a second, so a few browsers would fill
the connection of a client that is far from its server, and its chats would wait behind
them. A client therefore opens its stream with `client` (a UUID of its own) and `chat`,
and says with `PUT /v1/host/stream/view` when it shows another chat. It gets the pictures
of that chat only. For all of them together the server sends about 100 KB a second, the
newest picture of each browser first come, first served. A browser that the owner uses
has no such limit. Commands, addresses and tabs always go out at once. `browserFrames`
in `internal/httpapi/browser_frames.go` does this for each connection.

## Sign-ins

`internal/cliagents/agent-browser.sh` stands in front of `agent-browser` in the owner's
shells, in `.dsh/agents/front`, the first folder of their PATH. Every named browser of a
chat gets a lasting profile in the chat's browser directory, so a sign-in outlives a
closed Chrome. A browser that was started with settings of its own, such as
`--allowed-domains`, runs without one, and `<name>.lasting` remembers which it is. The
plugin's calls set no `AGENT_BROWSER_ARGS` and pass through unchanged. A deleted chat
takes its browser directory with it, and a task's goes when the task is removed.
Sessions with other people have none of this. The directory is not on the data volume, so
a new container starts without sign-ins.

## The owner takes over

`{"action":"hold"}`, `{"action":"input","events":[…]}` and `{"action":"release"}` name a
browser like `select-tab` does.

- `hold` writes `<name>.held` in the browser's directory, asks the daemon for 12 pictures
  a second and announces `session.held` with an id. The program in front of
  `agent-browser` ends every command of the agent for that browser at once.
- `input` passes on `input_mouse` (press, release, move, wheel) and `input_keyboard`
  (`char`, and `keyDown`/`keyUp` of keys such as Enter), in order, with the known fields
  only. An Enter needs the character `\r` to send a form; the plugin adds it. Each call
  touches the file, and clients send an empty list every minute while the app is in front.
- A file older than 10 minutes counts as gone. The plugin deletes it, asks for 4 pictures
  a second again and announces `session.released`, as it does for `release` and when a
  held browser closes. The file survives a restart of the plugin.
- Only input and commands restart the daemon's idle time, watching does not. The plugin
  runs `stream status` once a minute during a hold and once after it, so the agent finds
  the page open.
- A task's browser ends with the task's CLI process. When the pool of processes is full,
  one whose browser is held is closed last.

On `session.released` the Host posts “The owner has finished with the browser.” to the
chat of the browser, once for each hold, and wakes it (`internal/host/browser_hold.go`).

What the owner types is in no event: the daemon reports no command for this input, and
the plugin would drop one. An open native drop-down list is not in the picture, because
Chrome draws it outside the page; the arrow keys work on it.

Clients send one request at a time (`frontend/src/browser/hands.ts`). What comes meanwhile
goes together in the next one, moves are thinned out and letters never. Typing goes
through a hidden field whose changes become letters and Backspace, so keyboards that
correct words or join letters work. Closing the view releases the browser; sending the app
to the background does not.
