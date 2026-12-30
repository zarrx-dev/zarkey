package expo.modules.zarkeykeystore.autofill

import android.app.Activity
import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import expo.modules.zarkeykeystore.AppIcons

/**
 * Whether installed browsers hand their forms to the phone's autofill service. Chromium browsers
 * say so through a content provider; others have none and their state stays unknown.
 * https://android-developers.googleblog.com/2025/02/chrome-3p-autofill-services-update.html
 */
internal object BrowserAutofill {
  private const val PROVIDER_SUFFIX = ".AutofillThirdPartyModeContentProvider"
  private const val PATH = "autofill_third_party_mode"
  private const val COLUMN = "autofill_third_party_state"

  /** The installed browsers of [TrustedBrowsers.ALLOWED]; `state` is "on", "off" or null. */
  fun states(context: Context): List<Map<String, String?>> =
    TrustedBrowsers.ALLOWED.keys.filter { isInstalled(context, it) }.map { packageName ->
      mapOf(
        "packageName" to packageName,
        "label" to (AppIcons.label(context, packageName) ?: packageName),
        "state" to state(context, packageName),
      )
    }

  /** Opens the browser's own autofill settings; false when it has no such screen. */
  fun openSettings(host: Activity, packageName: String): Boolean {
    if (!TrustedBrowsers.ALLOWED.containsKey(packageName)) return false
    val settings = Intent(Intent.ACTION_APPLICATION_PREFERENCES)
      .addCategory(Intent.CATEGORY_DEFAULT)
      .addCategory(Intent.CATEGORY_APP_BROWSER)
      .addCategory(Intent.CATEGORY_PREFERENCE)
      .setPackage(packageName)
    return try {
      host.startActivity(settings)
      true
    } catch (e: Exception) {
      false
    }
  }

  private fun isInstalled(context: Context, packageName: String): Boolean =
    try {
      context.packageManager.getApplicationInfo(packageName, 0).enabled
    } catch (e: Exception) {
      false
    }

  /** Null for anything but a clear answer: "off" is never guessed. */
  private fun state(context: Context, packageName: String): String? {
    val uri = Uri.Builder()
      .scheme(ContentResolver.SCHEME_CONTENT)
      .authority(packageName + PROVIDER_SUFFIX)
      .path(PATH)
      .build()
    return try {
      context.contentResolver.query(uri, arrayOf(COLUMN), null, null, null)?.use { cursor ->
        val column = cursor.getColumnIndex(COLUMN)
        if (column < 0 || !cursor.moveToFirst() || cursor.isNull(column)) {
          null
        } else if (cursor.getInt(column) == 0) {
          "off"
        } else {
          "on"
        }
      }
    } catch (e: Exception) {
      null
    }
  }
}
