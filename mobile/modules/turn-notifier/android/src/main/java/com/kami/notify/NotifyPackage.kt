package com.kami.notify

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

// Remembers which notification was tapped. When Android restores a closed app,
// the tap arrives before JavaScript and its modules exist.
internal object Opened {
  private var key: String? = null
  private var account: String? = null

  @Synchronized fun remember(intent: Intent?) {
    if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
    intent.getStringExtra(Notifications.EXTRA)?.let { key = it; account = intent.getStringExtra(Notifications.ACCOUNT) }
  }
  @Synchronized fun account() = account.takeIf { key != null }
  @Synchronized fun take(current: String?) = if (account != null && account != current) null else key.also { key = null }
}

class NotifyPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context) = listOf(object : ReactActivityLifecycleListener {
    override fun onCreate(activity: Activity, savedInstanceState: Bundle?) { Opened.remember(activity.intent) }
    override fun onNewIntent(intent: Intent?): Boolean { Opened.remember(intent); return false }
  })
}
