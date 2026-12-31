package expo.modules.zarkeykeystore.autofill

import org.junit.Assert.assertEquals
import org.junit.Test

/** The wordings themselves are in the shared file; see [SharedFormsTest]. */
class CodeWordingTest {
  private val password = FieldKind.PASSWORD
  private val unclear: FieldKind? = null

  @Test
  fun aVeryLongTextIsReadOnlyAtItsStart() {
    val filler = "a ".repeat(100_000)
    assertEquals(unclear, CodeWording.asks("otp or " + filler + "to get otp"))
    assertEquals(unclear, CodeWording.asks("or " + filler + "password"))
    assertEquals(password, CodeWording.asks("Password or OTP " + filler))
    assertEquals(unclear, CodeWording.asks(filler + "password or otp"))
  }
}
