package com.kami.lastview

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class LastViewModule : Module() {
  private val context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("KamiLastView")
    AsyncFunction("lift") { LastView.lift() }.runOnQueue(Queues.MAIN)
    Function("keep") { on: Boolean -> LastView.keep(context, on) }
    AsyncFunction("ground") { color: Int, theme: String -> LastView.ground(context, color, theme) }.runOnQueue(Queues.MAIN)
  }
}
