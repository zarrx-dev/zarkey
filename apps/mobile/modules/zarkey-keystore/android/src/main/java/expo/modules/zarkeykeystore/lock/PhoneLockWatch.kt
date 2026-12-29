package expo.modules.zarkeykeystore.lock

import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat

/**
 * Notices that the phone locked, only while something in Zarkey is unlocked. Ordinary apps get no
 * event for the lock itself, so this reads it from the screen and unlock broadcasts.
 */
internal object PhoneLockWatch {
  /**
   * The phone may lock some seconds after the screen goes dark: a few looks with growing gaps.
   * Handler delays stand still while the phone sleeps, so they never wake it; a later screen or
   * unlock broadcast catches what they miss.
   */
  private val LOOK_GAPS_MS = longArrayOf(1_000, 5_000, 15_000, 30_000)

  private val handler = Handler(Looper.getMainLooper())
  private var context: Context? = null
  private var looks = 0
  private var screenWentOff = false
  private var lockScreenLeft = false

  private val look = Runnable { lookAgain() }

  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(received: Context, intent: Intent) = handle(intent.action)
  }

  /** Does nothing when already watching. */
  @Synchronized
  fun start(appContext: Context) {
    if (context != null) return
    val filter = IntentFilter().apply {
      addAction(Intent.ACTION_SCREEN_OFF)
      addAction(Intent.ACTION_SCREEN_ON)
      addAction(Intent.ACTION_USER_PRESENT)
    }
    // Exported on purpose: the system UI sends USER_PRESENT under its own user id, which a not
    // exported receiver does not hear. All three can only be sent by the system.
    ContextCompat.registerReceiver(appContext, receiver, filter, ContextCompat.RECEIVER_EXPORTED)
    context = appContext
  }

  @Synchronized
  fun stop() {
    context?.unregisterReceiver(receiver)
    context = null
    reset()
  }

  @Synchronized
  private fun handle(action: String?) {
    val keyguard = keyguard() ?: return
    handler.removeCallbacks(look)
    when (action) {
      Intent.ACTION_SCREEN_OFF -> {
        screenWentOff = true
        lockScreenLeft = false
        looks = 0
        lookAgain()
      }
      // A cached app gets only the latest of screen off and on, so "on" also tells of an "off",
      // and it can arrive after the unlock that followed it.
      Intent.ACTION_SCREEN_ON -> {
        screenWentOff = true
        if (lockScreenLeft || keyguard.isDeviceLocked) report()
      }
      // A secure lock screen was shown and dismissed. Without the screen having been off this
      // waits for the late "on" above.
      Intent.ACTION_USER_PRESENT -> {
        if (!keyguard.isDeviceSecure) return
        if (screenWentOff) report() else lockScreenLeft = true
      }
    }
  }

  @Synchronized
  private fun lookAgain() {
    val keyguard = keyguard() ?: return
    if (keyguard.isDeviceLocked) {
      report()
    } else if (looks < LOOK_GAPS_MS.size) {
      handler.postDelayed(look, LOOK_GAPS_MS[looks++])
    }
  }

  /** JavaScript decides what to do, and stops the watch once nothing is unlocked. */
  private fun report() {
    reset()
    UnlockedNotice.onLockRequest?.invoke("phone")
  }

  private fun reset() {
    handler.removeCallbacks(look)
    screenWentOff = false
    lockScreenLeft = false
  }

  private fun keyguard(): KeyguardManager? = context?.getSystemService(KeyguardManager::class.java)
}
