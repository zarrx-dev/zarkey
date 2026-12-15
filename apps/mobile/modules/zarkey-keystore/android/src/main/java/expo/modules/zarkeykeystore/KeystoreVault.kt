package expo.modules.zarkeykeystore

import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import android.util.Log
import androidx.biometric.BiometricManager
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec

/**
 * AES-256-GCM key in AndroidKeyStore that needs the user's authentication for every use,
 * plus the private storage holding IV and ciphertext. The key never leaves the Keystore.
 */
internal class KeystoreVault(context: Context) {
  private val appContext = context.applicationContext
  private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  fun hasSecret(alias: String): Boolean = prefs.contains(idFor(alias))

  /** Wall clock, elapsed realtime and boot count right now. */
  fun clockNow(): ClockStamp = ClockStamp(
    System.currentTimeMillis().toDouble(),
    SystemClock.elapsedRealtime().toDouble(),
    bootCount(),
  )

  /** The clock readings taken when the secret was stored, or null when none were saved. */
  fun rememberedAt(alias: String): ClockStamp? {
    val parts = prefs.getString(idFor(alias) + META_SUFFIX, null)?.split(":") ?: return null
    if (parts.size != 3) return null
    val wall = parts[0].toDoubleOrNull() ?: return null
    val elapsed = parts[1].toDoubleOrNull() ?: return null
    val boot = parts[2].toIntOrNull() ?: return null
    return ClockStamp(wall, elapsed, boot)
  }

  private fun bootCount(): Int =
    Settings.Global.getInt(appContext.contentResolver, Settings.Global.BOOT_COUNT, -1)

  fun delete(alias: String) {
    val id = idFor(alias)
    prefs.edit().remove(id).remove(id + META_SUFFIX).commit()
    val store = keyStore()
    if (store.containsAlias(id)) store.deleteEntry(id)
    deleteCheckKeyFor(alias)
  }

  private fun checkIdFor(alias: String): String = idFor(alias) + CHECK_SUFFIX

  private fun deleteCheckKeyFor(alias: String) {
    try {
      val store = keyStore()
      val checkId = checkIdFor(alias)
      if (store.containsAlias(checkId)) store.deleteEntry(checkId)
    } catch (e: Exception) {
      Log.w(TAG, "could not remove the check key: ${e.javaClass.simpleName}")
    }
  }

  /**
   * True when a fingerprint was added (or all removed) since the check key was made. Needs no prompt.
   * Anything unexpected, or no check key, counts as not changed.
   */
  fun biometricsChanged(alias: String): Boolean {
    return try {
      val key = keyStore().getKey(checkIdFor(alias), null) as? SecretKey ?: return false
      Cipher.getInstance(TRANSFORMATION).init(Cipher.ENCRYPT_MODE, key)
      false
    } catch (e: KeyPermanentlyInvalidatedException) {
      true
    } catch (e: Exception) {
      false
    }
  }

  /**
   * Makes the hidden biometric-only key that goes invalid when a fingerprint is added. The main key
   * also accepts the screen lock, so Android does not invalidate it. Skipped silently on any failure.
   */
  private fun createCheckKey(alias: String) {
    deleteCheckKeyFor(alias)
    try {
      val strong = BiometricManager.from(appContext)
        .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)
      if (strong != BiometricManager.BIOMETRIC_SUCCESS) return
      val builder = KeyGenParameterSpec.Builder(checkIdFor(alias), KeyProperties.PURPOSE_ENCRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setUserAuthenticationRequired(true)
        .setInvalidatedByBiometricEnrollment(true)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        builder.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
      } else {
        @Suppress("DEPRECATION")
        builder.setUserAuthenticationValidityDurationSeconds(-1)
      }
      val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
      generator.init(builder.build())
      generator.generateKey()
    } catch (e: Exception) {
      Log.i(TAG, "check key not created: ${e.javaClass.simpleName}")
    }
  }

  /** A cipher ready for the biometric prompt, creating the key first if it is missing. */
  fun encryptCipher(alias: String): Cipher {
    val id = idFor(alias)
    return try {
      initEncrypt(getOrCreateKey(id))
    } catch (e: KeyPermanentlyInvalidatedException) {
      // A stale key from before a biometric change; saving a new secret replaces it.
      keyStore().deleteEntry(id)
      initEncrypt(getOrCreateKey(id))
    }
  }

  /** A cipher ready for the biometric prompt. Cleans up and fails with `invalidated` if the key is gone. */
  fun decryptCipher(alias: String): Cipher {
    val id = idFor(alias)
    val stored = prefs.getString(id, null) ?: throw KeystoreFailure(ErrorCode.NOT_FOUND, "No secret stored")
    val iv = decode(stored).first
    val key = try {
      keyStore().getKey(id, null) as? SecretKey
    } catch (e: GeneralSecurityException) {
      invalidate(alias, e)
    }
    if (key == null) invalidate(alias, null)
    return try {
      Cipher.getInstance(TRANSFORMATION).apply {
        init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
      }
    } catch (e: KeyPermanentlyInvalidatedException) {
      invalidate(alias, e)
    }
  }

  /** Encrypts with an already authenticated cipher and stores IV plus ciphertext. */
  fun store(alias: String, cipher: Cipher, secret: String) {
    val plain = secret.toByteArray(Charsets.UTF_8)
    try {
      val encrypted = cipher.doFinal(plain)
      val value = encode(cipher.iv, encrypted)
      val now = clockNow()
      val meta = "${now.wallClockMs.toLong()}:${now.elapsedRealtimeMs.toLong()}:${now.bootCount}"
      val saved = prefs.edit()
        .putString(idFor(alias), value)
        .putString(idFor(alias) + META_SUFFIX, meta)
        .commit()
      if (!saved) {
        throw KeystoreFailure(ErrorCode.UNKNOWN, "Could not write the encrypted secret")
      }
      createCheckKey(alias)
    } finally {
      plain.fill(0)
    }
  }

  /** Decrypts with an already authenticated cipher. */
  fun read(alias: String, cipher: Cipher): String {
    val stored = prefs.getString(idFor(alias), null)
      ?: throw KeystoreFailure(ErrorCode.NOT_FOUND, "No secret stored")
    val plain = cipher.doFinal(decode(stored).second)
    try {
      return String(plain, Charsets.UTF_8)
    } finally {
      plain.fill(0)
    }
  }

  /** Removes the ciphertext and key so the app asks for the passphrase again, then fails. */
  private fun invalidate(alias: String, cause: Throwable?): Nothing {
    try {
      delete(alias)
    } catch (e: Exception) {
      Log.w(TAG, "cleanup after invalidation failed: ${e.javaClass.simpleName}")
    }
    throw KeystoreFailure(
      ErrorCode.INVALIDATED,
      "The Keystore key was invalidated (new fingerprint or screen lock removed)",
      cause,
    )
  }

  private fun initEncrypt(key: SecretKey): Cipher =
    Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.ENCRYPT_MODE, key) }

  private fun getOrCreateKey(id: String): SecretKey {
    val store = keyStore()
    (store.getKey(id, null) as? SecretKey)?.let { return it }
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        try {
          generateKey(id, strongBox = true)
        } catch (e: StrongBoxUnavailableException) {
          Log.i(TAG, "StrongBox unavailable, using the default Keystore")
          generateKey(id, strongBox = false)
        }
      } else {
        generateKey(id, strongBox = false)
      }
    } catch (e: GeneralSecurityException) {
      // Key creation with required authentication fails when no screen lock is set.
      throw KeystoreFailure(ErrorCode.NO_BIOMETRICS, "Could not create the Keystore key: ${e.javaClass.simpleName}", e)
    }.also { logSecurityLevel(it) }
  }

  private fun generateKey(id: String, strongBox: Boolean): SecretKey {
    val builder = KeyGenParameterSpec.Builder(
      id,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .setUserAuthenticationRequired(true)
      .setInvalidatedByBiometricEnrollment(true)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      // Timeout 0 means every use needs its own authentication through a CryptoObject.
      builder.setUserAuthenticationParameters(
        0,
        KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL,
      )
    } else {
      @Suppress("DEPRECATION")
      builder.setUserAuthenticationValidityDurationSeconds(-1)
    }
    if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      builder.setIsStrongBoxBacked(true)
    }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
    generator.init(builder.build())
    return generator.generateKey()
  }

  /** Logs where the key lives (hardware level only; nothing secret). */
  private fun logSecurityLevel(key: SecretKey) {
    try {
      val info = SecretKeyFactory.getInstance(key.algorithm, ANDROID_KEYSTORE)
        .getKeySpec(key, KeyInfo::class.java) as KeyInfo
      val level = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        when (info.securityLevel) {
          KeyProperties.SECURITY_LEVEL_STRONGBOX -> "strongbox"
          KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT -> "tee"
          KeyProperties.SECURITY_LEVEL_SOFTWARE -> "software"
          else -> "other"
        }
      } else {
        @Suppress("DEPRECATION")
        if (info.isInsideSecureHardware) "secure-hardware" else "software"
      }
      Log.i(TAG, "key created, security level: $level")
    } catch (e: Exception) {
      Log.i(TAG, "key created, security level unknown: ${e.javaClass.simpleName}")
    }
  }

  private fun keyStore(): KeyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

  private fun idFor(alias: String): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(alias.toByteArray(Charsets.UTF_8))
    return KEY_PREFIX + digest.joinToString("") { "%02x".format(it) }.take(32)
  }

  private fun encode(iv: ByteArray, ciphertext: ByteArray): String =
    Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(ciphertext, Base64.NO_WRAP)

  private fun decode(value: String): Pair<ByteArray, ByteArray> {
    val parts = value.split(":")
    if (parts.size != 2) throw KeystoreFailure(ErrorCode.UNKNOWN, "Stored secret is corrupt")
    return Base64.decode(parts[0], Base64.NO_WRAP) to Base64.decode(parts[1], Base64.NO_WRAP)
  }

  private companion object {
    const val TAG = "ZarkeyKeystore"
    const val ANDROID_KEYSTORE = "AndroidKeyStore"
    const val PREFS_NAME = "zarkey_keystore_secrets"
    const val KEY_PREFIX = "zarkey_secret_"
    const val META_SUFFIX = "_meta"
    const val CHECK_SUFFIX = ".enroll-check"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val GCM_TAG_BITS = 128
  }
}
