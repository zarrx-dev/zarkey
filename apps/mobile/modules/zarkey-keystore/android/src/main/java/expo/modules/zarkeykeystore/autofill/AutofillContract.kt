package expo.modules.zarkeykeystore.autofill

/** Extras that carry one autofill request from the service to the authentication activity. */
internal object AutofillContract {
  private const val PREFIX = "expo.modules.zarkeykeystore.autofill."

  /** [MODE_FILL], [MODE_SEARCH] or [MODE_OTP]. */
  const val EXTRA_MODE = PREFIX + "MODE"
  const val MODE_FILL = "fill"
  const val MODE_SEARCH = "search"

  /** Fill the one-time code of the entry that was just filled into this app or page. */
  const val MODE_OTP = "otp"

  /** Generate a password for a sign-up or change-password screen; nothing is decrypted. */
  const val MODE_GENERATE = "generate"

  /**
   * Extras of [MODE_GENERATE]: where the new entry goes (as [SaveTarget]) and the username that
   * was already typed into the form, if any. The username travels only to Zarkey's own activity.
   */
  const val EXTRA_TARGET_PATH = PREFIX + "TARGET_PATH"
  const val EXTRA_TARGET_URL = PREFIX + "TARGET_URL"
  const val EXTRA_TARGET_APP = PREFIX + "TARGET_APP"
  const val EXTRA_USERNAME = PREFIX + "USERNAME"

  /** Boolean: the screen being filled has a one-time-code field of its own. */
  const val EXTRA_CODE_FIELD = PREFIX + "CODE_FIELD"

  /** Boolean, in [MODE_OTP]: the fields are one box per digit. */
  const val EXTRA_SPLIT_CODE = PREFIX + "SPLIT_CODE"

  /** Store path of the entry to fill, in fill mode. */
  const val EXTRA_PATH = PREFIX + "PATH"

  /** `ArrayList<AutofillId>` of the fields to fill, parallel to [EXTRA_KINDS]. */
  const val EXTRA_IDS = PREFIX + "IDS"

  /** `ArrayList<String>` of [FieldKind] names. */
  const val EXTRA_KINDS = PREFIX + "KINDS"

  /** Package of the app being filled, if any. */
  const val EXTRA_PACKAGE = PREFIX + "PACKAGE"

  /** Web domain of the page being filled, if any. */
  const val EXTRA_DOMAIN = PREFIX + "DOMAIN"

  /**
   * Save to Zarkey, answered in the transparent autofill activity so nothing visible appears:
   * [MODE_SAVE_LOGIN] saves the login typed into another app, [MODE_UPDATE_GENERATED] corrects
   * the entry of the password Zarkey just generated. Extras are the `EXTRA_SAVE_*` ones; the
   * second also has the record and the entry's current path.
   */
  const val MODE_SAVE_LOGIN = "saveLogin"
  const val MODE_UPDATE_GENERATED = "updateGenerated"
  const val EXTRA_GENERATED_ID = PREFIX + "GENERATED_ID"
  const val EXTRA_GENERATED_PATH = PREFIX + "GENERATED_PATH"

  /**
   * Intent actions that start the app itself (not the autofill activity): the prefilled New entry
   * form after a background save failed, or a route to open. They are not MAIN/LAUNCHER, so a
   * running app gets them in `onNewIntent`.
   */
  const val ACTION_SAVE_LOGIN = PREFIX + "SAVE_LOGIN"
  const val ACTION_OPEN_ROUTE = PREFIX + "OPEN_ROUTE"

  /** Extra of [ACTION_SAVE_LOGIN]: why the background save failed, `exists`, `hasLogin` or `failed`. */
  const val EXTRA_SAVE_ERROR = PREFIX + "SAVE_ERROR"

  /** Extras of the save modes. The password travels only here, to Zarkey's own activity. */
  const val EXTRA_SAVE_USERNAME = PREFIX + "SAVE_USERNAME"
  const val EXTRA_SAVE_PASSWORD = PREFIX + "SAVE_PASSWORD"
  const val EXTRA_SAVE_PATH = PREFIX + "SAVE_PATH"
  const val EXTRA_SAVE_URL = PREFIX + "SAVE_URL"
  const val EXTRA_SAVE_APP = PREFIX + "SAVE_APP"

  /** Extra of [ACTION_OPEN_ROUTE]: an app route such as `/settings/autofill`. */
  const val EXTRA_ROUTE = PREFIX + "ROUTE"

  /** Route name the app's JavaScript registers for the authentication screen. */
  const val COMPONENT_NAME = "zarkey-autofill"

  /** The store folder inside the app's private files, as the app builds it (`appPaths.store`). */
  const val STORE_FOLDER = "store"
}
