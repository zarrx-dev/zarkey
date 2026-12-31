package expo.modules.zarkeykeystore.autofill

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.service.autofill.Dataset
import android.view.autofill.AutofillId
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillValue
import android.widget.Toast
import androidx.core.content.IntentCompat
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.zarkeykeystore.AppIcons
import java.io.File

/**
 * What the app's JavaScript needs from autofill: the request the authentication activity was
 * started for, the answer, the local index of remembered apps, the autofill switch of Android and
 * the requests that start the app itself (a login to save, a route to open). Holds no secrets of
 * its own; the values given to [finishAutofill] go straight into the dataset and are not logged.
 */
class ZarkeyAutofillModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw CodedException("ERR_NO_CONTEXT", "No app context", null)

  private val indexFile: IndexFile
    get() = IndexFile(File(context.filesDir, IndexFile.NAME))

  private val recentFills: RecentFillStore
    get() = RecentFillStore.shared.also { it.attach(File(context.noBackupFilesDir, RecentFillStore.NAME)) }

  private val activity: Activity?
    get() = AutofillActivity.current

  override fun definition() = ModuleDefinition {
    Name("ZarkeyAutofill")

    // Sent when the running app is started again by the save step or the settings button.
    Events("onLaunchRequest")

    OnNewIntent { intent ->
      if (isLaunchRequest(intent)) {
        // The intent that opened the app now is this one, so takeLaunchRequest finds it.
        appContext.currentActivity?.intent = intent
        sendEvent("onLaunchRequest")
      }
    }

    // The request behind the current autofill activity, or null when the app was opened normally.
    Function("getAutofillRequest") {
      val intent = activity?.intent
      val mode = intent?.getStringExtra(AutofillContract.EXTRA_MODE)
      if (activity !is AutofillActivity || intent == null || mode == null) return@Function null
      val packageName = intent.getStringExtra(AutofillContract.EXTRA_PACKAGE)
      val domain = intent.getStringExtra(AutofillContract.EXTRA_DOMAIN)
      val label = when {
        domain != null -> domain
        packageName != null -> AppIcons.label(context, packageName) ?: packageName
        else -> ""
      }
      val kinds = intent.getStringArrayListExtra(AutofillContract.EXTRA_KINDS) ?: arrayListOf<String>()
      mapOf(
        "mode" to mode,
        "path" to intent.getStringExtra(AutofillContract.EXTRA_PATH),
        "packageName" to packageName,
        "webDomain" to domain,
        "label" to label,
        "kinds" to kinds,
        "hasCodeField" to intent.getBooleanExtra(AutofillContract.EXTRA_CODE_FIELD, false),
        "hasPasswordField" to (FieldKind.PASSWORD.name in kinds),
        // Generate mode only: where the new entry goes and the username already typed.
        "targetPath" to intent.getStringExtra(AutofillContract.EXTRA_TARGET_PATH),
        "targetUrl" to intent.getStringExtra(AutofillContract.EXTRA_TARGET_URL),
        "targetApp" to intent.getStringExtra(AutofillContract.EXTRA_TARGET_APP),
        "username" to intent.getStringExtra(AutofillContract.EXTRA_USERNAME),
        // Save modes only: the login to save and, for the generated entry, which one to correct.
        "savePath" to intent.getStringExtra(AutofillContract.EXTRA_SAVE_PATH),
        "saveUrl" to intent.getStringExtra(AutofillContract.EXTRA_SAVE_URL),
        "saveApp" to intent.getStringExtra(AutofillContract.EXTRA_SAVE_APP),
        "saveUsername" to intent.getStringExtra(AutofillContract.EXTRA_SAVE_USERNAME),
        "savePassword" to intent.getStringExtra(AutofillContract.EXTRA_SAVE_PASSWORD),
        "generatedId" to intent.getStringExtra(AutofillContract.EXTRA_GENERATED_ID),
        "generatedPath" to intent.getStringExtra(AutofillContract.EXTRA_GENERATED_PATH),
      )
    }

    // A background save failed: opens the prefilled New entry form in the app with the request of
    // this activity and the reason, then ends this activity. The password never passes through
    // JavaScript on the way.
    Function("openSaveForm") { error: String ->
      val host = activity as? AutofillActivity ?: throw CodedException("ERR_NO_REQUEST", "No autofill request", null)
      val request = host.intent
      val component = context.packageManager.getLaunchIntentForPackage(context.packageName)?.component
        ?: throw CodedException("ERR_NO_LAUNCH", "No launch component", null)
      val form = Intent(AutofillContract.ACTION_SAVE_LOGIN)
        .setComponent(component)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        .putExtra(AutofillContract.EXTRA_SAVE_ERROR, error)
        .putExtra(AutofillContract.EXTRA_SAVE_PATH, request.getStringExtra(AutofillContract.EXTRA_SAVE_PATH))
        .putExtra(AutofillContract.EXTRA_SAVE_URL, request.getStringExtra(AutofillContract.EXTRA_SAVE_URL))
        .putExtra(AutofillContract.EXTRA_SAVE_APP, request.getStringExtra(AutofillContract.EXTRA_SAVE_APP))
        .putExtra(AutofillContract.EXTRA_SAVE_USERNAME, request.getStringExtra(AutofillContract.EXTRA_SAVE_USERNAME))
        .putExtra(AutofillContract.EXTRA_SAVE_PASSWORD, request.getStringExtra(AutofillContract.EXTRA_SAVE_PASSWORD))
      host.runOnUiThread {
        host.startActivity(form)
        host.setResult(Activity.RESULT_CANCELED)
        host.finish()
      }
      Unit
    }

    // The password just generated and saved as an entry, kept as salted hashes for 30 minutes so
    // the save prompt that follows is recognised. For the app or page of the current request.
    // `saved` false: the entry could not be saved, and the save prompt that follows creates it.
    Function("rememberGeneratedPassword") { path: String, password: String, username: String?, saved: Boolean ->
      val host = activity as? AutofillActivity ?: throw CodedException("ERR_NO_REQUEST", "No autofill request", null)
      val intent = host.intent
      generatedPasswords.add(
        intent.getStringExtra(AutofillContract.EXTRA_PACKAGE),
        intent.getStringExtra(AutofillContract.EXTRA_DOMAIN),
        path,
        password,
        username,
        saved,
      )
      Unit
    }

    // The record is done with (the entry was corrected, or nothing needed correcting).
    Function("dropGeneratedPassword") { id: String ->
      generatedPasswords.drop(id)
      Unit
    }

    // Puts the values into the requested fields and ends the activity with the dataset as result.
    // Keys of `values` are field kinds: USERNAME, PASSWORD, ONE_TIME_CODE. Missing or empty ones are skipped.
    // `path` is the entry that was filled and `hasCode` whether it has a one-time code line: the
    // service keeps both for a few minutes so the next screen can offer the code.
    Function("finishAutofill") { values: Map<String, String?>, path: String?, hasCode: Boolean ->
      val host = activity as? AutofillActivity ?: throw CodedException("ERR_NO_REQUEST", "No autofill request", null)
      val intent = host.intent
      val ids = IntentCompat.getParcelableArrayListExtra(intent, AutofillContract.EXTRA_IDS, AutofillId::class.java)
      val kinds = intent.getStringArrayListExtra(AutofillContract.EXTRA_KINDS)
      if (ids == null || kinds == null || ids.size != kinds.size) {
        throw CodedException("ERR_NO_REQUEST", "The request has no fields", null)
      }
      val dataset = Dataset.Builder()
      var filled = 0
      // A split code's request holds only its boxes, in order.
      val boxes = if (intent.getBooleanExtra(AutofillContract.EXTRA_SPLIT_CODE, false)) {
        OtpFollowUp.boxValues(values[FieldKind.ONE_TIME_CODE.name].orEmpty(), ids.size)
      } else {
        null
      }
      ids.forEachIndexed { i, id ->
        val value = if (boxes != null) boxes[i] else values[kinds[i]]
        if (!value.isNullOrEmpty()) {
          dataset.setValue(id, AutofillValue.forText(value))
          filled++
        }
      }
      if (filled == 0) throw CodedException("ERR_NOTHING_TO_FILL", "Nothing to fill", null)
      captureCertificate(intent)
      rememberFill(intent, values, path, hasCode)
      host.runOnUiThread {
        host.setResult(
          Activity.RESULT_OK,
          Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, dataset.build()),
        )
        host.finish()
      }
    }

    // The store is being removed: what was filled from it, the apps remembered for its entries and
    // the passwords generated into it are forgotten, on disk too. One failing leaves the rest to
    // run and the removal to go on.
    Function("forgetStore") {
      runCatching { recentFills.clear() }
      runCatching { indexFile.clear() }
      runCatching { generatedPasswords.clear() }
      Unit
    }

    // Ends the activity without filling.
    Function("cancelAutofill") {
      (activity as? AutofillActivity)?.let { host ->
        host.runOnUiThread {
          host.setResult(Activity.RESULT_CANCELED)
          host.finish()
        }
      }
      Unit
    }

    // Keeps the index in step with the `app:` line of an entry that was just decrypted:
    // `appPackage` null or empty means the entry has none.
    AsyncFunction("indexSyncEntry") { path: String, appPackage: String? ->
      val app = appPackage?.trim()?.ifEmpty { null }
      indexFile.update { it.withEntryApp(path, app) }
      Unit
    }

    // An entry was renamed or moved; `to` null means it was deleted.
    AsyncFunction("indexRenameEntry") { from: String, to: String? ->
      indexFile.update { it.withRenamed(from, to) }
      Unit
    }

    // Remembers an entry for an app and records the app's signing certificate as it is now.
    AsyncFunction("indexRemember") { path: String, appPackage: String ->
      val certificate = AppCertificates.sha256(context, appPackage)
      indexFile.update { it.withRemembered(appPackage, path, certificate) }
      Unit
    }

    // Every remembered pairing: one item per app and entry path.
    Function("indexList") {
      indexFile.read().apps.entries.sortedBy { it.key }.flatMap { (pkg, app) ->
        app.paths.sorted().map { path -> mapOf("packageName" to pkg, "path" to path) }
      }
    }

    // Whether Zarkey's own autofill service is the one Android uses.
    Function("isAutofillEnabled") {
      autofillManager()?.hasEnabledAutofillServices() == true
    }

    // Opens Android's "Autofill service" picker with Zarkey preselected, or the phone's settings.
    Function("requestAutofillService") {
      val host = appContext.currentActivity ?: throw CodedException("ERR_NO_ACTIVITY", "No activity", null)
      val request = Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE, Uri.parse("package:${context.packageName}"))
      try {
        host.startActivity(request)
      } catch (e: ActivityNotFoundException) {
        host.startActivity(Intent(Settings.ACTION_SETTINGS))
      }
    }

    // Turns Zarkey's own service off (Android only lets an app do this for itself).
    Function("disableAutofillService") {
      autofillManager()?.disableAutofillServices()
      Unit
    }

    // Chrome has no public intent for its autofill settings, so Chrome itself is opened.
    // Returns false when no Chrome is installed.
    Function("openChrome") {
      val host = appContext.currentActivity ?: throw CodedException("ERR_NO_ACTIVITY", "No activity", null)
      val launch = CHROME_PACKAGES.firstNotNullOfOrNull { host.packageManager.getLaunchIntentForPackage(it) }
      if (launch == null) {
        false
      } else {
        host.startActivity(launch)
        true
      }
    }

    // Installed browsers and whether each hands its forms to the autofill service.
    AsyncFunction("getBrowserAutofillStates") { ->
      BrowserAutofill.states(context)
    }

    // The browser's own autofill settings; false when it cannot be opened.
    Function("openBrowserAutofillSettings") { packageName: String ->
      val host = appContext.currentActivity ?: return@Function false
      BrowserAutofill.openSettings(host, packageName)
    }

    // Sends Zarkey's task to the back so the app that showed the save prompt comes to the front;
    // the state of Zarkey is kept.
    Function("moveTaskToBack") {
      val host = appContext.currentActivity ?: return@Function false
      host.runOnUiThread { host.moveTaskToBack(true) }
      true
    }

    // A short Android toast; the only feedback of a login saved in the background.
    Function("showToast") { text: String ->
      val host = appContext.currentActivity ?: return@Function false
      host.runOnUiThread { Toast.makeText(host.applicationContext, text, Toast.LENGTH_SHORT).show() }
      true
    }

    // The request that started the running app (a login to save, a route to open), once.
    Function("takeLaunchRequest") {
      val host = appContext.currentActivity ?: return@Function null
      val intent = host.intent ?: return@Function null
      when (intent.action) {
        AutofillContract.ACTION_SAVE_LOGIN -> {
          val request = mapOf(
            "kind" to "save",
            "path" to intent.getStringExtra(AutofillContract.EXTRA_SAVE_PATH),
            "url" to intent.getStringExtra(AutofillContract.EXTRA_SAVE_URL),
            "appPackage" to intent.getStringExtra(AutofillContract.EXTRA_SAVE_APP),
            "username" to intent.getStringExtra(AutofillContract.EXTRA_SAVE_USERNAME),
            "password" to intent.getStringExtra(AutofillContract.EXTRA_SAVE_PASSWORD),
            "error" to intent.getStringExtra(AutofillContract.EXTRA_SAVE_ERROR),
          )
          consume(intent)
          request
        }
        AutofillContract.ACTION_OPEN_ROUTE -> {
          val request = mapOf("kind" to "route", "route" to intent.getStringExtra(AutofillContract.EXTRA_ROUTE))
          consume(intent)
          request
        }
        else -> null
      }
    }
  }

  private fun isLaunchRequest(intent: Intent): Boolean =
    intent.action == AutofillContract.ACTION_SAVE_LOGIN ||
      intent.action == AutofillContract.ACTION_OPEN_ROUTE

  private val generatedPasswords: GeneratedPasswords
    get() = GeneratedPasswords(File(context.filesDir, GeneratedPasswords.NAME))

  /** The request is answered once: the intent no longer carries it, so a restart does not repeat it. */
  private fun consume(intent: Intent) {
    intent.action = Intent.ACTION_MAIN
    intent.removeExtra(AutofillContract.EXTRA_SAVE_ERROR)
    intent.removeExtra(AutofillContract.EXTRA_SAVE_PATH)
    intent.removeExtra(AutofillContract.EXTRA_SAVE_URL)
    intent.removeExtra(AutofillContract.EXTRA_SAVE_APP)
    intent.removeExtra(AutofillContract.EXTRA_SAVE_USERNAME)
    intent.removeExtra(AutofillContract.EXTRA_SAVE_PASSWORD)
    intent.removeExtra(AutofillContract.EXTRA_ROUTE)
  }

  private fun autofillManager(): AutofillManager? = context.getSystemService(AutofillManager::class.java)

  /** Keeps what the next screen and the save step need to know about this fill, for a few minutes. */
  private fun rememberFill(intent: Intent, values: Map<String, String?>, path: String?, hasCode: Boolean) {
    // A code fill changes nothing about which entry was filled.
    if (intent.getStringExtra(AutofillContract.EXTRA_MODE) == AutofillContract.MODE_OTP || path == null) return
    val key = RecentFillStore.key(
      intent.getStringExtra(AutofillContract.EXTRA_PACKAGE),
      intent.getStringExtra(AutofillContract.EXTRA_DOMAIN),
    )
    recentFills.remember(key, path, hasCode, FillDigest.of(values["USERNAME"], values["PASSWORD"]))
  }

  /** First fill of an app remembered on another device: record the certificate now seen. */
  private fun captureCertificate(intent: Intent) {
    val packageName = intent.getStringExtra(AutofillContract.EXTRA_PACKAGE) ?: return
    if (intent.getStringExtra(AutofillContract.EXTRA_DOMAIN) != null) return
    val certificate = AppCertificates.sha256(context, packageName) ?: return
    try {
      indexFile.update { index ->
        if (index.apps[packageName]?.certificate == null) index.withCertificate(packageName, certificate) else index
      }
    } catch (e: Exception) {
      // The fill itself is not blocked by an index that cannot be written.
    }
  }

  private companion object {
    val CHROME_PACKAGES = listOf("com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.chrome.canary")
  }
}
