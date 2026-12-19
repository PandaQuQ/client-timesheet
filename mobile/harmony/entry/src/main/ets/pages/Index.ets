import { webview } from '@kit.ArkWeb';
import { picker } from '@kit.CoreFileKit';
import { common, Want } from '@kit.AbilityKit';

const ALLOWED_ORIGIN = 'https://log.uksev.co.uk';

@Entry
@Component
struct Index {
  @StorageLink('initialUrl') initialUrl: string = ALLOWED_ORIGIN;
  private controller: webview.WebviewController = new webview.WebviewController();

  onBackPress(): boolean {
    if (this.controller.accessBackward()) {
      this.controller.backward();
      return true;
    }
    return false;
  }

  onPageHide(): void {
    webview.WebCookieManager.saveCookieAsync();
  }

  build() {
    Column() {
      Web({ src: this.initialUrl, controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(false)
        .mixedMode(MixedMode.None)
        .onLoadIntercept((event) => {
          const url = event.data.getRequestUrl();
          if (url.startsWith(ALLOWED_ORIGIN)) {
            return false;
          }
          // Open external links in system browser.
          const ctx = getContext(this) as common.UIAbilityContext;
          const want: Want = { action: 'ohos.want.action.viewData', uri: url };
          ctx.startAbility(want).catch(() => {});
          return true;
        })
        .onShowFileSelector((event) => {
          if (!event) return false;
          const accepts = event.fileSelector.getAcceptType();
          const imageOnly = accepts.length > 0 && accepts.every((t) => t.startsWith('image/'));
          if (imageOnly) {
            const photoPicker = new picker.PhotoViewPicker();
            photoPicker.select({ maxSelectNumber: 1 }).then((res) => {
              event.result.handleFileList(res.photoUris);
            }).catch(() => {
              event.result.handleFileList([]);
            });
          } else {
            const docPicker = new picker.DocumentViewPicker();
            docPicker.select({ maxSelectNumber: 1 }).then((uris) => {
              event.result.handleFileList(uris);
            }).catch(() => {
              event.result.handleFileList([]);
            });
          }
          return true;
        })
        .width('100%')
        .height('100%')
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#0A0C0E')
  }
}
