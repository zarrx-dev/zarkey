package expo.modules.zarkeykeystore.autofill

import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

/**
 * Where an autofill dataset's authentication happens. A separate activity renders its own root
 * component (not an expo-router route: the router keeps one navigation state per JavaScript
 * runtime, shared with the main activity), so it starts locked, with its own session, and asks for
 * the fingerprint or passphrase on every fill even while the app is unlocked.
 *
 * The request arrives in the intent extras (see [AutofillContract]); JavaScript reads it with
 * `getAutofillRequest` and answers with `finishAutofill` or `cancelAutofill`. The result defaults
 * to cancelled, so leaving by back, home or a crash never fills anything.
 *
 * It uses React Native's delegate directly: Expo's wrapper lives in the app's `expo` project, which
 * depends on this module, and nothing here needs its hooks (the module finds the activity through
 * React Native's current activity).
 */
class AutofillActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Passphrase and vault screens: no screenshots, no recents preview.
    window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
    setResult(RESULT_CANCELED)
    // Registered before React starts, so the first render can already read the request; the
    // current activity of React Native is only set once the activity is resumed.
    current = this
    super.onCreate(null)
    // Zarkey's own screens are never offered to other autofill services.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      window.decorView.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
    }
  }

  override fun onDestroy() {
    if (current === this) current = null
    super.onDestroy()
  }

  override fun onStop() {
    super.onStop()
    // Going to the background ends the request: no unlocked screen is left behind.
    if (!isChangingConfigurations && !isFinishing) finish()
  }

  override fun getMainComponentName(): String = AutofillContract.COMPONENT_NAME

  override fun createReactActivityDelegate(): ReactActivityDelegate =
    DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  companion object {
    /** The live authentication activity, if any. */
    @Volatile
    var current: AutofillActivity? = null
      private set
  }
}
