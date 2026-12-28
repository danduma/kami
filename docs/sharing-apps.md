# Sharing Kami Apps

Design proposal · December 2026

**Give each group a copy of the running app with its own members and data.**
Keep building in the private Kami Host. Invite people to a URL that works in a
browser, even if they have never installed Kami. The creator joins that same URL
to use the app. Only the creator needs a way to publish.

## What sharing feels like

Suppose I already use a trip planner. It contains a hotel confirmation, personal
notes, a list of restaurants and a map that uses my API key. I ask Kami to
let friends vote on dinner.

Kami proposes a smaller app. It shows the restaurants and adds voting. It leaves
out the map and shows me the actual fields it plans to copy. It asks before
publishing. This is the review screen I would want in trusted Kami UI.

```text
Share Trip Planner                                   [ Preview as guest ]

  (•) Use together     Everyone joins the same trip
  ( ) Send a copy      Each person starts a separate trip

  Name                 Saturday dinner
  Host                 My sharing server     [ Change ]
  Who can open         Invited people only
  People               Ari · Can vote        Lee · Can view

  Starting data        4 restaurants · name and neighbourhood    [ Inspect ]
  Everyone sees        Options and vote totals
  Each voter sees      Their own choice
  Organizer sees       Individual votes and totals

  Left out             Bookings, notes, map, private chat
  Updates              Only when I publish

                         [ Cancel ]    [ Create and invite ]
```

Ari opens the link in a messaging app, verifies the invited email address and
sees who runs the app and who can see each vote. Ari votes. Lee sees the total
change. Neither gets a Host. The organizer opens **Apps → Saturday dinner**
and sees the same result. **Edit in Kami** opens a private draft with example
data. **Manage access** opens a separate trusted screen.

A second trip gets its own URL and empty votes, even when it uses exactly the
same build. A friend who chooses **Make my own** gets a template if the author
allows it. Votes, members, credentials and update rights stay behind. A static
snapshot for reading is a third, simpler option when collaboration is unnecessary.

The voting app is the first target. Arbitrary apps need an adaptation step.
An app with one global settings record, unrestricted network calls or a hardcoded
personal itinerary cannot become safe to share by adding a login page.

## What other platforms teach us

| Reference | Design consequence for Kami |
| --- | --- |
| [Claude Artifacts](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them) describes personal and shared storage, including the risk of an editor changing code that reads personal data. | Explain visibility in trusted UI. Treat future code changes as a privacy decision. |
| [Replit publishing](https://docs.replit.com/features/publishing/private-deployments) puts sign-in and audience selection outside the app. | Guests can run a release without joining the builder project. |
| [Google Apps Script](https://developers.google.com/apps-script/guides/web) distinguishes executing as the deployer from executing as the visitor. | Every future action needs an explicit principal, an authorizing party and a payer. |
| [AppSheet security filters](https://support.google.com/appsheet/answer/10104706?hl=en) and [Supabase row security](https://supabase.com/docs/guides/database/postgres/row-level-security) distinguish what data reaches a user and which operations are allowed. | Apply both checks in the service, including sync. Let Kami generate a choice of tested policies. |
| [Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/) coordinates clients around a stateful object. | One group is a natural unit for ordering writes, broadcasting updates and moving a busy instance. A Go service can use this design without a cloud dependency. |

## Where to run it

| Model | When it makes sense | Cost or limitation |
| --- | --- | --- |
| Send a bundle or snapshot | Templates, calculators, finished reports | Copies diverge. Recipients keep downloaded data. |
| Route guests to the owner's Host, directly or by relay | Fast prototype in a trusted household | Host must stay reachable. A routing mistake can reach personal services. A tunnel solves connectivity alone. |
| Separate sharing service on the owner's server | Self-hosted households and organizations | Operator provides HTTPS, availability, identity, backups and email delivery. A private address only works for people on that network. |
| Same service operated by Kami | Sharing from a laptop behind NAT, guests across installations | Runs while the laptop sleeps. Kami takes custody of selected data and must fund operations, moderation and incident response. |
| Replicate between peers or Hosts | Offline collaboration among established users | Requires discovery, identity across installations, conflict resolution and a plan for copies after removal. Browser guests still need a reachable peer or service. |

Build one portable Go service first. Pilot on a reachable self-hosted server.
For a consumer launch, offer a managed destination with explicit opt-in and
an explanation of what leaves the device. Never silently fall back to cloud
hosting. A localhost installation without a reachable destination can still
send a copy. For private teams, an existing identity provider can replace email.

```text
Private installation                         Sharing server
Kami draft → trusted publish review ───────→  release store + instance registry
                                                        │
Owner browser ─┐                                        │
               ├── HTTPS → trusted shell → membership + policy → instance DB
Guest browser ─┘              │
                         isolated app frame
                         limited messages
```

Only outbound publishing requests leave the private installation. No inbound
route to the Host, mounted home directory, Docker socket, Controller session,
Host credentials or access to its internal network. The service runs fixed
operations. Generated JavaScript runs in the browser. A separate database file
limits accidental mixing of groups. A compromise of a shared service can still
expose multiple files. Separate operators or deployments for stronger isolation.

### Where this fits in the code

* [Current architecture](apps.md) already separates source, immutable builds
  and records. Pin a published release independently of local Undo and cleanup.
  Treat all delivered JS and assets as readable by every authorized recipient.
* [Controller routing](../internal/controller/http.go) authenticates app requests
  as a Kami user. [App grants](../internal/apps/grants.go) govern what a market
  app can do for that owner. Neither represents membership in someone else's app.
* [Record storage](../internal/apps/records.go) has durable retry receipts,
  tombstones, whole values in the change log and top-level merges by arrival.
  [Record routes](../internal/apps/records_http.go) include export and restore.
  Reuse storage ideas behind a new, narrow API. Keep those routes private.
* [The web shell](../frontend/src/apps/AppDocument.tsx) already mediates frame
  messages and syncs a local cache. Give shared apps a separate bridge and
  storage namespace. Leave the private offline path alone.

## Access and identity

The service owns a stable instance ID, a pinned release, a policy version and
memberships. An invitation is pending permission. A session proves who is
present. A membership determines what that person can do now.

1. The publisher signs in to the destination in a trusted browser. Bind
   publishing rights to that destination and instance. A managed service cannot
   trust a self-hosted Controller's assertion that someone owns an email address.
   Keep publish and membership credentials outside generated code and agent tools.
2. Invite a verified address with a role, expiry and revocable random invitation
   identifier. Store its digest. A link preview or GET never accepts an invite.
   Verify a fresh [email code](https://supabase.com/docs/guides/auth/auth-email-passwordless)
   for the intended address and redeem atomically once. Limit attempts and sends.
   A forwarded URL alone grants nothing. Email suffices for low-risk groups.
   Require stronger sign-in for administration or sensitive uses.
3. Give the shell a short-lived, host-only Secure, HttpOnly, SameSite session
   cookie. Rotate at sign-in, enforce expiry and logout on the server, verify
   Origin and CSRF tokens on writes. Keep codes out of logs and analytics.
   Use a stable internal subject, or issuer plus subject for federated login.
   Give the app only an instance-specific alias and allowed actions.
4. Recheck membership and policy on every operation, including build downloads,
   subscriptions and retries. Serialize removal with writes. Close active
   streams, refuse the next request and clear local state where possible.
   Removing a member cannot recall a screenshot or previously downloaded data.

See [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html),
[single-use token guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)
and [authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

## The first useful backend

Start with a fixed poll or RSVP contract. Store a release digest, question and
allowed options, a membership table and one answer per member per question.
The generated UI gets a small set of operations.

| Operation | Viewer | Participant | Organizer |
| --- | --- | --- | --- |
| Read options and totals | Yes | Yes | Yes |
| Read and replace own vote | No | Yes | Yes |
| Inspect named answers | No | No | Trusted management screen only |
| Close voting, invite, remove, export or publish | No | No | Trusted management screen only |

The organizer's app frame runs with ordinary participant powers. Otherwise
a malicious update could read every named answer when the organizer opens it.
Totals in small groups can reveal individual choices. Describe the poll as
visible to the organizer and avoid promising a secret ballot.

For a vote, the client sends an option ID, expected answer revision and request
ID. In a single transaction check membership, release compatibility, open status
and option validity. Derive the voter from the session. Deduplicate retries by
instance, actor and request ID, rejecting different payloads under the same ID.
Enforce a unique answer per voter, reject stale edits, update the revision and
commit. A retry after removal gets no stored result. Closing the poll races with
a vote in one defined order.

Use SQLite on persistent local storage with one writer per instance. Send
server-sent events that invalidate visible views. Refetch authorized projections
on reconnect. Avoid raw change feeds, hidden row IDs, global cursors and cached
responses from other members. Start online only. If offline support comes later,
partition storage by service, instance, subject and policy version. Revalidate
queued writes and discard inaccessible data on a role change.

For a shared checklist add a tested group-edit policy. For a booking add a
transactional claim with a capacity constraint. For rich text consider a
collaborative editor only when concurrent typing is required. Field merges alone
cannot reserve the last seat. Keep arbitrary SQL, generated server programs and
model-written access rules out of the public API.

## How arbitrary apps could graduate to sharing

Teach the builder to ask who can see and change each kind of record. Add an
optional, versioned section to `kami.json`. For example, a weekend planner
might eventually declare these collections.

```json
{
  "sharing": {
    "version": 1,
    "collections": {
      "itinerary": { "policy": "organizerPublishes" },
      "packing": { "policy": "groupChecklist" },
      "dinner": { "policy": "poll" },
      "rsvp": { "policy": "submitToOrganizer" }
    }
  }
}
```

These names select service implementations. Each defines its schema, allowed
operations, ownership rules and what a client can read. Undeclared collections
are inaccessible. The service validates the manifest against a fixed catalog
and shows its own description of each policy at publish time. If guests may
see a restaurant name but only the organizer may see the deposit, put the
deposit in a separate private record. Never send it in a hidden field.

The shared SDK could expose `app.me()`, `app.shared.poll("dinner").vote(id)`
and `app.shared.watch("dinner", refresh)`. Bind every call to the instance
and actor outside the frame. Keep the existing private SDK for private runs.
Before publishing, exercise the app as two participants and a viewer against
synthetic records. If the builder cannot express a requirement with a supported
policy, explain what would be missing and offer a copy or a reduced version.

## Treat the author, the bundle and participants as separate risks

* **Accidental disclosure.** Publish an allowlist of built assets and an explicit
  projection of seed records. Default to empty. Reject source maps, undeclared
  assets and secrets detected in output. Preview actual content with synthetic
  guest identities. Scans cannot prove a script contains no personal data.
* **Malicious author or update.** Keep sign-in, verified publisher identity,
  report controls and permission changes in trusted UI. Use a separate site
  from private Kami and an [opaque sandbox](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox)
  with scripts only, restrictive CSP and a per-load message channel. Validate
  the sending frame and message schema, tear down on navigation and expose no
  generic HTTP bridge. Block external resources, forms, popups and downloads.
  Assume arbitrary JS can misuse any information it sees, including via allowed
  writes or navigation. For sensitive inputs render platform-owned controls and
  keep values out of generated JS, or decline that use case.
* **Malicious guest.** Bound field sizes, render untrusted strings as text,
  validate server-side and cap invitations, traffic, storage and writes by
  actor and instance. Audit administrative actions without logging responses.
  Give operators a suspension switch and users a way to report and block abuse.
* **Owner privileges.** No jobs, LAN access, connected accounts, paid AI,
  private chat or automatic ingestion into memory. An organizer can explicitly
  import selected results as untrusted data. Guest text could contain
  [instructions aimed at the agent](https://genai.owasp.org/glossary/prompt-injection/).
  Later, a calendar feature could publish available slots and accept booking
  requests. A trusted owner-side action verifies the slot and confirms the
  calendar write. Guests never get a generic calendar tool.
* **Operator trust.** The service can read its database. State this before
  joining. Use TLS, encrypted backups, a retention schedule and tested recovery.
  Do not promise end-to-end confidentiality.

## Updates, shutdown and rollout

A release binds bytes, contract version and permissions. Editing the private
draft changes nothing live. Publish compatible UI fixes explicitly to the same
URL, keep answers, and require stale clients to refresh when necessary. Freeze
option identities once voting starts. For a changed question, incompatible
schema or broader visibility, create a new instance without old answers. Later
support reviewed migrations with backups and dry runs. Rolling back UI must
never restore old votes or resurrect removed memberships.

**Pause** stops access and preserves data. **Delete** revokes sessions and
invites, removes live data and explains backup expiry. Offer export first.
Deleting the local draft must show any independent live instances. Provide
owner recovery at the destination even if the original laptop disappears.

Pilot one invited poll in the mobile browser. Before embedding shared apps in
native clients review [Apple guideline 4.7](https://developer.apple.com/app-store/review/guidelines/#mini-apps-mini-games-streaming-games-chatbots-plug-ins-and-game-emulators),
including reporting, consent, indexing, age controls and native API restrictions.

The pilot passes when two invitees can vote with the creator's Host switched
off and the sharing server running. Test a forwarded link, a guessed instance
ID, a viewer calling writes directly, an organizer opening a hostile bundle,
two tabs voting at once, revocation during a live stream, interrupted retries,
a stale build, and backup recovery after a removal. Inspect network responses
and browser storage for hidden rows and credentials. Measure invite completion,
time to first vote, repeat use and whether organizers correctly predict who sees
each field. Add a second policy only when a real app needs it.
