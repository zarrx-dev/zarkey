package expo.modules.zarkeykeystore

import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class SecretWrapTest {
  private fun newKey(): SecretKey =
    KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

  private val key = newKey()
  private val wrap = SecretWrap { key }

  @Test
  fun roundTripsASecret() {
    val secret = "d3adb33f-token_with-symbols/é"
    assertEquals(secret, wrap.unwrap(wrap.wrap(secret)))
  }

  @Test
  fun usesAFreshIvEachTime() {
    assertNotEquals(wrap.wrap("same"), wrap.wrap("same"))
  }

  @Test
  fun doesNotContainThePlainText() {
    assertEquals(false, wrap.wrap("hunter2hunter2").contains("hunter2"))
  }

  @Test
  fun refusesATamperedText() {
    val wrapped = wrap.wrap("secret")
    val (iv, body) = wrapped.split(":")
    val bytes = java.util.Base64.getDecoder().decode(body)
    bytes[0] = (bytes[0].toInt() xor 1).toByte()
    val tampered = iv + ":" + java.util.Base64.getEncoder().encodeToString(bytes)
    assertThrows(KeystoreFailure::class.java) { wrap.unwrap(tampered) }
  }

  @Test
  fun refusesTheWrongKey() {
    val wrapped = wrap.wrap("secret")
    val other = SecretWrap { newKey() }
    assertThrows(KeystoreFailure::class.java) { other.unwrap(wrapped) }
  }

  @Test
  fun storesAProviderGeneratedIvInTheSameFormat() {
    val parts = wrap.wrap("secret").split(":")
    assertEquals(2, parts.size)
    assertEquals(12, java.util.Base64.getDecoder().decode(parts[0]).size)
  }

  @Test
  fun reportsAWrapFailureAsKeystoreFailure() {
    val bad = SecretWrap { javax.crypto.spec.SecretKeySpec(ByteArray(7), "Blowfish") }
    assertThrows(KeystoreFailure::class.java) { bad.wrap("secret") }
  }

  @Test
  fun refusesMalformedText() {
    assertThrows(KeystoreFailure::class.java) { wrap.unwrap("nonsense") }
    assertThrows(KeystoreFailure::class.java) { wrap.unwrap("!!!:???") }
  }
}
