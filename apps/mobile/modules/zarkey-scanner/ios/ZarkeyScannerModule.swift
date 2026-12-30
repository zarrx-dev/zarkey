import ExpoModulesCore

// Scanning is not supported on iOS yet: no view, so JavaScript renders nothing.
public class ZarkeyScannerModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ZarkeyScanner")
  }
}
