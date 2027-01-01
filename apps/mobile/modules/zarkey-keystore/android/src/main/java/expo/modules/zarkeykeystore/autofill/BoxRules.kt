package expo.modules.zarkeykeystore.autofill

/** Card boxes, masked boxes that are no password, and which password box is which. */
internal object BoxRules {
  // Card codes and id numbers, as whole words; the extension's NOT_PASSWORD_NAME.
  private val NOT_PASSWORD_NAME =
    Regex("(?<![a-z])(cvv2?|cvc2?|csc|cvn|ccv|ssn|tin|card[ _-]?(security[ _-]?)?(code|number|num|no))(?![a-z])")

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
   * A masked box for a card code, an id number, a security answer or one character of a PIN.
   * Only the developer's names are read, as the extension does.
   */
  fun isMaskedButNoPassword(view: ViewSnapshot): Boolean {
    val masked = view.htmlAttributes["type"]?.lowercase() == "password" || FieldParser.isPasswordInput(view)
    if (!masked) return false
    if (view.lengthLimit == 1) return true
    val names = listOfNotNull(view.idEntry, view.htmlAttributes["name"], view.htmlAttributes["id"])
      .joinToString(" ")
      .replace(FieldParser.CAMEL_HUMP, " ")
      .lowercase()
    // "passwordAnswer" and the like are passwords.
    return NOT_PASSWORD_NAME.containsMatchIn(names) ||
      ("answer" in names && FieldParser.PASSWORD_WORDS.none { it in names })
  }

  /** The box for the password in use now, on a screen that changes it. */
  fun isCurrentPassword(view: ViewSnapshot): Boolean {
    if (FieldParser.declaresNewPassword(view)) return false
    if ("current-password" in view.autocompleteTokens) return true
    return shownAndGiven(view).any { words ->
      val match = SAYS_CURRENT.find(words)
      // "New password, not your current password" is the new field.
      match != null && !NEW_WORD.containsMatchIn(words.substring(0, match.range.first))
    }
  }

  /** The box's names or label say "new password". */
  fun saysNewPassword(view: ViewSnapshot): Boolean = shownAndGiven(view).any { SAYS_NEW.containsMatchIn(it) }

  /** Every name and the label, as lower case words. */
  private fun shownAndGiven(view: ViewSnapshot): List<String> = FieldParser.givenNames(view, withLabel = true)
    .map { it.replace(FieldParser.CAMEL_HUMP, " ").lowercase().replace(FieldParser.NOT_LETTERS, " ") }
}
