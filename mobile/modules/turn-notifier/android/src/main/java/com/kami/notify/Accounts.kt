package com.kami.notify

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** An account whose messages are looked up while the app is closed. `seen` is the last one it showed,
 *  and `waits` are the chats where the user waits on this phone for an answer. */
internal data class Account(val server: String, val name: String, val token: String, val seen: Long = -1, val waits: Set<String> = emptySet()) {
  val id get() = "$server/$name"
}

/** Every account this phone is signed in to, and the one on the screen. */
internal object Accounts {
  private const val LIST = "accounts"
  private const val CURRENT = "current"
  private fun preferences(context: Context) = context.getSharedPreferences("kami-notices", Context.MODE_PRIVATE)

  @Synchronized fun all(context: Context): List<Account> {
    val saved = preferences(context)
    val list = saved.getString(LIST, null)
    if (list == null) {
      // Kept by an app that knew one account.
      val server = saved.getString("server", null) ?: return emptyList()
      return listOf(Account(server, saved.getString("account", null) ?: return emptyList(), saved.getString("token", null) ?: return emptyList(), saved.getLong("seen", -1)))
    }
    val rows = JSONArray(list)
    return (0 until rows.length()).map { rows.getJSONObject(it) }.map { row ->
      val waits = row.optJSONArray("waits") ?: JSONArray()
      Account(row.getString("server"), row.getString("name"), row.getString("token"), row.getLong("seen"), (0 until waits.length()).map { waits.getString(it) }.toSet())
    }
  }
  fun find(context: Context, id: String?) = all(context).firstOrNull { it.id == id }
  fun current(context: Context): String? = preferences(context).getString(CURRENT, null) ?: all(context).singleOrNull()?.id

  @Synchronized private fun save(context: Context, accounts: List<Account>, current: String?) {
    val rows = JSONArray()
    for (account in accounts) rows.put(JSONObject().put("server", account.server).put("name", account.name).put("token", account.token).put("seen", account.seen).put("waits", JSONArray(account.waits)))
    preferences(context).edit().clear().putString(LIST, rows.toString()).putString(CURRENT, current).apply()
  }
  /** Adds the account that opened, or takes its new token. It keeps what it has seen. */
  @Synchronized fun open(context: Context, server: String, name: String, token: String) {
    val accounts = all(context)
    val id = "$server/$name"
    val account = accounts.firstOrNull { it.id == id }?.copy(token = token) ?: Account(server, name, token)
    save(context, accounts.filter { it.id != id } + account, id)
  }
  @Synchronized fun change(context: Context, id: String, change: (Account) -> Account) {
    save(context, all(context).map { if (it.id == id) change(it) else it }, current(context))
  }
  /** Forgets one account and tells whether others are left. */
  @Synchronized fun remove(context: Context, id: String): Boolean {
    val left = all(context).filter { it.id != id }
    save(context, left, current(context).takeIf { it != id })
    return left.isNotEmpty()
  }
}
