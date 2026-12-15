package expo.modules.zarkeykeystore.autofill

import java.security.MessageDigest

/** The entry that was just filled into an app or page. Names and a digest only, no secret. */
data class RecentFill(
  /** Store path of the filled entry. */
  val path: String,
  /** The entry has a one-time code line. */
  val hasCode: Boolean,
  /** [FillDigest] of the username and password that were filled, or null. */
  val digest: String?,
  /** Time the fill ended, in the store's clock. */
  val at: Long,
)

/**
 * What the service remembers about the last fills, in memory only and for a few minutes: the
 * one-time code step and the save step both need to know "the entry that was just filled here".
 * Keyed by package, and by the trusted web domain too when there is one. Nothing is persisted.
 */
class RecentFillStore(
  private val ttlMs: Long = TTL_MS,
  private val now: () -> Long = System::currentTimeMillis,
) {
  private val items = LinkedHashMap<String, RecentFill>()

  @Synchronized
  fun remember(key: String, path: String, hasCode: Boolean, digest: String?) {
    prune()
    items.remove(key)
    items[key] = RecentFill(path, hasCode, digest, now())
    while (items.size > MAX_ITEMS) items.remove(items.keys.first())
  }

  /** The fill for `key`, or null when there is none or it is older than the time limit. */
  @Synchronized
  fun get(key: String): RecentFill? {
    prune()
    return items[key]
  }

  @Synchronized
  fun clear() = items.clear()

  private fun prune() {
    val limit = now() - ttlMs
    items.values.removeAll { it.at <= limit }
  }

  companion object {
    /** How long a filled entry stays available for its one-time code. */
    const val TTL_MS = 5 * 60 * 1000L
    private const val MAX_ITEMS = 16

    /** One shared store for the service and the authentication activity (one process). */
    val shared = RecentFillStore()

    fun key(packageName: String?, domain: String?): String =
      "${packageName.orEmpty()}|${domain.orEmpty().trim().lowercase()}"
  }
}

/** A digest of the filled values, so "the same values again" can be told without keeping them. */
object FillDigest {
  fun of(username: String?, password: String?): String? {
    if (password.isNullOrEmpty()) return null
    val bytes = MessageDigest.getInstance("SHA-256")
      .digest("${username.orEmpty()}\u0000$password".toByteArray(Charsets.UTF_8))
    return bytes.joinToString("") { "%02x".format(it) }
  }
}

/** Decisions about one-time codes after a fill. */
object OtpFollowUp {
  /**
   * The recent fill to offer a code for: it must have a one-time code line and its entry must
   * still be in the store.
   */
  fun entryFor(recent: RecentFill?, entryPaths: Collection<String>): RecentFill? {
    if (recent == null || !recent.hasCode) return null
    return recent.takeIf { it.path in entryPaths }
  }

  /**
   * Whether the code is copied to the clipboard right after the password fill: the entry has one
   * and the fill's screen has no code field to offer it in.
   */
  fun copyToClipboard(hasCode: Boolean, screenHadCodeField: Boolean): Boolean =
    hasCode && !screenHadCodeField

  /** Second line of the "One-time code" dataset: the entry's name and its site. */
  fun subtitle(path: String, domain: String?, appLabel: String?): String {
    val name = EntryMatcher.title(path)
    val site = domain ?: EntryMatcher.siteSegment(path) ?: appLabel
    return if (site.isNullOrBlank()) name else "$name, $site"
  }
}
