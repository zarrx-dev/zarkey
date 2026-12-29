package expo.modules.zarkeyscanner

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** A camera view that reads QR codes. */
class ZarkeyScannerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ZarkeyScanner")

    View(ZarkeyScannerView::class) {
      Events("onCode")
    }
  }
}
