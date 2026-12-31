package expo.modules.zarkeykeystore.autofill

import android.app.PendingIntent
import android.content.Intent
import android.content.IntentSender
import android.os.Build
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.CharSequenceTransformation
import android.service.autofill.CustomDescription
import android.service.autofill.Dataset
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.SaveCallback
import android.service.autofill.SaveInfo
import android.service.autofill.SaveRequest
import android.util.Log
import android.view.autofill.AutofillId
import android.widget.RemoteViews
import android.widget.inline.InlinePresentationSpec
import expo.modules.zarkeykeystore.AppIcons
import expo.modules.zarkeykeystore.R
import java.io.File
import java.util.concurrent.atomic.AtomicInteger
import java.util.regex.Matcher
import java.util.regex.Pattern

/**
 * Zarkey as the phone's autofill service. Builds suggestions from file names and the local index
 * only; nothing is decrypted here. Every dataset needs authentication, which opens
 * [AutofillActivity] where the user unlocks and the one chosen entry is decrypted.
 *
 * Log lines carry no field values, usernames, passwords, codes or paths, only counts and kinds.
 */
class ZarkeyAutofillService : AutofillService() {
  /** The official app IDs plus the ID this build runs under, so a custom app ID is excluded too. */
  private val ownPackages: Set<String> get() = EntryMatcher.OWN_PACKAGES + this.packageName

  override fun onCreate() {
    super.onCreate()
    RecentFillStore.shared.attach(File(noBackupFilesDir, RecentFillStore.NAME))
    // Records past their time do not wait for the next fill request to leave the file.
    RecentFillStore.shared.dropExpired()
  }

  override fun onFillRequest(request: FillRequest, cancellationSignal: CancellationSignal, callback: FillCallback) {
    val response = try {
      buildResponse(request)
    } catch (e: Exception) {
      Log.w(TAG, "Fill request failed: ${e.javaClass.simpleName}")
      null
    }
    callback.onSuccess(response)
  }

  override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
    try {
      handleSave(request, callback)
    } catch (e: Exception) {
      Log.w(TAG, "Save request failed: ${e.javaClass.simpleName}")
      callback.onSuccess()
    }
  }

  private fun buildResponse(request: FillRequest): FillResponse? {
    val inline = inlineRequest(request)
    val screen = request.fillContexts.lastOrNull()?.structure
    if (screen == null) {
      logFill(inline?.second, reason = "no-structure")
      return null
    }
    val read = StructureReader.read(screen)
    val packageName = read.packageName
    if (packageName != null && packageName in ownPackages) {
      logFill(inline?.second, reason = "own-package")
      return null
    }
    val form = FieldParser.parse(read.roots)
    val loginFields = form.fields.filter { it.kind == FieldKind.USERNAME || it.kind == FieldKind.PASSWORD }
    val codeFields = form.fields.filter { it.kind == FieldKind.ONE_TIME_CODE }
    // The signing certificate decides whether a reported web domain can be believed at all.
    val certificate = packageName?.let { AppCertificates.sha256(this, it) }
    val domain = TrustedBrowsers.trustedDomain(form.webDomain, packageName, certificate)
    val storeFiles by lazy { StoreFiles.list(File(filesDir, AutofillContract.STORE_FOLDER)) }
    // The entry just filled here, when it has a code and the screen may ask for one.
    val recent = if (codeFields.isNotEmpty() || form.possibleCodeToken != null) {
      OtpFollowUp.entryFor(RecentFillStore.shared.get(RecentFillStore.key(packageName, domain)), storeFiles)
    } else {
      null
    }
    val codeTokens = OtpFollowUp.codeTokens(form, recent)
    // Nothing to fill, or nothing to say which app or site this is.
    if ((loginFields.isEmpty() && codeTokens.isEmpty()) || (domain == null && packageName == null)) {
      val reason = if (loginFields.isEmpty() && codeTokens.isEmpty()) "no-fields" else "no-app-or-site"
      val empty = if (reason == "no-fields") emptyAnswer(form, read, request.fillContexts.size) else null
      logFill(inline?.second, form, packageName, domain, reason = reason, open = empty != null)
      return empty
    }

    val response = FillResponse.Builder()
    var datasets = 0

    val loginIds = ArrayList<AutofillId>()
    val loginKinds = ArrayList<String>()
    for (field in loginFields) {
      val id = read.ids.getOrNull(field.token) ?: continue
      loginIds.add(id)
      loginKinds.add(field.kind.name)
    }
    if (loginIds.isNotEmpty()) {
      val index = IndexFile(File(filesDir, IndexFile.NAME)).read()
      // "Generate password" only on a new-password screen, and only on its password fields.
      // It saves an entry, so not where nothing is saved from.
      val generateTokens = if (SaveRules.savesFrom(packageName)) form.generateTokens else emptyList()
      val generateIds = generateTokens.mapNotNull { read.ids.getOrNull(it) }
      val generateTarget = if (generateIds.isEmpty()) null else {
        val label = if (domain == null && packageName != null) AppIcons.label(this, packageName) else null
        SaveRules.target(domain, form.webScheme, packageName, label)
      }
      var matches = EntryMatcher.suggest(domain, packageName, certificate, index, storeFiles, ownPackages).take(MAX_MATCHES)
      if (inline != null) {
        val code = recent != null && codeTokens.isNotEmpty()
        matches = matches.take(FillPresentations.matchPlaces(inline.second, generateTarget != null, code))
      }
      for (path in matches) {
        val sender = authentication(AutofillContract.MODE_FILL, path, loginIds, loginKinds, packageName, domain, codeFields.isNotEmpty())
        response.addDataset(
          dataset(loginIds, sender, EntryMatcher.title(path), EntryMatcher.subtitle(path), FillIcon.KEY, inline?.first, datasets++),
        )
      }
      if (generateTarget != null) {
        val typedUsername = typedUsername(screen, form)
        val generateKinds = ArrayList<String>(generateIds.map { FieldKind.PASSWORD.name })
        val generateSender = authentication(
          AutofillContract.MODE_GENERATE, null, ArrayList(generateIds), generateKinds, packageName, domain, codeFields.isNotEmpty(),
        ) { intent ->
          intent
            .putExtra(AutofillContract.EXTRA_TARGET_PATH, generateTarget.path)
            .putExtra(AutofillContract.EXTRA_TARGET_URL, generateTarget.url)
            .putExtra(AutofillContract.EXTRA_TARGET_APP, generateTarget.appPackage)
            .putExtra(AutofillContract.EXTRA_USERNAME, typedUsername)
        }
        response.addDataset(
          dataset(generateIds, generateSender, GENERATE_TITLE, "", FillIcon.DICE, inline?.first, datasets++),
        )
      }
      val searchSender = authentication(AutofillContract.MODE_SEARCH, null, loginIds, loginKinds, packageName, domain, codeFields.isNotEmpty())
      response.addDataset(dataset(loginIds, searchSender, SEARCH_TITLE, "", FillIcon.SEARCH, inline?.first, datasets++))
      saveInfo(form, read, domain, packageName)?.let { response.setSaveInfo(it) }
    }

    // One-time code, for the entry just filled here.
    if (recent != null) {
      val codeIds = ArrayList<AutofillId>()
      val codeKinds = ArrayList<String>()
      for (token in codeTokens) {
        val id = read.ids.getOrNull(token) ?: continue
        codeIds.add(id)
        codeKinds.add(FieldKind.ONE_TIME_CODE.name)
      }
      if (codeIds.isNotEmpty() && (inline == null || datasets < inline.second)) {
        val label = if (domain == null && packageName != null) AppIcons.label(this, packageName) else null
        val subtitle = OtpFollowUp.subtitle(recent.path, domain, label)
        val sender = authentication(AutofillContract.MODE_OTP, recent.path, codeIds, codeKinds, packageName, domain, true) {
          it.putExtra(AutofillContract.EXTRA_SPLIT_CODE, form.splitCode)
        }
        response.addDataset(dataset(codeIds, sender, OTP_TITLE, subtitle, FillIcon.CLOCK, inline?.first, datasets++))
      }
    }

    val empty = if (datasets == 0) emptyAnswer(form, read, request.fillContexts.size) else null
    logFill(inline?.second, form, packageName, domain, datasets, if (datasets == 0) "no-datasets" else null, empty != null)
    return if (datasets > 0) response.build() else empty
  }

  /**
   * Nothing to show, without ending the session; null when the session need not or should not be
   * kept. A page that swaps its content keeps the ids of its boxes, and after a null answer
   * Android ignores focus on an id it has seen, so the password box that follows a security check
   * would never be asked about. Android 14 treats an answer with nothing in it as none, so this
   * one asks to save a window's root view: no input is covered, so each box stays free to be
   * asked about, and the view never has a value, so no save prompt comes and the session ends as
   * usual. `requests` counts the screens sent in this session, this one included.
   */
  private fun emptyAnswer(form: ParsedForm, read: ReadStructure, requests: Int): FillResponse? {
    if (!form.keepsAsking || requests > LAST_OPEN_REQUEST) return null
    val rootId = read.roots
      .filterNot { it.acceptsText }
      .firstNotNullOfOrNull { read.ids.getOrNull(it.token) } ?: return null
    val neverSaved = SaveInfo.Builder(SaveInfo.SAVE_DATA_TYPE_GENERIC, arrayOf(rootId)).build()
    return FillResponse.Builder().setSaveInfo(neverSaved).build()
  }

  /**
   * The one log line of a fill request: counts, kinds and yes or no only. `form` is null when the
   * screen was not parsed, `inlineMax` when the keyboard takes no inline suggestions, and
   * `reason` says why nothing is returned.
   */
  private fun logFill(
    inlineMax: Int?,
    form: ParsedForm? = null,
    packageName: String? = null,
    domain: String? = null,
    datasets: Int = 0,
    reason: String? = null,
    open: Boolean = false,
  ) {
    val inputs = form?.let { it.fields.size + it.unclassifiedInputs } ?: 0
    val kinds = form?.fields?.joinToString(",") { it.kind.name }.orEmpty()
    val recentCode = form != null && RecentFillStore.shared.get(RecentFillStore.key(packageName, domain))?.hasCode == true
    fun yesNo(value: Boolean) = if (value) "yes" else "no"
    Log.i(
      TAG,
      "Fill: inputs=$inputs kinds=[$kinds] unclassified=${form?.unclassifiedInputs ?: 0} " +
        "domain=${yesNo(domain != null)} recentCode=${yesNo(recentCode)} " +
        "inline=${inlineMax?.let { "max $it" } ?: "no"} datasets=$datasets" +
        (if (form?.splitCode == true) " split=yes" else "") +
        (if (form?.possibleCodeToken != null) " possible=yes" else "") +
        reason?.let { " none=$it" }.orEmpty() +
        (if (open) " open=yes" else ""),
    )
  }

  /**
   * The username already typed into the form, read from the request structure with values, or
   * null. Only read for a new-password screen, to put it in the entry the generated password
   * is saved to. Never logged.
   */
  private fun typedUsername(screen: android.app.assist.AssistStructure, form: ParsedForm): String? {
    val withValues = StructureReader.read(screen, withValues = true)
    return form.tokens(FieldKind.USERNAME)
      .firstNotNullOfOrNull { withValues.texts.getOrNull(it)?.trim()?.takeIf { text -> text.isNotEmpty() } }
  }

  /**
   * Android's save prompt for a form with a password field, while "Offer to save new logins" is on.
   * The generic type gives the title "Save to Zarkey?"; the description reads "username, app or
   * site" where the platform supports a custom one.
   */
  private fun saveInfo(form: ParsedForm, read: ReadStructure, domain: String?, packageName: String?): SaveInfo? {
    if (!SaveRules.savesFrom(packageName)) return null
    val settingOn = AutofillSettings.offerSaveLogins(File(filesDir, AutofillSettings.FILE_NAME))
    if (!SaveRules.offersSave(form, settingOn)) return null
    val passwordIds = form.tokens(FieldKind.PASSWORD).mapNotNull { read.ids.getOrNull(it) }
    val usernameIds = form.tokens(FieldKind.USERNAME).mapNotNull { read.ids.getOrNull(it) }
    if (passwordIds.isEmpty()) return null
    val label = domain ?: packageName?.let { AppIcons.label(this, it) ?: it } ?: return null

    val builder = SaveInfo.Builder(SaveInfo.SAVE_DATA_TYPE_GENERIC, arrayOf(passwordIds.first()))
    val optional = usernameIds + passwordIds.drop(1)
    if (optional.isNotEmpty()) builder.setOptionalIds(optional.toTypedArray())
    builder.setFlags(SaveInfo.FLAG_SAVE_ON_ALL_VIEWS_INVISIBLE)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1 && usernameIds.isNotEmpty()) {
      val views = RemoteViews(packageName(), R.layout.zarkey_save_description)
      // Shown as it is when the username field is empty.
      views.setTextViewText(R.id.zarkey_sv_text, label)
      val transformation = CharSequenceTransformation
        .Builder(usernameIds.first(), Pattern.compile("^(.+)$"), "\$1, ${Matcher.quoteReplacement(label)}")
        .build()
      builder.setCustomDescription(CustomDescription.Builder(views).addChild(R.id.zarkey_sv_text, transformation).build())
    } else {
      builder.setDescription(label)
    }
    return builder.build()
  }

  private fun packageName(): String = applicationContext.packageName

  /**
   * The user accepted Android's prompt. Opens Zarkey's New entry form with the values in the
   * intent extras of Zarkey's own activity; nothing is stored or logged here.
   */
  private fun handleSave(request: SaveRequest, callback: SaveCallback) {
    fun skip(reason: String) {
      Log.i(TAG, "Save skipped: $reason")
      callback.onSuccess()
    }
    val screen = request.fillContexts.lastOrNull()?.structure
    if (screen == null) {
      skip("no-structure")
      return
    }
    if (!AutofillSettings.offerSaveLogins(File(filesDir, AutofillSettings.FILE_NAME))) {
      skip("setting-off")
      return
    }
    val read = StructureReader.read(screen, withValues = true)
    val sourcePackage = read.packageName
    if (sourcePackage != null && sourcePackage in ownPackages) {
      skip("own-package")
      return
    }
    if (!SaveRules.savesFrom(sourcePackage)) {
      skip("system-settings")
      return
    }
    val form = FieldParser.parse(read.roots)
    val login = SaveRules.login(form) { read.texts.getOrNull(it) }
    val certificate = sourcePackage?.let { AppCertificates.sha256(this, it) }
    val domain = TrustedBrowsers.trustedDomain(form.webDomain, sourcePackage, certificate)
    val label = if (domain == null && sourcePackage != null) AppIcons.label(this, sourcePackage) else null
    val target = SaveRules.target(domain, form.webScheme, sourcePackage, label)
    if (login == null) {
      skip("no-password-value")
      return
    }
    if (target == null) {
      skip("no-target")
      return
    }
    // The password was just generated by Zarkey for this app or page and saved already: the entry
    // is corrected in the background instead of opening the New entry form.
    val generated = GeneratedPasswords(File(filesDir, GeneratedPasswords.NAME))
    val record = generated.match(sourcePackage, domain, login.password)
    if (record != null) {
      // Nothing to add when the username is what the entry has, or was not typed at all. An entry
      // that could not be saved is always created now.
      if (record.saved && (login.username == null || generated.sameLogin(record, login.username))) {
        generated.drop(record.id)
        skip("generated-unchanged")
        return
      }
      val update = Intent(this, AutofillActivity::class.java)
        .addFlags(BACKGROUND_SAVE_FLAGS)
        .putExtra(AutofillContract.EXTRA_MODE, AutofillContract.MODE_UPDATE_GENERATED)
        .putExtra(AutofillContract.EXTRA_GENERATED_ID, record.id)
        .putExtra(AutofillContract.EXTRA_GENERATED_PATH, record.path)
        .putExtra(AutofillContract.EXTRA_SAVE_PATH, target.path)
        .putExtra(AutofillContract.EXTRA_SAVE_URL, target.url)
        .putExtra(AutofillContract.EXTRA_SAVE_APP, target.appPackage)
        .putExtra(AutofillContract.EXTRA_SAVE_USERNAME, login.username)
        .putExtra(AutofillContract.EXTRA_SAVE_PASSWORD, login.password)
      Log.i(TAG, "Save: updating the generated entry")
      try {
        startActivity(update)
      } catch (e: Exception) {
        Log.w(TAG, "Save: update launch failed: ${e.javaClass.simpleName}")
      }
      callback.onSuccess()
      return
    }
    // The values are exactly what was just filled from an entry: nothing new to save.
    if (SaveRules.isJustFilled(login, RecentFillStore.shared.get(RecentFillStore.key(sourcePackage, domain)))) {
      skip("just-filled")
      return
    }
    // Answered in the transparent autofill activity, so the app's own screen never shows.
    val intent = Intent(this, AutofillActivity::class.java)
      .addFlags(BACKGROUND_SAVE_FLAGS)
      .putExtra(AutofillContract.EXTRA_MODE, AutofillContract.MODE_SAVE_LOGIN)
      .putExtra(AutofillContract.EXTRA_SAVE_PATH, target.path)
      .putExtra(AutofillContract.EXTRA_SAVE_URL, target.url)
      .putExtra(AutofillContract.EXTRA_SAVE_APP, target.appPackage)
      .putExtra(AutofillContract.EXTRA_SAVE_USERNAME, login.username)
      .putExtra(AutofillContract.EXTRA_SAVE_PASSWORD, login.password)
    // Started from the bound service itself: some ROMs ignore an IntentSender given to the callback.
    Log.i(TAG, "Save: launching directly")
    try {
      startActivity(intent)
    } catch (e: Exception) {
      Log.w(TAG, "Save: launch failed: ${e.javaClass.simpleName}")
    }
    callback.onSuccess()
  }

  /**
   * On Android 14 and later the creator of a PendingIntent must allow it to start an activity
   * from the background; otherwise the system silently does not start it.
   */
  private fun creatorOptions(): android.os.Bundle? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return null
    return android.app.ActivityOptions.makeBasic()
      .setPendingIntentCreatorBackgroundActivityStartMode(
        android.app.ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED,
      )
      .toBundle()
  }

  /** The keyboard's inline specs and the number of suggestions it can show, on Android 11 and later. */
  private fun inlineRequest(request: FillRequest): Pair<List<InlinePresentationSpec>, Int>? {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
    val inline = request.inlineSuggestionsRequest ?: return null
    val specs = inline.inlinePresentationSpecs
    if (specs.isEmpty()) return null
    return specs to inline.maxSuggestionCount
  }

  @Suppress("DEPRECATION")
  private fun dataset(
    ids: List<AutofillId>,
    sender: IntentSender,
    title: String,
    subtitle: String,
    icon: FillIcon,
    specs: List<InlinePresentationSpec>?,
    position: Int,
  ): Dataset {
    val dropdown = FillPresentations.dropdown(this, title, subtitle, icon)
    val chip = specs
      ?.let { it[minOf(position, it.size - 1)] }
      ?.let { FillPresentations.inline(this, it, title, subtitle, icon) }
    val builder = Dataset.Builder(dropdown)
    for (id in ids) {
      if (chip != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        builder.setValue(id, null, dropdown, chip)
      } else {
        builder.setValue(id, null, dropdown)
      }
    }
    return builder.setAuthentication(sender).build()
  }

  private fun authentication(
    mode: String,
    path: String?,
    ids: ArrayList<AutofillId>,
    kinds: ArrayList<String>,
    packageName: String?,
    domain: String?,
    screenHasCodeField: Boolean,
    extras: (Intent) -> Intent = { it },
  ): IntentSender {
    val intent = extras(Intent(this, AutofillActivity::class.java))
      .putExtra(AutofillContract.EXTRA_MODE, mode)
      .putExtra(AutofillContract.EXTRA_PATH, path)
      .putParcelableArrayListExtra(AutofillContract.EXTRA_IDS, ids)
      .putStringArrayListExtra(AutofillContract.EXTRA_KINDS, kinds)
      .putExtra(AutofillContract.EXTRA_PACKAGE, packageName)
      .putExtra(AutofillContract.EXTRA_DOMAIN, domain)
      .putExtra(AutofillContract.EXTRA_CODE_FIELD, screenHasCodeField)
    // Intents differing only in extras are the same PendingIntent, so each gets its own code.
    val code = requestCodes.incrementAndGet()
    return PendingIntent.getActivity(
      this,
      code,
      intent,
      PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      creatorOptions(),
    ).intentSender
  }

  private companion object {
    const val TAG = "ZarkeyAutofill"
    const val SEARCH_TITLE = "Search Zarkey"
    const val GENERATE_TITLE = "Generate password"
    const val OTP_TITLE = "One-time code"
    const val MAX_MATCHES = 8

    /**
     * Android takes 10 answers in one session and then asks about no new box. An empty answer to a
     * later request than this is not sent, which leaves two for screens that have fields.
     */
    const val LAST_OPEN_REQUEST = 8

    /** Own task (the activity has no affinity), out of Recents, no window animation. */
    const val BACKGROUND_SAVE_FLAGS = Intent.FLAG_ACTIVITY_NEW_TASK or
      Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS or
      Intent.FLAG_ACTIVITY_NO_ANIMATION
    val requestCodes = AtomicInteger(1000)
  }
}
