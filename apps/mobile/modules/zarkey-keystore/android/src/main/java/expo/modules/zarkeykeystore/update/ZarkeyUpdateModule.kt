package expo.modules.zarkeykeystore.update

import android.app.Activity
import android.content.Context
import android.os.Build
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val PLAY_STORE = "com.android.vending"

/**
 * Google Play in-app updates. Only for installs made by Google Play; every failure reads as
 * "no update", so it can never get in the way of the app.
 */
class ZarkeyUpdateModule : Module() {
  private var cachedManager: AppUpdateManager? = null
  private var listener: InstallStateUpdatedListener? = null

  override fun definition() = ModuleDefinition {
    Name("ZarkeyUpdate")

    Events("onAppUpdateDownloaded")

    OnStartObserving {
      startListening()
    }

    OnStopObserving {
      stopListening()
    }

    OnDestroy {
      stopListening()
    }

    AsyncFunction("checkAppUpdate") { promise: Promise ->
      withInfo(
        onInfo = { _, info -> promise.resolve(describe(info)) },
        onFailure = { promise.resolve(null) },
      )
    }

    // An AppUpdateInfo can start only one flow, so a fresh one is fetched every time.
    AsyncFunction("startAppUpdate") { type: String, promise: Promise ->
      val updateType = when (type) {
        "flexible" -> AppUpdateType.FLEXIBLE
        "immediate" -> AppUpdateType.IMMEDIATE
        else -> null
      }
      if (updateType == null) {
        promise.resolve("failed")
      } else {
        withInfo(
          onInfo = { manager, info -> start(manager, info, updateType, promise) },
          onFailure = { promise.resolve("failed") },
        )
      }
    }

    // Installs a downloaded flexible update; Google Play then restarts the app.
    AsyncFunction("completeAppUpdate") { promise: Promise ->
      val manager = playManager()
      if (manager == null) {
        promise.resolve(false)
      } else {
        try {
          manager.completeUpdate()
            .addOnSuccessListener { promise.resolve(true) }
            .addOnFailureListener { promise.resolve(false) }
        } catch (e: Exception) {
          promise.resolve(false)
        }
      }
    }
  }

  /** The update manager, or null when Google Play did not install this app. */
  private fun playManager(): AppUpdateManager? {
    cachedManager?.let { return it }
    val context = appContext.reactContext?.applicationContext ?: return null
    return try {
      if (installer(context) == PLAY_STORE) {
        AppUpdateManagerFactory.create(context).also { cachedManager = it }
      } else {
        null
      }
    } catch (e: Exception) {
      null
    }
  }

  private fun installer(context: Context): String? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      context.packageManager.getInstallSourceInfo(context.packageName).installingPackageName
    } else {
      @Suppress("DEPRECATION")
      context.packageManager.getInstallerPackageName(context.packageName)
    }

  private fun withInfo(onInfo: (AppUpdateManager, AppUpdateInfo) -> Unit, onFailure: () -> Unit) {
    val manager = playManager()
    if (manager == null) {
      onFailure()
      return
    }
    try {
      manager.appUpdateInfo
        .addOnSuccessListener { onInfo(manager, it) }
        .addOnFailureListener { onFailure() }
    } catch (e: Exception) {
      onFailure()
    }
  }

  private fun describe(info: AppUpdateInfo): Map<String, Any>? {
    val downloaded = info.installStatus() == InstallStatus.DOWNLOADED
    val availability = info.updateAvailability()
    val inProgress = availability == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS
    if (!downloaded && !inProgress && availability != UpdateAvailability.UPDATE_AVAILABLE) return null
    return mapOf(
      "versionCode" to info.availableVersionCode(),
      "priority" to info.updatePriority(),
      "flexible" to info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE),
      "immediate" to info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE),
      "downloaded" to downloaded,
      "inProgress" to inProgress,
    )
  }

  private fun start(manager: AppUpdateManager, info: AppUpdateInfo, type: Int, promise: Promise) {
    val activity = appContext.currentActivity
    if (activity == null || !info.isUpdateTypeAllowed(type)) {
      promise.resolve("failed")
      return
    }
    try {
      manager.startUpdateFlow(info, activity, AppUpdateOptions.newBuilder(type).build())
        .addOnSuccessListener { code ->
          promise.resolve(
            when (code) {
              Activity.RESULT_OK -> "started"
              Activity.RESULT_CANCELED -> "cancelled"
              else -> "failed"
            },
          )
        }
        .addOnFailureListener { promise.resolve("failed") }
    } catch (e: Exception) {
      promise.resolve("failed")
    }
  }

  private fun startListening() {
    if (listener != null) return
    val manager = playManager() ?: return
    val downloads = InstallStateUpdatedListener { state ->
      if (state.installStatus() == InstallStatus.DOWNLOADED) sendEvent("onAppUpdateDownloaded")
    }
    try {
      manager.registerListener(downloads)
      listener = downloads
    } catch (e: Exception) {
      // checkAppUpdate still reports a downloaded update.
    }
  }

  private fun stopListening() {
    val current = listener ?: return
    listener = null
    try {
      cachedManager?.unregisterListener(current)
    } catch (e: Exception) {
      // It ends with the process anyway.
    }
  }
}
