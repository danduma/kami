package com.kami.notify

import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

// Announces messages that came while the app was closed.
// Android runs it about every 15 minutes, less often when the phone is idle.
class NoticeWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
  override fun doWork(): Result {
    for (account in Accounts.all(applicationContext)) {
      try { Notices.look(applicationContext, account.id) }
      catch (error: Exception) { Log.w(NAME, "Could not check for messages", error) } // The next run tries again from the same place.
    }
    return Result.success()
  }

  companion object {
    private const val NAME = "kami-notices"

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
