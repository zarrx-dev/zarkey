package expo.modules.zarkeykeystore.autofill

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import java.security.MessageDigest

/** Signing certificate of an installed app, as the hash the autofill index stores. */
internal object AppCertificates {
  /**
   * SHA-256 of the app's signing certificate as 64 lower-case hex characters; with several signers
   * the hashes are sorted, joined with commas and hashed again. Null when the app is not installed
   * or not visible to this app.
   */
  fun sha256(context: Context, packageName: String): String? {
    val signatures = try {
      val manager = context.packageManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        manager.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
          .signingInfo?.apkContentsSigners
      } else {
        @Suppress("DEPRECATION")
        manager.getPackageInfo(packageName, PackageManager.GET_SIGNATURES).signatures
      }
    } catch (e: Exception) {
      null
    }
    if (signatures.isNullOrEmpty()) return null
    val hashes = signatures.map { hex(digest(it.toByteArray())) }.sorted()
    return if (hashes.size == 1) hashes[0] else hex(digest(hashes.joinToString(",").toByteArray()))
  }

  private fun digest(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)

  private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }
}
