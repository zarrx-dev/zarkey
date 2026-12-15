package expo.modules.zarkeykeystore

import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.Drawable
import java.io.File
import java.io.FileOutputStream

/**
 * Launcher icons of installed apps, read locally through PackageManager and cached as PNG files.
 * Apps the system hides from this app (package visibility) are treated as not installed.
 */
internal object AppIcons {
  private const val SIZE_DP = 96
  private const val FOLDER = "app-icons-v2"
  private const val OLD_FOLDER = "app-icons"
  private val PACKAGE_NAME = Regex("^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z0-9_]+)+$")

  /** A file uri of the app's icon as a PNG, or null when the app is not installed or not visible. */
  fun fileUri(context: Context, packageName: String): String? {
    if (!PACKAGE_NAME.matches(packageName)) return null
    val manager = context.packageManager
    val updated = try {
      manager.getPackageInfo(packageName, 0).lastUpdateTime
    } catch (e: PackageManager.NameNotFoundException) {
      return null
    } catch (e: Exception) {
      0L
    }
    File(context.cacheDir, OLD_FOLDER).takeIf { it.exists() }?.deleteRecursively()
    val folder = File(context.cacheDir, FOLDER).apply { mkdirs() }
    val file = File(folder, "$packageName-$updated.png")
    if (file.exists() && file.length() > 0) return "file://${file.absolutePath}"

    val drawable = try {
      manager.getApplicationIcon(packageName)
    } catch (e: Exception) {
      return null
    }
    return try {
      val bitmap = render(drawable, (SIZE_DP * context.resources.displayMetrics.density).toInt())
      val temp = File(folder, "$packageName-$updated.tmp")
      FileOutputStream(temp).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
      bitmap.recycle()
      if (!temp.renameTo(file)) {
        temp.delete()
        return null
      }
      // Older renderings of the same app are no longer needed.
      folder.listFiles { f -> f.name.startsWith("$packageName-") && f != file }?.forEach { it.delete() }
      "file://${file.absolutePath}"
    } catch (e: Exception) {
      null
    }
  }

  /** The app's user-visible name, or null when the app is not installed or not visible. */
  fun label(context: Context, packageName: String): String? {
    if (!PACKAGE_NAME.matches(packageName)) return null
    val manager = context.packageManager
    return try {
      manager.getApplicationLabel(manager.getApplicationInfo(packageName, 0)).toString().trim().ifEmpty { null }
    } catch (e: Exception) {
      null
    }
  }

  private fun render(drawable: Drawable, size: Int): Bitmap {
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    // An adaptive icon insets its own layers and applies the system mask inside its bounds,
    // so it is drawn at exactly the bitmap size like any other drawable.
    drawable.setBounds(0, 0, size, size)
    drawable.draw(canvas)
    return bitmap
  }
}
