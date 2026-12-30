package com.kami.notify

import android.app.ActivityManager
import android.content.Context
import android.os.SystemClock
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** What the server has to announce. It writes the texts, so that a notification says the same as the chat. */
internal object Notices {
  private const val NAME = "kami-notices"

  /** Shows what is new, waiting up to `wait` seconds for it, and returns the chats that it was in. */
  fun look(context: Context, id: String, wait: Int = 0): Set<String> {
    val account = Accounts.find(context, id) ?: return emptySet()
    val after = account.seen
    val query = "?replies=1" + (if (after >= 0) "&after=$after" else "") + if (after >= 0 && wait > 0) "&wait=$wait" else ""
    val connection = URL(account.server + "/v1/board/notices" + query).openConnection() as HttpURLConnection
    connection.connectTimeout = 10_000
    connection.readTimeout = (wait + 10) * 1000
    connection.instanceFollowRedirects = false
    connection.setRequestProperty("Authorization", "Bearer ${account.token}")
    val body = try {
      if (connection.responseCode != 200) { Log.w(NAME, "The server answered " + connection.responseCode); return emptySet() }
      JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
    } finally { connection.disconnect() }
    return show(context, id, after, body)
  }

  /** Looks until `done` with the chats that had something new, or until the time is over. */
  fun follow(context: Context, id: String, seconds: Int, stopped: () -> Boolean = { false }, done: (Set<String>) -> Boolean) {
    val end = SystemClock.elapsedRealtime() + seconds * 1000L
    while (!stopped()) {
      val began = SystemClock.elapsedRealtime()
      val left = ((end - began) / 1000).toInt()
      if (left <= 0) return
      val news = try { look(context, id, minOf(left, 20)) } catch (error: Exception) { Log.w(NAME, "Could not check for messages", error); emptySet() }
      if (done(news)) return
      // An older server does not wait, and one that is out of reach fails at once.
      if (SystemClock.elapsedRealtime() - began < 2000) Thread.sleep(2000)
    }
  }

  @Synchronized private fun show(context: Context, id: String, after: Long, body: JSONObject): Set<String> {
    val accounts = Accounts.all(context)
    val account = accounts.firstOrNull { it.id == id } ?: return emptySet()
    val latest = body.getLong("latest")
    val rows = body.getJSONArray("notices").objects().filter { it.getLong("seq") > account.seen }
      // An answer is only for the phone where the user waits for it.
      .filter { !it.optBoolean("reply") || it.getString("sessionId") in account.waits }
    val answered = rows.filter { it.optBoolean("reply") }.map { it.getString("sessionId") }.toSet()
    // A server that lost its messages counts from a lower number.
    Accounts.change(context, id) { it.copy(seen = if (latest < after) latest else maxOf(it.seen, latest), waits = it.waits - answered) }

    val process = ActivityManager.RunningAppProcessInfo().also { ActivityManager.getMyMemoryState(it) }
    // The app shows the messages of the account on its screen itself.
    if (process.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND && Accounts.current(context) == id) return answered
    val title = body.optString("name", "Kami") + if (accounts.size > 1) " · " + account.name else ""
    // A chat has one notification, so it holds every message that was missed.
    rows.groupBy { row -> row.optJSONObject("signIn")?.let { "sign-in:" + it.getString("kind") + ":" + it.getString("id") } ?: ("chat:" + row.getString("sessionId")) }
      .forEach { (key, news) -> Notifications.missed(context, id, key, title, news) }
    return rows.map { it.getString("sessionId") }.toSet()
  }
}

internal fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }
internal fun JSONArray.strings() = (0 until length()).map { getString(it) }
