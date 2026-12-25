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
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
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
        private const val PROBE_TIMEOUT_MS = 8000
        private const val PROBE_SERVICE_ID = "client-timesheet"
    }

    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var isShowingSetup: Boolean = false
    @Volatile
    private var lastVerifiedOrigin: String = ""
    private val ioExecutor = Executors.newSingleThreadExecutor()

    private val prefs by lazy { getSharedPreferences(PREFS_NAME, MODE_PRIVATE) }

    private fun getSavedOrigin(): String {
        val saved = prefs.getString(KEY_SERVER_ORIGIN, null)?.trim()?.trimEnd('/').orEmpty()
        if (saved.startsWith("https://") || saved.startsWith("http://")) return saved
        val builtIn = BuildConfig.APP_ORIGIN.trim().trimEnd('/')
        if (builtIn.startsWith("https://") || builtIn.startsWith("http://")) return builtIn
        return ""
    }

    private fun saveOrigin(origin: String) {
        prefs.edit().putString(KEY_SERVER_ORIGIN, origin.trimEnd('/')).apply()
    }

    private fun isBareIpv4OrLocalhost(input: String): Boolean {
        val host = input.substringBefore("/").substringBefore(":").lowercase()
        if (host == "localhost") return true
        val m = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$").matchEntire(host) ?: return false
        return (1..4).all { m.groupValues[it].toIntOrNull()?.let { n -> n in 0..255 } == true }
    }

    private fun normalizeOrigin(raw: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty() || trimmed.any { it.isWhitespace() }) return null
        val hasScheme = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://").containsMatchIn(trimmed)
        val defaultScheme = if (isBareIpv4OrLocalhost(trimmed)) "http://" else "https://"
        val withScheme = if (hasScheme) trimmed else "$defaultScheme$trimmed"
        val uri = runCatching { Uri.parse(withScheme) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "https" && scheme != "http") return null
        if (!uri.userInfo.isNullOrEmpty()) return null
        val host = uri.host?.lowercase().orEmpty()
        val validHost = host == "localhost" ||
            (host.contains(".") && !host.startsWith(".") && !host.endsWith(".") && !host.contains(".."))
        if (host.isEmpty() || !validHost) return null
        val defaultPort = if (scheme == "https") 443 else 80
        val port = if (uri.port != -1 && uri.port != defaultPort) ":${uri.port}" else ""
        return "$scheme://$host$port"
    }

    private fun matchesOrigin(uri: Uri, origin: String): Boolean {
        if (origin.isEmpty()) return false
        val target = Uri.parse(origin)
        val s1 = uri.scheme?.lowercase()
        val s2 = target.scheme?.lowercase()
        if (s1 != s2) return false
        val h1 = uri.host?.lowercase()
        val h2 = target.host?.lowercase()
        if (h1.isNullOrEmpty() || h1 != h2) return false
        val p1 = if (uri.port == -1) (if (s1 == "https") 443 else 80) else uri.port
        val p2 = if (target.port == -1) (if (s2 == "https") 443 else 80) else target.port
        return p1 == p2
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
                lastVerifiedOrigin = ""
                showSetupScreen(prefill = getSavedOrigin(), initialError = null)
            }
        }

        @JavascriptInterface
        fun probeServer(rawOrigin: String) {
            val normalized = normalizeOrigin(rawOrigin)
            if (normalized == null) {
                lastVerifiedOrigin = ""
                runOnUiThread {
                    webView.evaluateJavascript("window.__onShellProbeResult && window.__onShellProbeResult('invalid', '', '');", null)
                }
                return
            }
            lastVerifiedOrigin = ""
            ioExecutor.execute {
                var status = "unreachable"
                var version = ""
                try {
                    val conn = (URL("$normalized/api/probe").openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"
                        connectTimeout = PROBE_TIMEOUT_MS
                        readTimeout = PROBE_TIMEOUT_MS
                        instanceFollowRedirects = false
                        useCaches = false
                    }
                    try {
                        val code = conn.responseCode
                        if (code == 200) {
                            val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                            val json = runCatching { JSONObject(body) }.getOrNull()
                            val service = json?.optString("service", "") ?: ""
                            val ok = json?.optBoolean("ok", false) ?: false
                            val ver = json?.optString("version", "") ?: ""
                            if (service == PROBE_SERVICE_ID && ok && ver.isNotEmpty()) {
                                status = "ok"
                                version = ver
                                lastVerifiedOrigin = normalized
                            } else {
                                status = "not_timesheet"
                            }
                        } else if (code in 200..499) {
                            status = "not_timesheet"
                        } else {
                            status = "unreachable"
                        }
                    } finally {
                        conn.disconnect()
                    }
                } catch (_: Exception) {
                    status = "unreachable"
                }

                val js = "window.__onShellProbeResult && window.__onShellProbeResult(${JSONObject.quote(status)}, ${JSONObject.quote(version)}, ${JSONObject.quote(if (status == "ok") normalized else "")});"
                runOnUiThread {
                    webView.evaluateJavascript(js, null)
                }
            }
        }

        @JavascriptInterface
        fun connectVerified(rawOrigin: String) {
            // Hard logic gate: refuse to persist or navigate unless exact origin passed /api/probe.
            val normalized = normalizeOrigin(rawOrigin) ?: return
            if (normalized != lastVerifiedOrigin) return
            runOnUiThread {
                saveOrigin(normalized)
                isShowingSetup = false
                webView.loadUrl(normalized)
            }
        }
    }

    private fun showSetupScreen(prefill: String? = null, initialError: String? = null) {
        isShowingSetup = true
        lastVerifiedOrigin = ""
        val html = assets.open("setup.html").bufferedReader(Charsets.UTF_8).use { it.readText() }
        val initCall = "window.__initShellSetup && window.__initShellSetup(${JSONObject.quote(prefill ?: "")}, ${JSONObject.quote(initialError ?: "")});"
        webView.tag = initCall
        webView.loadDataWithBaseURL(SETUP_BASE_URL, html, "text/html", "UTF-8", null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        webView.setBackgroundColor(Color.parseColor("#0A0C0E"))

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

        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
            WebSettingsCompat.setWebAuthenticationSupport(
                webView.settings,
                WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP
            )
        }

        webView.addJavascriptInterface(ShellBridge(), "TimesheetShell")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                val uri = request.url ?: return false
                if (matchesOrigin(uri, getSavedOrigin())) {
                    return false
                }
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
        if (data != null && matchesOrigin(data, savedOrigin)) {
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
