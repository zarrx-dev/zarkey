package expo.modules.zarkeykeystore.autofill

/** Card boxes, masked boxes that are no password, and which password box is which. */
internal object BoxRules {
  // Card codes and id numbers, as whole words; the extension's NOT_PASSWORD_NAME.
  private val NOT_PASSWORD_NAME = Regex(
    "(?<![a-z])((card|cc)?(cvv2?|cvc2?)|csc|cvn|ccv|ssn|tin|card[ _-]?(security[ _-]?)?(code|number|num|no))(?![a-z])",
  )
  // With a card number on the screen; the extension's CARD_CODE_BESIDE_NUMBER.
  private val CARD_CODE_BESIDE_NUMBER = listOf("cvv", "cvc")
  // A security answer, a bank's memorable word included; the extension's ANSWER_NAME.
  private val ANSWER_WORDS = listOf("answer", "memorable")
  // The second of three password boxes asks for the first one again.
  private val SAYS_AGAIN = Regex("confirm|repeat|retype|re type|again|verify")

  private const val SECRET = "password|passwd|passcode|pass|pwd|pw"
  // "Current password", "old pwd", "password (current)"; the extension's SAYS_CURRENT.
  private val SAYS_CURRENT =
    Regex("(current|existing|\\bold) ?(account |login )?($SECRET)|($SECRET) ?(current|existing|old\\b)")
  private val SAYS_NEW = Regex("\\bnew ?(account |login )?($SECRET)|($SECRET) ?new\\b")
  private val NEW_WORD = Regex("\\bnew\\b")

  /** The page's `cc-*` autocomplete or the app's `creditCard...` autofill hint. */
  fun hasCardHint(view: ViewSnapshot): Boolean =
    view.autocompleteTokens.any { it.startsWith("cc-") } ||
      view.autofillHints.any { it.lowercase().startsWith("creditcard") }

  /**
   * A masked box for a card code, an id number, a security answer (a memorable word too) or one
   * character of a PIN. Only the developer's names are read, as the extension does. `cardScreen`
   * says the screen has a card number box.
   */
  fun isMaskedButNoPassword(view: ViewSnapshot, cardScreen: Boolean): Boolean {
    val masked = view.htmlAttributes["type"]?.lowercase() == "password" || FieldParser.isPasswordInput(view)
    if (!masked) return false
    if (view.lengthLimit == 1) return true
    val names = FieldParser.developerNames(view)
      .joinToString(" ")
      .replace(FieldParser.CAMEL_HUMP, " ")
      .lowercase()
    if (NOT_PASSWORD_NAME.containsMatchIn(names)) return true
    // "passwordAnswer" and the like are passwords.
    if (ANSWER_WORDS.any { it in names } && FieldParser.PASSWORD_WORDS.none { it in names }) return true
    if (!cardScreen) return false
    val words = names.replace(FieldParser.NOT_LETTERS, " ")
    return (CARD_CODE_BESIDE_NUMBER + FieldParser.SECURITY_CODE_WORDS).any { it in words }
  }

  /** The box for the password in use now, on a screen that changes it. */
  fun isCurrentPassword(view: ViewSnapshot): Boolean =
    !FieldParser.declaresNewPassword(view) &&
      ("current-password" in view.autocompleteTokens || said(view) == Said.CURRENT)

  /** The same by its words alone. */
  fun saysCurrentPassword(view: ViewSnapshot): Boolean =
    !FieldParser.declaresNewPassword(view) && said(view) == Said.CURRENT

  /** The box's names or label say "new password". */
  fun saysNewPassword(view: ViewSnapshot): Boolean = said(view) == Said.NEW

  /**
   * The first of three or more password boxes that follow each other, none of them current, is
   * the current one, as the extension takes it within a form. Android has no forms, so any other
   * box ends a run, except a masked one that is no password. Not when the first is new, or the
   * second asks for it again: that is a sign-up with one more secret.
   */
  fun firstsOfThree(views: List<ViewSnapshot>, kinds: List<FieldKind?>, cardScreen: Boolean): Set<Int> {
    val runs = mutableListOf(mutableListOf<ViewSnapshot>())
    views.forEachIndexed { i, view ->
      if (kinds[i] == FieldKind.PASSWORD) {
        runs.last().add(view)
      } else if (!isMaskedButNoPassword(view, cardScreen)) {
        runs.add(mutableListOf())
      }
    }
    return runs
      .filter { run ->
        run.size >= 3 && run.none { isCurrentPassword(it) } &&
          !FieldParser.declaresNewPassword(run[0]) && !saysNewPassword(run[0]) &&
          shownAndGiven(run[1]).none { SAYS_AGAIN.containsMatchIn(it) }
      }
      .map { it[0].token }
      .toSet()
  }

  private enum class Said { CURRENT, NEW }

  /** Which password the first text that says either one means. */
  private fun said(view: ViewSnapshot): Said? {
    for (words in shownAndGiven(view)) {
      val current = SAYS_CURRENT.find(words)
      // "New password, not your current password" is the new field.
      if (current != null) {
        return if (NEW_WORD.containsMatchIn(words.substring(0, current.range.first))) Said.NEW else Said.CURRENT
      }
      if (SAYS_NEW.containsMatchIn(words)) return Said.NEW
    }
    return null
  }

  /** Every name and the label, as lower case words, the most telling first. */
  private fun shownAndGiven(view: ViewSnapshot): List<String> = FieldParser.givenNames(view, withLabel = true)
    .map { it.replace(FieldParser.CAMEL_HUMP, " ").lowercase().replace(FieldParser.NOT_LETTERS, " ") }
}
