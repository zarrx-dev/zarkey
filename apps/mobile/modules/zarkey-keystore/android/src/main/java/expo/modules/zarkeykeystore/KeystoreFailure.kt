package expo.modules.zarkeykeystore

/** Error codes the JavaScript side sees as `error.code`. */
internal object ErrorCode {
  const val CANCELLED = "cancelled"
  const val INVALIDATED = "invalidated"
  const val NO_BIOMETRICS = "no-biometrics"
  const val AUTH_FAILED = "auth-failed"
  const val NOT_FOUND = "not-found"
  const val UNKNOWN = "unknown"
}

/** A failure with one of the [ErrorCode] values. Never carries secret data. */
internal class KeystoreFailure(
  val code: String,
  message: String?,
  cause: Throwable? = null,
) : Exception(message, cause)
