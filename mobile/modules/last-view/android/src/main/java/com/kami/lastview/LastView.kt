package com.kami.lastview

import android.app.Activity
import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.widget.ImageView
import java.io.File

/**
 * What the app showed when it was left. Android often ends an app that is out of sight, and a new start takes a
 * moment before the first page is drawn. Until then this picture stands there, so that the app opens as it was.
 */
internal object LastView {
  /** A page that never comes must not stay hidden behind the picture. */
  private const val LONGEST = 6000L
  private var cover: ImageView? = null
  /** Whether what is on the screen belongs to somebody who is signed in. Without that no picture is taken. */
  @Volatile private var keeps = false
  private val main = Handler(Looper.getMainLooper())
  private val worker by lazy { Handler(HandlerThread("kami-last-view").apply { start() }.looper) }
  private val timeout = Runnable { lift() }

  // Neither a backup nor a cleaning of the cache touches this folder.
  private fun file(context: Context) = File(context.noBackupFilesDir, "last-view.webp")
  private fun kept(context: Context) = context.getSharedPreferences("kami-last-view", Context.MODE_PRIVATE)
  private fun night(context: Context) = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
  /** What has to be the same for the picture to fit. */
  private fun shape(window: Window, context: Context) = "${window.decorView.width}x${window.decorView.height}/${night(context)}"

  /** Puts the picture over the window before anything else is drawn. */
  fun begin(activity: Activity) {
    val window = activity.window ?: return
    val saved = kept(activity)
    if (saved.contains("ground")) window.setBackgroundDrawable(ColorDrawable(saved.getInt("ground", Color.WHITE)))
    // A tapped notification or link leads elsewhere.
    val opened = activity.intent
    if (opened != null && (opened.action != Intent.ACTION_MAIN || opened.extras?.keySet()?.any { it.startsWith("com.kami.") } == true) && opened.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) return
    val screen = screen(activity)
    if (saved.getString("shape", null) != "${screen.first}x${screen.second}/${night(activity)}") return
    val picture = try { BitmapFactory.decodeFile(file(activity).path) } catch (_: OutOfMemoryError) { null } ?: return
    drop()
    // It takes no touch: that is for the page below, as soon as it is there.
    val view = ImageView(activity).apply {
      setImageBitmap(picture); scaleType = ImageView.ScaleType.FIT_XY; importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    (window.decorView as ViewGroup).addView(view, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    cover = view
    main.postDelayed(timeout, LONGEST)
  }

  private fun screen(activity: Activity): Pair<Int, Int> {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) activity.windowManager.currentWindowMetrics.bounds.let { return it.width() to it.height() }
    val size = android.graphics.Point()
    @Suppress("DEPRECATION") activity.windowManager.defaultDisplay.getRealSize(size)
    return size.x to size.y
  }

  /** The page stands. */
  fun lift() {
    main.removeCallbacks(timeout)
    val view = cover ?: return
    cover = null
    view.animate().alpha(0f).setDuration(140).withEndAction { (view.parent as? ViewGroup)?.removeView(view) }.start()
  }
  private fun drop() { main.removeCallbacks(timeout); cover?.let { (it.parent as? ViewGroup)?.removeView(it) }; cover = null }

  /** Takes the picture when the app is left. The system does it beside the app, which does not wait. */
  fun take(activity: Activity) {
    val window = activity.window ?: return
    val root = window.peekDecorView() ?: return
    // While the picture from before is still there, it is the newest one.
    if (!keeps || cover != null || root.width == 0 || root.height == 0) return
    val context = activity.applicationContext
    val shape = shape(window, activity)
    try {
      val picture = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
      PixelCopy.request(window, picture, { result -> if (result == PixelCopy.SUCCESS) save(context, picture, shape) }, worker)
    } catch (_: IllegalArgumentException) { /* The window is gone already. */ } catch (_: OutOfMemoryError) { /* The picture from before stays. */ }
  }
  private fun save(context: Context, picture: Bitmap, shape: String) {
    val target = file(context)
    val part = File(target.path + ".new")
    try {
      @Suppress("DEPRECATION")
      val format = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP
      part.outputStream().use { picture.compress(format, 88, it) }
      // Signed out meanwhile.
      if (!keeps) { part.delete(); return }
      if (part.renameTo(target)) kept(context).edit().putString("shape", shape).apply()
    } catch (_: java.io.IOException) { part.delete() } finally { picture.recycle() }
  }

  /** From now on pictures are kept, or none is and the last one goes. */
  fun keep(context: Context, on: Boolean) {
    keeps = on
    if (!on) { file(context).delete(); kept(context).edit().remove("shape").apply() }
  }

  /** What stands behind the pages, and which theme was chosen for Kami. The system then uses it when it opens the app. */
  fun ground(context: Context, color: Int, theme: String) {
    kept(context).edit().putInt("ground", color).apply()
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val mode = when (theme) { "dark" -> UiModeManager.MODE_NIGHT_YES; "light" -> UiModeManager.MODE_NIGHT_NO; else -> UiModeManager.MODE_NIGHT_AUTO }
    context.getSystemService(UiModeManager::class.java)?.setApplicationNightMode(mode)
  }
}
