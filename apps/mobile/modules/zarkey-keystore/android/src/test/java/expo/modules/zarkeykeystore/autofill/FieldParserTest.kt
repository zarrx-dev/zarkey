package expo.modules.zarkeykeystore.autofill

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FieldParserTest {
  private val textClass = 0x1
  private val textPassword = 0x81
  private val textEmail = 0x21
  private val numberPassword = 0x12

  private fun input(token: Int, build: ViewSnapshot.() -> ViewSnapshot = { this }) =
    ViewSnapshot(token = token, className = "android.widget.EditText", inputType = textClass, acceptsText = true).build()

  private fun page(vararg children: ViewSnapshot) =
    listOf(ViewSnapshot(token = 0, className = "android.widget.FrameLayout", children = children.toList()))

  private fun kinds(form: ParsedForm) = form.fields.map { it.token to it.kind }

  @Test
  fun nativeFormWithHintsFindsUsernameAndPassword() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(autofillHints = listOf("username")) },
        input(2) { copy(autofillHints = listOf("password"), inputType = textPassword) },
        ViewSnapshot(token = 3, className = "android.widget.Button"),
      ),
    )
    assertEquals(listOf(1 to FieldKind.USERNAME, 2 to FieldKind.PASSWORD), kinds(form))
    assertNull(form.webDomain)
    assertTrue(form.hasLoginFields)
  }

  @Test
  fun nativeFormWithoutHintsUsesInputTypeAndResourceNames() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(idEntry = "et_email", inputType = textEmail) },
        input(2) { copy(idEntry = "et_pass", inputType = textPassword) },
      ),
    )
    assertEquals(listOf(1 to FieldKind.USERNAME, 2 to FieldKind.PASSWORD), kinds(form))
  }

  @Test
  fun hintTextAndNumericPasswordAreRecognised() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(hint = "Mobile number or email") },
        input(2) { copy(hint = "PIN", inputType = numberPassword) },
      ),
    )
    assertEquals(listOf(1 to FieldKind.USERNAME, 2 to FieldKind.PASSWORD), kinds(form))
  }

  @Test
  fun plainTextFieldBeforePasswordBecomesTheUsername() {
    val form = FieldParser.parse(
      page(
        input(1),
        input(2) { copy(inputType = textPassword) },
      ),
    )
    assertEquals(listOf(1 to FieldKind.USERNAME, 2 to FieldKind.PASSWORD), kinds(form))
  }

  @Test
  fun fallbackSkipsFieldsThatAreSearchOrNumbers() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(idEntry = "search_box") },
        input(2) { copy(inputType = 0x2) },
        input(3) { copy(inputType = textPassword) },
      ),
    )
    assertEquals(listOf(3 to FieldKind.PASSWORD), kinds(form))
  }

  @Test
  fun chromeLoginFormReadsHtmlAttributesAndDomain() {
    val form = FieldParser.parse(
      page(
        input(1) {
          copy(
            htmlTag = "input",
            htmlAttributes = mapOf("type" to "text", "autocomplete" to "username", "name" to "identifier"),
            webDomain = "accounts.google.com",
          )
        },
        input(2) {
          copy(
            htmlTag = "input",
            htmlAttributes = mapOf("type" to "password", "name" to "Passwd"),
            webDomain = "accounts.google.com",
          )
        },
        input(3) {
          copy(htmlTag = "input", htmlAttributes = mapOf("type" to "hidden", "name" to "token"))
        },
      ),
    )
    assertEquals(listOf(1 to FieldKind.USERNAME, 2 to FieldKind.PASSWORD), kinds(form))
    assertEquals("accounts.google.com", form.webDomain)
  }

  @Test
  fun htmlEmailTypeAndAutocompleteTokensAreUsed() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(htmlTag = "input", htmlAttributes = mapOf("type" to "email", "name" to "f1")) },
        input(2) { copy(htmlTag = "input", htmlAttributes = mapOf("autocomplete" to "section-a current-password")) },
      ),
    )
    assertEquals(listOf(1 to FieldKind.USERNAME, 2 to FieldKind.PASSWORD), kinds(form))
  }

  @Test
  fun oneTimeCodeFieldsAreRecognisedFromHintsHtmlAndNames() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(autofillHints = listOf("smsOTPCode")) },
        input(2) { copy(htmlTag = "input", htmlAttributes = mapOf("autocomplete" to "one-time-code")) },
        input(3) { copy(idEntry = "otp_input", inputType = numberPassword) },
        input(4) { copy(hint = "Enter verification code") },
      ),
    )
    assertEquals(
      listOf(
        1 to FieldKind.ONE_TIME_CODE,
        2 to FieldKind.ONE_TIME_CODE,
        3 to FieldKind.ONE_TIME_CODE,
        4 to FieldKind.ONE_TIME_CODE,
      ),
      kinds(form),
    )
    assertFalse(form.hasLoginFields)
    assertEquals(listOf(1, 2, 3, 4), form.tokens(FieldKind.ONE_TIME_CODE))
  }

  @Test
  fun otpFormNeverGetsAUsernameFallback() {
    val form = FieldParser.parse(page(input(1) { copy(idEntry = "code_otp") }))
    assertEquals(listOf(1 to FieldKind.ONE_TIME_CODE), kinds(form))
  }

  @Test
  fun hiddenAndNonTextViewsAreIgnored() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(autofillHints = listOf("password"), visible = false) },
        input(2) { copy(autofillHints = listOf("password"), acceptsText = false) },
        input(3) { copy(htmlTag = "input", htmlAttributes = mapOf("type" to "checkbox", "name" to "password_show")) },
      ),
    )
    assertTrue(form.fields.isEmpty())
  }

  @Test
  fun cardFieldsAreNotLoginFields() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(idEntry = "card_number") },
        input(2) { copy(idEntry = "card_cvv", inputType = numberPassword) },
      ),
    )
    assertTrue(form.fields.isEmpty())
  }

  @Test
  fun nestedViewsAreWalkedInOrder() {
    val tree = listOf(
      ViewSnapshot(
        token = 0,
        children = listOf(
          ViewSnapshot(
            token = 1,
            children = listOf(
              input(2) { copy(autofillHints = listOf("emailAddress")) },
              ViewSnapshot(token = 3, children = listOf(input(4) { copy(autofillHints = listOf("password")) })),
            ),
          ),
        ),
      ),
    )
    assertEquals(listOf(2 to FieldKind.USERNAME, 4 to FieldKind.PASSWORD), kinds(FieldParser.parse(tree)))
  }

  @Test
  fun webDomainIsLowerCasedFromTheFirstViewThatHasOne() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(autofillHints = listOf("username"), webDomain = "Login.Example.COM") },
        input(2) { copy(autofillHints = listOf("password"), webDomain = "other.example.com") },
      ),
    )
    assertEquals("login.example.com", form.webDomain)
  }

  @Test
  fun declaredNewPasswordShowsGenerateOnThePasswordFieldOnly() {
    val nativeForm = FieldParser.parse(
      page(
        input(1) { copy(autofillHints = listOf("username")) },
        input(2) { copy(autofillHints = listOf("newPassword"), inputType = textPassword) },
      ),
    )
    assertEquals(listOf(2), nativeForm.generateTokens)

    val webForm = FieldParser.parse(
      page(
        input(1) { copy(htmlTag = "input", htmlAttributes = mapOf("type" to "email", "name" to "f1")) },
        input(2) { copy(htmlTag = "input", htmlAttributes = mapOf("type" to "password", "autocomplete" to "new-password")) },
      ),
    )
    assertEquals(listOf(2), webForm.generateTokens)

    val hyphenHint = FieldParser.parse(page(input(1) { copy(autofillHints = listOf("new-password")) }))
    assertEquals(listOf(1), hyphenHint.generateTokens)
  }

  @Test
  fun twoPasswordFieldsShowGenerateOnBoth() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(autofillHints = listOf("emailAddress")) },
        input(2) { copy(idEntry = "password", inputType = textPassword) },
        input(3) { copy(idEntry = "confirm_password", inputType = textPassword) },
      ),
    )
    assertEquals(listOf(2, 3), form.generateTokens)
  }

  @Test
  fun plainSignInScreenShowsNoGenerate() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(autofillHints = listOf("username")) },
        input(2) { copy(autofillHints = listOf("password"), inputType = textPassword) },
      ),
    )
    assertTrue(form.generateTokens.isEmpty())
    val web = FieldParser.parse(
      page(
        input(1) { copy(htmlTag = "input", htmlAttributes = mapOf("autocomplete" to "username")) },
        input(2) { copy(htmlTag = "input", htmlAttributes = mapOf("autocomplete" to "current-password")) },
      ),
    )
    assertTrue(web.generateTokens.isEmpty())
  }
}
