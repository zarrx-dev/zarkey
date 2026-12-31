package expo.modules.zarkeykeystore.autofill

import org.junit.Assert.assertEquals
import org.junit.Test

class CodeWordingTest {
  private val password = FieldKind.PASSWORD
  private val username = FieldKind.USERNAME
  private val unclear: FieldKind? = null

  private val wordings = listOf(
    "Password or OTP" to password,
    "Password / OTP" to password,
    "Password/OTP" to password,
    "OTP or password" to password,
    "Enter your password or the OTP" to password,
    "Enter OTP or your login password" to password,
    "Password, or one-time code" to password,
    "Passphrase or verification code" to password,
    "One-time password or password" to password,
    "Enter mobile number to get OTP" to username,
    "Enter your registered mobile number to receive an OTP" to username,
    "Enter 10 digit mobile number to get OTP" to username,
    "Email or mobile, we send a one-time code" to username,
    "Email, we'll send you a one-time code" to username,
    "Phone number (we will text you a code)" to username,
    "Phone/email to receive OTP" to username,
    "Enter e-mail to get a one-time password" to username,
    "Mobile number to login with OTP" to username,
    "Phone number for your verification code" to username,
    "Mobile number, an OTP will be sent" to username,
    "Enter the code sent to your email" to unclear,
    "Enter the OTP sent to your phone" to unclear,
    "6-digit code we sent to your mobile number" to unclear,
    "Enter the code we will send to your phone" to unclear,
    "Enter the 6-digit code" to unclear,
    "Email verification code" to unclear,
    "Email code to log in" to unclear,
    "Mobile OTP" to unclear,
    "Mobile OTP to sign in" to unclear,
    "OTP" to unclear,
    "One-time password" to unclear,
    "one time password" to unclear,
    "onetimepassword" to unclear,
    "Enter one-time password or OTP" to unclear,
    "Password reset code" to unclear,
    "Check your email to get the code" to unclear,
    "OTP will be sent to your mobile number" to unclear,
  )

  @Test
  fun wordingsSayWhatIsToBeTyped() {
    wordings.forEach { (text, expected) -> assertEquals(text, expected, CodeWording.asks(text)) }
  }

  @Test
  fun aVeryLongTextIsReadOnlyAtItsStart() {
    val filler = "a ".repeat(100_000)
    assertEquals(unclear, CodeWording.asks("otp or " + filler + "to get otp"))
    assertEquals(unclear, CodeWording.asks("or " + filler + "password"))
    assertEquals(password, CodeWording.asks("Password or OTP " + filler))
    assertEquals(unclear, CodeWording.asks(filler + "password or otp"))
  }
}
