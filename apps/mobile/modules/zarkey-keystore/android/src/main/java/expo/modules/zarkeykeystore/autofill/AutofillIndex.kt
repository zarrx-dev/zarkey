package expo.modules.zarkeykeystore.autofill

/** One remembered app: its signing certificate (null until first filled on this phone) and entries. */
data class IndexedApp(
  /** SHA-256 of the signing certificate, 64 lower-case hex characters. */
  val certificate: String?,
  /** Store paths of the entries remembered for the app, without `.gpg`. */
  val paths: List<String>,
)

/**
 * What the autofill service knows about apps without decrypting anything.
 *
 * File `autofill-index.json` in the app's private files directory:
 * `{"version":1,"apps":{"<package>":{"cert":"<sha256 hex>"|null,"paths":["work/site.com/alice"]}}}`.
 * Holds names only, no secrets. The data class is immutable; every change returns a new index.
 */
data class AutofillIndex(val apps: Map<String, IndexedApp> = emptyMap()) {
  /** Replaces the package list of an entry: `app` null removes the entry from every app. */
  fun withEntryApp(path: String, app: String?): AutofillIndex {
    val next = LinkedHashMap<String, IndexedApp>()
    for ((pkg, indexed) in apps) {
      val paths = if (pkg == app) indexed.paths else indexed.paths.filter { it != path }
      // An app keeps its certificate even with no entries; it is dropped only when it never had one.
      if (paths.isNotEmpty() || indexed.certificate != null) next[pkg] = indexed.copy(paths = paths)
    }
    if (app != null) {
      val existing = next[app]
      next[app] = if (existing == null) {
        IndexedApp(null, listOf(path))
      } else if (path in existing.paths) {
        existing
      } else {
        existing.copy(paths = existing.paths + path)
      }
    }
    return AutofillIndex(next)
  }

  /** Moves an entry to a new path; `to` null deletes it. */
  fun withRenamed(from: String, to: String?): AutofillIndex {
    val next = LinkedHashMap<String, IndexedApp>()
    for ((pkg, indexed) in apps) {
      val paths = indexed.paths.mapNotNull { if (it == from) to else it }.distinct()
      next[pkg] = indexed.copy(paths = paths)
    }
    return AutofillIndex(next)
  }

  /** Records the certificate seen now for an app that has an entry here. */
  fun withCertificate(app: String, certificate: String): AutofillIndex {
    val existing = apps[app] ?: return this
    return AutofillIndex(apps + (app to existing.copy(certificate = certificate)))
  }

  /** Remembers `path` for `app` with its current certificate, replacing any earlier certificate. */
  fun withRemembered(app: String, path: String, certificate: String?): AutofillIndex {
    val added = withEntryApp(path, app)
    return if (certificate == null) added else added.withCertificate(app, certificate)
  }

  fun toJson(): String {
    val out = StringBuilder("{\"version\":1,\"apps\":{")
    apps.entries.sortedBy { it.key }.forEachIndexed { i, (pkg, app) ->
      if (i > 0) out.append(',')
      out.append(quote(pkg)).append(":{\"cert\":")
      out.append(app.certificate?.let { quote(it) } ?: "null")
      out.append(",\"paths\":[")
      app.paths.forEachIndexed { j, path ->
        if (j > 0) out.append(',')
        out.append(quote(path))
      }
      out.append("]}")
    }
    return out.append("}}").toString()
  }

  companion object {
    /** The index in `text`, or an empty one when the text is missing or not an index. */
    fun fromJson(text: String?): AutofillIndex {
      if (text.isNullOrBlank()) return AutofillIndex()
      return try {
        val root = MiniJson(text).readValue() as? Map<*, *> ?: return AutofillIndex()
        val apps = root["apps"] as? Map<*, *> ?: return AutofillIndex()
        val parsed = LinkedHashMap<String, IndexedApp>()
        for ((pkg, value) in apps) {
          val app = value as? Map<*, *> ?: continue
          val paths = (app["paths"] as? List<*>)?.filterIsInstance<String>() ?: emptyList()
          val cert = (app["cert"] as? String)?.lowercase()?.takeIf { it.length == 64 }
          if (pkg is String) parsed[pkg] = IndexedApp(cert, paths)
        }
        AutofillIndex(parsed)
      } catch (e: IllegalArgumentException) {
        AutofillIndex()
      }
    }

    internal fun quote(text: String): String {
      val out = StringBuilder("\"")
      for (c in text) {
        when {
          c == '"' -> out.append("\\\"")
          c == '\\' -> out.append("\\\\")
          c < ' ' -> out.append("\\u%04x".format(c.code))
          else -> out.append(c)
        }
      }
      return out.append('"').toString()
    }
  }
}

/** A small JSON reader (objects, arrays, strings, numbers, booleans, null) so the index needs no library. */
internal class MiniJson(private val text: String) {
  private var pos = 0

  fun readValue(): Any? {
    skip()
    val value = value()
    skip()
    require(pos == text.length) { "Trailing text" }
    return value
  }

  private fun skip() {
    while (pos < text.length && text[pos].isWhitespace()) pos++
  }

  private fun peek(): Char {
    require(pos < text.length) { "Unexpected end" }
    return text[pos]
  }

  private fun value(): Any? {
    skip()
    return when (peek()) {
      '{' -> obj()
      '[' -> arr()
      '"' -> str()
      't' -> literal("true", true)
      'f' -> literal("false", false)
      'n' -> literal("null", null)
      else -> number()
    }
  }

  private fun literal(word: String, result: Any?): Any? {
    require(text.startsWith(word, pos)) { "Bad literal" }
    pos += word.length
    return result
  }

  private fun number(): Double {
    val start = pos
    while (pos < text.length && (text[pos].isDigit() || text[pos] in "+-.eE")) pos++
    require(pos > start) { "Bad number" }
    return text.substring(start, pos).toDoubleOrNull() ?: throw IllegalArgumentException("Bad number")
  }

  private fun str(): String {
    require(peek() == '"') { "Expected string" }
    pos++
    val out = StringBuilder()
    while (true) {
      val c = peek()
      pos++
      when (c) {
        '"' -> return out.toString()
        '\\' -> {
          val e = peek()
          pos++
          when (e) {
            '"', '\\', '/' -> out.append(e)
            'n' -> out.append('\n')
            't' -> out.append('\t')
            'r' -> out.append('\r')
            'b' -> out.append('\b')
            'f' -> out.append('\u000c')
            'u' -> {
              require(pos + 4 <= text.length) { "Bad escape" }
              out.append(text.substring(pos, pos + 4).toInt(16).toChar())
              pos += 4
            }
            else -> throw IllegalArgumentException("Bad escape")
          }
        }
        else -> out.append(c)
      }
    }
  }

  private fun arr(): List<Any?> {
    pos++
    val items = ArrayList<Any?>()
    skip()
    if (peek() == ']') {
      pos++
      return items
    }
    while (true) {
      items.add(value())
      skip()
      when (peek()) {
        ',' -> pos++
        ']' -> {
          pos++
          return items
        }
        else -> throw IllegalArgumentException("Expected , or ]")
      }
    }
  }

  private fun obj(): Map<String, Any?> {
    pos++
    val map = LinkedHashMap<String, Any?>()
    skip()
    if (peek() == '}') {
      pos++
      return map
    }
    while (true) {
      skip()
      val key = str()
      skip()
      require(peek() == ':') { "Expected :" }
      pos++
      map[key] = value()
      skip()
      when (peek()) {
        ',' -> pos++
        '}' -> {
          pos++
          return map
        }
        else -> throw IllegalArgumentException("Expected , or }")
      }
    }
  }
}
