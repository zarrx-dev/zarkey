package expo.modules.zarkeykeystore.autofill

/**
 * Browsers whose reported web domain can be believed. Any app can put any `webDomain` on its own
 * views, so a domain is used only when the requesting package is one of these AND its signing
 * certificate is one of the listed digests (a sideloaded app reusing a browser's package name
 * is not trusted). From every other package the domain is ignored.
 *
 * Source of every digest: Google's privileged-apps list for passkeys,
 * https://www.gstatic.com/gpm-passkeys-privileged-apps/apps.json (`cert_fingerprint_sha256`, the
 * "release" signatures only, lower-cased, no colons), fetched 2026-12-06. Debug and userdebug
 * signatures are left out on purpose. Digests have the same form as [AppCertificates.sha256]
 * gives for a single-signer app.
 */
object TrustedBrowsers {
  private const val CHROME_BETA_DEV = "3d7a1223019aa39d9ea0e3436ab7c0896bfb4fb679f4de5fe7c23f326c8f994a"
  private const val BRAVE = "9c2db70513515fdbfbbc585b3edf3d7123d4dc67c94ffd306361c1d79bbf18ac"
  private const val FIREFOX = "a78b62a5165b4494b2fead9e76a280d22d937fee6251aece599446b2ea319b04"
  private const val EDGE = "01e1999710a82c2749b4d50c445dc85d670b6136089d0a766a73827c82a1eac9"
  private const val SAMSUNG = "34df0e7a9f1cf1892e45c056b4973cd81ccf148a4050d11aea4ac5a65f900a42"
  private const val VIVALDI = "e8a78544655ba8c09817f732768f5689b1662ec4b2bc5a0bc0ec138d33ca3d1e"

  /** Package name to the signing-certificate digests accepted for it. */
  val ALLOWED: Map<String, Set<String>> = mapOf(
    // Chrome: stable, beta, dev, canary.
    "com.android.chrome" to setOf("f0fd6c5b410f25cb25c3b53346c8972fae30f8ee7411df910480ad6b2d60db83"),
    "com.chrome.beta" to setOf("da633d34b69e63ae2103b49d53ce052fc5f7f3c53aab94fdc2a208bdfd14249c", CHROME_BETA_DEV),
    "com.chrome.dev" to setOf("9044ee5fee4bbc5e21dd44665431c4eb1f1f71a32716a0bc927bcbb39233cabf", CHROME_BETA_DEV),
    "com.chrome.canary" to setOf("2019dfa1fb23efbf70c5bcd1443c5beab04f3f2ff4366e9ac1e3457639a24cfc"),
    // Brave: release, beta, nightly.
    "com.brave.browser" to setOf(BRAVE),
    "com.brave.browser_beta" to setOf(BRAVE),
    "com.brave.browser_nightly" to setOf(BRAVE),
    // Firefox: release, beta, nightly (org.mozilla.fenix), and the older nightly package.
    "org.mozilla.firefox" to setOf(FIREFOX),
    "org.mozilla.firefox_beta" to setOf(FIREFOX),
    "org.mozilla.fenix" to setOf("5004779088e7f988d5bc5cc5f8798febf4f8cd084a1b2a46efd4c8ee4aeaf211"),
    "org.mozilla.fennec_aurora" to setOf("bc0488838d06f4ca6bf32386daab0dd8ebcf3e7730787459f62fb3cd14a1baaa"),
    // Microsoft Edge: stable, beta, dev, canary.
    "com.microsoft.emmx" to setOf(EDGE),
    "com.microsoft.emmx.beta" to setOf(EDGE),
    "com.microsoft.emmx.dev" to setOf(EDGE),
    "com.microsoft.emmx.canary" to setOf(EDGE),
    // Samsung Internet: stable and beta.
    "com.sec.android.app.sbrowser" to setOf(SAMSUNG),
    "com.sec.android.app.sbrowser.beta" to setOf(SAMSUNG),
    // Vivaldi: stable and snapshot.
    "com.vivaldi.browser" to setOf(VIVALDI),
    "com.vivaldi.browser.snapshot" to setOf(VIVALDI),
    // DuckDuckGo.
    "com.duckduckgo.mobile.android" to setOf("bb7bb31c573c46a1da7fc5c528a6acf432108456feec50810c7f33694eb3d2d4"),
  )

  fun isTrusted(packageName: String?, certificate: String?): Boolean {
    if (packageName == null || certificate == null) return false
    return ALLOWED[packageName]?.contains(certificate.lowercase()) == true
  }

  /** The web domain when the package is a trusted browser, else null. */
  fun trustedDomain(webDomain: String?, packageName: String?, certificate: String?): String? =
    webDomain?.takeIf { it.isNotBlank() && isTrusted(packageName, certificate) }
}
