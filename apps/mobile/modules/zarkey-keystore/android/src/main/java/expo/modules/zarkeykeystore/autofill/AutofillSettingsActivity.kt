package expo.modules.zarkeykeystore.autofill

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Opened from Android's autofill settings next to Zarkey. It starts the app's own activity (its
 * class differs per build variant) with a request to open the Autofill settings screen; the app's
 * JavaScript picks the route up with `takeLaunchRequest`.
 */
class AutofillSettingsActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val component = packageManager.getLaunchIntentForPackage(packageName)?.component
    if (component != null) {
      startActivity(
        Intent(AutofillContract.ACTION_OPEN_ROUTE)
          .setComponent(component)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          .putExtra(AutofillContract.EXTRA_ROUTE, AUTOFILL_ROUTE),
      )
    }
    finish()
  }

  private companion object {
    /** The Autofill settings screen's route in the app. */
    const val AUTOFILL_ROUTE = "/settings/autofill"
  }
}
