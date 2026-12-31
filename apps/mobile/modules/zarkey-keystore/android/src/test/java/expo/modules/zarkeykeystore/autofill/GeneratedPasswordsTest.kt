package expo.modules.zarkeykeystore.autofill

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class GeneratedPasswordsTest {
  @get:Rule
  val folder = TemporaryFolder()

  private var clock = 1_000_000L

  private fun store(): GeneratedPasswords =
    GeneratedPasswords(File(folder.root, GeneratedPasswords.NAME), now = { clock })

  @Test
  fun aSubmittedPasswordMatchesItsRecordForTheSameAppOrDomain() {
    val store = store()
    val record = store.add("test.example.app", null, "Example/bob", "p@ss\"word", "bob")
    assertEquals(record, store.match("test.example.app", null, "p@ss\"word"))
    assertNull(store.match("test.example.app", null, "other"))
    assertNull(store.match("in.other.app", null, "p@ss\"word"))
    assertNull(store.match(null, "example.test", "p@ss\"word"))

    store.add(null, "example.test", "example.test/new-1", "web-pass", null)
    assertNotNull(store.match(null, "example.test", "web-pass"))
  }

  @Test
  fun theFileHoldsNeitherThePasswordNorTheUsername() {
    val store = store()
    store.add("test.example.app", null, "Example/new-261207-0100", "hunter2-secret", "carol-the-user")
    val text = File(folder.root, GeneratedPasswords.NAME).readText()
    assertFalse(text.contains("hunter2-secret"))
    assertFalse(text.contains("carol-the-user"))
    assertTrue(text.contains("\"pw\":\""))
  }

  @Test
  fun everyRecordGetsItsOwnSalt() {
    val store = store()
    val a = store.add("p", null, "a", "same", null)
    val b = store.add("p", null, "b", "same", null)
    assertNotEquals(a.salt, b.salt)
    assertNotEquals(a.passwordHash, b.passwordHash)
  }

  @Test
  fun aRecordExpiresAfterThirtyMinutesAndIsDroppedWhenRead() {
    val store = store()
    store.add("p", null, "a", "pw", null)
    clock += GeneratedPasswords.TTL_MS - 1
    assertNotNull(store.match("p", null, "pw"))
    clock += 2
    assertNull(store.match("p", null, "pw"))
    assertFalse(File(folder.root, GeneratedPasswords.NAME).readText().contains("\"id\""))
  }

  @Test
  fun sameLoginComparesTheUsernameWithoutKeepingIt() {
    val store = store()
    val withName = store.add("p", null, "a", "pw", "bob")
    assertTrue(store.sameLogin(withName, "bob"))
    assertTrue(store.sameLogin(withName, " bob "))
    assertFalse(store.sameLogin(withName, "alice"))
    assertFalse(store.sameLogin(withName, null))
    val without = store.add("p", null, "b", "pw2", null)
    assertTrue(store.sameLogin(without, null))
    assertTrue(store.sameLogin(without, ""))
    assertFalse(store.sameLogin(without, "bob"))
  }

  @Test
  fun dropRemovesOnlyThatRecord() {
    val store = store()
    val a = store.add("p", null, "a", "one", null)
    store.add("p", null, "b", "two", null)
    store.drop(a.id)
    assertNull(store.match("p", null, "one"))
    assertNotNull(store.match("p", null, "two"))
  }

  @Test
  fun clearForgetsEveryRecord() {
    val store = store()
    store.clear()
    store.add("p", null, "a", "one", null)
    File(folder.root, GeneratedPasswords.NAME + ".tmp").writeText("left behind")
    store.clear()
    assertFalse(File(folder.root, GeneratedPasswords.NAME).exists())
    assertFalse(File(folder.root, GeneratedPasswords.NAME + ".tmp").exists())
    assertNull(store.match("p", null, "one"))
  }

  @Test
  fun anUnsavedRecordStaysUnsavedAfterReading() {
    val store = store()
    store.add("p", null, "a", "pw", null, saved = false)
    assertFalse(store.match("p", null, "pw")!!.saved)
    store.add("p", null, "b", "pw2", null)
    assertTrue(store.match("p", null, "pw2")!!.saved)
  }

  @Test
  fun aBrokenFileReadsAsEmpty() {
    File(folder.root, GeneratedPasswords.NAME).writeText("{not json")
    assertNull(store().match("p", null, "pw"))
  }
}
