package expo.modules.zarkeykeystore.autofill

/** Where a login saved from another app or page goes in the New entry form. */
data class SaveTarget(
  /** Folder or site the entry starts in: the trusted web domain, else the app's name. */
  val path: String,
  /** The page origin for a trusted browser domain, else `androidapp://<package>`. */
  val url: String,
  /** The package to remember the entry for (the `app:` line); null for a web page. */
  val appPackage: String?,
)

/** The username and password typed into a form. Never logged. */
class SavedLogin(val username: String?, val password: String)

/** Rules for the save step. Pure, so they run in JVM unit tests. */
object SaveRules {
  // What is typed there is the phone's own hotspot or Wi-Fi password, not a login.
  private val NEVER_SAVED_PACKAGES = setOf("com.android.settings", "com.android.wifi.dialog")

  /** Whether anything typed or generated in the app may become an entry. */
  fun savesFrom(packageName: String?): Boolean = packageName !in NEVER_SAVED_PACKAGES

  /** A save is offered only for a form with a password field, and only while the setting is on. */
  fun offersSave(form: ParsedForm, settingOn: Boolean): Boolean =
    settingOn && form.tokens(FieldKind.PASSWORD).isNotEmpty()

  /**
   * Where the login goes. A web domain counts only when the caller already checked it is from a
   * trusted browser. For an app the web domain is untrusted, so the app's name stands in; without
   * a name, the package. Null when neither a domain nor a package is known.
   */
  fun target(trustedDomain: String?, webScheme: String?, packageName: String?, appLabel: String?): SaveTarget? {
    val domain = trustedDomain?.trim()?.trimEnd('.')?.lowercase()?.takeIf { it.isNotEmpty() }
    if (domain != null) {
      val scheme = if (webScheme == "http") "http" else "https"
      return SaveTarget(domain, "$scheme://$domain", null)
    }
    val pkg = packageName?.trim()?.takeIf { it.isNotEmpty() } ?: return null
    // A slash would split the name into folders.
    val name = appLabel?.replace('/', '-')?.replace('\\', '-')?.trim()?.takeIf { it.isNotEmpty() } ?: pkg
    return SaveTarget(name, "androidapp://$pkg", pkg)
  }

  /**
   * The values to save: the first non-empty username, and the first non-empty password (a sign-up
   * form asks twice, both the same), a new one before the current one. Null without a password.
   */
  fun login(form: ParsedForm, textOf: (token: Int) -> String?): SavedLogin? {
    fun first(tokens: List<Int>): String? =
      tokens.firstNotNullOfOrNull { textOf(it)?.takeIf { text -> text.isNotEmpty() } }
    // On a change-password screen the new password is the one to keep, not the current one.
    val password = first(form.generateTokens) ?: first(form.tokens(FieldKind.PASSWORD)) ?: return null
    return SavedLogin(first(form.tokens(FieldKind.USERNAME))?.trim()?.takeIf { it.isNotEmpty() }, password)
  }

  /** The values are exactly what was just filled from an entry, so there is nothing new to save. */
  fun isJustFilled(login: SavedLogin, recent: RecentFill?): Boolean {
    val digest = recent?.digest ?: return false
    return FillDigest.of(login.username, login.password) == digest
  }
}
