package com.kami.changed

import com.facebook.react.ReactApplication
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

internal class FileRecord : Record {
  @Field val path: String = ""
  @Field val sha256: String = ""
  @Field val size: Long = 0
}

class ChangedAppModule : Module() {
  private val context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val pages get() = ChangedPages.of(context)

  override fun definition() = ModuleDefinition {
    Name("KamiChangedApp")
    Function("state") { mapOf("running" to pages.running, "failed" to pages.failed) }
    Function("started") { pages.started() }
    AsyncFunction("fetch") { version: String, from: String, files: List<FileRecord> -> pages.fetch(version, from, files.map { PageFile(it.path, it.sha256, it.size) }) }
    // Both start the pages again, so nothing of the old ones runs on.
    AsyncFunction("use") { version: String -> pages.use(version); restart() }.runOnQueue(Queues.MAIN)
    AsyncFunction("leave") { pages.leave(); restart() }.runOnQueue(Queues.MAIN)
  }

  private fun restart() { (context.applicationContext as ReactApplication).reactHost?.reload("Kami's pages changed") }
}
