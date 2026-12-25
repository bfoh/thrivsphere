package org.thrivsphere.callnotice

import android.content.Intent
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CallNoticeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CallNotice")

    /** False when Android won't have it, and the call then only lasts while the app is open. */
    Function("start") {
      val context = appContext.reactContext ?: return@Function false
      // Not startForegroundService: that one crashes the app if the notice can't then be shown.
      runCatching { context.startService(Intent(context, CallNoticeService::class.java)) }.getOrNull() != null
    }

    Function("stop") { stop() }

    OnDestroy { stop() }
  }

  private fun stop() {
    val context = appContext.reactContext ?: return
    context.stopService(Intent(context, CallNoticeService::class.java))
  }
}
