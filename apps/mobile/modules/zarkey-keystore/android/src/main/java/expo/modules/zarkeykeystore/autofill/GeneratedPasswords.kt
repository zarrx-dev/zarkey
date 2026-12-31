package expo.modules.zarkeykeystore.autofill

import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * A password Zarkey generated into another app's sign-up form and saved as an entry. Holds no
 * secret: the password and the username are only present as salted hashes, so the save prompt
 * that follows can tell "the account just generated" without the password being kept anywhere.
 */
data class GeneratedRecord(
  val id: String,
  /** Package of the app, or null for a web page. */
  val packageName: String?,
  /** Trusted web domain, or null for an app. */
  val domain: String?,
  /** Store path of the entry that was saved. */
  val path: String,
  /** Random per-record salt, hex. */
  val salt: String,
  /** SHA-256 of the salt and the password, hex. */
  val passwordHash: String,
  /** SHA-256 of the salt and the username the entry was saved with (empty when it had none), hex. */
  val loginHash: String,
  /** Creation time in milliseconds. */
  val at: Long,
  /** False when the entry could not be saved: the save prompt that follows then creates it. */
  val saved: Boolean = true,
)

/**
 * The pending generated passwords, in a small file of the app's private files. A record lives for
 * [TTL_MS] and expired ones are dropped whenever the file is read.
 *
 * File `generated-passwords.json`: `{"version":1,"items":[{"id":..,"pkg":..|null,"domain":..|null,
 * "path":..,"salt":..,"pw":..,"login":..,"saved":true,"at":..}]}`.
 */
class GeneratedPasswords(
  private val file: File,
  private val ttlMs: Long = TTL_MS,
  private val now: () -> Long = System::currentTimeMillis,
) {
  /** Where the records are written before they replace the file. */
  private val temp = File(file.parentFile, "${file.name}.tmp")

  /** Records the password just generated for an app or page. Returns the new record. */
  fun add(
    packageName: String?,
    domain: String?,
    path: String,
    password: String,
    username: String?,
    saved: Boolean = true,
  ): GeneratedRecord =
    synchronized(LOCK) {
      val salt = randomHex(16)
      val record = GeneratedRecord(
        id = randomHex(8),
        packageName = packageName?.takeIf { it.isNotEmpty() },
        domain = domain?.takeIf { it.isNotEmpty() },
        path = path,
        salt = salt,
        passwordHash = hash(salt, PASSWORD_TAG, password),
        loginHash = hash(salt, LOGIN_TAG, username.orEmpty().trim()),
        at = now(),
        saved = saved,
      )
      val items = (readLocked() + record).takeLast(MAX_ITEMS)
      writeLocked(items)
      record
    }

  /** The live record for this app or page whose password is `password`, or null. */
  fun match(packageName: String?, domain: String?, password: String): GeneratedRecord? = synchronized(LOCK) {
    val key = RecentFillStore.key(packageName, domain)
    readLocked().lastOrNull {
      RecentFillStore.key(it.packageName, it.domain) == key && it.passwordHash == hash(it.salt, PASSWORD_TAG, password)
    }
  }

  /** Whether the entry was saved with exactly this username (both empty counts as the same). */
  fun sameLogin(record: GeneratedRecord, username: String?): Boolean =
    record.loginHash == hash(record.salt, LOGIN_TAG, username.orEmpty().trim())

  fun drop(id: String) = synchronized(LOCK) {
    val items = readLocked()
    if (items.any { it.id == id }) writeLocked(items.filter { it.id != id })
  }

  /** Forgets every record: deletes the file, and a half-written copy of it. */
  fun clear() = synchronized(LOCK) {
    for (target in listOf(file, temp)) {
      if (target.exists() && !target.delete()) throw java.io.IOException("Could not delete the generated passwords file")
    }
  }

  /** Records still alive; expired ones are removed from the file. */
  private fun readLocked(): List<GeneratedRecord> {
    val all = parse(try { if (file.isFile) file.readText() else null } catch (e: java.io.IOException) { null })
    val limit = now() - ttlMs
    val live = all.filter { it.at > limit }
    if (live.size != all.size) {
      try { writeLocked(live) } catch (e: java.io.IOException) { /* dropped again on the next read */ }
    }
    return live
  }

  private fun writeLocked(items: List<GeneratedRecord>) {
    file.parentFile?.mkdirs()
    temp.writeText(toJson(items))
    if (!temp.renameTo(file)) {
      temp.delete()
      throw java.io.IOException("Could not replace the generated passwords file")
    }
  }

  companion object {
    /** How long a generated password is remembered. */
    const val TTL_MS = 30 * 60 * 1000L
    const val NAME = "generated-passwords.json"
    private const val MAX_ITEMS = 16
    private const val PASSWORD_TAG = "pw"
    private const val LOGIN_TAG = "login"
    private val LOCK = Any()
    private val random = SecureRandom()

    private fun randomHex(bytes: Int): String {
      val data = ByteArray(bytes)
      random.nextBytes(data)
      return data.joinToString("") { "%02x".format(it) }
    }

    internal fun hash(salt: String, tag: String, value: String): String {
      val digest = MessageDigest.getInstance("SHA-256")
      digest.update(salt.toByteArray(Charsets.UTF_8))
      digest.update(0)
      digest.update(tag.toByteArray(Charsets.UTF_8))
      digest.update(0)
      digest.update(value.toByteArray(Charsets.UTF_8))
      return digest.digest().joinToString("") { "%02x".format(it) }
    }

    internal fun parse(text: String?): List<GeneratedRecord> {
      if (text.isNullOrBlank()) return emptyList()
      return try {
        val root = MiniJson(text).readValue() as? Map<*, *> ?: return emptyList()
        (root["items"] as? List<*>).orEmpty().mapNotNull { item ->
          val map = item as? Map<*, *> ?: return@mapNotNull null
          GeneratedRecord(
            id = map["id"] as? String ?: return@mapNotNull null,
            packageName = map["pkg"] as? String,
            domain = map["domain"] as? String,
            path = map["path"] as? String ?: return@mapNotNull null,
            salt = map["salt"] as? String ?: return@mapNotNull null,
            passwordHash = map["pw"] as? String ?: return@mapNotNull null,
            loginHash = map["login"] as? String ?: return@mapNotNull null,
            at = (map["at"] as? Double)?.toLong() ?: return@mapNotNull null,
            saved = map["saved"] as? Boolean ?: true,
          )
        }
      } catch (e: IllegalArgumentException) {
        emptyList()
      }
    }

    internal fun toJson(items: List<GeneratedRecord>): String {
      val out = StringBuilder("{\"version\":1,\"items\":[")
      items.forEachIndexed { i, r ->
        if (i > 0) out.append(',')
        out.append("{\"id\":").append(quote(r.id))
        out.append(",\"pkg\":").append(r.packageName?.let { quote(it) } ?: "null")
        out.append(",\"domain\":").append(r.domain?.let { quote(it) } ?: "null")
        out.append(",\"path\":").append(quote(r.path))
        out.append(",\"salt\":").append(quote(r.salt))
        out.append(",\"pw\":").append(quote(r.passwordHash))
        out.append(",\"login\":").append(quote(r.loginHash))
        out.append(",\"saved\":").append(r.saved)
        out.append(",\"at\":").append(r.at).append('}')
      }
      return out.append("]}").toString()
    }

    private fun quote(text: String): String {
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
