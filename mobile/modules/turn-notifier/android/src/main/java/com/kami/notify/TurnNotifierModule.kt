package com.kami.notify

import android.content.Context
import android.content.Intent
import android.os.Build
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class TurnNotifierModule : Module() {
  private val context: Context get() = requireNotNull(appContext.reactContext)

  override fun definition() = ModuleDefinition {
    Name("KamiTurnNotifier")
    // Returns false when Android refuses to start work from the background.
    Function("working") { title: String, text: String ->
      try {
        val intent = Intent(context, WorkService::class.java).putExtra("title", title).putExtra("text", text)
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
        true
      } catch (_: IllegalStateException) { false }
    }
    Function("show") { key: String, title: String, text: String -> Notifications.show(context, key, title, text) }
    Function("clear") { Notifications.clearReplies(context) }
    // Messages Kami sends on its own are looked up while the app is closed.
    Function("watch") { server: String, account: String, token: String -> NoticeWorker.watch(context, server, account, token) }
    Function("noticed") { server: String, account: String, seq: Double ->
      Accounts.change(context, "$server/$account") { it.copy(seen = maxOf(it.seen, seq.toLong())) }
    }
    // The chats where the user waits for an answer. Those of others are not announced here.
    Function("expect") { server: String, account: String, chats: List<String> -> Accounts.change(context, "$server/$account") { it.copy(waits = chats.toSet()) } }
    // Ends when something was announced, or after this many seconds.
    AsyncFunction("look") Coroutine { server: String, account: String, seconds: Int ->
      withContext(Dispatchers.IO) { Notices.follow(context, "$server/$account", seconds) { it.isNotEmpty() } }
    }
    Function("stopWatching") { server: String, account: String -> NoticeWorker.stop(context, "$server/$account") }
    // The conversation whose notification opened the app, reported once and only to its account.
    Function("takeOpened") { Opened.take(Accounts.current(context)) }
    Function("openedAccount") { Opened.account() }
  }
}
