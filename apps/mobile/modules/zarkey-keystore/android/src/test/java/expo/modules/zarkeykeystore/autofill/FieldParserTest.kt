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

  private fun web(token: Int, attributes: Map<String, String>, maxLength: Int? = null) =
    input(token) { copy(htmlTag = "input", htmlAttributes = attributes, maxLength = maxLength) }

  private fun digitBoxes(tokens: IntRange, attributes: Map<String, String> = mapOf("type" to "text")) =
    tokens.map { web(it, attributes + ("aria-label" to "Digit $it"), maxLength = 1) }.toTypedArray()

  @Test
  fun aRowOfOneDigitBoxesIsOneSplitCode() {
    val form = FieldParser.parse(page(*digitBoxes(1..6)))
    assertTrue(form.splitCode)
    assertEquals((1..6).toList(), form.tokens(FieldKind.ONE_TIME_CODE))
    assertEquals(0, form.unclassifiedInputs)
    assertNull(form.possibleCodeToken)
    // A first box that declares the code is part of the row.
    val declared = FieldParser.parse(
      page(web(1, mapOf("autocomplete" to "one-time-code"), maxLength = 1), *digitBoxes(2..4)),
    )
    assertTrue(declared.splitCode)
    assertEquals((1..4).toList(), declared.tokens(FieldKind.ONE_TIME_CODE))
  }

  @Test
  fun tooFewTooManyOrBrokenRowsAreNotACode() {
    assertFalse(FieldParser.parse(page(*digitBoxes(1..3))).splitCode)
    assertFalse(FieldParser.parse(page(*digitBoxes(1..9))).splitCode)
    val broken = FieldParser.parse(page(*digitBoxes(1..2), web(3, mapOf("type" to "text")), *digitBoxes(4..5)))
    assertFalse(broken.splitCode)
    assertTrue(broken.fields.isEmpty())
    assertFalse(FieldParser.parse(page(*digitBoxes(1..4, mapOf("name" to "captcha")))).splitCode)
  }

  @Test
  fun aRowBesideAPasswordIsNotACode() {
    val form = FieldParser.parse(
      page(*digitBoxes(1..4), web(5, mapOf("type" to "password"))),
    )
    assertFalse(form.splitCode)
    assertTrue(form.tokens(FieldKind.ONE_TIME_CODE).isEmpty())
  }

  @Test
  fun aLoneNumericOrShortBoxIsOnlyAPossibleCode() {
    val short = FieldParser.parse(page(web(1, mapOf("type" to "text", "name" to "x1"), maxLength = 6)))
    assertEquals(1, short.possibleCodeToken)
    assertTrue(short.fields.isEmpty())
    assertEquals(1, FieldParser.parse(page(input(1) { copy(inputType = 0x2) })).possibleCodeToken)
    assertEquals(1, FieldParser.parse(page(web(1, mapOf("type" to "tel")))).possibleCodeToken)
  }

  @Test
  fun otherLoneBoxesAreNotAPossibleCode() {
    val boxes = listOf(
      web(1, mapOf("type" to "search"), maxLength = 6),
      input(1) { copy(idEntry = "search_box", inputType = 0x2) },
      web(1, mapOf("type" to "text"), maxLength = 50),
      web(1, mapOf("type" to "text")),
      web(1, mapOf("type" to "tel", "label" to "Coupon")),
      web(1, mapOf("type" to "tel", "autocomplete" to "cc-csc")),
      web(1, mapOf("type" to "tel", "name" to "cvc")),
    )
    boxes.forEach { assertNull(FieldParser.parse(page(it)).possibleCodeToken) }
    val two = FieldParser.parse(page(web(1, mapOf("type" to "tel")), web(2, mapOf("type" to "tel"))))
    assertNull(two.possibleCodeToken)
  }

  @Test
  fun moreWordsAndTheVisibleLabelNameACode() {
    val names = listOf(
      mapOf("name" to "passcode"),
      mapOf("id" to "twoFactorCode"),
      mapOf("placeholder" to "2-Step code"),
      mapOf("label" to "Enter the 6-digit code"),
      mapOf("name" to "security_code"),
    )
    names.forEach {
      assertEquals(listOf(1 to FieldKind.ONE_TIME_CODE), kinds(FieldParser.parse(page(web(1, it)))))
    }
  }

  @Test
  fun cardCaptchaCouponAndPostalBoxesAreNeverACode() {
    val names = listOf(
      mapOf("name" to "card_security_code"),
      mapOf("name" to "securityCode", "autocomplete" to "cc-csc"),
      mapOf("name" to "captcha", "label" to "Enter the 6-digit code"),
      mapOf("name" to "coupon_passcode"),
      mapOf("name" to "promo", "label" to "Digit code"),
      mapOf("label" to "Postal digit code"),
      mapOf("name" to "footprint"),
      mapOf("name" to "shipping"),
    )
    names.forEach { assertTrue(FieldParser.parse(page(web(1, it))).fields.isEmpty()) }
    // "Security code" beside a card number is the card's.
    val payment = FieldParser.parse(
      page(web(1, mapOf("name" to "cardNumber")), web(2, mapOf("label" to "Security code"))),
    )
    assertTrue(payment.fields.isEmpty())
  }

  @Test
  fun passwordFieldsStayPasswordsAndLabelsDoNotNameLogins() {
    val form = FieldParser.parse(
      page(
        web(1, mapOf("type" to "password", "name" to "passcode")),
        input(2) { copy(hint = "Passcode", inputType = numberPassword) },
      ),
    )
    assertEquals(listOf(1 to FieldKind.PASSWORD, 2 to FieldKind.PASSWORD), kinds(form))
    assertTrue(FieldParser.parse(page(web(1, mapOf("label" to "Email or password")))).fields.isEmpty())
  }

  @Test
  fun aLoginBoxThatAnnouncesACodeStaysAUsername() {
    val usernames = listOf(
      web(1, mapOf("type" to "email", "name" to "email", "label" to "Email, we'll send you a one-time code")),
      web(1, mapOf("type" to "tel", "name" to "phone", "label" to "Phone number for your verification code")),
      web(1, mapOf("type" to "email", "placeholder" to "We'll email a 6-digit code")),
    )
    usernames.forEach { assertEquals(listOf(1 to FieldKind.USERNAME), kinds(FieldParser.parse(page(it)))) }
    val codes = listOf(
      web(1, mapOf("type" to "text", "name" to "x1", "label" to "Enter the 6-digit code")),
      web(1, mapOf("type" to "text", "id" to "email_otp")),
    )
    codes.forEach { assertEquals(listOf(1 to FieldKind.ONE_TIME_CODE), kinds(FieldParser.parse(page(it)))) }
  }

  @Test
  fun onlyAWebPageKeepsBeingAskedAbout() {
    val check = FieldParser.parse(page(web(1, mapOf("name" to "captcha")).copy(webDomain = "signin.example.com")))
    assertTrue(check.fields.isEmpty())
    assertTrue(check.keepsAsking)
    assertFalse(FieldParser.parse(page(input(1) { copy(idEntry = "captcha") })).keepsAsking)
  }

  @Test
  fun theLengthLimitComesFromTheMaxlengthAttributeToo() {
    val boxes = (1..6).map { web(it, mapOf("type" to "text", "maxlength" to "1")) }.toTypedArray()
    val split = FieldParser.parse(page(*boxes))
    assertTrue(split.splitCode)
    assertEquals((1..6).toList(), split.tokens(FieldKind.ONE_TIME_CODE))

    val lone = FieldParser.parse(page(web(1, mapOf("type" to "text", "name" to "x1", "maxlength" to "6"))))
    assertEquals(1, lone.possibleCodeToken)

    listOf("2147483647", "-1", "0", "abc", "99999999999").forEach {
      assertNull(web(1, mapOf("maxlength" to it)).lengthLimit)
    }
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
  fun unclassifiedTextInputsAreCounted() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(idEntry = "search_box") },
        input(2) { copy(idEntry = "note") },
        input(3) { copy(inputType = textPassword) },
        input(4) { copy(visible = false) },
        ViewSnapshot(token = 5, className = "android.widget.Button"),
      ),
    )
    // The note field becomes the username; the search box is what is left over.
    assertEquals(listOf(2 to FieldKind.USERNAME, 3 to FieldKind.PASSWORD), kinds(form))
    assertEquals(1, form.unclassifiedInputs)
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
