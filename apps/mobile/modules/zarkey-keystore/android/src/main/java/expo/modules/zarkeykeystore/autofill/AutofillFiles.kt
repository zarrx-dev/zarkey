package expo.modules.zarkeykeystore.autofill

import java.io.File

/** Reads the names of the entries in the pass store. Never opens an entry. */
object StoreFiles {
  private const val EXT = ".gpg"

  /** Store-relative entry paths without `.gpg`, sorted; hidden files and folders are skipped. */
  fun list(root: File): List<String> {
    val out = ArrayList<String>()
    if (root.isDirectory) walk(root, "", out)
    out.sort()
    return out
  }

  private fun walk(dir: File, prefix: String, out: MutableList<String>) {
    val items = dir.listFiles() ?: return
    for (item in items) {
      val name = item.name
      if (name.startsWith(".")) continue
      if (item.isDirectory) {
        walk(item, "$prefix$name/", out)
      } else if (name.endsWith(EXT) && name.length > EXT.length && item.isFile) {
        out.add(prefix + name.removeSuffix(EXT))
      }
    }
  }
}

/** The index file, shared by the service and the app module in one process. */
class IndexFile(private val file: File) {
  /** Where a new index is written before it replaces the file. */
  private val temp = File(file.parentFile, "${file.name}.tmp")

  fun read(): AutofillIndex = synchronized(LOCK) { readLocked() }

  /** Forgets every app: deletes the file, and a half-written copy of it. */
  fun clear() = synchronized(LOCK) {
    for (target in listOf(file, temp)) {
      if (target.exists() && !target.delete()) throw java.io.IOException("Could not delete the autofill index")
    }
  }

  /** Applies `change`, and writes the file only when the result differs. Returns the new index. */
  fun update(change: (AutofillIndex) -> AutofillIndex): AutofillIndex = synchronized(LOCK) {
    val before = readLocked()
    val after = change(before)
    if (after != before) {
      file.parentFile?.mkdirs()
      temp.writeText(after.toJson())
      if (!temp.renameTo(file)) {
        temp.delete()
        throw java.io.IOException("Could not replace the autofill index")
      }
    }
    after
  }

  private fun readLocked(): AutofillIndex =
    AutofillIndex.fromJson(if (file.isFile) file.readText() else null)

  companion object {
    private val LOCK = Any()

    /** File name inside the app's private files directory. */
    const val NAME = "autofill-index.json"
  }
}
