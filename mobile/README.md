# v2.0 Native Mobile Shells (`mobile/`)

Lightweight WebView shells for `https://app.example.com` sharing the exact web UI and dual-layer icon geometry from `docs/wireframes/pwa/icons/icon.svg`.

## Security Rule (Non-Negotiable)
- **Signing keystores (`*.jks`, `*.keystore`, `*.p12`, `*.p7b`, `*.cer`, `signing.properties`) MUST NEVER be committed to this repository or shared in chat.**
- Both projects build **unsigned** release packages by default. Signing happens strictly on PandaQuQ's local machine.

## Android APK (`mobile/android/`, Android 8.0+ / HarmonyOS 4 & earlier)
- Capabilities: persistent `CookieManager`, `WebChromeClient.onShowFileChooser` (camera capture via `FileProvider` + gallery/document picker), same-origin navigation + external links in system browser, `/s/*` deep-link support, adaptive launcher icon, native WebView Passkey support via `androidx.webkit` (`WEB_AUTHENTICATION_SUPPORT_FOR_APP`).
- Native Passkeys require the server to configure `ANDROID_APK_PACKAGE` and `ANDROID_APK_SHA256` so `GET /.well-known/assetlinks.json` and the `android:apk-key-hash:` WebAuthn origin allowlist match the signed APK (see `docs/DEPLOY.md` §3.2).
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

## Ubuntu Touch click (`mobile/ubuntu/`)
- **形态**：Ubuntu Touch web app，用 `webapp-container` 打开 `https://app.example.com`，并持久保存会话 Cookie。
- **包名**：`uksev-timesheet.uksev`，版本 `2.0.0`，安装包格式是 `.click`。
- **构建**：
  ```bash
  mobile/ubuntu/scripts/build-click.sh dist-mobile
  ```
  生成 `dist-mobile/uksev-timesheet-2.0.0.click` 和同名 `.sha256`。
- **签名**：这个脚本生成的 `.click` 没有签名。
- `Release Mobile` 工作流的 `ubuntu-click` 任务会构建并上传这个包。

## 公开下载文件
签名 APK 和 Ubuntu Touch `.click` 放在 `client/public/download/`，前端构建后由服务端作为静态文件提供，不需要登录：

- `https://app.example.com/download/app.apk`
- `https://app.example.com/download/app.click`

## 应用名的多语言
安装包的应用名按系统语言显示：

| 语言 | 应用名 |
|---|---|
| 简体中文 `zh-CN` | MKPM 账本 |
| 繁体中文 `zh-HK` | MKPM 帳本 |
| 英语 `en-GB` | MKPM Timesheet |
| 印地语 `hi` | MKPM कार्य समय बही |
| 乌尔都语 `ur` | MKPM ٹائم شیٹ |

- Android：`mobile/android/app/src/main/res/values-*/strings.xml`。默认资源 `values/strings.xml` 是「MKPM 账本」。
- HarmonyOS NEXT：`mobile/harmony/AppScope/resources/<语言>/element/string.json`。默认资源 `base` 是「MKPM 账本」。
- Ubuntu Touch：`mobile/ubuntu/uksev-timesheet.desktop` 的 `Name[语言]`。`manifest.json` 的 `title` 只能写一个值，保持「MKPM 账本」。
