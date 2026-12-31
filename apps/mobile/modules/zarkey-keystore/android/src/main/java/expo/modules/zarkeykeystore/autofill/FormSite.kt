package expo.modules.zarkeykeystore.autofill

/**
 * The one site a form belongs to, and the screen's inputs that are part of it.
 *
 * A page can hold parts of other sites: a browser reports the page's host on an outer view and
 * each box's own on the box. A view's site is its own web domain and scheme, else the nearest
 * ancestor's. The form's site is that of the focused input, else of the first password input, else
 * of the first input, and only inputs on exactly the same host are part of the form. So on a web
 * form an input with no domain at all is left out, and on a native screen, where no view has one,
 * every input is kept.
 */
internal class FormSite private constructor(
  /** Lower case, or null for a native screen. */
  val domain: String?,
  /** `http` or `https` when known, else null. */
  val scheme: String?,
  /** The visible inputs of this site, in screen order. */
  val inputs: List<ViewSnapshot>,
) {
  companion object {
    private class Input(val view: ViewSnapshot, val domain: String?, val scheme: String?)

    fun of(roots: List<ViewSnapshot>, isPassword: (ViewSnapshot) -> Boolean): FormSite {
      val inputs = ArrayList<Input>()
      var firstDomain: String? = null
      var firstScheme: String? = null
      fun walk(view: ViewSnapshot, parentDomain: String?, parentScheme: String?) {
        val domain = view.webDomain?.trim()?.lowercase()?.ifEmpty { null } ?: parentDomain
        val scheme = view.webScheme?.trim()?.lowercase()?.takeIf { it == "http" || it == "https" } ?: parentScheme
        if (firstDomain == null) firstDomain = domain
        if (firstScheme == null) firstScheme = scheme
        if (view.acceptsText && view.visible) inputs.add(Input(view, domain, scheme))
        view.children.forEach { walk(it, domain, scheme) }
      }
      roots.forEach { walk(it, null, null) }
      val lead = inputs.firstOrNull { it.view.focused }
        ?: inputs.firstOrNull { isPassword(it.view) }
        ?: inputs.firstOrNull()
        ?: return FormSite(firstDomain, firstScheme, emptyList())
      return FormSite(lead.domain, lead.scheme, inputs.filter { it.domain == lead.domain }.map { it.view })
    }
  }
}
