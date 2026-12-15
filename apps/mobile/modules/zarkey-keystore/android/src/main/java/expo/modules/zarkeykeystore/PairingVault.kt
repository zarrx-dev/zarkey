package expo.modules.zarkeykeystore

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * Wraps the browser pairing secrets with one AES-256-GCM key in AndroidKeyStore that needs no
 * fingerprint, because a sign-in request must be opened before the fingerprint step. The key never
 * leaves the Keystore; the wrapped text is kept in the app's private files.
 */
internal object PairingVault {
  const val KEY_ALIAS = "zarkey_pairing"
  private const val ANDROID_KEYSTORE = "AndroidKeyStore"

  private val wrap = SecretWrap(::getOrCreateKey)

  fun wrapSecret(secret: String): String = wrap.wrap(secret)

  fun unwrapSecret(wrapped: String): String = wrap.unwrap(wrapped)

  @Synchronized
  private fun getOrCreateKey(): SecretKey {
    val store = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
    (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
    try {
      val spec = KeyGenParameterSpec.Builder(
        KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build()
      val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
      generator.init(spec)
      return generator.generateKey()
    } catch (e: GeneralSecurityException) {
      throw KeystoreFailure(ErrorCode.UNKNOWN, "Could not create the pairing key: ${e.javaClass.simpleName}", e)
    }
  }
}
