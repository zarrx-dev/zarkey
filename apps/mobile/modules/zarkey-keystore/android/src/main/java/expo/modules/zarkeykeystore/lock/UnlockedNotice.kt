package expo.modules.zarkeykeystore.lock

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import expo.modules.zarkeykeystore.R

/**
 * The quiet notification shown while Zarkey is unlocked, and the alarm that locks it in the
 * background. Both live here, not in JavaScript, so they also work after the process died.
 */
internal object UnlockedNotice {
  const val ACTION_TAP = "expo.modules.zarkeykeystore.lock.TAP"
  const val ACTION_TIME = "expo.modules.zarkeykeystore.lock.TIME"

  private const val CHANNEL = "zarkey-unlocked"
  private const val TAG = "zarkey-unlocked"
  private const val ID = 1

  /** Set while JavaScript runs; gets "tap" or "time". */
  @Volatile
  var onLockRequest: ((String) -> Unit)? = null

  /** When this unlock was first shown, so that extending it does not move the time on it. */
  private var since = 0L

  /**
   * Posts the notification; nothing happens without the notification permission, which is never
   * asked for here. It removes itself after [timeoutMs] in case nothing else does.
   */
  @SuppressLint("MissingPermission")
  fun show(context: Context, timeoutMs: Long) {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return
    // Low importance: no sound and no pop-up. The user can switch the channel off in Android.
    manager.createNotificationChannel(
      NotificationChannelCompat.Builder(CHANNEL, NotificationManagerCompat.IMPORTANCE_LOW)
        .setName("Unlocked")
        .setShowBadge(false)
        .setVibrationEnabled(false)
        .setSound(null, null)
        .build(),
    )
    if (since == 0L) since = System.currentTimeMillis()
    val notification = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.zarkey_ic_key)
      .setContentTitle("Zarkey is unlocked")
      .setContentText("Tap to lock")
      // A broadcast, not an activity: tapping locks without opening the app.
      .setContentIntent(broadcast(context, ACTION_TAP))
      .setWhen(since)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setLocalOnly(true)
      .setCategory(NotificationCompat.CATEGORY_STATUS)
      .setVisibility(NotificationCompat.VISIBILITY_SECRET)
      .setTimeoutAfter(timeoutMs)
      .build()
    try {
      manager.notify(TAG, ID, notification)
    } catch (e: SecurityException) {
      // The permission was taken away meanwhile; locking works without the notification.
    }
  }

  /** Moves the self-removal further out, only while it is still shown: a swiped one stays gone. */
  fun extend(context: Context, timeoutMs: Long) {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (manager.activeNotifications.any { it.id == ID && it.tag == TAG }) show(context, timeoutMs)
  }

  fun clear(context: Context) {
    since = 0L
    NotificationManagerCompat.from(context).cancel(TAG, ID)
  }

  /** An inexact alarm, so no exact-alarm permission: Android may deliver it some minutes late. */
  fun scheduleLock(context: Context, delayMs: Long) {
    context.getSystemService(AlarmManager::class.java)?.setAndAllowWhileIdle(
      AlarmManager.ELAPSED_REALTIME_WAKEUP,
      SystemClock.elapsedRealtime() + delayMs,
      broadcast(context, ACTION_TIME),
    )
  }

  fun cancelLock(context: Context) {
    context.getSystemService(AlarmManager::class.java)?.cancel(broadcast(context, ACTION_TIME))
  }

  private fun broadcast(context: Context, action: String): PendingIntent =
    PendingIntent.getBroadcast(
      context,
      0,
      Intent(context, LockReceiver::class.java).setAction(action),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
}
