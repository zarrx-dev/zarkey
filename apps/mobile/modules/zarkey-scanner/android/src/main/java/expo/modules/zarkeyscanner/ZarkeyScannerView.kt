package expo.modules.zarkeyscanner

import android.annotation.SuppressLint
import android.content.Context
import android.os.SystemClock
import android.util.Log
import android.util.Size
import android.view.View
import android.view.ViewGroup
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import zxingcpp.BarcodeReader

private const val TAG = "ZarkeyScanner"
private const val REPEAT_MS = 1000L

/** Few, but more than one: another code next to the wanted one must not hide it. */
private const val MAX_CODES_PER_FRAME = 4

/** Dense authenticator export codes need the detail. In sensor coordinates, so landscape. */
private val ANALYSIS_SIZE = Size(1920, 1080)

/**
 * Back camera preview that reads QR codes and reports their text in `onCode`. The camera runs
 * only while the view is attached and the activity is resumed. Codes hold secrets: nothing
 * here logs one or keeps a frame.
 */
@SuppressLint("ViewConstructor")
class ZarkeyScannerView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onCode by EventDispatcher()

  // PreviewView adds its texture later, and React Native does not lay out native children.
  override val shouldUseAndroidLayout = true

  private val previewView = PreviewView(context).apply {
    // A SurfaceView would not follow the sliding modal or sit under the overlays.
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
    scaleType = PreviewView.ScaleType.FILL_CENTER
  }

  private var lifecycle: Lifecycle? = null
  private var executor: ExecutorService? = null
  private var provider: ProcessCameraProvider? = null
  private var preview: Preview? = null
  private var analysis: ImageAnalysis? = null

  /** Changes on every start and stop, so that late callbacks of an older run do nothing. */
  private var run = 0

  private val lifecycleObserver = LifecycleEventObserver { owner, event ->
    when (event) {
      Lifecycle.Event.ON_RESUME -> start(owner)
      Lifecycle.Event.ON_PAUSE -> stop()
      else -> Unit
    }
  }

  init {
    previewView.setOnHierarchyChangeListener(object : ViewGroup.OnHierarchyChangeListener {
      override fun onChildViewAdded(parent: View?, child: View?) {
        post { measureAndLayout() }
      }

      override fun onChildViewRemoved(parent: View?, child: View?) = Unit
    })
    addView(previewView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    executor = Executors.newSingleThreadExecutor()
    val owner = appContext.currentActivity as? LifecycleOwner ?: return
    // Adding the observer to a resumed activity delivers ON_RESUME right away.
    lifecycle = owner.lifecycle.also { it.addObserver(lifecycleObserver) }
  }

  override fun onDetachedFromWindow() {
    lifecycle?.removeObserver(lifecycleObserver)
    lifecycle = null
    stop()
    executor?.shutdown()
    executor = null
    super.onDetachedFromWindow()
  }

  private fun start(owner: LifecycleOwner) {
    stop()
    val current = run
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener(
      {
        if (current == run) {
          // No back camera, or the camera or decoder cannot start: stay black, do not crash.
          try {
            bind(future.get(), owner, current)
          } catch (e: Throwable) {
            Log.w(TAG, "The camera could not be started", e)
          }
        }
      },
      ContextCompat.getMainExecutor(context),
    )
  }

  private fun bind(cameraProvider: ProcessCameraProvider, owner: LifecycleOwner, current: Int) {
    val analysisExecutor = executor ?: return

    val newPreview = Preview.Builder()
      .setResolutionSelector(
        ResolutionSelector.Builder()
          .setResolutionStrategy(ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY)
          .build(),
      )
      .build()
    newPreview.surfaceProvider = previewView.surfaceProvider

    val newAnalysis = ImageAnalysis.Builder()
      .setResolutionSelector(
        ResolutionSelector.Builder()
          // Without this the default 4:3 ratio wins over the size asked for.
          .setAspectRatioStrategy(AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY)
          .setResolutionStrategy(
            ResolutionStrategy(
              ANALYSIS_SIZE,
              ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER,
            ),
          )
          .build(),
      )
      .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
      .build()

    val reader = BarcodeReader(
      BarcodeReader.Options(
        // Model 2 is the ordinary QR code. QR_CODE would also read Micro QR, rMQR and Model 1.
        formats = setOf(BarcodeReader.Format.QR_CODE_MODEL_2),
        tryHarder = true,
        tryRotate = true,
        tryInvert = true,
        tryDownscale = true,
        maxNumberOfSymbols = MAX_CODES_PER_FRAME,
        // The default rewrites some content for reading by people.
        textMode = BarcodeReader.TextMode.PLAIN,
      ),
    )
    val filter = RepeatFilter(REPEAT_MS)
    newAnalysis.setAnalyzer(analysisExecutor) { image -> analyze(image, reader, filter, current) }

    cameraProvider.unbindAll()
    provider = cameraProvider
    preview = newPreview
    analysis = newAnalysis
    cameraProvider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, newPreview, newAnalysis)
  }

  /** Runs on the analysis thread. */
  private fun analyze(image: ImageProxy, reader: BarcodeReader, filter: RepeatFilter, current: Int) {
    try {
      for (result in reader.read(image)) {
        val text = result.text
        if (result.error != null || text.isNullOrEmpty()) continue
        if (filter.accept(text, SystemClock.elapsedRealtime())) send(text, current)
      }
    } catch (e: Exception) {
      // One bad frame must not stop scanning. Not logged: the message could quote the content.
    } finally {
      image.close()
    }
  }

  private fun send(text: String, current: Int) {
    ContextCompat.getMainExecutor(context).execute {
      if (current == run) onCode(mapOf("text" to text))
    }
  }

  private fun stop() {
    run += 1
    analysis?.clearAnalyzer()
    val cameraProvider = provider
    if (cameraProvider != null) {
      listOfNotNull(preview, analysis).forEach { cameraProvider.unbind(it) }
    }
    provider = null
    preview = null
    analysis = null
  }
}
