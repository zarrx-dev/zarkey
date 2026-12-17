package expo.modules.zarkeykeystore.autofill

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EntryMatcherTest {
  private val cert = "a".repeat(64)
  private val other = "b".repeat(64)
  private val paths = listOf(
    "google.com/alice",
    "google.com/alex.work",
    "work/google.com/family",
    "github.com/alice",
    "work/exampleshop.test/alice@example.test",
    "bank/hdfc",
    "notgoogle.com/x",
    "google.com",
    "solo-note",
  )

  @Test
  fun looksLikeSiteFollowsTheListRule() {
    assertTrue(EntryMatcher.looksLikeSite("google.com"))
    assertTrue(EntryMatcher.looksLikeSite("test.exampleshop.app"))
    assertTrue(EntryMatcher.looksLikeSite("my-site.co.uk"))
    assertFalse(EntryMatcher.looksLikeSite("alice"))
    assertFalse(EntryMatcher.looksLikeSite("alice@example.test"))
    assertFalse(EntryMatcher.looksLikeSite("1.2"))
  }

  @Test
  fun siteIndexIsTheLastFolderThatLooksLikeASite() {
    assertEquals(1, EntryMatcher.siteIndex(listOf("work", "google.com", "alice")))
    assertEquals(1, EntryMatcher.siteIndex(listOf("google.com", "mail.google.com", "alice")))
    assertEquals(-1, EntryMatcher.siteIndex(listOf("bank", "hdfc")))
    // The last segment is the entry name, never the site.
    assertEquals(-1, EntryMatcher.siteIndex(listOf("work", "google.com")))
  }

  @Test
  fun siteSegmentOfPaths() {
    assertEquals("google.com", EntryMatcher.siteSegment("work/google.com/alice"))
    assertEquals("mail.google.com", EntryMatcher.siteSegment("google.com/mail.google.com/alice"))
    assertEquals("google.com", EntryMatcher.siteSegment("google.com"))
    assertNull(EntryMatcher.siteSegment("bank/hdfc"))
    assertNull(EntryMatcher.siteSegment("solo-note"))
  }

  @Test
  fun subdomainsMatchTheirSite() {
    assertTrue(EntryMatcher.matchesDomain("accounts.google.com", "google.com"))
    assertTrue(EntryMatcher.matchesDomain("google.com", "google.com"))
    assertTrue(EntryMatcher.matchesDomain("www.google.com", "google.com"))
    assertTrue(EntryMatcher.matchesDomain("GOOGLE.com", "www.google.com"))
    assertFalse(EntryMatcher.matchesDomain("notgoogle.com", "google.com"))
    assertFalse(EntryMatcher.matchesDomain("google.com", "accounts.google.com"))
    assertFalse(EntryMatcher.matchesDomain("google.com.evil.io", "google.com"))
    assertFalse(EntryMatcher.matchesDomain("", "google.com"))
  }

  @Test
  fun webDomainMatchesEntriesUnderTheSite() {
    assertEquals(
      listOf("google.com", "google.com/alex.work", "google.com/alice", "work/google.com/family"),
      EntryMatcher.matchDomain("accounts.google.com", paths),
    )
    assertEquals(listOf("github.com/alice"), EntryMatcher.matchDomain("github.com", paths))
    assertTrue(EntryMatcher.matchDomain("example.org", paths).isEmpty())
  }

  @Test
  fun titleAndSubtitleSplitTheLastSegment() {
    assertEquals("alice@example.test", EntryMatcher.title("work/exampleshop.test/alice@example.test"))
    assertEquals("work/exampleshop.test", EntryMatcher.subtitle("work/exampleshop.test/alice@example.test"))
    assertEquals("google.com", EntryMatcher.title("google.com"))
    assertEquals("", EntryMatcher.subtitle("google.com"))
  }

  private val index = AutofillIndex(
    mapOf(
      "test.exampleshop.app" to IndexedApp(cert, listOf("work/exampleshop.test/alice@example.test", "gone/entry")),
      "com.example.fresh" to IndexedApp(null, listOf("github.com/alice")),
    ),
  )

  @Test
  fun appMatchesIndexedEntriesWithTheSameCertificate() {
    assertEquals(
      listOf("work/exampleshop.test/alice@example.test"),
      EntryMatcher.suggest(null, "test.exampleshop.app", cert, index, paths),
    )
  }

  @Test
  fun changedCertificateOffersNothing() {
    assertTrue(EntryMatcher.suggest(null, "test.exampleshop.app", other, index, paths).isEmpty())
    assertTrue(EntryMatcher.suggest(null, "test.exampleshop.app", null, index, paths).isEmpty())
  }

  @Test
  fun appWithoutRecordedCertificateIsOffered() {
    assertEquals(
      listOf("github.com/alice"),
      EntryMatcher.suggest(null, "com.example.fresh", other, index, paths),
    )
  }

  @Test
  fun unknownAppAndMissingPackageOfferNothing() {
    assertTrue(EntryMatcher.suggest(null, "com.unknown.app", cert, index, paths).isEmpty())
    assertTrue(EntryMatcher.suggest(null, null, null, index, paths).isEmpty())
  }

  private val chromeCert = "f0fd6c5b410f25cb25c3b53346c8972fae30f8ee7411df910480ad6b2d60db83"

  @Test
  fun webDomainFromATrustedBrowserDecides() {
    assertEquals(
      listOf("github.com/alice"),
      EntryMatcher.suggest("github.com", "com.android.chrome", chromeCert, index, paths),
    )
  }

  @Test
  fun webDomainFromANonBrowserPackageIsIgnored() {
    assertTrue(EntryMatcher.suggest("github.com", "com.evil.app", cert, index, paths).isEmpty())
    // It falls back to the package's own remembered entries.
    assertEquals(
      listOf("work/exampleshop.test/alice@example.test"),
      EntryMatcher.suggest("google.com", "test.exampleshop.app", cert, index, paths),
    )
  }

  @Test
  fun browserPackageWithTheWrongCertificateGetsNoDomainMatches() {
    assertTrue(EntryMatcher.suggest("github.com", "com.android.chrome", other, index, paths).isEmpty())
    assertTrue(EntryMatcher.suggest("github.com", "com.android.chrome", null, index, paths).isEmpty())
  }

  @Test
  fun trustedBrowserListCoversTheRequiredBrowsersWithWellFormedDigests() {
    val required = listOf(
      "com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.chrome.canary",
      "com.brave.browser", "com.brave.browser_beta", "org.mozilla.firefox", "org.mozilla.firefox_beta",
      "org.mozilla.fenix", "com.microsoft.emmx", "com.sec.android.app.sbrowser", "com.vivaldi.browser",
      "com.duckduckgo.mobile.android",
    )
    for (pkg in required) assertTrue(pkg, pkg in TrustedBrowsers.ALLOWED)
    for ((pkg, digests) in TrustedBrowsers.ALLOWED) {
      for (digest in digests) assertTrue("$pkg $digest", Regex("^[0-9a-f]{64}$").matches(digest))
    }
  }

  @Test
  fun aBrowserCertificateOnAnotherPackageIsNotTrusted() {
    assertFalse(TrustedBrowsers.isTrusted("com.evil.app", chromeCert))
    assertNull(TrustedBrowsers.trustedDomain("github.com", "com.evil.app", chromeCert))
  }

  @Test
  fun ownPackagesNeverMatch() {
    val own = AutofillIndex(mapOf("com.zarrx.zarkey" to IndexedApp(cert, listOf("github.com/alice"))))
    assertTrue(EntryMatcher.suggest(null, "com.zarrx.zarkey", cert, own, paths).isEmpty())
    assertTrue(EntryMatcher.suggest("github.com", "com.zarrx.zarkey.dev", cert, own, paths).isEmpty())
  }

  @Test
  fun aCustomOwnPackageNeverMatches() {
    val custom = "com.example.myzarkey"
    val own = AutofillIndex(mapOf(custom to IndexedApp(cert, listOf("github.com/alice"))))
    val ownPackages = EntryMatcher.OWN_PACKAGES + custom
    assertTrue(EntryMatcher.suggest(null, custom, cert, own, paths, ownPackages).isEmpty())
    assertTrue(EntryMatcher.suggest("github.com", custom, cert, own, paths, ownPackages).isEmpty())
  }
}
