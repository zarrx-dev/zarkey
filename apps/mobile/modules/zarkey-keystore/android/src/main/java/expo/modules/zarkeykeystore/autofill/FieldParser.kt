package expo.modules.zarkeykeystore.autofill

/** What a login form field is for. */
enum class FieldKind { USERNAME, PASSWORD, ONE_TIME_CODE }

/**
 * One view of the screen reduced to plain data, so the field detection runs and is tested on the
 * JVM without Android classes. Secrets are never copied in: there is deliberately no text or
 * value property, only what the app declares about the view.
 */
data class ViewSnapshot(
  /** Position of the view in the walk; the caller maps it back to its AutofillId. */
  val token: Int,
  val className: String? = null,
  val autofillHints: List<String> = emptyList(),
  /** android.text.InputType bits. */
  val inputType: Int = 0,
  /** Resource id entry name, for example `et_password`. */
  val idEntry: String? = null,
  val hint: String? = null,
  val contentDescription: String? = null,
  /** HTML tag for views inside a web page, lower case. */
  val htmlTag: String? = null,
  /** HTML attributes with lower-case names (type, autocomplete, name, id, placeholder, ...). */
  val htmlAttributes: Map<String, String> = emptyMap(),
  /** Host of the site the view is from, when it says one; see [FormSite]. */
  val webDomain: String? = null,
  /** Scheme of the page the view is in (`https`), when Android reports it. */
  val webScheme: String? = null,
  /** The view takes text (AUTOFILL_TYPE_TEXT) and has an autofill id. */
  val acceptsText: Boolean = false,
  val visible: Boolean = true,
  /** The view has the input focus. */
  val focused: Boolean = false,
  val children: List<ViewSnapshot> = emptyList(),
  /** Most characters the box takes, when Android says so. */
  val maxLength: Int? = null,
) {
  /**
   * The limit of the box. Chromium reports it only as the html attribute `maxlength`, which can
   * be a huge default; the largest Int counts as no limit.
   */
  val lengthLimit: Int?
    get() = htmlAttributes["maxlength"]?.toIntOrNull()?.takeIf { it > 0 && it < Int.MAX_VALUE } ?: maxLength

  /** The page's autocomplete tokens, lower case. */
  val autocompleteTokens: List<String>
    get() = htmlAttributes["autocomplete"]?.lowercase()?.split(' ', '\t').orEmpty()
}

data class ParsedField(
  val token: Int,
  val kind: FieldKind,
  /** The app or page declares a password field as a new password (sign-up, change password). */
  val declaredNewPassword: Boolean = false,
  /** A password field for the password in use now: [BoxRules.isCurrentPassword], or first of three. */
  val currentPassword: Boolean = false,
  /** A current one by more than its autocomplete: its words, or being first of three. */
  val saidCurrent: Boolean = false,
  /** A password field whose names or label name a password. */
  val namedPassword: Boolean = false,
  /** A password field whose names or label say "new password". */
  val namedNewPassword: Boolean = false,
)

/** The login fields found on a screen. */
data class ParsedForm(
  val fields: List<ParsedField>,
  /** Web domain of the form's site ([FormSite]), lower case, or null for a native screen. */
  val webDomain: String?,
  /** `http` or `https` when the page's scheme is known, else null. */
  val webScheme: String? = null,
  /** Visible text inputs that are none of the kinds; only counted, for the log. */
  val unclassifiedInputs: Int = 0,
  /** The one-time-code fields are a row of one-character boxes, one digit each. */
  val splitCode: Boolean = false,
  /**
   * A box that could take a code without being a code box: the screen's only input when nothing
   * names it, or the one password box that also names a code. See [OtpFollowUp.codeTokens].
   */
  val possibleCodeToken: Int? = null,
) {
  fun tokens(kind: FieldKind): List<Int> = fields.filter { it.kind == kind }.map { it.token }

  /** A web page can change under the same boxes, so Android should go on asking about it. */
  val keepsAsking: Boolean
    get() = webDomain != null

  /**
   * The password fields a generated password goes into, never the current one, or empty when this
   * is not a new-password screen: a field declared as new, two or more fields besides the current
   * one (password and confirm), or one named new beside a current one.
   */
  val generateTokens: List<Int>
    get() {
      val (current, others) = fields.filter { it.kind == FieldKind.PASSWORD }.partition { it.currentPassword }
      val isNewPasswordScreen = others.any { it.declaredNewPassword } || others.size >= 2 ||
        (current.isNotEmpty() && others.singleOrNull()?.namedNewPassword == true)
      return if (isNewPasswordScreen) others.map { it.token } else emptyList()
    }

  /**
   * The password fields a typed password is saved from, the likeliest first: the new ones, then,
   * on a screen that shows which box is current or which holds a password, another than the
   * current one, then any.
   */
  val saveTokens: List<Int>
    get() {
      val (current, others) = fields.filter { it.kind == FieldKind.PASSWORD }.partition { it.currentPassword }
      val currentIsSaid = current.any { it.saidCurrent }
      val beside = if (current.isEmpty()) emptyList() else others.filter { currentIsSaid || it.namedPassword }
      return (generateTokens + beside.map { it.token } + tokens(FieldKind.PASSWORD)).distinct()
    }

  /** Fields an entry's login and password can be put into. */
  val hasLoginFields: Boolean
    get() = fields.any { it.kind == FieldKind.USERNAME || it.kind == FieldKind.PASSWORD }
}

/** Finds username, password and one-time-code fields. Own heuristics; no state. */
object FieldParser {
  // android.text.InputType constants, copied so this file has no Android dependency.
  private const val CLASS_MASK = 0xf
  private const val CLASS_TEXT = 0x1
  private const val CLASS_NUMBER = 0x2
  private const val CLASS_PHONE = 0x3
  private const val VARIATION_MASK = 0xff0
  private const val TEXT_EMAIL = 0x20
  private const val TEXT_PASSWORD = 0x80
  private const val TEXT_VISIBLE_PASSWORD = 0x90
  private const val TEXT_WEB_EMAIL = 0xd0
  private const val TEXT_WEB_PASSWORD = 0xe0
  private const val NUMBER_PASSWORD = 0x10

  private val OTP_HINTS = setOf("smsotpcode", "onetimecode", "one-time-code")
  private val USERNAME_HINTS = setOf("username", "newusername", "emailaddress", "email")
  private val PASSWORD_HINTS = setOf("password", "newpassword", "new-password")
  private val NEW_PASSWORD_HINTS = setOf("newpassword", "new-password")

  private val OTP_WORDS = listOf(
    "otp", "totp", "2fa", "mfa", "one-time", "one_time", "onetime", "verification code",
    "verification_code", "verificationcode", "authenticator", "sms code", "sms_code", "smscode",
    "auth code", "auth_code", "authcode",
  )
  // Matched with punctuation read as spaces. Unlike OTP_WORDS they never turn a password input
  // into a code. No bare "pin" or "code": both are inside ordinary words.
  private val MORE_OTP_WORDS = listOf(
    "passcode", "two factor", "twofactor", "two step", "twostep", "2 step", "2step", "one time",
    "digit code", "digitcode", "authentication code", "authenticationcode", "code sent to", "code we sent",
  )
  // A code, unless the screen is a card payment.
  internal val SECURITY_CODE_WORDS = listOf("security code", "securitycode")
  // Typed like a one-time code but never one.
  private val NOT_CODE_WORDS = listOf("cvc", "csc", "ccv", "voucher", "discount", "gift")
  // A number box named with one of these whole words asks for a number, not a code.
  private val AMOUNT_WORDS = setOf(
    "amount", "amt", "quantity", "qty", "price", "total", "subtotal",
    "age", "year", "years", "birth", "birthday", "birthdate", "birthyear", "dob",
  )
  // Where one word ends and the next starts in `birthYear` or `OTPAmount`.
  internal val CAMEL_HUMP = Regex("(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])")
  internal val NOT_LETTERS = Regex("[^a-z]+")
  // Ordinary words that happen to contain "otp".
  private val OTP_LOOKALIKES = listOf("footpr", "footpa", "rootpa", "hotpl")
  private val CARD_NUMBER = Regex("card ?(number|num|no(?![a-z]))|cc ?num")
  private val SEPARATORS = Regex("[^a-z0-9]+")
  private val SPLIT_BOXES = 4..8
  private val SHORT_CODE = 4..10
  internal val PASSWORD_WORDS = listOf("password", "passwd", "passphrase", "pwd")
  internal val USERNAME_WORDS = listOf(
    "user", "login", "email", "e-mail", "e_mail", "mail", "account", "identifier", "phone", "mobile",
  )
  private val EXCLUDED_WORDS = listOf("search", "captcha", "coupon", "promo", "zip", "postal", "cvv", "card")

  /** HTML input types that are never a login field. */
  private val SKIPPED_HTML_TYPES = setOf(
    "hidden", "submit", "button", "reset", "image", "checkbox", "radio", "file", "range", "color",
    "search", "date", "datetime-local", "month", "week", "time",
  )

  fun parse(roots: List<ViewSnapshot>): ParsedForm {
    // Inputs of other sites are dropped here, so nothing below sees them.
    val site = FormSite.of(roots) { classify(it) == FieldKind.PASSWORD }
    val views = site.inputs
    // Known only once every input is seen: "security code" next to a card number is the card's.
    val cardScreen = views.any(::isCardField)
    val inputs = views.map { Candidate(it, classify(it, cardScreen)) }

    val kinds = inputs.map { it.kind }.toMutableList()
    // A password field with no username field found: the nearest text field before it is the username.
    val firstPassword = kinds.indexOf(FieldKind.PASSWORD)
    if (firstPassword > 0 && FieldKind.USERNAME !in kinds.subList(0, firstPassword)) {
      for (i in firstPassword - 1 downTo 0) {
        if (kinds[i] == null && isPlainTextField(inputs[i].view, cardScreen)) {
          kinds[i] = FieldKind.USERNAME
          break
        }
      }
    }
    val hasLogin = kinds.any { it == FieldKind.USERNAME || it == FieldKind.PASSWORD }
    val boxes = if (hasLogin) null else splitRow(views, kinds)
    boxes?.forEach { kinds[it] = FieldKind.ONE_TIME_CODE }
    val leading = BoxRules.firstsOfThree(views, kinds, cardScreen)
    val fields = inputs.indices.mapNotNull { i -> kinds[i]?.let { field(inputs[i].view, it, leading) } }
    val passwordOrCode = inputs.indices
      .singleOrNull { kinds[it] == FieldKind.PASSWORD && alsoNamesCode(inputs[it].view) }
      ?.let { inputs[it].view.token }
    val possible = views.singleOrNull()?.takeIf { fields.isEmpty() && couldTakeCode(it, cardScreen) }?.token
      ?: passwordOrCode
    return ParsedForm(fields, site.domain, site.scheme, inputs.size - fields.size, boxes != null, possible)
  }

  /** `leading` are the boxes taken for the current password by their place alone. */
  private fun field(view: ViewSnapshot, kind: FieldKind, leading: Set<Int>): ParsedField {
    if (kind != FieldKind.PASSWORD) return ParsedField(view.token, kind)
    val leads = view.token in leading
    return ParsedField(
      view.token,
      kind,
      declaredNewPassword = declaresNewPassword(view),
      currentPassword = leads || BoxRules.isCurrentPassword(view),
      saidCurrent = leads || BoxRules.saysCurrentPassword(view),
      namedPassword = mentionsAny(view, PASSWORD_WORDS, withLabel = true),
      namedNewPassword = BoxRules.saysNewPassword(view),
    )
  }

  /**
   * The indices of the one row of one-character boxes, or null. A code field outside the row, or
   * a second row, leaves it unclear where the digits go, so nothing is changed then.
   */
  private fun splitRow(views: List<ViewSnapshot>, kinds: List<FieldKind?>): IntRange? {
    val rows = ArrayList<IntRange>()
    var start = 0
    for (i in 0..views.size) {
      val inRow = i < views.size && views[i].lengthLimit == 1 &&
        (kinds[i] == FieldKind.ONE_TIME_CODE || (kinds[i] == null && mayBeCode(views[i])))
      if (inRow) continue
      if (i - start in SPLIT_BOXES) rows.add(start until i)
      start = i + 1
    }
    val row = rows.singleOrNull() ?: return null
    return row.takeIf { kinds.indices.none { i -> i !in row && kinds[i] == FieldKind.ONE_TIME_CODE } }
  }

  /** Numeric or short, and nothing says it is something else. */
  private fun couldTakeCode(view: ViewSnapshot, cardScreen: Boolean): Boolean {
    if (!mayBeCode(view) || isNamedLikeAmount(view) || BoxRules.isMaskedButNoPassword(view, cardScreen)) return false
    val klass = view.inputType and CLASS_MASK
    val htmlType = view.htmlAttributes["type"]?.lowercase()
    val length = view.lengthLimit
    return klass == CLASS_NUMBER || klass == CLASS_PHONE || htmlType == "tel" || htmlType == "number" ||
      (length != null && length in SHORT_CODE)
  }

  /** An amount, age or date part by its names, unless they also say "code". */
  private fun isNamedLikeAmount(view: ViewSnapshot): Boolean {
    val words = givenNames(view, withLabel = true)
      .flatMap { it.replace(CAMEL_HUMP, " ").lowercase().split(NOT_LETTERS) }
    return "code" !in words && words.any { it in AMOUNT_WORDS }
  }

  private fun mayBeCode(view: ViewSnapshot): Boolean {
    val htmlType = view.htmlAttributes["type"]?.lowercase()
    return (htmlType == null || htmlType !in SKIPPED_HTML_TYPES) && !isNeverCode(view)
  }

  private fun isNeverCode(view: ViewSnapshot): Boolean =
    BoxRules.hasCardHint(view) || mentionsAny(view, EXCLUDED_WORDS + NOT_CODE_WORDS, withLabel = true)

  private fun isCardField(view: ViewSnapshot): Boolean =
    BoxRules.hasCardHint(view) ||
      names(view, withLabel = true).any { CARD_NUMBER.containsMatchIn(it.replace(SEPARATORS, " ")) }

  internal fun isPasswordInput(view: ViewSnapshot): Boolean {
    val klass = view.inputType and CLASS_MASK
    val variation = view.inputType and VARIATION_MASK
    return (klass == CLASS_TEXT && (variation == TEXT_PASSWORD || variation == TEXT_VISIBLE_PASSWORD || variation == TEXT_WEB_PASSWORD)) ||
      (klass == CLASS_NUMBER && (variation and NUMBER_PASSWORD) != 0)
  }

  /**
   * Whether the field's names or visible label ask for a one-time code. A login box often says a
   * code will be sent to it, so the label counts only when nothing else calls it a username or a
   * password box, and on an email box the newer words count only in its id and name.
   */
  private fun saysCode(view: ViewSnapshot, cardScreen: Boolean): Boolean {
    val type = view.inputType
    val variation = type and VARIATION_MASK
    val isEmailBox = view.htmlAttributes["type"]?.lowercase() == "email" ||
      ((type and CLASS_MASK) == CLASS_TEXT && (variation == TEXT_EMAIL || variation == TEXT_WEB_EMAIL))
    val saysUsername = isEmailBox || mentionsAny(view, USERNAME_WORDS)
    val saysPassword = isPasswordInput(view) || mentionsAny(view, PASSWORD_WORDS)
    val label = if (saysUsername || saysPassword) null else view.htmlAttributes["label"]?.lowercase()
    if (anyIn(names(view, withLabel = false) + listOfNotNull(label), OTP_WORDS)) return true
    if (isPasswordInput(view)) return false
    val named = if (isEmailBox) {
      listOfNotNull(view.idEntry, view.htmlAttributes["name"], view.htmlAttributes["id"]).map { it.lowercase() }
    } else {
      names(view, withLabel = false) + listOfNotNull(label)
    }
    val words = if (cardScreen) MORE_OTP_WORDS else MORE_OTP_WORDS + SECURITY_CODE_WORDS
    return anyIn(named.map { it.replace(SEPARATORS, " ") }, words)
  }

  private fun anyIn(names: List<String>, words: List<String>) = names.any { raw ->
    val name = OTP_LOOKALIKES.fold(raw) { rest, word -> rest.replace(word, " ") }
    words.any { name.contains(it) }
  }

  /** The login a box asks for although it names a code, by its visible texts; see [CodeWording]. */
  private fun loginDespiteCode(view: ViewSnapshot): FieldKind? {
    val asked = listOfNotNull(
      view.hint,
      view.contentDescription,
      view.htmlAttributes["placeholder"],
      view.htmlAttributes["aria-label"],
      view.htmlAttributes["label"],
    ).map { CodeWording.asks(it) }
    return when {
      FieldKind.PASSWORD in asked -> FieldKind.PASSWORD
      FieldKind.USERNAME in asked && !isPasswordInput(view) -> FieldKind.USERNAME
      else -> null
    }
  }

  /** A password box that names a code too. "Passcode" alone is just another word for the password. */
  private fun alsoNamesCode(view: ViewSnapshot): Boolean {
    if (isNeverCode(view)) return false
    val named = names(view, withLabel = true)
    return anyIn(named, OTP_WORDS) || anyIn(named.map { it.replace(SEPARATORS, " ") }, MORE_OTP_WORDS - "passcode")
  }

  /** The app's autofill hint `newPassword` or the page's `autocomplete="new-password"`. */
  internal fun declaresNewPassword(view: ViewSnapshot): Boolean {
    if (view.autofillHints.any { it.lowercase() in NEW_PASSWORD_HINTS }) return true
    return "new-password" in view.autocompleteTokens
  }

  private class Candidate(val view: ViewSnapshot, val kind: FieldKind?)

  private fun isPlainTextField(view: ViewSnapshot, cardScreen: Boolean): Boolean {
    val type = view.inputType
    if ((type and CLASS_MASK) != CLASS_TEXT && type != 0) return false
    if (view.htmlTag != null) {
      val htmlType = view.htmlAttributes["type"]?.lowercase()
      if (htmlType != null && htmlType !in setOf("text", "email", "tel", "")) return false
    }
    return !mentionsAny(view, EXCLUDED_WORDS) && !BoxRules.hasCardHint(view) &&
      !BoxRules.isMaskedButNoPassword(view, cardScreen)
  }

  /** The kind of one field, or null when it looks like nothing we fill. */
  internal fun classify(view: ViewSnapshot, cardScreen: Boolean = false): FieldKind? {
    val html = view.htmlAttributes
    val htmlType = html["type"]?.lowercase()
    if (htmlType != null && htmlType in SKIPPED_HTML_TYPES) return null

    // 1. What the app or page declares.
    for (hint in view.autofillHints) {
      val key = hint.lowercase()
      when {
        key in OTP_HINTS -> return FieldKind.ONE_TIME_CODE
        key in PASSWORD_HINTS -> return FieldKind.PASSWORD
        key in USERNAME_HINTS -> return FieldKind.USERNAME
      }
    }
    for (token in view.autocompleteTokens) {
      when (token) {
        "one-time-code" -> return FieldKind.ONE_TIME_CODE
        "current-password", "new-password" -> return FieldKind.PASSWORD
        "username", "email", "tel" -> return FieldKind.USERNAME
      }
    }
    // A card box is nothing we fill, and only a declaration above outweighs that.
    if (BoxRules.hasCardHint(view)) return null
    if (htmlType == "password") {
      return if (BoxRules.isMaskedButNoPassword(view, cardScreen)) null else FieldKind.PASSWORD
    }

    // 2. Names the developer gave the field: one-time code before password, so a numeric
    // "otp_password" field is not mistaken for the password.
    if (mentionsAny(view, EXCLUDED_WORDS)) return null
    if (!isNeverCode(view) && saysCode(view, cardScreen)) return loginDespiteCode(view) ?: FieldKind.ONE_TIME_CODE

    // 3. How the field is typed.
    val type = view.inputType
    val klass = type and CLASS_MASK
    val variation = type and VARIATION_MASK
    // After the code words, so a masked one-character "otp" box stays a code box.
    if (BoxRules.isMaskedButNoPassword(view, cardScreen)) return null
    if (isPasswordInput(view)) return FieldKind.PASSWORD
    if (mentionsAny(view, PASSWORD_WORDS)) return FieldKind.PASSWORD
    if (klass == CLASS_TEXT && (variation == TEXT_EMAIL || variation == TEXT_WEB_EMAIL)) return FieldKind.USERNAME
    if (htmlType == "email") return FieldKind.USERNAME
    if (mentionsAny(view, USERNAME_WORDS)) return FieldKind.USERNAME
    if (klass == CLASS_PHONE && mentionsAny(view, listOf("phone", "mobile"))) return FieldKind.USERNAME
    return null
  }

  /** Whether any developer-given name of the view contains one of the words. */
  private fun mentionsAny(view: ViewSnapshot, words: List<String>, withLabel: Boolean = false): Boolean =
    names(view, withLabel).any { name -> words.any { name.contains(it) } }

  /**
   * The view's names, lower case. `withLabel` adds the box's visible label, which Chromium
   * reports as an attribute; only the code and card checks read it.
   */
  private fun names(view: ViewSnapshot, withLabel: Boolean): List<String> =
    givenNames(view, withLabel).map { it.lowercase() }

  /** The names only the developer reads: resource id, name and id. */
  internal fun developerNames(view: ViewSnapshot): List<String> =
    listOfNotNull(view.idEntry, view.htmlAttributes["name"], view.htmlAttributes["id"])

  /**
   * The same names as the app or page wrote them, from the most telling to the least, which
   * [BoxRules] relies on.
   */
  internal fun givenNames(view: ViewSnapshot, withLabel: Boolean): List<String> = developerNames(view) + listOfNotNull(
    if (withLabel) view.htmlAttributes["label"] else null,
    view.htmlAttributes["aria-label"],
    view.contentDescription,
    view.hint,
    view.htmlAttributes["placeholder"],
  )
}
