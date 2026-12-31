package expo.modules.zarkeykeystore.autofill

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test

/** The example forms the browser extension is tested with too (shared-forms.test.ts). */
class SharedFormsTest {
  private val shared: Map<*, *> by lazy { MiniJson(sharedFile().readText()).readValue() as Map<*, *> }

  /** Gradle starts the test in the module's folder, well below the repo root. */
  private fun sharedFile(): File {
    val start = File(System.getProperty("user.dir") ?: ".").absoluteFile
    return generateSequence(start) { it.parentFile }
      .map { File(it, "test-fixtures/login-forms.json") }
      .firstOrNull { it.isFile }
      ?: error("test-fixtures/login-forms.json is in no folder above $start")
  }

  private fun list(from: Map<*, *>, key: String) = (from[key] as List<*>).map { it as Map<*, *> }

  /** A box as Chromium reports one of a web page: everything about it in the html attributes. */
  private fun snapshot(token: Int, box: Map<*, *>): ViewSnapshot {
    val attributes = box.entries
      .filter { it.key != "expect" && it.key != "why" }
      .associate { (key, value) ->
        // MiniJson reads every number as a Double.
        key as String to if (value is Double) value.toInt().toString() else value as String
      }
    return ViewSnapshot(
      token = token,
      className = "android.widget.EditText",
      // Text, or a masked web box.
      inputType = if (attributes["type"] == "password") 0xe1 else 0x1,
      htmlTag = "input",
      htmlAttributes = attributes,
      acceptsText = true,
    )
  }

  private fun found(form: ParsedForm, token: Int): String {
    val field = form.fields.firstOrNull { it.token == token }
    val newPassword = field?.declaredNewPassword == true || token in form.generateTokens
    val mayTakeCode = form.possibleCodeToken == token
    return when (field?.kind) {
      FieldKind.USERNAME -> "username"
      FieldKind.ONE_TIME_CODE -> "code"
      FieldKind.PASSWORD -> when {
        newPassword -> "new-password"
        mayTakeCode -> "password-or-code"
        else -> "password"
      }
      null -> if (mayTakeCode) "maybe-code" else "none"
    }
  }

  @Test
  fun formsAreReadAsTheFileSays() {
    val wrong = ArrayList<String>()
    for (form in list(shared, "forms")) {
      val boxes = list(form, "boxes")
      val views = boxes.mapIndexed { i, box -> snapshot(i + 1, box) }
      val parsed = FieldParser.parse(
        listOf(ViewSnapshot(token = 0, webDomain = "forms.example.com", webScheme = "https", children = views)),
      )
      boxes.forEachIndexed { i, box ->
        val expect = box["expect"]
        val wanted = if (expect is Map<*, *>) expect["phone"] else expect
        val actual = found(parsed, i + 1)
        if (actual != wanted) {
          val called = box["name"] ?: box["aria-label"] ?: box["label"] ?: ""
          wrong.add("${form["name"]}, box ${i + 1} ($called): expected $wanted, got $actual")
        }
      }
    }
    assertEquals("", wrong.joinToString("\n"))
  }

  @Test
  fun wordingsSayWhatIsToBeTyped() {
    for (wording in list(shared, "wordings")) {
      val text = wording["text"] as String
      val expected = when (wording["asks"]) {
        "password" -> FieldKind.PASSWORD
        "username" -> FieldKind.USERNAME
        null -> null
        else -> error("Unknown asks for $text")
      }
      assertEquals(text, expected, CodeWording.asks(text))
    }
  }
}
