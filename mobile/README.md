# v2.0 Native Mobile Shells (`mobile/`)

Lightweight WebView shells for `https://log.uksev.co.uk` sharing the exact web UI and dual-layer icon geometry from `docs/wireframes/pwa/icons/icon.svg`.

## Security Rule (Non-Negotiable)
- **Signing keystores (`*.jks`, `*.keystore`, `*.p12`, `*.p7b`, `*.cer`, `signing.properties`) MUST NEVER be committed to this repository or shared in chat.**
- Both projects build **unsigned** release packages by default. Signing happens strictly on PandaQuQ's local machine.

## Android APK (`mobile/android/`, Android 8.0+ / HarmonyOS 4 & earlier)
- Capabilities: persistent `CookieManager`, `WebChromeClient.onShowFileChooser` (camera capture via `FileProvider` + gallery/document picker), same-origin navigation + external links in system browser, `/s/*` deep-link support, adaptive launcher icon.
- Build unsigned release APK:
  ```bash
  cd mobile/android
  gradle :app:assembleRelease
  ```
- Sign locally on Panda's machine:
  ```bash
  KEYSTORE_PATH=/abs/path/outside/repo/release.jks KEY_ALIAS=uksev \
    mobile/android/scripts/sign-local.sh \
    mobile/android/app/build/outputs/apk/release/app-release-unsigned.apk \
    /tmp/uksev-timesheet-v2.0.0.apk
  ```

## HarmonyOS NEXT HAP (`mobile/harmony/`, HarmonyOS 5+ ArkTS Stage Model)
- Capabilities: ArkUI `Web` container, `WebCookieManager.saveCookieAsync()`, `onShowFileSelector` (`PhotoViewPicker` / `DocumentViewPicker`), external browser `Want` handoff, layered SVG icon (`AppScope/resources/base/media/layered_image.json`).
- Open `mobile/harmony/` in DevEco Studio, configure local signing profile (outside git), and build `entry-default-signed.hap`.

## Enabling Tiered Install Banner
Once a release package is uploaded (e.g. GitHub Release), set `APP_DOWNLOAD_URL=https://...` on the server. `GET /api/config` returns `appDownloadUrl` and the frontend automatically offers the native download first on Android/HarmonyOS with fallback to PWA install.
