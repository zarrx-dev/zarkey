package expo.modules.zarkeykeystore.autofill

import android.app.assist.AssistStructure
import android.os.Build
import android.view.View
import android.view.autofill.AutofillId

/** The screen as plain snapshots, and the autofill id behind each snapshot token. */
internal class ReadStructure(
  val roots: List<ViewSnapshot>,
  /** Indexed by [ViewSnapshot.token]; null for views without an autofill id. */
  val ids: List<AutofillId?>,
  /** Package of the app that owns the screen. */
  val packageName: String?,
  /**
   * Text currently in each view, indexed by token. Only filled when the structure was read for a
   * save request; empty otherwise, so the fill path never holds anything the user typed.
   */
  val texts: List<String?>,
)

/** Turns an [AssistStructure] into [ViewSnapshot]s. The only place that touches view nodes. */
internal object StructureReader {
  fun read(structure: AssistStructure, withValues: Boolean = false): ReadStructure {
    val ids = ArrayList<AutofillId?>()
    val texts = ArrayList<String?>()
    val roots = (0 until structure.windowNodeCount).map { i ->
      convert(structure.getWindowNodeAt(i).rootViewNode, ids, texts, withValues)
    }
    return ReadStructure(roots, ids, structure.activityComponent?.packageName, texts)
  }

  private fun convert(
    node: AssistStructure.ViewNode,
    ids: MutableList<AutofillId?>,
    texts: MutableList<String?>,
    withValues: Boolean,
  ): ViewSnapshot {
    val token = ids.size
    val id = node.autofillId
    ids.add(id)
    texts.add(
      if (withValues && id != null && node.autofillType == View.AUTOFILL_TYPE_TEXT) {
        node.autofillValue?.takeIf { it.isText }?.textValue?.toString()
      } else {
        null
      },
    )
    val html = node.htmlInfo
    val attributes = HashMap<String, String>()
    html?.attributes?.forEach { pair ->
      val key = pair.first
      val value = pair.second
      if (key != null && value != null) attributes[key.lowercase()] = value
    }
    val children = (0 until node.childCount).map { convert(node.getChildAt(it), ids, texts, withValues) }
    return ViewSnapshot(
      token = token,
      className = node.className,
      autofillHints = node.autofillHints?.toList() ?: emptyList(),
      inputType = node.inputType,
      idEntry = node.idEntry,
      hint = node.hint,
      contentDescription = node.contentDescription?.toString(),
      htmlTag = html?.tag?.lowercase(),
      htmlAttributes = attributes,
      webDomain = node.webDomain,
      webScheme = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) node.webScheme else null,
      acceptsText = id != null && node.autofillType == View.AUTOFILL_TYPE_TEXT,
      visible = node.visibility == View.VISIBLE,
      focused = node.isFocused,
      children = children,
      // -1 when the box has no limit.
      maxLength = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) node.maxTextLength.takeIf { it > 0 } else null,
    )
  }
}
