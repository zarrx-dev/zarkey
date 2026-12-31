package expo.modules.zarkeykeystore.autofill

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class OtpFollowUpTest {
  @get:Rule
  val folder = TemporaryFolder()

  private var clock = 1_000_000L
  private val store = RecentFillStore(ttlMs = 5 * 60 * 1000L, now = { clock })

  @Test
  fun keyIsPackageAndTrustedDomain() {
    assertEquals("test.example.app|", RecentFillStore.key("test.example.app", null))
    assertEquals("com.android.chrome|accounts.google.com", RecentFillStore.key("com.android.chrome", "Accounts.Google.com"))
    assertNotEquals(
      RecentFillStore.key("com.android.chrome", "google.com"),
      RecentFillStore.key("com.android.chrome", "github.com"),
    )
  }

  @Test
  fun aFillIsKeptForFiveMinutesOnly() {
    val key = RecentFillStore.key("com.android.chrome", "google.com")
    store.remember(key, "google.com/alice", true, null)
    clock += 4 * 60 * 1000L
    assertEquals("google.com/alice", store.get(key)?.path)
    clock += 2 * 60 * 1000L
    assertNull(store.get(key))
  }

  @Test
  fun aFillForAnotherAppOrDomainIsNotFound() {
    store.remember(RecentFillStore.key("com.android.chrome", "google.com"), "google.com/alice", true, null)
    assertNull(store.get(RecentFillStore.key("com.android.chrome", "github.com")))
    assertNull(store.get(RecentFillStore.key("test.example.app", null)))
    assertNotNull(store.get(RecentFillStore.key("com.android.chrome", "google.com")))
  }

  @Test
  fun aNewerFillReplacesTheOlderOne() {
    val key = RecentFillStore.key("test.example.app", null)
    store.remember(key, "example.test/alice", true, null)
    store.remember(key, "example.test/bob", false, null)
    assertEquals("example.test/bob", store.get(key)?.path)
  }

  private fun storeOn(file: File) = RecentFillStore(ttlMs = 5 * 60 * 1000L, now = { clock }, file = file)

  @Test
  fun aFillSurvivesANewStoreOnTheSameFileWithoutItsDigest() {
    val file = File(folder.root, "recent.json")
    val digest = FillDigest.of("alice", "pw1")!!
    val first = storeOn(file)
    first.remember("app|google.com", "google.com/\"alice\"", true, digest)
    assertEquals(digest, first.get("app|google.com")?.digest)
    assertFalse(file.readText().contains(digest))
    assertEquals(RecentFill("google.com/\"alice\"", true, null, clock), storeOn(file).get("app|google.com"))
  }

  @Test
  fun anExpiredRecordInTheFileIsDroppedAndTheEmptyFileDeleted() {
    val file = File(folder.root, "recent.json")
    storeOn(file).remember("app|", "a", true, null)
    clock += 3 * 60 * 1000L
    storeOn(file).remember("other|", "b", true, null)
    clock += 3 * 60 * 1000L
    val later = storeOn(file)
    assertNull(later.get("app|"))
    assertNotNull(later.get("other|"))
    assertFalse(file.readText().contains("app|"))
    clock += 3 * 60 * 1000L
    assertNull(storeOn(file).get("other|"))
    assertFalse(file.exists())
  }

  @Test
  fun expiredRecordsLeaveTheFileWithoutBeingAskedFor() {
    val file = File(folder.root, "recent.json")
    storeOn(file).remember("app|", "a", true, null)
    clock += 3 * 60 * 1000L
    storeOn(file).remember("other|", "b", true, null)
    clock += 3 * 60 * 1000L
    storeOn(file).dropExpired()
    assertFalse(file.readText().contains("app|"))
    assertNotNull(storeOn(file).get("other|"))
    clock += 3 * 60 * 1000L
    storeOn(file).dropExpired()
    assertFalse(file.exists())
    // Nothing to read is not an error.
    storeOn(file).dropExpired()
    assertFalse(file.exists())
  }

  @Test
  fun aRecordFromTheFutureCountsAsExpired() {
    val file = File(folder.root, "recent.json")
    storeOn(file).remember("app|", "a", true, null)
    clock -= 1000L
    assertNull(storeOn(file).get("app|"))
    assertFalse(file.exists())
  }

  @Test
  fun aBrokenFileCountsAsEmpty() {
    val file = File(folder.root, "recent.json")
    file.writeText("{\"items\":[{")
    val broken = storeOn(file)
    assertNull(broken.get("app|"))
    broken.remember("app|", "a", true, null)
    assertEquals("a", storeOn(file).get("app|")?.path)
  }

  @Test
  fun clearingDeletesTheFile() {
    val file = File(folder.root, "recent.json")
    val kept = storeOn(file)
    kept.remember("app|", "a", true, null)
    kept.clear()
    assertFalse(file.exists())
    assertNull(storeOn(file).get("app|"))
  }

  @Test
  fun aCodeIsOfferedOnlyForAnEntryWithACodeThatStillExists() {
    val paths = listOf("google.com/alice", "github.com/alice")
    val withCode = RecentFill("google.com/alice", true, null, 0)
    assertEquals(withCode, OtpFollowUp.entryFor(withCode, paths))
    assertNull(OtpFollowUp.entryFor(RecentFill("google.com/alice", false, null, 0), paths))
    assertNull(OtpFollowUp.entryFor(RecentFill("google.com/gone", true, null, 0), paths))
    assertNull(OtpFollowUp.entryFor(null, paths))
  }

  @Test
  fun aPossibleBoxGetsTheCodeOnlyAfterAFillWithOne() {
    val possible = ParsedForm(emptyList(), null, possibleCodeToken = 3)
    val recent = RecentFill("google.com/alice", true, null, 0)
    assertEquals(listOf(3), OtpFollowUp.codeTokens(possible, recent))
    assertEquals(emptyList<Int>(), OtpFollowUp.codeTokens(possible, null))
    // A named code field needs no fill to be found.
    val named = ParsedForm(listOf(ParsedField(1, FieldKind.ONE_TIME_CODE)), null)
    assertEquals(listOf(1), OtpFollowUp.codeTokens(named, null))
  }

  @Test
  fun aPasswordOrCodeBoxKeepsItsLoginAndGetsTheCodeToo() {
    val form = ParsedForm(listOf(ParsedField(2, FieldKind.PASSWORD)), null, possibleCodeToken = 2)
    val recent = RecentFill("google.com/alice", true, null, 0)
    assertEquals(listOf(2), OtpFollowUp.codeTokens(form, recent))
    assertEquals(emptyList<Int>(), OtpFollowUp.codeTokens(form, null))
    assertEquals(listOf(2), form.tokens(FieldKind.PASSWORD))
  }

  @Test
  fun aSplitCodeGoesOneDigitPerBoxOrWholeIntoTheFirst() {
    assertEquals(listOf("1", "2", "3", "4", "5", "6"), OtpFollowUp.boxValues("123456", 6))
    assertEquals(listOf("12345678", null, null, null, null, null), OtpFollowUp.boxValues("12345678", 6))
    assertEquals(listOf("AB12", null, null, null), OtpFollowUp.boxValues("AB12", 4))
  }

  @Test
  fun subtitleIsEntryNameAndSite() {
    assertEquals("alice, google.com", OtpFollowUp.subtitle("google.com/alice", "google.com", null))
    // No trusted domain: the site in the path, then the app's name.
    assertEquals("alice, exampleshop.test", OtpFollowUp.subtitle("work/exampleshop.test/alice", null, "Example Shop"))
    assertEquals("alice, Example Shop", OtpFollowUp.subtitle("alice", null, "Example Shop"))
    assertEquals("alice", OtpFollowUp.subtitle("alice", null, null))
  }

  @Test
  fun digestTellsTheSameValuesApartFromOthersWithoutKeepingThem() {
    val a = FillDigest.of("alice", "pw1")
    assertEquals(a, FillDigest.of("alice", "pw1"))
    assertNotEquals(a, FillDigest.of("alice", "pw2"))
    assertNotEquals(a, FillDigest.of("alic", "epw1"))
    assertNull(FillDigest.of("alice", ""))
    assertFalse(a!!.contains("pw1"))
  }
}
