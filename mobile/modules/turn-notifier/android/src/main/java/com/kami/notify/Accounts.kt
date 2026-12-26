package com.kami.notify

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** An account whose messages are looked up while the app is closed. `seen` is the last one it showed. */
internal data class Account(val server: String, val name: String, val token: String, val seen: Long = -1) {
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
    return (0 until rows.length()).map { rows.getJSONObject(it) }.map { Account(it.getString("server"), it.getString("name"), it.getString("token"), it.getLong("seen")) }
  }
  fun find(context: Context, id: String?) = all(context).firstOrNull { it.id == id }
  fun current(context: Context): String? = preferences(context).getString(CURRENT, null) ?: all(context).singleOrNull()?.id

  @Synchronized private fun save(context: Context, accounts: List<Account>, current: String?) {
    val rows = JSONArray()
    for (account in accounts) rows.put(JSONObject().put("server", account.server).put("name", account.name).put("token", account.token).put("seen", account.seen))
    preferences(context).edit().clear().putString(LIST, rows.toString()).putString(CURRENT, current).apply()
  }
  /** Adds the account that opened, or takes its new token. It keeps what it has seen. */
  @Synchronized fun open(context: Context, server: String, name: String, token: String) {
    val accounts = all(context)
    val account = Account(server, name, token)
    save(context, accounts.filter { it.id != account.id } + account.copy(seen = accounts.firstOrNull { it.id == account.id }?.seen ?: -1), account.id)
  }
  @Synchronized fun saw(context: Context, id: String, seq: Long) {
    save(context, all(context).map { if (it.id == id) it.copy(seen = seq) else it }, current(context))
  }
  /** Forgets one account and tells whether others are left. */
  @Synchronized fun remove(context: Context, id: String): Boolean {
    val left = all(context).filter { it.id != id }
    save(context, left, current(context).takeIf { it != id })
    return left.isNotEmpty()
  }
}
