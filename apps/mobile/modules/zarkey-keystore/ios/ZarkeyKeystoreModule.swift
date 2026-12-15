import ExpoModulesCore

internal final class NotSupportedException: Exception, @unchecked Sendable {
  override var reason: String {
    "ZarkeyKeystore is not supported on iOS yet"
  }
}

public class ZarkeyKeystoreModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ZarkeyKeystore")

    AsyncFunction("saveSecret") { (_: String, _: String, _: [String: String]) in
      throw NotSupportedException()
    }
    AsyncFunction("loadSecret") { (_: String, _: [String: String]) -> String in
      throw NotSupportedException()
    }
    AsyncFunction("hasSecret") { (_: String) -> Bool in
      throw NotSupportedException()
    }
    AsyncFunction("deleteSecret") { (_: String) in
      throw NotSupportedException()
    }
  }
}
