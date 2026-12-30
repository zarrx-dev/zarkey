package expo.modules.zarkeyscanner

/**
 * A code stays in view for many frames. Lets each text through at once, then again only after
 * [intervalMs], so that a code JavaScript refused at first can still be accepted later.
 *
 * Every text is timed on its own: two codes in view do not keep resetting each other.
 * Not thread safe; use from one thread.
 */
internal class RepeatFilter(private val intervalMs: Long) {
  private val sent = HashMap<String, Long>()

  fun accept(text: String, nowMs: Long): Boolean {
    // Codes hold secrets: forget each one as soon as it may be sent again.
    sent.values.removeAll { nowMs - it >= intervalMs }
    if (sent.containsKey(text)) return false
    sent[text] = nowMs
    return true
  }
}
