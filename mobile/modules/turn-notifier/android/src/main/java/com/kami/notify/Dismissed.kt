package com.kami.notify

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

private const val NAME = "kami-dismissed"

// Android calls this when the user swipes a notification away or clears all.
// A tap, and the app taking its own notifications back, do not come here.
class DismissReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val session = intent.getStringExtra(SESSION) ?: return
    val ids = intent.getStringArrayListExtra(IDS).orEmpty()
    // After a sign-out there is nobody to tell.
    val account = Accounts.find(context, intent.getStringExtra(ACCOUNT)) ?: return
    if (ids.isEmpty()) return
    val data = Data.Builder().putString(SESSION, session).putStringArray(IDS, ids.toTypedArray()).putString(ACCOUNT, account.id).build()
    val work = OneTimeWorkRequestBuilder<DismissWorker>().setInputData(data)
      .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
    WorkManager.getInstance(context).enqueue(work)
  }

  companion object {
    const val SESSION = "session"
    const val IDS = "ids"
    const val ACCOUNT = "account"

    fun intent(context: Context, account: String, session: String, ids: ArrayList<String>): PendingIntent {
      val intent = Intent(context, DismissReceiver::class.java).putExtra(SESSION, session).putStringArrayListExtra(IDS, ids).putExtra(ACCOUNT, account)
      return PendingIntent.getBroadcast(context, session.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
  }
}

// Tells the Host which messages were dismissed, also when the phone was offline.
class DismissWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
  override fun doWork(): Result {
    val account = Accounts.find(applicationContext, inputData.getString(DismissReceiver.ACCOUNT)) ?: return Result.success()
    val session = inputData.getString(DismissReceiver.SESSION) ?: return Result.success()
    return try {
      for (id in inputData.getStringArray(DismissReceiver.IDS).orEmpty()) {
        val connection = URL(account.server + "/v1/sessions/" + Uri.encode(session) + "/messages/" + Uri.encode(id) + "/outcome").openConnection() as HttpURLConnection
        try {
          connection.requestMethod = "PUT"
          connection.connectTimeout = 10_000
          connection.readTimeout = 10_000
          connection.instanceFollowRedirects = false
          connection.doOutput = true
          connection.setRequestProperty("Authorization", "Bearer ${account.token}")
          connection.setRequestProperty("Content-Type", "application/json")
          connection.outputStream.use { it.write("{\"outcome\":\"dismissed\"}".toByteArray()) }
          val code = connection.responseCode
          if (code >= 500) throw IOException("The server answered $code")
          if (code != 204) Log.w(NAME, "The server answered $code") // The chat is gone, or this phone was signed out.
        } finally { connection.disconnect() }
      }
      Result.success()
    } catch (error: IOException) {
      Log.w(NAME, "Could not report a dismissed message", error)
      if (runAttemptCount < 10) Result.retry() else Result.failure()
    }
  }
}
