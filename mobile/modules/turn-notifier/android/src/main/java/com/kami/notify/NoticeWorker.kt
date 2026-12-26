package com.kami.notify

import android.app.ActivityManager
import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

// Announces messages that Kami sent on its own while the app was closed.
// Android runs it about every 15 minutes, less often when the phone is idle.
class NoticeWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
  override fun doWork(): Result {
    val accounts = Accounts.all(applicationContext)
    for (account in accounts) check(account, accounts.size > 1)
    return Result.success()
  }

  private fun check(account: Account, named: Boolean) {
    val seen = account.seen
    try {
      val connection = URL(account.server + "/v1/board/notices" + if (seen >= 0) "?after=$seen" else "").openConnection() as HttpURLConnection
      connection.connectTimeout = 10_000
      connection.readTimeout = 10_000
      connection.instanceFollowRedirects = false
      connection.setRequestProperty("Authorization", "Bearer ${account.token}")
      val body = try {
        if (connection.responseCode != 200) { Log.w(NAME, "The server answered " + connection.responseCode); return }
        JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
      } finally { connection.disconnect() }
      val process = ActivityManager.RunningAppProcessInfo().also { ActivityManager.getMyMemoryState(it) }
      // The app shows the messages of the account on its screen itself.
      val open = process.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND && Accounts.current(applicationContext) == account.id
      if (!open && Accounts.find(applicationContext, account.id)?.seen == seen) {
        val title = body.optString("name", "Kami") + if (named) " · " + account.name else ""

        val notices = body.getJSONArray("notices")
        // A chat has one notification, so it holds every message that was missed.
        (0 until notices.length()).map { notices.getJSONObject(it) }.groupBy { it.getString("sessionId") }
          .forEach { (session, rows) ->
            Notifications.missed(applicationContext, account.id, session, title, rows.map { plain(it.getString("text")) }, rows.map { it.optString("messageId") }.filter { it.isNotEmpty() },
              rows.last().takeIf { it.optLong("messageSeq") > 0 }?.let { it.getString("messageId") + "#" + it.getLong("messageSeq") })
          }
      }
      Accounts.saw(applicationContext, account.id, body.getLong("latest"))
    } catch (error: Exception) { Log.w(NAME, "Could not check for messages", error) } // The next run tries again from the same place.
  }

  companion object {
    private const val NAME = "kami-notices"

    fun plain(text: String) = text.replace(Regex("!?\\[([^\\]]*)]\\([^)]*\\)"), "$1").replace(Regex("(\\*\\*|__|`)"), "")
      .replace(Regex("(?m)^\\s{0,3}(#{1,6}|>)\\s+"), "")
      .replace(Regex("(?m)^(\\s*)[-*]\\s+"), "$1• ").replace(Regex("\\n{2,}"), "\n").trim()

    fun watch(context: Context, server: String, account: String, token: String) {
      Accounts.open(context, server, account, token)
      val work = PeriodicWorkRequestBuilder<NoticeWorker>(15, TimeUnit.MINUTES)
        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
      WorkManager.getInstance(context).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, work)
    }

    fun stop(context: Context, id: String) {
      if (!Accounts.remove(context, id)) WorkManager.getInstance(context).cancelUniqueWork(NAME)
    }
  }
}
