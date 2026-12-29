package com.kami.changed

import android.content.Context
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactNativeHostHandler

/** React Native asks here for the pages each time it starts them. */
class ChangedAppPackage : Package {
  override fun createReactNativeHostHandlers(context: Context): List<ReactNativeHostHandler> = listOf(object : ReactNativeHostHandler {
    override fun getJSBundleFile(useDeveloperSupport: Boolean): String? =
      // During development they come from the computer, and the app has none in it.
      if (useDeveloperSupport && context.assets.list("")?.contains("index.android.bundle") != true) null else ChangedPages.of(context).open()?.path
  })
}
