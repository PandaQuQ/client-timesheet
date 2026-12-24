package uk.co.uksev.timesheet

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.MediaStore
import android.view.View
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class MainActivity : ComponentActivity() {
    companion object {
        private const val PREFS_NAME = "timesheet_shell"
        private const val KEY_SERVER_ORIGIN = "server_origin"
        private const val SETUP_BASE_URL = "https://setup.invalid/"
        private const val HEALTH_TIMEOUT_MS = 8000
    }

    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var isShowingSetup: Boolean = false
    private val ioExecutor = Executors.newSingleThreadExecutor()

    private val prefs by lazy { getSharedPreferences(PREFS_NAME, MODE_PRIVATE) }

    private fun getSavedOrigin(): String {
        val saved = prefs.getString(KEY_SERVER_ORIGIN, null)?.trim()?.trimEnd('/').orEmpty()
        if (saved.startsWith("https://")) return saved
        val builtIn = BuildConfig.APP_ORIGIN.trim().trimEnd('/')
        if (builtIn.startsWith("https://")) return builtIn
        return ""
    }

    private fun saveOrigin(origin: String) {
        prefs.edit().putString(KEY_SERVER_ORIGIN, origin.trimEnd('/')).apply()
    }

    private fun currentAllowedHost(): String {
        val origin = getSavedOrigin()
        if (origin.isEmpty()) return ""
        return Uri.parse(origin).host?.lowercase().orEmpty()
    }

    private fun normalizeOrigin(raw: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed.any { it.isWhitespace() }) return null
        val withScheme = if (Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://").containsMatchIn(trimmed)) {
            trimmed
        } else {
            "https://$trimmed"
        }
        val uri = runCatching { Uri.parse(withScheme) }.getOrNull() ?: return null
        if (uri.scheme?.lowercase() != "https") return null
        if (!uri.userInfo.isNullOrEmpty()) return null
        val host = uri.host?.lowercase().orEmpty()
        if (host.isEmpty() || !host.contains(".") || host.startsWith(".") || host.endsWith(".") || host.contains("..")) {
            return null
        }
        val port = if (uri.port != -1 && uri.port != 443) ":${uri.port}" else ""
        return "https://$host$port"
    }

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val cb = filePathCallback
            filePathCallback = null
            if (cb == null) return@registerForActivityResult

            if (result.resultCode != Activity.RESULT_OK) {
                cb.onReceiveValue(null)
                pendingCameraUri = null
                return@registerForActivityResult
            }

            val data = result.data
            val uris: Array<Uri>? = when {
                data?.clipData != null -> {
                    val clip = data.clipData!!
                    Array(clip.itemCount) { i -> clip.getItemAt(i).uri }
                }
                data?.data != null -> arrayOf(data.data!!)
                pendingCameraUri != null -> arrayOf(pendingCameraUri!!)
                else -> null
            }
            pendingCameraUri = null
            cb.onReceiveValue(uris)
        }

    inner class ShellBridge {
        @JavascriptInterface
        fun getServerOrigin(): String = getSavedOrigin()

        @JavascriptInterface
        fun openServerSetup() {
            runOnUiThread {
                showSetupScreen(prefill = getSavedOrigin(), initialError = null)
            }
        }

        @JavascriptInterface
        fun verifyAndConnect(rawOrigin: String) {
            val normalized = normalizeOrigin(rawOrigin)
            if (normalized == null) {
                runOnUiThread {
                    webView.evaluateJavascript("window.__onShellVerifyResult && window.__onShellVerifyResult(false, 'invalid');", null)
                }
                return
            }
            ioExecutor.execute {
                val ok = runCatching {
                    val conn = (URL("$normalized/api/health").openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"
                        connectTimeout = HEALTH_TIMEOUT_MS
                        readTimeout = HEALTH_TIMEOUT_MS
                        instanceFollowRedirects = false
                        useCaches = false
                    }
                    try {
                        conn.responseCode == 200
                    } finally {
                        conn.disconnect()
                    }
                }.getOrDefault(false)

                runOnUiThread {
                    if (ok) {
                        saveOrigin(normalized)
                        isShowingSetup = false
                        webView.loadUrl(normalized)
                    } else {
                        webView.evaluateJavascript("window.__onShellVerifyResult && window.__onShellVerifyResult(false, 'unreachable');", null)
                    }
                }
            }
        }
    }

    private fun showSetupScreen(prefill: String? = null, initialError: String? = null) {
        isShowingSetup = true
        val html = assets.open("setup.html").bufferedReader(Charsets.UTF_8).use { it.readText() }
        val initCall = "window.__initShellSetup && window.__initShellSetup(${JSONObject.quote(prefill ?: "")}, ${JSONObject.quote(initialError ?: "")});"
        webView.tag = initCall
        webView.loadDataWithBaseURL(SETUP_BASE_URL, html, "text/html", "UTF-8", null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        // Turn off the system edge glow; the page draws its own overscroll bounce.
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        // Match the page background so the system-bar padding does not show as white strips.
        webView.setBackgroundColor(Color.parseColor("#0A0C0E"))

        // WebView ignores padding set on itself, so padding the WebView directly left the
        // page under the status bar. Put it in a container and pad the container instead,
        // which moves and shrinks the WebView to the area inside the system bars.
        val container = FrameLayout(this)
        container.setBackgroundColor(Color.parseColor("#0A0C0E"))
        container.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(container)

        // targetSdk 35 draws edge-to-edge, so the content extends under the status bar and
        // navigation bar. Android WebView reports env(safe-area-inset-*) as 0 to the page,
        // so keep the WebView inside the system bars and display cutout here instead.
        ViewCompat.setOnApplyWindowInsetsListener(container) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(container)

        val cookies = CookieManager.getInstance()
        cookies.setAcceptCookie(true)
        cookies.setAcceptThirdPartyCookies(webView, false)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(false)
        }

        webView.addJavascriptInterface(ShellBridge(), "TimesheetShell")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url ?: return false
                val scheme = uri.scheme?.lowercase()
                val host = uri.host?.lowercase()
                val allowed = currentAllowedHost()
                if (scheme == "https" && allowed.isNotEmpty() && host == allowed) {
                    return false
                }
                // External links open in system browser / handler.
                runCatching {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                }
                return true
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                if (isShowingSetup) {
                    val initCall = view.tag as? String
                    if (!initCall.isNullOrEmpty()) {
                        view.tag = null
                        view.evaluateJavascript(initCall, null)
                    }
                }
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                super.onReceivedError(view, request, error)
                // Fallback so a wrong or unreachable server never traps the user.
                if (request.isForMainFrame && !isShowingSetup) {
                    showSetupScreen(prefill = getSavedOrigin(), initialError = "unreachable")
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback

                val acceptTypes = params.acceptTypes?.filter { it.isNotBlank() }.orEmpty()
                val wantsImages = acceptTypes.isEmpty() ||
                    acceptTypes.any { it.startsWith("image/") || it == "*/*" }

                val contentIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = if (acceptTypes.size == 1) acceptTypes[0] else "*/*"
                    if (acceptTypes.size > 1) {
                        putExtra(Intent.EXTRA_MIME_TYPES, acceptTypes.toTypedArray())
                    }
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
                }

                val extraIntents = mutableListOf<Intent>()
                if (wantsImages) {
                    createCameraIntent()?.let { extraIntents.add(it) }
                }

                val chooser = Intent.createChooser(contentIntent, null).apply {
                    if (extraIntents.isNotEmpty()) {
                        putExtra(Intent.EXTRA_INITIAL_INTENTS, extraIntents.toTypedArray())
                    }
                }

                return runCatching {
                    fileChooserLauncher.launch(chooser)
                    true
                }.getOrElse {
                    filePathCallback = null
                    pendingCameraUri = null
                    false
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (!isShowingSetup && webView.canGoBack()) {
                    webView.goBack()
                } else {
                    finish()
                }
            }
        })

        val initialOrigin = getSavedOrigin()
        if (initialOrigin.isEmpty()) {
            showSetupScreen()
        } else {
            webView.loadUrl(resolveStartUrl(intent, initialOrigin))
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val saved = getSavedOrigin()
        if (saved.isEmpty()) return
        val url = resolveStartUrl(intent, saved)
        if (url != webView.url) {
            isShowingSetup = false
            webView.loadUrl(url)
        }
    }

    override fun onPause() {
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        ioExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun resolveStartUrl(intent: Intent?, savedOrigin: String): String {
        val data = intent?.data
        val allowed = Uri.parse(savedOrigin).host?.lowercase().orEmpty()
        if (data != null &&
            data.scheme?.lowercase() == "https" &&
            allowed.isNotEmpty() &&
            data.host?.lowercase() == allowed
        ) {
            return data.toString()
        }
        return savedOrigin
    }

    private fun createCameraIntent(): Intent? {
        val dir = File(cacheDir, "captures").apply { mkdirs() }
        val file = File(dir, "capture_${System.currentTimeMillis()}.jpg")
        val uri = FileProvider.getUriForFile(this, "${BuildConfig.APPLICATION_ID}.fileprovider", file)
        val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
            putExtra(MediaStore.EXTRA_OUTPUT, uri)
            addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        return if (intent.resolveActivity(packageManager) != null) {
            pendingCameraUri = uri
            intent
        } else {
            null
        }
    }
}
