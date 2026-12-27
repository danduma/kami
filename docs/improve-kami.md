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

Before enabling unattended builds, test cancellation, duplicate delivery,
a failed check, a changed commit after approval, a failed health check and
rollback. Verify that declining to share leaves no remote branch or PR.

## Self-hosted mobile updates

Start with one Android phone paired to one trusted Kami installation. The
first trial should change a menu label through **Improve Kami** and deliver
it to that phone on the next launch without installing another APK.

1. **Install the updater once.** Add [expo-updates](https://docs.expo.dev/versions/latest/sdk/updates/)
   to a signed native build. Bundle a working offline version, the trusted
   Controller update URL and the public certificate used to verify updates.
   Install this build through the normal Android or iOS release process.
   Existing installations need this step before they can receive updates.
2. **Serve updates from the Controller.** Implement the
   [Expo Updates protocol](https://docs.expo.dev/technical-specs/expo-updates-1.md)
   over HTTPS. Restrict manifests and assets to enrolled devices. Match the
   installation, channel, platform and [runtime version](https://docs.expo.dev/eas-update/runtime-versions/).
   Keep private previews separate from public releases. Switching chat
   accounts must never silently change which server can supply app code.
3. **Classify and publish the approved patch.** The builder can export
   compatible JavaScript and assets for menus, screens and widgets. Route
   changes to native modules, permissions or the runtime through a new
   signed binary. Show the owner which path is needed before approval.
   After **Install locally**, a trusted publisher signs the tested update
   for the selected installation. Keep the private key outside the coding
   worker. Publishing to a personal device requires no upstream PR.
4. **Give the owner control.** In **Settings → Updates**, show the current
   build, applied update, source and release notes. Offer **Check for updates**
   and **Install on next launch**. Default to manual installation for the
   pilot. Let owners opt into automatic download and next-launch activation
   of approved updates. Never interrupt an active chat or call.
5. **Recover from a bad update.** Verify the signature and asset hashes
   before activation. Retain the last working bundle and allow the owner
   to restore it. If startup fails, recover locally even when the Controller
   is offline. Withdraw the failed update so devices do not retry it.

Before expanding the pilot, verify that an interrupted download leaves the
installed app usable, a tampered update is rejected, a second installation
cannot fetch the private preview and an incompatible phone gets a native
upgrade prompt. Test rollback after a failed launch and confirm that the
original chat reports the version the phone actually opened.
