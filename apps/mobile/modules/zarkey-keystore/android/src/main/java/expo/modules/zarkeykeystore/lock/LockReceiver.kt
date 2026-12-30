package expo.modules.zarkeykeystore.lock

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** A tap on the unlocked notification, or the lock alarm. Not exported. */
class LockReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val reason = when (intent.action) {
      UnlockedNotice.ACTION_TAP -> "tap"
      UnlockedNotice.ACTION_TIME -> "time"
      else -> return
    }
    // Cleared here too: without a running app there is nothing unlocked and nobody else to do it.
    UnlockedNotice.clear(context)
    UnlockedNotice.cancelLock(context)
    UnlockedNotice.onLockRequest?.invoke(reason)
  }
}
