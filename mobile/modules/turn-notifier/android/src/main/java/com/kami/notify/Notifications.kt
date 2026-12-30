package com.kami.notify

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import org.json.JSONObject

internal object Notifications {
  const val WORK_ID = 4101
  const val EXTRA = "com.kami.notify.key"
  const val ACCOUNT = "com.kami.notify.account"
  private const val MESSAGES = "com.kami.notify.messages"
  private const val IDS = "com.kami.notify.ids"
  private const val WORK = "work"
  private const val REPLIES = "replies"

  fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)!!

  private fun builder(context: Context, channel: String, importance: Int, title: String, text: String, account: String?, key: String?, message: String? = null): Notification.Builder {
    if (Build.VERSION.SDK_INT >= 26) manager(context).createNotificationChannel(NotificationChannel(channel, if (channel == WORK) "Working" else "Replies", importance))
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)!!
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    // A chat keeps one notification, so only what a tap opens names the message.
    if (key != null) launch.putExtra(EXTRA, if (message == null) key else "$key#$message").putExtra(ACCOUNT, account)
    val tap = PendingIntent.getActivity(context, key.hashCode(), launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    @Suppress("DEPRECATION")
    val next = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, channel) else Notification.Builder(context)
    return next.setSmallIcon(R.drawable.kami_notification).setContentTitle(title).setContentText(text).setContentIntent(tap)
      .addExtras(Bundle().apply { putString(ACCOUNT, account) })
  }

  fun working(context: Context, title: String, text: String): Notification =
    builder(context, WORK, NotificationManager.IMPORTANCE_LOW, title, text, null, null).setOngoing(true).build()

  fun show(context: Context, key: String, title: String, text: String) {
    val notification = builder(context, REPLIES, NotificationManager.IMPORTANCE_HIGH, title, text, Accounts.current(context), key)
      .setStyle(Notification.BigTextStyle().bigText(text)).setAutoCancel(true).build()
    manager(context).notify(key, 1, notification)
  }

  /** Adds messages to the ones that the notification `key` still shows. `rows` come from the server. */
  fun missed(context: Context, account: String, key: String, title: String, rows: List<JSONObject>) {
    val shown = shown(context, key)?.extras
    val messages = ArrayList((shown?.getStringArrayList(MESSAGES).orEmpty() + rows.map { it.getString("text") }).takeLast(10))
    val announced = ArrayList((shown?.getStringArrayList(IDS).orEmpty() + rows.map { it.optString("messageId") }.filter { it.isNotEmpty() }).distinct().takeLast(10))
    val last = rows.last()
    val session = last.getString("sessionId")
    val message = last.optString("messageId").ifEmpty { null }
    val notification = builder(context, REPLIES, NotificationManager.IMPORTANCE_HIGH, title, messages.last(), account, key, message?.takeIf { last.optLong("messageSeq") > 0 }?.let { it + "#" + last.getLong("messageSeq") })
      .setStyle(Notification.BigTextStyle().bigText(messages.joinToString("\n\n"))).setNumber(messages.size)
      .addExtras(Bundle().apply { putStringArrayList(MESSAGES, messages); putStringArrayList(IDS, announced) })
      .setDeleteIntent(DismissReceiver.intent(context, account, session, announced)).setAutoCancel(true)
    val question = last.optJSONObject("question")
    // A question with several parts, or a sign-in, is answered in the app.
    if (!last.has("signIn") && (question == null || question.has("id"))) {
      // What Kami began is quoted, so that both sides know what the answer is about.
      val about = message.takeIf { !last.optBoolean("reply") }
      notification.addAction(ReplyReceiver.action(context, account, session, last.optJSONArray("replies")?.strings().orEmpty(), question, about))
    }
    manager(context).notify(key, 1, notification.build())
  }

  /** Shows what the user answered below the message. The next one does not repeat what was answered. */
  fun replied(context: Context, account: String, session: String, text: String) {
    val key = "chat:$session"
    val notification = Notification.Builder.recoverBuilder(context, shown(context, key) ?: return)
      .setRemoteInputHistory(arrayOf(text)).setOnlyAlertOnce(true).setDeleteIntent(null).setActions(ReplyReceiver.action(context, account, session))
      .addExtras(Bundle().apply { putStringArrayList(MESSAGES, ArrayList()); putStringArrayList(IDS, ArrayList()) }).build()
    manager(context).notify(key, 1, notification)
  }

  /** Keeps the words, which are nowhere else. */
  fun notSent(context: Context, account: String, session: String, text: String) {
    val key = "chat:$session"
    val problem = context.getString(R.string.kami_not_sent)
    val notification = builder(context, REPLIES, NotificationManager.IMPORTANCE_HIGH, problem, text, account, key)
      .setStyle(Notification.BigTextStyle().bigText(text)).setAutoCancel(true).addAction(ReplyReceiver.action(context, account, session)).build()
    manager(context).notify(key, 1, notification)
  }

  private fun shown(context: Context, key: String) = manager(context).activeNotifications.firstOrNull { it.tag == key && it.id == 1 }?.notification

  /** Takes back the notifications of the account on the screen. Those of the others stay. */
  fun clearReplies(context: Context) {
    val manager = manager(context)
    val current = Accounts.current(context)
    manager.activeNotifications.filter { it.tag != null && it.id == 1 }
      .filter { it.notification.extras.getString(ACCOUNT).let { account -> account == null || account == current } }.forEach { manager.cancel(it.tag, it.id) }
  }
}
