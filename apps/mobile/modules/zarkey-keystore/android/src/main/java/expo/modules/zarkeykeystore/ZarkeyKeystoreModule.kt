package expo.modules.zarkeykeystore

import android.os.Build
import android.view.WindowManager
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.security.GeneralSecurityException
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher

internal class PromptOptions : Record {
  @Field val title: String = ""
  @Field val subtitle: String = ""
}

internal class ClockStamp(
  @Field val wallClockMs: Double = 0.0,
  @Field val elapsedRealtimeMs: Double = 0.0,
  @Field val bootCount: Int = -1,
) : Record

class ZarkeyKeystoreModule : Module() {
  private val promptActive = AtomicBoolean(false)

  private val vault: KeystoreVault
    get() = KeystoreVault(appContext.reactContext ?: throw KeystoreFailure(ErrorCode.UNKNOWN, "No app context"))

  override fun definition() = ModuleDefinition {
    Name("ZarkeyKeystore")

    AsyncFunction("saveSecret") { alias: String, secret: String, prompt: PromptOptions, promise: Promise ->
      run(promise, prompt, { vault.encryptCipher(alias) }) { cipher ->
        vault.store(alias, cipher, secret)
      }
    }

    AsyncFunction("loadSecret") { alias: String, prompt: PromptOptions, promise: Promise ->
      run(promise, prompt, { vault.decryptCipher(alias) }) { cipher ->
        vault.read(alias, cipher)
      }
    }

    AsyncFunction("hasSecret") { alias: String -> vault.hasSecret(alias) }

    AsyncFunction("deleteSecret") { alias: String ->
      try {
        vault.delete(alias)
      } catch (e: KeystoreFailure) {
        throw e.toCoded()
      } catch (e: Exception) {
        throw CodedException(ErrorCode.UNKNOWN, e.message, e)
      }
    }

    // Wrap and unwrap with the pairing key (no authentication, so a request can be opened before
    // the fingerprint step). The wrapped text is kept by the caller.
    AsyncFunction("wrapSecret") { secret: String ->
      try {
        PairingVault.wrapSecret(secret)
      } catch (e: KeystoreFailure) {
        throw e.toCoded()
      }
    }

    AsyncFunction("unwrapSecret") { wrapped: String ->
      try {
        PairingVault.unwrapSecret(wrapped)
      } catch (e: KeystoreFailure) {
        throw e.toCoded()
      }
    }

    // True when a fingerprint was added since the passphrase was remembered. No prompt.
    AsyncFunction("biometricsChanged") { alias: String -> vault.biometricsChanged(alias) }

    // Clock readings now, for measuring how old a remembered passphrase is.
    Function("getClock") { vault.clockNow() }

    // Clock readings taken when the secret was stored; null when none were saved.
    Function("getRememberedAt") { alias: String -> vault.rememberedAt(alias) }

    // What the prompt would accept now: "fingerprint", "screen-lock" or "none". No prompt.
    Function("getUnlockMethod") { unlockMethod() }

    // File uri of an installed app's launcher icon as a PNG in the cache folder; null when the app
    // is not installed or not visible to this app. Local only, no network.
    AsyncFunction("getAppIcon") { packageName: String ->
      appContext.reactContext?.let { AppIcons.fileUri(it, packageName) }
    }

    // User-visible name of an installed app; null when not installed or not visible. Local only.
    AsyncFunction("getAppLabel") { packageName: String ->
      appContext.reactContext?.let { AppIcons.label(it, packageName) }
    }

    // Adds or removes FLAG_SECURE on the window: blocks screenshots and hides the recents preview.
    Function("setScreenSecure") { secure: Boolean ->
      val activity = appContext.currentActivity
      activity?.runOnUiThread {
        if (secure) {
          activity.window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        } else {
          activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
      }
    }
  }

  /**
   * Prepares a cipher off the main thread, shows the biometric prompt with it as the CryptoObject,
   * then runs [work] with the authenticated cipher and resolves the promise with its result.
   */
  private fun <T> run(
    promise: Promise,
    prompt: PromptOptions,
    prepare: () -> Cipher,
    work: (Cipher) -> T,
  ) {
    if (!promptActive.compareAndSet(false, true)) {
      promise.reject(CodedException(ErrorCode.UNKNOWN, "Another authentication is already in progress", null))
      return
    }
    fun finish(failure: KeystoreFailure) {
      promptActive.set(false)
      promise.reject(failure.toCoded())
    }
    try {
      val activity = appContext.currentActivity as? FragmentActivity
        ?: throw KeystoreFailure(ErrorCode.UNKNOWN, "The current activity is not a FragmentActivity")
      checkCanAuthenticate(activity)
      val cipher = prepare()
      activity.runOnUiThread {
        try {
          showPrompt(activity, prompt, cipher, onError = ::finish) { authed ->
            try {
              val result = work(authed)
              promptActive.set(false)
              promise.resolve(if (result is Unit) null else result)
            } catch (e: KeystoreFailure) {
              finish(e)
            } catch (e: GeneralSecurityException) {
              finish(KeystoreFailure(ErrorCode.UNKNOWN, "Crypto operation failed: ${e.javaClass.simpleName}", e))
            }
          }
        } catch (e: Exception) {
          finish(KeystoreFailure(ErrorCode.UNKNOWN, "Could not show the prompt: ${e.javaClass.simpleName}", e))
        }
      }
    } catch (e: KeystoreFailure) {
      finish(e)
    } catch (e: Exception) {
      finish(KeystoreFailure(ErrorCode.UNKNOWN, e.message ?: e.javaClass.simpleName, e))
    }
  }

  private fun authenticators(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Authenticators.BIOMETRIC_STRONG or Authenticators.DEVICE_CREDENTIAL
    } else {
      Authenticators.BIOMETRIC_STRONG
    }

  /**
   * Follows [authenticators]: a strong biometric, else the screen lock where it is accepted.
   * Any other answer about the biometric, temporary ones included, moves on to the screen lock.
   */
  private fun unlockMethod(): String = try {
    val manager = appContext.reactContext?.let { BiometricManager.from(it) }
    fun usable(authenticator: Int): Boolean =
      manager?.canAuthenticate(authenticator) == BiometricManager.BIOMETRIC_SUCCESS
    when {
      usable(Authenticators.BIOMETRIC_STRONG) -> "fingerprint"
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && usable(Authenticators.DEVICE_CREDENTIAL) -> "screen-lock"
      else -> "none"
    }
  } catch (e: Exception) {
    "none"
  }

  private fun checkCanAuthenticate(activity: FragmentActivity) {
    when (BiometricManager.from(activity).canAuthenticate(authenticators())) {
      BiometricManager.BIOMETRIC_SUCCESS -> Unit
      BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED,
      BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE ->
        throw KeystoreFailure(ErrorCode.NO_BIOMETRICS, "No fingerprint enrolled and no screen lock set")
      else -> throw KeystoreFailure(ErrorCode.UNKNOWN, "Authentication is not available right now")
    }
  }

  private fun showPrompt(
    activity: FragmentActivity,
    options: PromptOptions,
    cipher: Cipher,
    onError: (KeystoreFailure) -> Unit,
    onSuccess: (Cipher) -> Unit,
  ) {
    val callback = object : BiometricPrompt.AuthenticationCallback() {
      override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
        val authed = result.cryptoObject?.cipher
        if (authed == null) {
          onError(KeystoreFailure(ErrorCode.UNKNOWN, "No cipher returned by the prompt"))
        } else {
          onSuccess(authed)
        }
      }

      override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
        onError(mapPromptError(errorCode, errString.toString()))
      }
    }
    val info = BiometricPrompt.PromptInfo.Builder()
      .setTitle(options.title)
      .setSubtitle(options.subtitle.ifEmpty { null })
      .setAllowedAuthenticators(authenticators())
      .apply {
        // A negative button is only allowed when device credentials are not an option.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) setNegativeButtonText("Cancel")
      }
      .build()
    BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback)
      .authenticate(info, BiometricPrompt.CryptoObject(cipher))
  }

  private fun mapPromptError(code: Int, message: String): KeystoreFailure = when (code) {
    BiometricPrompt.ERROR_USER_CANCELED,
    BiometricPrompt.ERROR_NEGATIVE_BUTTON,
    BiometricPrompt.ERROR_CANCELED -> KeystoreFailure(ErrorCode.CANCELLED, message)

    BiometricPrompt.ERROR_NO_BIOMETRICS,
    BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL,
    BiometricPrompt.ERROR_HW_NOT_PRESENT -> KeystoreFailure(ErrorCode.NO_BIOMETRICS, message)

    BiometricPrompt.ERROR_LOCKOUT,
    BiometricPrompt.ERROR_LOCKOUT_PERMANENT,
    BiometricPrompt.ERROR_TIMEOUT -> KeystoreFailure(ErrorCode.AUTH_FAILED, message)

    else -> KeystoreFailure(ErrorCode.UNKNOWN, "$message (prompt error $code)")
  }

  private fun KeystoreFailure.toCoded(): CodedException = CodedException(code, message, cause)
}
