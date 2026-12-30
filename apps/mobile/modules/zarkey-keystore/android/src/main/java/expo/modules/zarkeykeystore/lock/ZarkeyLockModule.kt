package expo.modules.zarkeykeystore.lock

import android.content.Context
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** JavaScript's side of the unlocked notification, the lock alarm and the phone lock watch. */
class ZarkeyLockModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext
      ?: throw CodedException("ERR_NO_CONTEXT", "No app context", null)

  private val listener: (String) -> Unit = { reason ->
    sendEvent("onLockRequest", mapOf("reason" to reason))
  }

  override fun definition() = ModuleDefinition {
    Name("ZarkeyLock")

    Events("onLockRequest")

    OnCreate {
      UnlockedNotice.onLockRequest = listener
    }

    // The JavaScript runtime goes away and the passphrase with it: nothing stays behind.
    OnDestroy {
      if (UnlockedNotice.onLockRequest === listener) {
        UnlockedNotice.onLockRequest = null
        PhoneLockWatch.stop()
        appContext.reactContext?.applicationContext?.let {
          UnlockedNotice.clear(it)
          UnlockedNotice.cancelLock(it)
        }
      }
    }

    Function("showUnlockedNotice") { timeoutMs: Double ->
      UnlockedNotice.show(context, timeoutMs.toLong())
      Unit
    }

    Function("extendUnlockedNotice") { timeoutMs: Double ->
      UnlockedNotice.extend(context, timeoutMs.toLong())
      Unit
    }

    Function("clearUnlockedNotice") {
      UnlockedNotice.clear(context)
      Unit
    }

    Function("scheduleLock") { delayMs: Double ->
      UnlockedNotice.scheduleLock(context, delayMs.toLong())
      Unit
    }

    Function("cancelLock") {
      UnlockedNotice.cancelLock(context)
      Unit
    }

    Function("watchPhoneLock") {
      PhoneLockWatch.start(context)
      Unit
    }

    Function("unwatchPhoneLock") {
      PhoneLockWatch.stop()
      Unit
    }
  }
}
