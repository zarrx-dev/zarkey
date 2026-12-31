package expo.modules.zarkeykeystore.autofill

/**
 * Tells a login box that only mentions a one-time code from a box that wants the code. English
 * only, and only for texts the user reads: developer names like `otp_password` mean a code.
 */
internal object CodeWording {
  // "One-time password" is a code, not a password.
  private val ONE_TIME_PASSWORD = Regex("one[^a-z0-9/]*time[^a-z0-9/]*(password|passwd|pwd|passcode)")
  private val E_MAIL = Regex("\\be[-_ ]mail")
  private val SEPARATORS = Regex("[^a-z0-9]+")

  private val PASSWORD = "(${FieldParser.PASSWORD_WORDS.joinToString("|")})"
  // The repeat is bounded: an unlimited repeat of a group overflows the stack on a long text.
  private val PASSWORD_ALTERNATIVE =
    Regex("\\b$PASSWORD or\\b|\\bor (your |a |an |the |login |account ){0,3}$PASSWORD\\b")

  // A web page controls these texts, and the wording of a box is at its start.
  private const val MAX_TEXT_LENGTH = 200

  // What follows the thing to type when a code is only the reason for typing it.
  private val CODE_TO_COME = Regex(
    "\\b(to (get|receive|send|log ?in|sign ?in)" +
      "|for (a |an |the |your )?(otp|one time|verification)" +
      "|we (will |ll |shall )?(send|text|email|sms)" +
      "|((a|an) )?(one time |verification )?(otp|code) will be sent)\\b",
  )
  private val NAMED_CODE = Regex("otp|code|2fa")
  private val LEAD_IN = setOf("enter", "type", "input", "your", "the", "a", "an", "please", "registered", "valid", "digit")

  /**
   * What a text that names a one-time code really asks to be typed: PASSWORD when a password is
   * offered as an alternative, USERNAME when it is an email or mobile number that the code is
   * then sent to, null when neither is clear.
   */
  fun asks(text: String): FieldKind? {
    val words = text.take(MAX_TEXT_LENGTH)
      .lowercase()
      .replace(ONE_TIME_PASSWORD, " otp ")
      .replace(E_MAIL, "email")
      .replace("/", " or ")
      .replace(SEPARATORS, " ")
      .trim()
    if (PASSWORD_ALTERNATIVE.containsMatchIn(words)) return FieldKind.PASSWORD
    val before = CODE_TO_COME.find(words)?.let { words.substring(0, it.range.first) } ?: return null
    if (NAMED_CODE.containsMatchIn(before)) return null
    val first = before.split(' ').firstOrNull { it !in LEAD_IN && it.toIntOrNull() == null } ?: return null
    return if (FieldParser.USERNAME_WORDS.any { first.contains(it) }) FieldKind.USERNAME else null
  }
}
