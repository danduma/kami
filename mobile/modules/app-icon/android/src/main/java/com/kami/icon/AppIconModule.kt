package com.kami.icon

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED
import android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED
import android.content.pm.PackageManager.DONT_KILL_APP
import android.os.Build
import android.util.Log
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Android has no call to set an icon. Each look is a launcher entry with its own icon, and one of them is on. */
internal object LauncherEntry {
  private const val LOOKS = "com.kami.look."
  // The entry of the default look. It has the name that home screens know from before there were others.
  private const val STANDARD = "com.kami.mobile.MainActivity"

  private fun shown(context: Context): List<ComponentName> {
    val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(context.packageName)
    return context.packageManager.queryIntentActivities(launcher, 0).map { ComponentName(it.activityInfo.packageName, it.activityInfo.name) }
      .filter { it.className == STANDARD || it.className.startsWith(LOOKS) }
  }
  private fun exists(context: Context, entry: ComponentName) = try {
    context.packageManager.getActivityInfo(entry, PackageManager.MATCH_DISABLED_COMPONENTS); true
  } catch (_: PackageManager.NameNotFoundException) { false }

  fun show(context: Context, look: String) {
    if (Build.VERSION.SDK_INT < 26) return // These icons need a newer Android; the standard one stays.
    val wanted = ComponentName(context.packageName, LOOKS + look)
    val entry = if (exists(context, wanted)) wanted else ComponentName(context.packageName, STANDARD)
    val before = shown(context)
    if (before == listOf(entry)) return
    val manager = context.packageManager
    // The new entry comes first, so the app is never without one.
    val changes = listOf(entry to COMPONENT_ENABLED_STATE_ENABLED) + before.filter { it != entry }.map { it to COMPONENT_ENABLED_STATE_DISABLED }
    if (Build.VERSION.SDK_INT >= 33) {
      manager.setComponentEnabledSettings(changes.map { (name, state) -> PackageManager.ComponentEnabledSetting(name, state, DONT_KILL_APP) })
    } else changes.forEach { (name, state) -> manager.setComponentEnabledSetting(name, state, DONT_KILL_APP) }
  }
  /** An update may lack the look that was on. Without this the app could not be opened any more. */
  fun repair(context: Context) { if (shown(context).isEmpty()) show(context, "") }
}

class UpdateReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) LauncherEntry.repair(context)
  }
}

class AppIconModule : Module() {
  @Volatile private var look: String? = null

  override fun definition() = ModuleDefinition {
    Name("KamiAppIcon")
    Function("show") { next: String -> look = next }
    // Home screens redraw on a change. Waiting until the app is left makes one change of many tries.
    OnActivityEntersBackground {
      val context = appContext.reactContext
      val next = look
      if (context != null && next != null) try { LauncherEntry.show(context, next) } catch (error: RuntimeException) { Log.w("KamiAppIcon", "The icon stays as it was", error) }
    }
  }
}
