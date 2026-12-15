package expo.modules.zarkeykeystore

import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * AES-256-GCM wrap of a short secret under a key from [keyProvider]. The result is
 * `base64(iv):base64(ciphertext)`, so the caller can keep it in any file. Used with a Keystore key
 * that needs no authentication (see [PairingVault]); tests pass an in-memory key.
 */
internal class SecretWrap(private val keyProvider: () -> SecretKey) {
  fun wrap(secret: String): String {
    val plain = secret.toByteArray(Charsets.UTF_8)
    try {
      // Keystore keys require a provider-generated IV: init without params, then read it back.
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.ENCRYPT_MODE, keyProvider())
      val iv = cipher.iv
      val encrypted = cipher.doFinal(plain)
      val b64 = Base64.getEncoder()
      return b64.encodeToString(iv) + ":" + b64.encodeToString(encrypted)
    } catch (e: java.security.GeneralSecurityException) {
      throw KeystoreFailure(ErrorCode.UNKNOWN, "Secret could not be wrapped: ${e.javaClass.simpleName}", e)
    } finally {
      plain.fill(0)
    }
  }

  /** Fails with [KeystoreFailure] (`unknown`) when the text is malformed or was changed. */
  fun unwrap(wrapped: String): String {
    val parts = wrapped.split(":")
    if (parts.size != 2) throw KeystoreFailure(ErrorCode.UNKNOWN, "Stored secret is corrupt")
    val plain = try {
      val b64 = Base64.getDecoder()
      val iv = b64.decode(parts[0])
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, keyProvider(), GCMParameterSpec(GCM_TAG_BITS, iv))
      cipher.doFinal(b64.decode(parts[1]))
    } catch (e: IllegalArgumentException) {
      throw KeystoreFailure(ErrorCode.UNKNOWN, "Stored secret is corrupt", e)
    } catch (e: java.security.GeneralSecurityException) {
      throw KeystoreFailure(ErrorCode.UNKNOWN, "Stored secret could not be opened: ${e.javaClass.simpleName}", e)
    }
    try {
      return String(plain, Charsets.UTF_8)
    } finally {
      plain.fill(0)
    }
  }

  private companion object {
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val GCM_TAG_BITS = 128
  }
}
