package expo.modules.zarkeykeystore.autofill

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OtpFollowUpTest {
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
  fun theCodeIsCopiedOnlyWhenTheScreenHadNoCodeField() {
    assertTrue(OtpFollowUp.copyToClipboard(hasCode = true, screenHadCodeField = false))
    assertFalse(OtpFollowUp.copyToClipboard(hasCode = true, screenHadCodeField = true))
    assertFalse(OtpFollowUp.copyToClipboard(hasCode = false, screenHadCodeField = false))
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
