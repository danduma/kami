package com.kami.changed

import android.annotation.SuppressLint
import android.content.Context
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/** One file of the pages, below their folder. */
internal class PageFile(val path: String, val sha256: String, val size: Long)

/**
 * The pages that a Kami made for this app after its owner changed them. They lie beside the app's own, which
 * are part of its package and always there. The app opens its own again if the changed ones do not start,
 * and after each update of the app, because they may need something that the new app does not have.
 */
@SuppressLint("ApplySharedPref") // What is written has to be there when the app stops at once.
internal class ChangedPages private constructor(context: Context) {
  private val kept = context.getSharedPreferences("kami-changed-app", Context.MODE_PRIVATE)
  private val home = File(context.filesDir, "changed-app")
  private val installed = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
  private var opened: File? = null
  private var looked = false

  /** The version whose pages are shown now. Without one, they are the app's own. */
  var running: String? = null
    private set
  /** The version that did not start. If nobody asked for the pages since they were chosen, they never will: this app cannot
   *  open them, and choosing them again would start it over and over. */
  val failed: String? @Synchronized get() = if (looked) kept.getString("failed", null) else kept.getString("version", null)

  /** Which pages to start with. It counts the starts until [started], since a crash leaves no other trace. */
  @Synchronized fun open(): File? {
    if (looked) return opened
    looked = true; opened = null; running = null
    val version = kept.getString("version", null) ?: return null
    val file = File(File(home, version), BUNDLE)
    val starts = kept.getInt("starts", 0)
    when {
      kept.getLong("installed", 0) != installed || !file.isFile -> leave()
      starts >= TRIES -> { kept.edit().putString("failed", version).commit(); leave() }
      else -> { kept.edit().putInt("starts", starts + 1).commit(); opened = file; running = version }
    }
    return opened
  }

  /** The pages work so far. */
  @Synchronized fun started() { if (running != null) kept.edit().putInt("starts", 0).commit() }

  /** Opens these pages from the next start on. */
  @Synchronized fun use(version: String) {
    require(File(folder(version), BUNDLE).isFile) { "These pages are not here" }
    kept.edit().putString("version", version).putLong("installed", installed).putInt("starts", 0).remove("failed").commit()
    looked = false
    home.listFiles()?.filter { it.name != version && it.name != running }?.forEach { it.deleteRecursively() }
  }

  /** Opens the app's own pages from the next start on. */
  @Synchronized fun leave() { kept.edit().remove("version").remove("starts").commit(); if (running != null) looked = false }

  /** Gets the pages of a version. They count only when all of them are here and are what the server promised. */
  fun fetch(version: String, from: String, files: List<PageFile>) {
    val ready = folder(version)
    if (File(ready, BUNDLE).isFile) return
    require(files.any { it.path == BUNDLE }) { "These pages have no beginning" }
    require(files.sumOf { it.size } <= LARGEST) { "These pages are too large" }
    val part = File(home, "part").apply { deleteRecursively() }
    try {
      for (file in files) {
        require(PATH.matches(file.path)) { "This is not a file of the pages: ${file.path}" }
        val target = File(part, file.path).apply { parentFile?.mkdirs() }
        if (load(URL("$from/${file.path}"), target, file.size) != file.sha256) throw IOException("${file.path} did not arrive whole")
      }
      if (!part.renameTo(ready)) throw IOException("The changed pages could not be kept")
    } finally { part.deleteRecursively() }
  }

  private fun folder(version: String): File {
    require(VERSION.matches(version)) { "This is not a version" }
    return File(home, version)
  }

  private fun load(from: URL, target: File, size: Long): String {
    val connection = (from.openConnection() as HttpURLConnection).apply { connectTimeout = 15_000; readTimeout = 30_000; instanceFollowRedirects = false; useCaches = false }
    try {
      if (connection.responseCode != 200) throw IOException("The server answered ${connection.responseCode}")
      val digest = MessageDigest.getInstance("SHA-256")
      var left = size
      connection.inputStream.use { input -> target.outputStream().use { output ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
          val count = input.read(buffer)
          if (count < 0) break
          left -= count
          if (left < 0) throw IOException("${target.name} is larger than promised")
          digest.update(buffer, 0, count); output.write(buffer, 0, count)
        }
        output.fd.sync()
      } }
      return digest.digest().joinToString("") { "%02x".format(it) }
    } finally { connection.disconnect() }
  }

  companion object {
    private const val BUNDLE = "index.bundle"
    /** A start can also end because the owner closes the app right away, so one is not enough. */
    private const val TRIES = 2
    private const val LARGEST = 100L * 1024 * 1024
    private val VERSION = Regex("[0-9a-f]{64}")
    private val PATH = Regex("([a-z0-9_-]+/)?[A-Za-z0-9_][A-Za-z0-9_.-]*")
    @SuppressLint("StaticFieldLeak") @Volatile private var one: ChangedPages? = null
    fun of(context: Context) = one ?: synchronized(this) { one ?: ChangedPages(context.applicationContext).also { one = it } }
  }
}
