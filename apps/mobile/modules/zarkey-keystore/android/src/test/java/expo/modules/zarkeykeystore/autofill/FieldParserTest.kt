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
  fun aPasswordOrCodeBoxIsAPasswordThatMayTakeACode() {
    val boxes = listOf(
      web(1, mapOf("type" to "text", "name" to "password", "label" to "Password or OTP")).copy(inputType = 0x91),
      web(1, mapOf("type" to "text", "placeholder" to "Password or OTP")),
      web(1, mapOf("type" to "text", "name" to "x1", "label" to "Password or OTP")),
      web(1, mapOf("type" to "password", "label" to "Password or OTP")),
      input(1) { copy(hint = "Password or OTP") },
      input(1) { copy(hint = "Password or OTP", inputType = textPassword) },
    )
    boxes.forEach {
      val form = FieldParser.parse(page(it))
      assertEquals(listOf(1 to FieldKind.PASSWORD), kinds(form))
      assertEquals(1, form.possibleCodeToken)
    }
  }

  @Test
  fun onlyOnePasswordBoxThatNamesACodeMayTakeIt() {
    val plain = FieldParser.parse(page(web(1, mapOf("type" to "password", "name" to "passcode"))))
    assertNull(plain.possibleCodeToken)
    val two = mapOf("type" to "password", "label" to "Password or OTP")
    assertNull(FieldParser.parse(page(web(1, two), web(2, two))).possibleCodeToken)
  }

  @Test
  fun aBoxAskingWhereToSendTheCodeIsAUsername() {
    val words = "Enter mobile number to get OTP"
    val boxes = listOf(
      web(1, mapOf("type" to "tel", "placeholder" to words)),
      web(1, mapOf("type" to "text", "placeholder" to words)),
      web(1, mapOf("type" to "tel", "name" to "x1", "label" to words)),
    )
    boxes.forEach { assertEquals(listOf(1 to FieldKind.USERNAME), kinds(FieldParser.parse(page(it)))) }
    val beside = FieldParser.parse(
      page(
        web(1, mapOf("type" to "text", "name" to "x1", "label" to "Email or mobile, we send a one-time code")),
        web(2, mapOf("type" to "password")),
      ),
    )
    assertEquals(listOf(1 to FieldKind.USERNAME, 2 to FieldKind.PASSWORD), kinds(beside))
  }

  @Test
  fun boxesForTheCodeItselfStayCodeBoxes() {
    val boxes = listOf(
      web(1, mapOf("label" to "Enter the code sent to your email")),
      web(1, mapOf("placeholder" to "Enter the code sent to your email")),
      web(1, mapOf("placeholder" to "Enter the OTP sent to your phone")),
      web(1, mapOf("label" to "6-digit code we sent to your mobile number")),
      web(1, mapOf("label" to "Email verification code")),
      web(1, mapOf("placeholder" to "Mobile OTP")),
      web(1, mapOf("name" to "otp_password")),
      web(1, mapOf("name" to "emailOtp")),
      web(1, mapOf("name" to "mobile_otp")),
      input(1) { copy(hint = "OTP", inputType = textPassword) },
      input(1) { copy(hint = "One-time password", inputType = textPassword) },
    )
    boxes.forEach { assertEquals(listOf(1 to FieldKind.ONE_TIME_CODE), kinds(FieldParser.parse(page(it)))) }
  }

  @Test
  fun theLabelDoesNotTurnAPasswordBoxIntoACodeBox() {
    val label = "Password (we'll send a one-time code if you forget it)"
    val passwords = listOf(
      web(1, mapOf("type" to "text", "name" to "password", "label" to label)),
      web(1, mapOf("type" to "text", "name" to "x1", "label" to "Enter OTP")).copy(inputType = 0x91),
    )
    passwords.forEach {
      val form = FieldParser.parse(page(it))
      assertEquals(listOf(1 to FieldKind.PASSWORD), kinds(form))
      assertEquals(1, form.possibleCodeToken)
    }
    val codes = listOf(
      web(1, mapOf("type" to "text", "name" to "x1", "label" to "Enter OTP")),
      web(1, mapOf("type" to "text", "placeholder" to "One time password")),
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
  fun webDomainIsLowerCasedAndHostsAreComparedAfterThat() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(autofillHints = listOf("username"), webDomain = "Login.Example.COM") },
        input(2) { copy(autofillHints = listOf("password"), webDomain = " login.example.com ") },
      ),
    )
    assertEquals("login.example.com", form.webDomain)
    assertEquals(listOf(1 to FieldKind.USERNAME, 2 to FieldKind.PASSWORD), kinds(form))
  }

  private val mainHost = "shop.example.com"
  private val otherHost = "frame.example.net"

  /** A web page of [mainHost]; the boxes say their own host, as a browser does. */
  private fun webPage(vararg children: ViewSnapshot) =
    listOf(ViewSnapshot(token = 0, webDomain = mainHost, webScheme = "https", children = children.toList()))

  private fun box(token: Int, host: String?, attributes: Map<String, String>, focused: Boolean = false) =
    web(token, attributes).copy(webDomain = host, focused = focused)

  private val userBox = mapOf("type" to "text", "autocomplete" to "username")
  private val passwordBox = mapOf("type" to "password")

  @Test
  fun aPasswordBoxOfAnotherSiteIsLeftOut() {
    listOf(true, false).forEach { focused ->
      val form = FieldParser.parse(
        webPage(
          box(1, mainHost, userBox, focused),
          box(2, mainHost, passwordBox),
          box(3, otherHost, passwordBox),
        ),
      )
      assertEquals(mainHost, form.webDomain)
      assertEquals(listOf(1 to FieldKind.USERNAME, 2 to FieldKind.PASSWORD), kinds(form))
      assertEquals(0, form.unclassifiedInputs)
      assertTrue(form.generateTokens.isEmpty())
    }
  }

  @Test
  fun aCodeBoxOfAnotherSiteIsLeftOut() {
    val form = FieldParser.parse(
      webPage(
        box(1, mainHost, userBox, focused = true),
        box(2, otherHost, mapOf("autocomplete" to "one-time-code")),
      ),
    )
    assertEquals(listOf(1 to FieldKind.USERNAME), kinds(form))
  }

  @Test
  fun aLoneNumberBoxOfAnotherSiteIsNotCounted() {
    val number = mapOf("type" to "tel")
    val withMainBox = FieldParser.parse(
      webPage(box(1, mainHost, number, focused = true), box(2, otherHost, number)),
    )
    assertEquals(1, withMainBox.possibleCodeToken)
    val besideLogin = FieldParser.parse(
      webPage(box(1, mainHost, userBox, focused = true), box(2, otherHost, number)),
    )
    assertNull(besideLogin.possibleCodeToken)
    assertEquals(0, besideLogin.unclassifiedInputs)
  }

  @Test
  fun sixBoxesOfAnotherSiteAreNoCodeOfThePage() {
    val digits = (2..7).map { box(it, otherHost, mapOf("type" to "text", "maxlength" to "1")) }
    val form = FieldParser.parse(webPage(box(1, mainHost, userBox, focused = true), *digits.toTypedArray()))
    assertFalse(form.splitCode)
    assertEquals(listOf(1 to FieldKind.USERNAME), kinds(form))
  }

  @Test
  fun focusInAnotherSitesBoxTakesThatSiteAndNoneOfThePagesBoxes() {
    val form = FieldParser.parse(
      webPage(
        box(1, mainHost, userBox),
        box(2, mainHost, passwordBox),
        // The boxes of a frame inherit its host.
        ViewSnapshot(
          token = 3,
          webDomain = otherHost,
          children = listOf(box(4, null, userBox), box(5, null, passwordBox, focused = true)),
        ),
      ),
    )
    assertEquals(otherHost, form.webDomain)
    assertEquals("https", form.webScheme)
    assertEquals(listOf(4 to FieldKind.USERNAME, 5 to FieldKind.PASSWORD), kinds(form))
  }

  @Test
  fun boxesOfTheSameHostWithOrWithoutTheirOwnAreKept() {
    val form = FieldParser.parse(webPage(box(1, null, userBox), box(2, mainHost, passwordBox, focused = true)))
    assertEquals(mainHost, form.webDomain)
    assertEquals(listOf(1 to FieldKind.USERNAME, 2 to FieldKind.PASSWORD), kinds(form))
  }

  @Test
  fun aBoxWithoutASiteIsNotPartOfAWebForm() {
    val tree = listOf(
      ViewSnapshot(token = 0, children = listOf(input(1) { copy(autofillHints = listOf("username")) })),
    ) + webPage(box(2, mainHost, passwordBox, focused = true))
    assertEquals(listOf(2 to FieldKind.PASSWORD), kinds(FieldParser.parse(tree)))
  }

  @Test
  fun aNativeScreenKeepsEveryBoxWhateverHasFocus() {
    val form = FieldParser.parse(
      page(
        input(1) { copy(autofillHints = listOf("username")) },
        input(2) { copy(autofillHints = listOf("password"), inputType = textPassword, focused = true) },
      ),
    )
    assertNull(form.webDomain)
    assertEquals(listOf(1 to FieldKind.USERNAME, 2 to FieldKind.PASSWORD), kinds(form))
  }

  @Test
  fun aSaveNeverPairsValuesFromDifferentSites() {
    // Nothing is focused, so the first password box says which site the form is of.
    val form = FieldParser.parse(webPage(box(1, mainHost, userBox), box(2, otherHost, passwordBox)))
    assertEquals(otherHost, form.webDomain)
    val login = SaveRules.login(form) { mapOf(1 to "alice", 2 to "pw")[it] }
    assertNull(login?.username)
    assertEquals("pw", login?.password)
  }

  @Test
  fun aNumberBoxNamedLikeAnAmountIsNotAPossibleCode() {
    val names = listOf(
      mapOf("name" to "amount"),
      mapOf("id" to "totalAmount"),
      mapOf("name" to "item_qty"),
      mapOf("placeholder" to "Quantity"),
      mapOf("aria-label" to "Price"),
      mapOf("name" to "total"),
      mapOf("label" to "Your age"),
      mapOf("name" to "birthYear"),
      mapOf("id" to "year-of-birth"),
    )
    names.forEach { assertNull(FieldParser.parse(page(web(1, it + ("type" to "tel")))).possibleCodeToken) }
    assertNull(FieldParser.parse(page(input(1) { copy(idEntry = "et_amount", inputType = 0x2) })).possibleCodeToken)
  }

  @Test
  fun wordsThatOnlyContainAnAmountWordDoNotStopACode() {
    val names = listOf(
      mapOf("name" to "page"),
      mapOf("placeholder" to "From the message"),
      mapOf("name" to "totally"),
      mapOf("name" to "yearning"),
      mapOf("label" to "Code sent this year"),
    )
    names.forEach { assertEquals(1, FieldParser.parse(page(web(1, it + ("type" to "tel")))).possibleCodeToken) }
    // A box that says it is a code is one, whatever else it says.
    val named = FieldParser.parse(page(web(1, mapOf("type" to "tel", "name" to "total_otp"))))
    assertEquals(listOf(1 to FieldKind.ONE_TIME_CODE), kinds(named))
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

  private fun masked(token: Int, id: String, limit: Int? = null) =
    input(token) { copy(idEntry = id, inputType = textPassword, maxLength = limit) }

  @Test
  fun theCurrentPasswordNeverGetsAGeneratedOne() {
    listOf("oldPassword", "current_pwd", "existingPassword").forEach { id ->
      val form = FieldParser.parse(page(masked(1, id), masked(2, "newPassword"), masked(3, "confirm")))
      assertEquals(listOf(2, 3), form.generateTokens)
      assertEquals(listOf(1, 2, 3), form.tokens(FieldKind.PASSWORD))
    }
    val labelled = FieldParser.parse(
      page(
        input(1) { copy(hint = "Password (current)", inputType = textPassword) },
        input(2) { copy(hint = "New password", inputType = textPassword) },
      ),
    )
    assertEquals(listOf(2), labelled.generateTokens)
  }

  @Test
  fun besideACurrentPasswordOneUnnamedBoxGetsNothing() {
    assertTrue(FieldParser.parse(page(masked(1, "old_password"), masked(2, "password"))).generateTokens.isEmpty())
    assertTrue(FieldParser.parse(page(masked(1, "old_password"))).generateTokens.isEmpty())
  }

  @Test
  fun wordsThatOnlyContainOldOrSayNewFirstAreNotCurrent() {
    val form = FieldParser.parse(page(masked(1, "threshold_password"), masked(2, "confirm_password")))
    assertEquals(listOf(1, 2), form.generateTokens)
    val newBox = input(1) { copy(hint = "New password, not your current password", inputType = textPassword) }
    assertEquals(listOf(1, 2), FieldParser.parse(page(newBox, masked(2, "confirm"))).generateTokens)
    val declared = input(1) { copy(autofillHints = listOf("newPassword"), idEntry = "old_password") }
    assertEquals(listOf(1), FieldParser.parse(page(declared)).generateTokens)
  }

  @Test
  fun nativeCardBoxesAreNothingAndNeverTheUsername() {
    val hinted = FieldParser.parse(
      page(
        input(1) { copy(autofillHints = listOf("creditCardExpirationDate")) },
        input(2) { copy(autofillHints = listOf("creditCardSecurityCode"), inputType = numberPassword) },
      ),
    )
    assertTrue(hinted.fields.isEmpty())
    val beside = FieldParser.parse(
      page(input(1) { copy(autofillHints = listOf("creditCardNumber")) }, masked(2, "password")),
    )
    assertEquals(listOf(2 to FieldKind.PASSWORD), kinds(beside))
    listOf("et_cvc", "cvnInput", "ssn", "tin").forEach {
      val form = FieldParser.parse(page(input(1) { copy(idEntry = "expiry") }, masked(2, it)))
      assertTrue(it, form.fields.isEmpty())
      assertNull(form.possibleCodeToken)
    }
  }

  @Test
  fun nativeAnswersAndPinDigitsAreNotPasswords() {
    val form = FieldParser.parse(
      page(
        input(1),
        masked(2, "securityAnswer"),
        masked(3, "pin1", limit = 1),
        masked(4, "password"),
        masked(5, "memorableInfo"),
      ),
    )
    assertEquals(listOf(1 to FieldKind.USERNAME, 4 to FieldKind.PASSWORD), kinds(form))
    assertTrue(form.generateTokens.isEmpty())
  }

  @Test
  fun aRowOfMaskedOneCharacterBoxesAloneIsASplitCode() {
    val form = FieldParser.parse(page(*(1..4).map { masked(it, "pin$it", limit = 1) }.toTypedArray()))
    assertTrue(form.splitCode)
    assertTrue(form.tokens(FieldKind.PASSWORD).isEmpty())
  }

  @Test
  fun namesThatOnlyLookAlikeAndDeclarationsStayPasswords() {
    listOf("account_cvvx", "tinder_password", "password_answer", "memorable_password", "pin").forEach {
      val box = web(1, mapOf("type" to "password", "name" to it, "maxlength" to "4"))
      assertEquals(it, listOf(1 to FieldKind.PASSWORD), kinds(FieldParser.parse(page(box))))
    }
    val declared = listOf(
      masked(1, "security_answer").copy(autofillHints = listOf("password")),
      web(1, mapOf("type" to "password", "name" to "cvv", "autocomplete" to "current-password")),
      web(1, mapOf("type" to "password", "name" to "answer", "autocomplete" to "new-password")),
    )
    declared.forEach { assertEquals(listOf(1 to FieldKind.PASSWORD), kinds(FieldParser.parse(page(it)))) }
  }

  /** The password a save keeps when every box holds its own token as its text. */
  private fun saved(form: ParsedForm, typed: (Int) -> String? = { "$it" }) = SaveRules.login(form, typed)?.password

  @Test
  fun besideACurrentPasswordTheOtherPasswordBoxIsSaved() {
    listOf("old_password", "currentPwd").forEach {
      val form = FieldParser.parse(page(masked(1, it), masked(2, "password")))
      assertEquals(it, "2", saved(form))
      assertEquals(it, "1", saved(form) { token -> if (token == 1) "1" else "" })
    }
    // Known as current by autocomplete only: the other box has to name a password.
    val declared = web(1, mapOf("type" to "password", "autocomplete" to "current-password"))
    val named = web(2, mapOf("type" to "password", "name" to "password"))
    assertEquals("2", saved(FieldParser.parse(page(declared, named))))
  }

  @Test
  fun aSignInWithAMemorableWordStillSavesThePassword() {
    val username = web(1, mapOf("type" to "text", "name" to "username"))
    val password = web(2, mapOf("type" to "password", "name" to "password"))
    val declared = web(2, password.htmlAttributes + ("autocomplete" to "current-password"))
    listOf("memorable_word", "memorableInfo", "memorable-place").forEach {
      val word = web(3, mapOf("type" to "password", "name" to it))
      listOf(
        page(username, declared, word),
        page(username, password, word),
        page(username, word, password),
      ).forEach { screen ->
        val form = FieldParser.parse(screen)
        assertEquals(it, setOf(1 to FieldKind.USERNAME, 2 to FieldKind.PASSWORD), kinds(form).toSet())
        assertEquals(it, "2", saved(form))
        assertTrue(it, form.generateTokens.isEmpty())
      }
    }
  }

  @Test
  fun theFirstOfThreeUnnamedPasswordBoxesIsTheCurrentOne() {
    val form = FieldParser.parse(page(masked(1, "p1"), masked(2, "p2"), masked(3, "p3")))
    assertEquals(listOf(2, 3), form.generateTokens)
    assertEquals("2", saved(form))
    assertEquals(listOf(1, 2, 3), form.tokens(FieldKind.PASSWORD))
    // A masked box that is no password does not end the run.
    val answered = page(masked(1, "p1"), masked(2, "securityAnswer"), masked(3, "p2"), masked(4, "p3"))
    assertEquals(listOf(3, 4), FieldParser.parse(answered).generateTokens)
    val declared = input(1) { copy(autofillHints = listOf("newPassword"), inputType = textPassword) }
    assertEquals(listOf(1, 2, 3), FieldParser.parse(page(declared, masked(2, "p2"), masked(3, "p3"))).generateTokens)
    val named = page(masked(1, "new_password"), masked(2, "p2"), masked(3, "p3"))
    assertEquals(listOf(1, 2, 3), FieldParser.parse(named).generateTokens)
  }

  @Test
  fun aSignInBesideASignUpKeepsItsOwnPasswordBox() {
    val above = FieldParser.parse(
      page(input(1) { copy(idEntry = "username") }, masked(2, "password"),
        input(3) { copy(idEntry = "email") }, masked(4, "password"), masked(5, "confirm")),
    )
    assertEquals(listOf(2, 4, 5), above.generateTokens)
    val below = FieldParser.parse(
      page(input(1) { copy(idEntry = "email") }, masked(2, "password"), masked(3, "confirm"),
        input(4) { copy(idEntry = "username") }, masked(5, "password")),
    )
    assertEquals(listOf(2, 3, 5), below.generateTokens)
  }

  @Test
  fun aSignUpWithAPinAfterTheConfirmBoxHasNoCurrentPassword() {
    listOf("confirm_password", "repeatPassword", "retype", "password_again", "verify").forEach {
      val form = FieldParser.parse(page(masked(1, "password"), masked(2, it), masked(3, "pin", limit = 6)))
      assertEquals(it, listOf(1, 2, 3), form.generateTokens)
      assertEquals(it, "1", saved(form))
    }
  }

  @Test
  fun theFirstTextThatSaysCurrentOrNewPasswordDecides() {
    val newBox = input(2) {
      copy(idEntry = "new_password", hint = "Must differ from your current password", inputType = textPassword)
    }
    assertEquals(
      listOf(2, 3),
      FieldParser.parse(page(masked(1, "current_password"), newBox, masked(3, "confirm"))).generateTokens,
    )
    val oldBox = input(1) {
      copy(idEntry = "old_password", hint = "Different from your new password", inputType = textPassword)
    }
    assertEquals(listOf(2, 3), FieldParser.parse(page(oldBox, masked(2, "password"), masked(3, "confirm"))).generateTokens)
  }

  @Test
  fun aMaskedCardCodeIsNoPasswordByItsName() {
    listOf("cardcvv", "cardCvc", "ccCvv", "cccvc").forEach {
      assertTrue(it, FieldParser.parse(page(masked(1, it))).fields.isEmpty())
    }
    val number = web(1, mapOf("type" to "text", "name" to "cardNumber"))
    listOf("securityCode", "security_code", "txtcvvno", "xcvcvalue").forEach {
      val box = web(2, mapOf("type" to "password", "name" to it))
      assertTrue(it, FieldParser.parse(page(number, box)).fields.isEmpty())
      assertEquals(it, listOf(2 to FieldKind.PASSWORD), kinds(FieldParser.parse(page(box))))
      val declared = web(2, mapOf("type" to "password", "name" to it, "autocomplete" to "current-password"))
      assertEquals(it, listOf(2 to FieldKind.PASSWORD), kinds(FieldParser.parse(page(number, declared))))
    }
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
