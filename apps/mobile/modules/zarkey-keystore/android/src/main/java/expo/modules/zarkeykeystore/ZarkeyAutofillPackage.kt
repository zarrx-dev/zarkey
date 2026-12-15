package expo.modules.zarkeykeystore

import android.app.Activity
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.view.View
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/**
 * Keeps every view of the app's activity out of other autofill services: Zarkey is a password
 * manager, so its own screens must never be offered to another one. Autolinking picks this
 * package up from the module, so it survives `expo prebuild`.
 */
class ZarkeyAutofillPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context?): List<ReactActivityLifecycleListener> =
    listOf(AutofillOptOutListener())
}

private class AutofillOptOutListener : ReactActivityLifecycleListener {
  override fun onCreate(activity: Activity, savedInstanceState: Bundle?) = optOut(activity)

  override fun onResume(activity: Activity) = optOut(activity)

  private fun optOut(activity: Activity) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      activity.window.decorView.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
    }
  }
}
