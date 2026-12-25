package org.thrivsphere.callnotice

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/**
 * Keeps a call going while the app isn't on screen, and says so for as long as it does.
 *
 * Android silences the microphone of an app that is out of sight unless it shows
 * a notice, and React Native stops its clocks, which the call needs to stay
 * connected, unless one of its tasks is running. This is both.
 *
 * It never asks for the camera: out of sight, nobody should be seen.
 */
class CallNoticeService : HeadlessJsTaskService() {
  private var begun = false

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    try {
      val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
      ServiceCompat.startForeground(this, NOTICE, notice(), type)
      if (!begun) startTask(HeadlessJsTaskConfig(TASK, Arguments.createMap(), 0, true))
      begun = true
    } catch (e: Exception) {
      // The app was put away in the same moment, or may not use the microphone.
      Log.w(TASK, "Not shown: ${e.javaClass.simpleName}")
      stopSelf()
    }
    // Never brought back by Android on its own: there would be no call behind it.
    return START_NOT_STICKY
  }

  /** The app decides when it is over, by stopping this service. */
  override fun onHeadlessJsTaskFinish(taskId: Int) = Unit

  private fun notice() =
    NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.call_notice_mic)
      .setContentTitle("Your session is in progress")
      .setContentText("Tap to go back to it.")
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setOngoing(true)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setContentIntent(
        PendingIntent.getActivity(this, 0, packageManager.getLaunchIntentForPackage(packageName), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      )
      .build()
      .also {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          // Low: it is seen, and makes no sound over the session.
          getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "Session in progress", NotificationManager.IMPORTANCE_LOW))
        }
      }

  private companion object {
    const val TASK = "CallNotice"
    const val CHANNEL = "call"
    const val NOTICE = 7301
  }
}
