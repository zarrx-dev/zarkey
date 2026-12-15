package expo.modules.zarkeykeystore.autofill

import android.app.PendingIntent
import android.app.slice.Slice
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import android.service.autofill.InlinePresentation
import android.view.View
import android.widget.RemoteViews
import android.widget.inline.InlinePresentationSpec
import androidx.autofill.inline.UiVersions
import androidx.autofill.inline.v1.InlineSuggestionUi
import expo.modules.zarkeykeystore.R

/** The glyph at the start of a suggestion. */
internal enum class FillIcon { KEY, SEARCH, CLOCK, DICE }

/** How a suggestion looks: a dropdown row, and a keyboard chip where the keyboard supports them. */
internal object FillPresentations {
  private fun drawable(icon: FillIcon): Int = when (icon) {
    FillIcon.KEY -> R.drawable.zarkey_ic_key
    FillIcon.SEARCH -> R.drawable.zarkey_ic_search
    FillIcon.CLOCK -> R.drawable.zarkey_ic_clock
    FillIcon.DICE -> R.drawable.zarkey_ic_dice
  }

  /** Dropdown row. `subtitle` empty hides the second line. */
  fun dropdown(context: Context, title: String, subtitle: String, icon: FillIcon): RemoteViews {
    val views = RemoteViews(context.packageName, R.layout.zarkey_autofill_item)
    views.setTextViewText(R.id.zarkey_af_title, title)
    if (subtitle.isEmpty()) {
      views.setViewVisibility(R.id.zarkey_af_subtitle, View.GONE)
    } else {
      views.setTextViewText(R.id.zarkey_af_subtitle, subtitle)
    }
    views.setImageViewResource(R.id.zarkey_af_icon, drawable(icon))
    return views
  }

  /**
   * Keyboard chip for the spec, or null when the keyboard's style is not one this code can draw.
   * Android 11 and later only.
   */
  fun inline(
    context: Context,
    spec: InlinePresentationSpec,
    title: String,
    subtitle: String,
    icon: FillIcon,
  ): InlinePresentation? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
    if (!UiVersions.getVersions(spec.style).contains(UiVersions.INLINE_UI_VERSION_1)) return null
    // Tapping the small Zarkey badge on a chip opens the app.
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent()
    val attribution = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE)
    val content = InlineSuggestionUi.newContentBuilder(attribution)
      .setTitle(title)
      .setContentDescription(if (subtitle.isEmpty()) title else "$title, $subtitle")
      .setStartIcon(Icon.createWithResource(context, drawable(icon)))
    if (subtitle.isNotEmpty()) content.setSubtitle(subtitle)
    val slice: Slice = content.build().slice
    return InlinePresentation(slice, spec, false)
  }
}
