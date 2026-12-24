import { webview } from '@kit.ArkWeb';
import { picker } from '@kit.CoreFileKit';
import { common, Want } from '@kit.AbilityKit';
import { http } from '@kit.NetworkKit';

PersistentStorage.persistProp<string>('serverOrigin', '');
PersistentStorage.persistProp<string>('setupLocale', 'zh-CN');

interface SetupCopy {
  brand: string;
  title: string;
  label: string;
  subtitle: string;
  connect: string;
  checking: string;
  invalid: string;
  unreachable: string;
  switchServer: string;
}

const COPY_MAP: Record<string, SetupCopy> = {
  'zh-CN': {
    brand: 'MKPM 账本',
    title: '连接服务器',
    label: '服务器地址',
    subtitle: '输入服务器域名或网址',
    connect: '连接',
    checking: '正在验证连接…',
    invalid: '请输入有效的服务器地址',
    unreachable: '无法连接到服务器，请检查地址或网络',
    switchServer: '切换服务器',
  },
  'zh-HK': {
    brand: 'MKPM 帳本',
    title: '連接伺服器',
    label: '伺服器地址',
    subtitle: '輸入伺服器域名或網址',
    connect: '連接',
    checking: '正在驗證連接…',
    invalid: '請輸入有效的伺服器地址',
    unreachable: '無法連接到伺服器，請檢查地址或網絡',
    switchServer: '切換伺服器',
  },
  'en-GB': {
    brand: 'MKPM Timesheet',
    title: 'Connect to server',
    label: 'Server address',
    subtitle: 'Enter your server domain or URL',
    connect: 'Connect',
    checking: 'Checking connection…',
    invalid: 'Enter a valid server address',
    unreachable: 'Unable to reach server. Check the address or network.',
    switchServer: 'Switch server',
  },
  'hi': {
    brand: 'MKPM कार्य समय बही',
    title: 'सर्वर से कनेक्ट करें',
    label: 'सर्वर पता',
    subtitle: 'सर्वर डोमेन या URL दर्ज करें',
    connect: 'कनेक्ट करें',
    checking: 'कनेक्शन जांचा जा रहा है…',
    invalid: 'कृपया मान्य सर्वर पता दर्ज करें',
    unreachable: 'सर्वर से कनेक्ट नहीं हो सका। पता या नेटवर्क जांचें।',
    switchServer: 'सर्वर बदलें',
  },
  'ur': {
    brand: 'MKPM ٹائم شیٹ',
    title: 'سرور سے منسلک ہوں',
    label: 'سرور کا پتہ',
    subtitle: 'سرور کا ڈومین یا URL درج کریں',
    connect: 'منسلک ہوں',
    checking: 'کنکشن چیک کیا جا رہا ہے…',
    invalid: 'براہ کرم درست سرور پتہ درج کریں',
    unreachable: 'سرور تک رسائی ممکن نہیں۔ پتہ یا نیٹ ورک چیک کریں۔',
    switchServer: 'سرور تبدیل کریں',
  },
};

const LOCALE_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'zh-CN', label: '简体中文' },
  { key: 'zh-HK', label: '繁體中文' },
  { key: 'en-GB', label: 'English' },
  { key: 'hi', label: 'हिन्दी' },
  { key: 'ur', label: 'اردو' },
];

function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  const m = withScheme.match(/^https:\/\/([^\/?#]+)(?:[\/?#].*)?$/i);
  if (!m) return null;
  const authority = m[1];
  if (authority.includes('@')) return null;
  const hostPort = authority.split(':');
  const host = hostPort[0].toLowerCase();
  if (!host || !host.includes('.') || host.startsWith('.') || host.endsWith('.') || host.includes('..')) {
    return null;
  }
  const port = hostPort.length === 2 && /^\d+$/.test(hostPort[1]) && hostPort[1] !== '443' ? `:${hostPort[1]}` : '';
  return `https://${host}${port}`;
}

@Entry
@Component
struct Index {
  @StorageLink('serverOrigin') serverOrigin: string = '';
  @StorageLink('setupLocale') setupLocale: string = 'zh-CN';
  @StorageLink('launchUri') launchUri: string = '';
  @State showSetup: boolean = false;
  @State inputValue: string = '';
  @State busy: boolean = false;
  @State errorCode: string = '';
  private controller: webview.WebviewController = new webview.WebviewController();

  aboutToAppear(): void {
    this.showSetup = !this.serverOrigin;
    if (this.serverOrigin) {
      this.inputValue = this.serverOrigin;
    }
  }

  private copy(): SetupCopy {
    return COPY_MAP[this.setupLocale] ?? COPY_MAP['zh-CN'];
  }

  private resolveTargetUrl(): string {
    if (this.launchUri && this.serverOrigin && this.launchUri.startsWith(this.serverOrigin)) {
      return this.launchUri;
    }
    return this.serverOrigin;
  }

  private openSetup(err: string = ''): void {
    this.inputValue = this.serverOrigin;
    this.errorCode = err;
    this.busy = false;
    this.showSetup = true;
  }

  private async verifyAndConnect(): Promise<void> {
    if (this.busy) return;
    this.errorCode = '';
    const normalized = normalizeOrigin(this.inputValue);
    if (!normalized) {
      this.errorCode = 'invalid';
      return;
    }
    this.busy = true;
    const req = http.createHttp();
    try {
      const resp = await req.request(`${normalized}/api/health`, {
        method: http.RequestMethod.GET,
        connectTimeout: 8000,
        readTimeout: 8000,
      });
      if (resp.responseCode === 200) {
        this.serverOrigin = normalized;
        this.showSetup = false;
        this.busy = false;
      } else {
        this.busy = false;
        this.errorCode = 'unreachable';
      }
    } catch {
      this.busy = false;
      this.errorCode = 'unreachable';
    } finally {
      req.destroy();
    }
  }

  onBackPress(): boolean {
    if (!this.showSetup && this.controller.accessBackward()) {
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
      if (this.showSetup || !this.serverOrigin) {
        Row() {
          Blank()
          Select(LOCALE_OPTIONS.map((o) => ({ value: o.label })))
            .selected(Math.max(0, LOCALE_OPTIONS.findIndex((o) => o.key === this.setupLocale)))
            .value(LOCALE_OPTIONS.find((o) => o.key === this.setupLocale)?.label ?? '简体中文')
            .fontColor('#F5F2EB')
            .backgroundColor('#14171A')
            .onSelect((idx: number) => {
              const picked = LOCALE_OPTIONS[idx];
              if (picked) this.setupLocale = picked.key;
            })
        }
        .width('100%')
        .padding({ top: 16, left: 20, right: 20 })

        Column() {
          Column({ space: 12 }) {
            Text(this.copy().brand)
              .fontSize(13)
              .fontColor('#9AA0A6')
              .width('100%')
            Text(this.copy().title)
              .fontSize(22)
              .fontWeight(FontWeight.Medium)
              .fontColor('#F5F2EB')
              .width('100%')
            Text(this.copy().subtitle)
              .fontSize(14)
              .fontColor('#9AA0A6')
              .width('100%')
            Text(this.copy().label)
              .fontSize(13)
              .fontColor('#F5F2EB')
              .width('100%')
              .margin({ top: 8 })
            TextInput({ text: this.inputValue, placeholder: 'timesheet.example.com' })
              .type(InputType.URL)
              .direction(Direction.Ltr)
              .height(44)
              .fontColor('#F5F2EB')
              .placeholderColor('#6B7280')
              .backgroundColor('#0A0C0E')
              .border({ width: 1, color: this.errorCode ? '#F26D6D' : '#262A30', radius: 8 })
              .enabled(!this.busy)
              .onChange((val: string) => {
                this.inputValue = val;
                if (this.errorCode) this.errorCode = '';
              })
            if (this.errorCode) {
              Text(this.errorCode === 'invalid' ? this.copy().invalid : this.copy().unreachable)
                .fontSize(13)
                .fontColor('#F26D6D')
                .width('100%')
            }
            Button(this.busy ? this.copy().checking : this.copy().connect)
              .width('100%')
              .height(44)
              .backgroundColor('#F5F2EB')
              .fontColor('#0A0C0E')
              .fontWeight(FontWeight.Medium)
              .borderRadius(8)
              .enabled(!this.busy)
              .margin({ top: 4 })
              .onClick(() => {
                this.verifyAndConnect();
              })
          }
          .width('100%')
          .constraintSize({ maxWidth: 380 })
          .padding(20)
          .backgroundColor('#14171A')
          .border({ width: 1, color: '#262A30', radius: 10 })
        }
        .layoutWeight(1)
        .width('100%')
        .padding({ left: 20, right: 20 })
        .justifyContent(FlexAlign.Center)
        .alignItems(HorizontalAlign.Center)
      } else {
        Web({ src: this.resolveTargetUrl(), controller: this.controller })
          .javaScriptAccess(true)
          .domStorageAccess(true)
          .fileAccess(false)
          .mixedMode(MixedMode.None)
          .javaScriptProxy({
            object: {
              getServerOrigin: (): string => this.serverOrigin,
              openServerSetup: (): void => this.openSetup(''),
            },
            name: 'TimesheetShell',
            methodList: ['getServerOrigin', 'openServerSetup'],
            controller: this.controller,
          })
          .onErrorReceive((event) => {
            if (event && event.request.isMainFrame()) {
              this.openSetup('unreachable');
            }
          })
          .onLoadIntercept((event) => {
            const url = event.data.getRequestUrl();
            if (this.serverOrigin && url.startsWith(this.serverOrigin)) {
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
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#0A0C0E')
  }
}
