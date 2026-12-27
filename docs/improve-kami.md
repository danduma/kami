# Improve Kami

Use **Give feedback** on a reply to teach Kami which messages are useful,
how to respond and when to reach out. Review ratings under **Proactive
assistance** and edit learned preferences in **Memory**.

Use **Improve Kami** in the mobile conversation menu to propose a product
change, such as a new widget, a clearer menu or a missing integration. Send posts the visible
request and the owner's note as a normal message in the current chat. The
assistant can use the conversation to diagnose the issue and suggest a fix.
Android uses the same background reply notifications as other messages.
The requests to keep this out of personal memory and wait for approval are instructions to the assistant. The
chat retains its existing permissions.

## Proposed first coding pilot

Start with one owner and one private checkout. A good first trial is a change
to how Kami summarizes a topic. The owner can check the result in a disposable
chat before switching the live Host.

1. Let the owner choose **Prepare a patch** on the proposal. Show the task
   description, the selected excerpts and which CLI account will receive them.
   Exclude the rest of the transcript by default. Treat quoted messages,
   connector content and attachments as evidence only.
2. Provision a clean checkout of the revision used to build the running
   image. Record that revision at build time. If the revision is unknown,
   report that before attempting a patch. Keep the checkout separate from
   the live data volume and the developer's working tree.
3. Reuse [agent tasks](api.md) with a dedicated working directory, a Git
   worktree and conversation inclusion disabled. Persist the task ID against
   the originating request so a reconnect cannot launch a duplicate. Run the
   CLI with only the project files and tools it needs. Keep Docker control,
   signing keys and publishing credentials outside the worker.
4. Ask for one small commit per change and a regression test. Have a separate
   builder test the exact commits and identify the affected components.
   Report the outcome in the original chat, including failures. For example,
   “The preview now names the cancelled flight and the rebooking deadline.
   Both delivery tests passed.” Link to the diff, checks and preview.
5. Offer independent **Install locally** and **Share a pull request** actions.
   Bind each approval to the reviewed commit and destination. Invalidate it
   if the patch changes. A trusted publisher can push approved commits to
   the owner's fork and open a PR against upstream main. Preview the public
   text and diff for private data first. Keep chat history and logs private.

## Installation and recovery

| Component | What an approved install would do |
| --- | --- |
| Host | A supervisor outside the Host builds a replacement image, drains active tasks, snapshots data, swaps the image and checks chat delivery. Retain the previous image and a tested data restore path. |
| Controller and web | Build and roll out the Controller with the web bundle. Check compatibility with existing Hosts and older clients. A shared Controller needs operator approval. |
| Desktop | Build, sign and distribute a platform package. The existing Help menu points to releases for manual installation. |
| Android | Use the [Android release process](../mobile/README.md) and the existing signing identity. Offer the verified APK to the owner for installation. |
| iOS | Use a macOS build and signing service and distribute through TestFlight or the App Store. |

A future [Expo update channel](https://docs.expo.dev/eas-update/runtime-versions/)
could deliver compatible JavaScript and assets after installing a native build
that supports it. Native modules, permissions and runtime changes still need
a new binary. Keep personal previews separate from public releases.

Before enabling unattended builds, test cancellation, duplicate delivery,
a failed check, a changed commit after approval, a failed health check and
rollback. Verify that declining to share leaves no remote branch or PR.
