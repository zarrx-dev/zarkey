package expo.modules.zarkeykeystore.autofill

/**
 * Matching of screens to entries from file names alone, mirroring the vault list's rule in
 * `src/lib/entry-path.ts` (looksLikeSite, siteIndex). Nothing here decrypts anything.
 */
object EntryMatcher {
  private val SITE_LIKE = Regex("^[A-Za-z0-9_-]+(\\.[A-Za-z0-9_-]+)*\\.[A-Za-z]{2,}$")

  /** Whether a path segment looks like a website or an Android package name. */
  fun looksLikeSite(segment: String): Boolean = SITE_LIKE.matches(segment)

  /** Index of the last folder segment that looks like a website or app, or -1 when none does. */
  fun siteIndex(parts: List<String>): Int {
    for (i in parts.size - 2 downTo 0) {
      if (looksLikeSite(parts[i])) return i
    }
    return -1
  }

  /**
   * The website segment of an entry path, or null. Like the vault list: the last folder that looks
   * like a website; an entry that is only a file name is its own site.
   */
  fun siteSegment(path: String): String? {
    val parts = path.split('/')
    if (parts.size == 1) return parts[0].takeIf { looksLikeSite(it) }
    val index = siteIndex(parts)
    return if (index >= 0) parts[index] else null
  }

  /** Whether `domain` is the site or one of its subdomains: accounts.google.com matches google.com. */
  fun matchesDomain(domain: String, site: String): Boolean {
    val d = bare(domain)
    val s = bare(site)
    if (d.isEmpty() || s.isEmpty()) return false
    return d == s || d.endsWith(".$s")
  }

  private fun bare(host: String): String = host.trim().trimEnd('.').lowercase().removePrefix("www.")

  /** Entries whose site matches the web domain, in path order. */
  fun matchDomain(domain: String, entryPaths: List<String>): List<String> =
    entryPaths.filter { path -> siteSegment(path)?.let { matchesDomain(domain, it) } == true }.sorted()

  /**
   * Entries remembered for an app. An indexed certificate that differs from the app's current one
   * means the app was replaced by another signer: nothing is offered. No indexed certificate yet
   * (the pairing came from another device) offers the entries and the first fill records it.
   */
  fun matchApp(
    packageName: String,
    currentCertificate: String?,
    index: AutofillIndex,
    entryPaths: List<String>,
  ): List<String> {
    val app = index.apps[packageName] ?: return emptyList()
    if (app.certificate != null && app.certificate != currentCertificate) return emptyList()
    val existing = entryPaths.toHashSet()
    return app.paths.filter { it in existing }.sorted()
  }

  /**
   * Matches for a screen. A web domain from a trusted browser decides alone; otherwise the app's
   * remembered entries.
   * Own packages never match.
   */
  fun suggest(
    webDomain: String?,
    packageName: String?,
    currentCertificate: String?,
    index: AutofillIndex,
    entryPaths: List<String>,
    ownPackages: Set<String> = OWN_PACKAGES,
  ): List<String> {
    if (packageName != null && packageName in ownPackages) return emptyList()
    // A domain reported by any app but a known, correctly signed browser is ignored.
    val domain = TrustedBrowsers.trustedDomain(webDomain, packageName, currentCertificate)
    if (domain != null) return matchDomain(domain, entryPaths)
    if (packageName.isNullOrBlank()) return emptyList()
    return matchApp(packageName, currentCertificate, index, entryPaths)
  }

  val OWN_PACKAGES: Set<String> = setOf("com.zarrx.zarkey", "com.zarrx.zarkey.dev")

  /** Title of a dataset: the entry's last path segment. */
  fun title(path: String): String = path.substringAfterLast('/')

  /** Subtitle of a dataset: the path without its last segment, empty for a top-level entry. */
  fun subtitle(path: String): String = if ('/' in path) path.substringBeforeLast('/') else ""
}
