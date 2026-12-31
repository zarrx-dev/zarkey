package expo.modules.zarkeykeystore.autofill

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AutofillIndexTest {
  private val cert = "c".repeat(64)

  @Test
  fun jsonRoundTripKeepsEverything() {
    val index = AutofillIndex(
      mapOf(
        "test.exampleshop.app" to IndexedApp(cert, listOf("work/a.in/\"quoted\"", "x\\y", "tab\there")),
        "com.example" to IndexedApp(null, emptyList()),
      ),
    )
    assertEquals(index, AutofillIndex.fromJson(index.toJson()))
  }

  @Test
  fun fileFormatIsPlainJson() {
    val index = AutofillIndex(mapOf("com.a.b" to IndexedApp(cert, listOf("site.com/alice"))))
    assertEquals(
      "{\"version\":1,\"apps\":{\"com.a.b\":{\"cert\":\"$cert\",\"paths\":[\"site.com/alice\"]}}}",
      index.toJson(),
    )
  }

  @Test
  fun brokenOrForeignTextGivesAnEmptyIndex() {
    assertTrue(AutofillIndex.fromJson(null).apps.isEmpty())
    assertTrue(AutofillIndex.fromJson("").apps.isEmpty())
    assertTrue(AutofillIndex.fromJson("{not json").apps.isEmpty())
    assertTrue(AutofillIndex.fromJson("[1,2]").apps.isEmpty())
    assertTrue(AutofillIndex.fromJson("{\"apps\":3}").apps.isEmpty())
  }

  @Test
  fun badCertificateValuesAreDropped() {
    val index = AutofillIndex.fromJson("{\"apps\":{\"com.a.b\":{\"cert\":\"short\",\"paths\":[\"p/q\"]}}}")
    assertNull(index.apps["com.a.b"]?.certificate)
    assertEquals(listOf("p/q"), index.apps["com.a.b"]?.paths)
  }

  @Test
  fun entryAppLineAddsMovesAndRemoves() {
    var index = AutofillIndex().withEntryApp("site.com/alice", "com.a.b")
    assertEquals(listOf("site.com/alice"), index.apps["com.a.b"]?.paths)
    // Same line again changes nothing.
    assertEquals(index, index.withEntryApp("site.com/alice", "com.a.b"))
    // The line now names another app: the entry leaves the first one.
    index = index.withEntryApp("site.com/alice", "com.c.d")
    assertFalse("com.a.b" in index.apps)
    assertEquals(listOf("site.com/alice"), index.apps["com.c.d"]?.paths)
    // The line was deleted.
    index = index.withEntryApp("site.com/alice", null)
    assertTrue(index.apps.isEmpty())
  }

  @Test
  fun appKeepsItsCertificateWhenItsLastEntryLeaves() {
    val index = AutofillIndex().withRemembered("com.a.b", "site.com/alice", cert).withEntryApp("site.com/alice", null)
    assertEquals(cert, index.apps["com.a.b"]?.certificate)
    assertTrue(index.apps["com.a.b"]?.paths?.isEmpty() == true)
  }

  @Test
  fun syncedEntryHasNoCertificateUntilFirstFill() {
    val synced = AutofillIndex().withEntryApp("site.com/alice", "com.a.b")
    assertNull(synced.apps["com.a.b"]?.certificate)
    assertEquals(cert, synced.withCertificate("com.a.b", cert).apps["com.a.b"]?.certificate)
    // An app with no entry is not created by recording a certificate.
    assertEquals(synced, synced.withCertificate("com.unknown", cert))
  }

  @Test
  fun rememberingReplacesAnOldCertificate() {
    val old = "d".repeat(64)
    val index = AutofillIndex().withRemembered("com.a.b", "site.com/alice", old).withRemembered("com.a.b", "site.com/alice", cert)
    assertEquals(cert, index.apps["com.a.b"]?.certificate)
    assertEquals(listOf("site.com/alice"), index.apps["com.a.b"]?.paths)
  }

  @Test
  fun renameAndDeleteFollowTheEntry() {
    val index = AutofillIndex().withRemembered("com.a.b", "site.com/alice", cert)
    assertEquals(listOf("work/site.com/alice"), index.withRenamed("site.com/alice", "work/site.com/alice").apps["com.a.b"]?.paths)
    assertTrue(index.withRenamed("site.com/alice", null).apps["com.a.b"]?.paths?.isEmpty() == true)
  }

  @Test
  fun indexFileWritesOnlyOnChangeAndReadsBack() {
    val dir = Files.createTempDirectory("zk-index").toFile()
    try {
      val file = IndexFile(File(dir, IndexFile.NAME))
      assertTrue(file.read().apps.isEmpty())
      file.update { it.withEntryApp("site.com/alice", "com.a.b") }
      val written = File(dir, IndexFile.NAME).lastModified()
      assertEquals(listOf("site.com/alice"), IndexFile(File(dir, IndexFile.NAME)).read().apps["com.a.b"]?.paths)
      file.update { it }
      assertEquals(written, File(dir, IndexFile.NAME).lastModified())
      assertFalse(File(dir, IndexFile.NAME + ".tmp").exists())
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun indexFileClearForgetsEverything() {
    val dir = Files.createTempDirectory("zk-index").toFile()
    try {
      val file = IndexFile(File(dir, IndexFile.NAME))
      file.clear()
      file.update { it.withEntryApp("site.com/alice", "com.a.b") }
      File(dir, IndexFile.NAME + ".tmp").writeText("left behind")
      file.clear()
      assertFalse(File(dir, IndexFile.NAME).exists())
      assertFalse(File(dir, IndexFile.NAME + ".tmp").exists())
      assertTrue(file.read().apps.isEmpty())
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun storeFilesListsEntryNamesOnly() {
    val root = Files.createTempDirectory("zk-store").toFile()
    try {
      fun touch(path: String) = File(root, path).apply { parentFile?.mkdirs(); writeText("x") }
      touch("google.com/alice.gpg")
      touch("work/github.com/bob.gpg")
      touch("top.gpg")
      touch(".gpg-id")
      touch(".git/objects/aa.gpg")
      touch(".hidden/x.gpg")
      touch("readme.txt")
      touch("google.com/.gpg")
      assertEquals(listOf("google.com/alice", "top", "work/github.com/bob"), StoreFiles.list(root))
      assertTrue(StoreFiles.list(File(root, "missing")).isEmpty())
    } finally {
      root.deleteRecursively()
    }
  }
}
