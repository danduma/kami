package com.kami.notify

import android.app.Notification
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.TimeUnit

private const val NAME = "kami-reply"
private const val TEXT = "text"
private const val ACCOUNT = "account"
private const val SESSION = "session"
private const val CALL = "call"
private const val QUESTION = "question"
private const val ABOUT = "about"
private const val CHOSEN = "chosen"
private const val ID = "id"

/** Takes what the user wrote or chose on a notification. */
class ReplyReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(TEXT)?.toString()?.trim().orEmpty()
    val session = intent.getStringExtra(SESSION) ?: return
    // After a sign-out there is nobody to tell.
    val account = Accounts.find(context, intent.getStringExtra(ACCOUNT)) ?: return
    if (text.isEmpty()) return
    val chosen = Build.VERSION.SDK_INT >= 28 && RemoteInput.getResultsSource(intent) == RemoteInput.SOURCE_CHOICE
    Accounts.change(context, account.id) { it.copy(waits = it.waits + session) }
    Notifications.replied(context, account.id, session, text)
    // The ID stays the same when the message is sent again, so the chat has it once.
    val data = Data.Builder().putString(TEXT, text).putString(ACCOUNT, account.id).putString(SESSION, session).putBoolean(CHOSEN, chosen).putString(ID, UUID.randomUUID().toString())
      .putString(CALL, intent.getStringExtra(CALL)).putString(QUESTION, intent.getStringExtra(QUESTION)).putString(ABOUT, intent.getStringExtra(ABOUT)).build()
    val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
    val send = OneTimeWorkRequestBuilder<ReplyWorker>().setInputData(data).setConstraints(online).setBackoffCriteria(BackoffPolicy.LINEAR, 10, TimeUnit.SECONDS)
    if (Build.VERSION.SDK_INT >= 31) send.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
    val follow = OneTimeWorkRequestBuilder<AnswerWorker>().setInputData(data).setConstraints(online).build()
    WorkManager.getInstance(context).beginWith(send.build()).then(follow).enqueue()
  }

  companion object {
    /** The field for an answer, with the answers that Kami offers. `about` is the message that it answers. */
    fun action(context: Context, account: String, session: String, replies: List<String> = emptyList(), question: JSONObject? = null, about: String? = null): Notification.Action {
      val intent = Intent(context, ReplyReceiver::class.java).putExtra(ACCOUNT, account).putExtra(SESSION, session).putExtra(ABOUT, about)
        .putExtra(CALL, question?.getString("callId")).putExtra(QUESTION, question?.getString("id"))
      // Android writes the answer into it.
      val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
      val pending = PendingIntent.getBroadcast(context, session.hashCode(), intent, flags)
      val label = context.getString(R.string.kami_reply)
      val action = Notification.Action.Builder(Icon.createWithResource(context, R.drawable.kami_notification), label, pending)
        .addRemoteInput(RemoteInput.Builder(TEXT).setLabel(label).setChoices(replies.toTypedArray<CharSequence>()).build())
      if (Build.VERSION.SDK_INT >= 31) action.setAuthenticationRequired(true) // Not from a locked phone.
      return action.build()
    }
  }
}

/** Sends the answer, also when the phone was offline. */
class ReplyWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
  override fun doWork(): Result {
    val account = Accounts.find(applicationContext, inputData.getString(ACCOUNT)) ?: return Result.success()
    val session = inputData.getString(SESSION)!!
    val text = inputData.getString(TEXT)!!
    val chosen = inputData.getBoolean(CHOSEN, false)
    val chat = account.server + "/v1/sessions/" + Uri.encode(session)
    val message = "$chat/messages?id=" + inputData.getString(ID) + if (chosen) "&from=card" else ""
    val content = JSONObject().put("content", text)
    return try {
      val call = inputData.getString(CALL)
      var code = 0
      if (call != null) {
        val answer = JSONObject().put("id", inputData.getString(QUESTION)).put("selected", JSONArray(if (chosen) listOf(text) else emptyList<String>()))
        if (!chosen) answer.put("custom", text)
        code = post(account, "$chat/questions/" + Uri.encode(call) + "/answer", JSONObject().put("answers", JSONArray().put(answer)))
      } else inputData.getString(ABOUT)?.let { code = post(account, message + "&replyTo=" + Uri.encode(it), content) }
      // The question was answered elsewhere, or the message is gone. The chat still gets what was written.
      if (code !in 200..299) code = post(account, message, content)
      if (code in 200..299) return Result.success()
      Log.w(NAME, "The server answered $code")
      failed(session, text)
    } catch (error: IOException) {
      Log.w(NAME, "Could not send a reply", error)
      if (runAttemptCount < 20) Result.retry() else failed(session, text)
    }
  }

  private fun failed(session: String, text: String): Result {
    Notifications.notSent(applicationContext, inputData.getString(ACCOUNT)!!, session, text)
    return Result.failure()
  }

  private fun post(account: Account, address: String, body: JSONObject): Int {
    val connection = URL(address).openConnection() as HttpURLConnection
    try {
      connection.requestMethod = "POST"
      connection.connectTimeout = 10_000
      connection.readTimeout = 60_000 // The chat may have to be opened first.
      connection.instanceFollowRedirects = false
      connection.doOutput = true
      connection.setRequestProperty("Authorization", "Bearer ${account.token}")
      connection.setRequestProperty("Content-Type", "application/json")
      connection.setRequestProperty("X-Client-Time-Zone", TimeZone.getDefault().id)
      connection.outputStream.use { it.write(body.toString().toByteArray()) }
      val code = connection.responseCode
      if (code >= 500) throw IOException("The server answered $code")
      return code
    } finally { connection.disconnect() }
  }
}

/** Waits for what Kami says to it. After that time the regular check finds the answer. */
class AnswerWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
  override fun doWork(): Result {
    val account = inputData.getString(ACCOUNT)!!
    val session = inputData.getString(SESSION)!!
    // Opening the app ends the waiting too.
    Notices.follow(applicationContext, account, 540, { isStopped || Accounts.find(applicationContext, account)?.waits?.contains(session) != true }) { session in it }
    return Result.success()
  }
}
