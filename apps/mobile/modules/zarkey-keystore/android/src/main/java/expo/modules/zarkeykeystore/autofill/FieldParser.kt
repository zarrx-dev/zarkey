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
  val webDomain: String? = null,
  /** Scheme of the page the view is in (`https`), when Android reports it. */
  val webScheme: String? = null,
  /** The view takes text (AUTOFILL_TYPE_TEXT) and has an autofill id. */
  val acceptsText: Boolean = false,
  val visible: Boolean = true,
  val children: List<ViewSnapshot> = emptyList(),
)

data class ParsedField(
  val token: Int,
  val kind: FieldKind,
  /** The app or page declares a password field as a new password (sign-up, change password). */
  val declaredNewPassword: Boolean = false,
)

/** The login fields found on a screen. */
data class ParsedForm(
  val fields: List<ParsedField>,
  /** Web domain reported for the page, lower case, or null for a native screen. */
  val webDomain: String?,
  /** `http` or `https` when the page's scheme is known, else null. */
  val webScheme: String? = null,
) {
  fun tokens(kind: FieldKind): List<Int> = fields.filter { it.kind == kind }.map { it.token }

  /**
   * The password fields a generated password goes into, or empty when this is not a new-password
   * screen: a password field declared as new, or two or more password fields (password and
   * confirm). An ordinary sign-in screen has neither.
   */
  val generateTokens: List<Int>
    get() {
      val passwords = fields.filter { it.kind == FieldKind.PASSWORD }
      val isNewPasswordScreen = passwords.any { it.declaredNewPassword } || passwords.size >= 2
      return if (isNewPasswordScreen) passwords.map { it.token } else emptyList()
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
  private val PASSWORD_WORDS = listOf("password", "passwd", "passphrase", "pwd")
  private val USERNAME_WORDS = listOf(
    "user", "login", "email", "e-mail", "e_mail", "mail", "account", "identifier", "phone", "mobile",
  )
  private val EXCLUDED_WORDS = listOf("search", "captcha", "coupon", "promo", "zip", "postal", "cvv", "card")

  /** HTML input types that are never a login field. */
  private val SKIPPED_HTML_TYPES = setOf(
    "hidden", "submit", "button", "reset", "image", "checkbox", "radio", "file", "range", "color",
    "search", "date", "datetime-local", "month", "week", "time",
  )

  fun parse(roots: List<ViewSnapshot>): ParsedForm {
    val inputs = ArrayList<Candidate>()
    var domain: String? = null
    var scheme: String? = null
    fun walk(view: ViewSnapshot) {
      if (domain == null) domain = view.webDomain?.trim()?.lowercase()?.ifEmpty { null }
      if (scheme == null) scheme = view.webScheme?.trim()?.lowercase()?.takeIf { it == "http" || it == "https" }
      if (view.acceptsText && view.visible) inputs.add(Candidate(view, classify(view)))
      view.children.forEach(::walk)
    }
    roots.forEach(::walk)

    val kinds = inputs.map { it.kind }.toMutableList()
    // A password field with no username field found: the nearest text field before it is the username.
    val firstPassword = kinds.indexOf(FieldKind.PASSWORD)
    if (firstPassword > 0 && FieldKind.USERNAME !in kinds.subList(0, firstPassword)) {
      for (i in firstPassword - 1 downTo 0) {
        if (kinds[i] == null && isPlainTextField(inputs[i].view)) {
          kinds[i] = FieldKind.USERNAME
          break
        }
      }
    }
    val fields = inputs.indices.mapNotNull { i ->
      kinds[i]?.let { ParsedField(inputs[i].view.token, it, it == FieldKind.PASSWORD && declaresNewPassword(inputs[i].view)) }
    }
    return ParsedForm(fields, domain, scheme)
  }

  /** The app's autofill hint `newPassword` or the page's `autocomplete="new-password"`. */
  internal fun declaresNewPassword(view: ViewSnapshot): Boolean {
    if (view.autofillHints.any { it.lowercase() in NEW_PASSWORD_HINTS }) return true
    return view.htmlAttributes["autocomplete"]?.lowercase()?.split(' ', '\t')?.contains("new-password") == true
  }

  private class Candidate(val view: ViewSnapshot, val kind: FieldKind?)

  private fun isPlainTextField(view: ViewSnapshot): Boolean {
    val type = view.inputType
    if ((type and CLASS_MASK) != CLASS_TEXT && type != 0) return false
    if (view.htmlTag != null) {
      val htmlType = view.htmlAttributes["type"]?.lowercase()
      if (htmlType != null && htmlType !in setOf("text", "email", "tel", "")) return false
    }
    return !mentionsAny(view, EXCLUDED_WORDS)
  }

  /** The kind of one field, or null when it looks like nothing we fill. */
  internal fun classify(view: ViewSnapshot): FieldKind? {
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
    html["autocomplete"]?.lowercase()?.split(' ', '\t')?.forEach { token ->
      when (token) {
        "one-time-code" -> return FieldKind.ONE_TIME_CODE
        "current-password", "new-password" -> return FieldKind.PASSWORD
        "username", "email", "tel" -> return FieldKind.USERNAME
      }
    }
    if (htmlType == "password") return FieldKind.PASSWORD

    // 2. Names the developer gave the field: one-time code before password, so a numeric
    // "otp_password" field is not mistaken for the password.
    if (mentionsAny(view, EXCLUDED_WORDS) && !mentionsAny(view, OTP_WORDS)) return null
    if (mentionsAny(view, OTP_WORDS)) return FieldKind.ONE_TIME_CODE

    // 3. How the field is typed.
    val type = view.inputType
    val klass = type and CLASS_MASK
    val variation = type and VARIATION_MASK
    if (klass == CLASS_TEXT && (variation == TEXT_PASSWORD || variation == TEXT_VISIBLE_PASSWORD || variation == TEXT_WEB_PASSWORD)) {
      return FieldKind.PASSWORD
    }
    if (klass == CLASS_NUMBER && (variation and NUMBER_PASSWORD) != 0) return FieldKind.PASSWORD
    if (mentionsAny(view, PASSWORD_WORDS)) return FieldKind.PASSWORD
    if (klass == CLASS_TEXT && (variation == TEXT_EMAIL || variation == TEXT_WEB_EMAIL)) return FieldKind.USERNAME
    if (htmlType == "email") return FieldKind.USERNAME
    if (mentionsAny(view, USERNAME_WORDS)) return FieldKind.USERNAME
    if (klass == CLASS_PHONE && mentionsAny(view, listOf("phone", "mobile"))) return FieldKind.USERNAME
    return null
  }

  /** Whether any developer-given name of the view contains one of the words. */
  private fun mentionsAny(view: ViewSnapshot, words: List<String>): Boolean {
    val names = listOfNotNull(
      view.idEntry,
      view.hint,
      view.contentDescription,
      view.htmlAttributes["name"],
      view.htmlAttributes["id"],
      view.htmlAttributes["placeholder"],
      view.htmlAttributes["aria-label"],
    )
    return names.any { raw ->
      val name = raw.lowercase()
      words.any { name.contains(it) }
    }
  }
}
