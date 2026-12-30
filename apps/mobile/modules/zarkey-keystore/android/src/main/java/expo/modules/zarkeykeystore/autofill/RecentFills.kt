package expo.modules.zarkeykeystore.autofill

import java.io.File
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
 * What the service remembers about the last fills, for a few minutes: the one-time code step and
 * the save step both need to know "the entry that was just filled here". Keyed by package, and by
 * the trusted web domain too when there is one.
 *
 * Android may end the process between two sign-in steps, so with a file attached the key, entry
 * path, code flag and time are written to it: `{"version":1,"items":[{"key":..,"path":..,
 * "hasCode":true,"at":..}]}`. The digest is derived from a password and stays in memory only.
 */
class RecentFillStore(
  private val ttlMs: Long = TTL_MS,
  private val now: () -> Long = System::currentTimeMillis,
  private var file: File? = null,
) {
  private val items = LinkedHashMap<String, RecentFill>()
  private var loaded = false

  /** Where the records are kept, set once; later calls change nothing. */
  @Synchronized
  fun attach(target: File) {
    if (file == null) file = target
  }

  @Synchronized
  fun remember(key: String, path: String, hasCode: Boolean, digest: String?) {
    load()
    prune()
    items.remove(key)
    items[key] = RecentFill(path, hasCode, digest, now())
    trim()
    save()
  }

  /** The fill for `key`, or null when there is none or it is older than the time limit. */
  @Synchronized
  fun get(key: String): RecentFill? {
    dropExpired()
    return items[key]
  }

  /** Removes expired records from memory and file; the file goes when none is left. Never throws. */
  @Synchronized
  fun dropExpired() {
    load()
    if (prune()) save()
  }

  /** Forgets every fill and deletes the file. */
  @Synchronized
  fun clear() {
    items.clear()
    // Nothing is read back afterwards, even if the file could not be deleted.
    loaded = file != null
    save()
  }

  /** Drops expired records, and those from the future (the clock was changed). */
  private fun prune(): Boolean {
    val time = now()
    val limit = time - ttlMs
    return items.values.removeAll { it.at <= limit || it.at > time }
  }

  private fun trim() {
    while (items.size > MAX_ITEMS) items.remove(items.keys.first())
  }

  /** Reads the file once; what is already in memory is newer and wins. */
  private fun load() {
    val source = file ?: return
    if (loaded) return
    loaded = true
    val newer = LinkedHashMap(items)
    items.clear()
    items.putAll(read(source))
    newer.forEach { (key, fill) ->
      items.remove(key)
      items[key] = fill
    }
    trim()
  }

  /** An unreadable or broken file counts as empty: a fill never fails because of it. */
  private fun read(source: File): Map<String, RecentFill> {
    val records = LinkedHashMap<String, RecentFill>()
    try {
      if (!source.isFile) return records
      val root = MiniJson(source.readText()).readValue() as? Map<*, *> ?: return records
      for (item in (root["items"] as? List<*>).orEmpty()) {
        val map = item as? Map<*, *> ?: continue
        val key = map["key"] as? String ?: continue
        val path = map["path"] as? String ?: continue
        val hasCode = map["hasCode"] as? Boolean ?: continue
        val at = (map["at"] as? Double)?.toLong() ?: continue
        records[key] = RecentFill(path, hasCode, null, at)
      }
    } catch (e: Exception) {
      records.clear()
    }
    return records
  }

  /** Replaces the file in one step, or deletes it when nothing is left. */
  private fun save() {
    val target = file ?: return
    try {
      val temp = File(target.parentFile, "${target.name}.tmp")
      if (items.isEmpty()) {
        temp.delete()
        target.delete()
        return
      }
      target.parentFile?.mkdirs()
      temp.writeText(toJson())
      if (!temp.renameTo(target)) temp.delete()
    } catch (e: Exception) {
      // The memory copy still serves this process.
    }
  }

  private fun toJson(): String =
    items.entries.joinToString(",", "{\"version\":1,\"items\":[", "]}") { (key, fill) ->
      "{\"key\":${AutofillIndex.quote(key)},\"path\":${AutofillIndex.quote(fill.path)}," +
        "\"hasCode\":${fill.hasCode},\"at\":${fill.at}}"
    }

  companion object {
    /** How long a filled entry stays available for its one-time code. */
    const val TTL_MS = 5 * 60 * 1000L
    /** File name inside the app's private no-backup directory. */
    const val NAME = "autofill-recent.json"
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
   * The inputs to offer the code on: the screen's code fields, else its possible code box, which
   * counts only when there is a fill to take the code from (`recent` as [entryFor] returns it).
   */
  fun codeTokens(form: ParsedForm, recent: RecentFill?): List<Int> {
    val declared = form.tokens(FieldKind.ONE_TIME_CODE)
    if (declared.isNotEmpty()) return declared
    return if (recent == null) emptyList() else listOfNotNull(form.possibleCodeToken)
  }

  /**
   * What goes into each box of a split code: one digit per box when the counts match, else the
   * whole code into the first box only (null leaves a box alone).
   */
  fun boxValues(code: String, boxes: Int): List<String?> {
    if (code.length == boxes && code.all { it.isDigit() }) return code.map { it.toString() }
    return List(boxes) { if (it == 0) code else null }
  }

  /** Second line of the "One-time code" dataset: the entry's name and its site. */
  fun subtitle(path: String, domain: String?, appLabel: String?): String {
    val name = EntryMatcher.title(path)
    val site = domain ?: EntryMatcher.siteSegment(path) ?: appLabel
    return if (site.isNullOrBlank()) name else "$name, $site"
  }
}
