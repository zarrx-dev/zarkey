package expo.modules.zarkeykeystore.autofill

import java.io.File

/**
 * The part of the app's `settings.json` the service reads. The app writes the whole file through
 * the Rust core; unknown or missing keys fall back to the defaults, as the core does.
 */
object AutofillSettings {
  /** Name of the file inside the app's private files directory. */
  const val FILE_NAME = "settings.json"

  /** "Offer to save new logins": on unless the file says exactly `false`. */
  fun offerSaveLogins(text: String?): Boolean {
    if (text.isNullOrBlank()) return true
    return try {
      val root = MiniJson(text).readValue() as? Map<*, *> ?: return true
      (root["offer_save_logins"] as? Boolean) ?: true
    } catch (e: IllegalArgumentException) {
      true
    }
  }

  fun offerSaveLogins(file: File): Boolean =
    offerSaveLogins(try { if (file.isFile) file.readText() else null } catch (e: java.io.IOException) { null })
}
