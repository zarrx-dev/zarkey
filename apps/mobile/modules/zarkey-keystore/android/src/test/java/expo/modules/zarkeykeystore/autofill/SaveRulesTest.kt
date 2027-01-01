package expo.modules.zarkeykeystore.autofill

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SaveRulesTest {
  private fun form(vararg fields: Pair<Int, FieldKind>) =
    ParsedForm(fields.map { ParsedField(it.first, it.second) }, null)

  @Test
  fun aWebDomainFromATrustedBrowserIsThePathAndThePageOriginIsTheUrl() {
    val target = SaveRules.target("accounts.google.com", "https", "com.android.chrome", "Chrome")
    assertEquals(SaveTarget("accounts.google.com", "https://accounts.google.com", null), target)
  }

  @Test
  fun theParserReportsThePageSchemeOnlyForHttpAndHttps() {
    fun scheme(value: String?) = FieldParser.parse(
      listOf(ViewSnapshot(token = 0, webDomain = "example.com", webScheme = value)),
    ).webScheme
    assertEquals("https", scheme("HTTPS"))
    assertEquals("http", scheme("http"))
    assertNull(scheme("javascript"))
    assertNull(scheme(null))
  }

  @Test
  fun anHttpPageKeepsItsScheme() {
    assertEquals("http://intranet.local", SaveRules.target("Intranet.local", "http", "com.android.chrome", null)?.url)
    assertEquals("https://example.com", SaveRules.target("example.com", null, "com.android.chrome", null)?.url)
  }

  @Test
  fun anAppUsesItsNameAndAnAndroidAppUrl() {
    val target = SaveRules.target(null, null, "test.exampleshop.app", "Example Shop")
    assertEquals(SaveTarget("Example Shop", "androidapp://test.exampleshop.app", "test.exampleshop.app"), target)
  }

  @Test
  fun anAppWithoutANameUsesItsPackage() {
    val target = SaveRules.target(null, null, "test.exampleshop.app", null)
    assertEquals("test.exampleshop.app", target?.path)
    assertEquals("test.exampleshop.app", SaveRules.target(null, null, "test.exampleshop.app", "  ")?.path)
  }

  @Test
  fun aSlashInTheAppNameDoesNotMakeFolders() {
    assertEquals("AC-DC Shop", SaveRules.target(null, null, "com.x.app", "AC/DC Shop")?.path)
  }

  @Test
  fun anUntrustedWebDomainNeverReachesTheTarget() {
    // The caller passes null for a domain reported by an app that is not a trusted browser.
    val target = SaveRules.target(null, "https", "com.evil.app", "Evil")
    assertEquals("androidapp://com.evil.app", target?.url)
    assertEquals("com.evil.app", target?.appPackage)
  }

  @Test
  fun nothingIsKnownGivesNoTarget() {
    assertNull(SaveRules.target(null, null, null, "Label"))
    assertNull(SaveRules.target(" ", null, "", null))
  }

  @Test
  fun saveIsOfferedForAPasswordFieldWhileTheSettingIsOn() {
    val login = form(0 to FieldKind.USERNAME, 1 to FieldKind.PASSWORD)
    assertTrue(SaveRules.offersSave(login, true))
    assertFalse(SaveRules.offersSave(login, false))
    assertTrue(SaveRules.offersSave(form(1 to FieldKind.PASSWORD), true))
    assertFalse(SaveRules.offersSave(form(0 to FieldKind.USERNAME), true))
    assertFalse(SaveRules.offersSave(form(0 to FieldKind.ONE_TIME_CODE), true))
  }

  @Test
  fun nothingIsSavedFromThePhonesSettings() {
    assertFalse(SaveRules.savesFrom("com.android.settings"))
    assertFalse(SaveRules.savesFrom("com.android.wifi.dialog"))
    assertTrue(SaveRules.savesFrom("com.android.chrome"))
    assertTrue(SaveRules.savesFrom("test.exampleshop.app"))
    assertTrue(SaveRules.savesFrom(null))
  }

  @Test
  fun loginTakesTheFirstFilledUsernameAndPassword() {
    val signUp = form(
      0 to FieldKind.USERNAME,
      1 to FieldKind.PASSWORD,
      2 to FieldKind.PASSWORD,
    )
    val texts = mapOf(0 to " bob@example.test ", 1 to "s3cret", 2 to "s3cret")
    val login = SaveRules.login(signUp) { texts[it] }
    assertEquals("bob@example.test", login?.username)
    assertEquals("s3cret", login?.password)
  }

  @Test
  fun onAChangePasswordScreenTheNewPasswordIsSaved() {
    val change = ParsedForm(
      listOf(
        ParsedField(1, FieldKind.PASSWORD, currentPassword = true),
        ParsedField(2, FieldKind.PASSWORD, declaredNewPassword = true),
      ),
      null,
    )
    assertEquals("new", SaveRules.login(change) { mapOf(1 to "old", 2 to "new")[it] }?.password)
    assertEquals("old", SaveRules.login(change) { mapOf(1 to "old")[it] }?.password)
  }

  @Test
  fun loginWithoutAUsernameIsPasswordOnly() {
    val login = SaveRules.login(form(1 to FieldKind.PASSWORD)) { "pw" }
    assertNotNull(login)
    assertNull(login?.username)
  }

  @Test
  fun noPasswordTypedGivesNoLogin() {
    assertNull(SaveRules.login(form(0 to FieldKind.USERNAME, 1 to FieldKind.PASSWORD)) { if (it == 0) "bob" else "" })
    assertNull(SaveRules.login(form(1 to FieldKind.PASSWORD)) { null })
  }

  @Test
  fun valuesThatMatchTheEntryJustFilledAreNotOfferedAgain() {
    val digest = FillDigest.of("alice", "pw")
    val recent = RecentFill("google.com/alice", false, digest, 0)
    assertTrue(SaveRules.isJustFilled(SavedLogin("alice", "pw"), recent))
    assertFalse(SaveRules.isJustFilled(SavedLogin("alice", "changed"), recent))
    assertFalse(SaveRules.isJustFilled(SavedLogin("bob", "pw"), recent))
    assertFalse(SaveRules.isJustFilled(SavedLogin("alice", "pw"), null))
    assertFalse(SaveRules.isJustFilled(SavedLogin("alice", "pw"), RecentFill("x", false, null, 0)))
  }

  @Test
  fun offerSaveSettingIsOnUnlessTheFileSaysFalse() {
    assertTrue(AutofillSettings.offerSaveLogins(null as String?))
    assertTrue(AutofillSettings.offerSaveLogins(""))
    assertTrue(AutofillSettings.offerSaveLogins("{ not json"))
    assertTrue(AutofillSettings.offerSaveLogins("""{"theme":"dark"}"""))
    assertTrue(AutofillSettings.offerSaveLogins("""{"offer_save_logins": true}"""))
    assertFalse(AutofillSettings.offerSaveLogins("""{"theme":"dark","offer_save_logins": false}"""))
    assertTrue(AutofillSettings.offerSaveLogins("""{"offer_save_logins": "no"}"""))
  }
}
