import { webview } from '@kit.ArkWeb';
import { picker } from '@kit.CoreFileKit';
import { common, Want } from '@kit.AbilityKit';
import { http } from '@kit.NetworkKit';

PersistentStorage.persistProp<string>('serverOrigin', '');
PersistentStorage.persistProp<string>('setupLocale', 'zh-CN');

const PROBE_SERVICE_ID = 'client-timesheet';

interface SetupCopy {
  brand: string;
  title: string;
  label: string;
  subtitle: string;
  test: string;
  testing: string;
  connect: string;
  invalid: string;
  verifiedPrefix: string;
  notTimesheet: string;
  unreachable: string;
  switchServer: string;
}

const COPY_MAP: Record<string, SetupCopy> = {
  'zh-CN': {
    brand: 'MKPM 账本',
    title: '连接服务器',
    label: '服务器地址',
    subtitle: '输入服务器域名或 IP:端口',
    test: '检测',
    testing: '检测中…',
    connect: '连接',
    invalid: '请输入有效的服务器地址',
    verifiedPrefix: '✓ 已确认工时账本服务器 · v',
    notTimesheet: '! 该地址可访问，但不是工时账本服务器',
    unreachable: '× 无法连接到该地址，请检查域名、IP 或网络',
    switchServer: '切换服务器',
  },
  'zh-HK': {
    brand: 'MKPM 帳本',
    title: '連接伺服器',
    label: '伺服器地址',
    subtitle: '輸入伺服器域名或 IP:連接埠',
    test: '檢測',
    testing: '檢測中…',
    connect: '連接',
    invalid: '請輸入有效的伺服器地址',
    verifiedPrefix: '✓ 已確認工時賬本伺服器 · v',
    notTimesheet: '! 該地址可存取，但不是工時賬本伺服器',
    unreachable: '× 無法連接到該地址，請檢查域名、IP 或網絡',
    switchServer: '切換伺服器',
  },
  'en-GB': {
    brand: 'MKPM Timesheet',
    title: 'Connect to server',
    label: 'Server address',
    subtitle: 'Enter server domain or IP:port',
    test: 'Test',
    testing: 'Testing…',
    connect: 'Connect',
    invalid: 'Enter a valid server address',
    verifiedPrefix: '✓ Verified timesheet server · v',
    notTimesheet: '! Reachable, but not a timesheet server',
    unreachable: '× Cannot reach address. Check domain, IP, or network.',
    switchServer: 'Switch server',
  },
  'hi': {
    brand: 'MKPM कार्य समय बही',
    title: 'सर्वर से कनेक्ट करें',
    label: 'सर्वर पता',
    subtitle: 'सर्वर डोमेन या IP:पोर्ट दर्ज करें',
    test: 'जाँचें',
    testing: 'जाँच हो रही है…',
    connect: 'कनेक्ट करें',
    invalid: 'कृपया मान्य सर्वर पता दर्ज करें',
    verifiedPrefix: '✓ सत्यापित टाइमशीट सर्वर · v',
    notTimesheet: '! पता उपलब्ध है, पर यह टाइमशीट सर्वर नहीं है',
    unreachable: '× इस पते से कनेक्ट नहीं हो सका। डोमेन, IP या नेटवर्क जांचें।',
    switchServer: 'सर्वर बदलें',
  },
  'ur': {
    brand: 'MKPM ٹائم شیٹ',
    title: 'سرور سے منسلک ہوں',
    label: 'سرور کا پتہ',
    subtitle: 'سرور کا ڈومین یا IP:پورٹ درج کریں',
    test: 'جانچیں',
    testing: 'جانچ جاری ہے…',
    connect: 'منسلک ہوں',
    invalid: 'براہ کرم درست سرور پتہ درج کریں',
    verifiedPrefix: '✓ تصدیق شدہ ٹائم شیٹ سرور · v',
    notTimesheet: '! پتہ قابلِ رسائی ہے، مگر یہ ٹائم شیٹ سرور نہیں',
    unreachable: '× اس پتے سے کنکشن نہیں ہو سکا۔ ڈومین، IP یا نیٹ ورک چیک کریں۔',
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

function isBareIpv4OrLocalhost(input: string): boolean {
  const host = input.split('/')[0].split(':')[0].toLowerCase();
  if (host === 'localhost') return true;
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  return Number(m[1]) <= 255 && Number(m[2]) <= 255 && Number(m[3]) <= 255 && Number(m[4]) <= 255;
}

function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  const defaultScheme = isBareIpv4OrLocalhost(trimmed) ? 'http://' : 'https://';
  const withScheme = hasScheme ? trimmed : `${defaultScheme}${trimmed}`;
  const m = withScheme.match(/^(https?):\/\/([^\/?#]+)(?:[\/?#].*)?$/i);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  const authority = m[2];
  if (authority.includes('@')) return null;
  const hostPort = authority.split(':');
  const host = hostPort[0].toLowerCase();
  const validHost = host === 'localhost' || (host.includes('.') && !host.startsWith('.') && !host.endsWith('.') && !host.includes('..'));
  if (!host || !validHost) return null;
  const defaultPort = scheme === 'https' ? '443' : '80';
  const port = hostPort.length === 2 && /^\d+$/.test(hostPort[1]) && hostPort[1] !== defaultPort ? `:${hostPort[1]}` : '';
  return `${scheme}://${host}${port}`;
}

@Entry
@Component
struct Index {
  @StorageLink('serverOrigin') serverOrigin: string = '';
  @StorageLink('setupLocale') setupLocale: string = 'zh-CN';
  @StorageLink('launchUri') launchUri: string = '';
  @State showSetup: boolean = false;
  @State inputValue: string = '';
  @State testing: boolean = false;
  @State probeStatus: string = '';
  @State verifiedOrigin: string = '';
  @State verifiedVersion: string = '';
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
    this.probeStatus = err;
    this.verifiedOrigin = '';
    this.verifiedVersion = '';
    this.testing = false;
    this.showSetup = true;
  }

  private canConnect(): boolean {
    const norm = normalizeOrigin(this.inputValue);
    return !this.testing && this.probeStatus === 'ok' && Boolean(this.verifiedOrigin) && norm === this.verifiedOrigin;
  }

  private async runProbe(): Promise<void> {
    if (this.testing) return;
    this.verifiedOrigin = '';
    this.verifiedVersion = '';
    const normalized = normalizeOrigin(this.inputValue);
    if (!normalized) {
      this.probeStatus = 'invalid';
      return;
    }
    this.testing = true;
    this.probeStatus = '';
    const req = http.createHttp();
    try {
      const resp = await req.request(`${normalized}/api/probe`, {
        method: http.RequestMethod.GET,
        connectTimeout: 8000,
        readTimeout: 8000,
      });
      if (resp.responseCode === 200) {
        const parsed = JSON.parse(String(resp.result ?? '{}')) as Record<string, unknown>;
        if (parsed.service === PROBE_SERVICE_ID && parsed.ok === true && typeof parsed.version === 'string' && parsed.version.length > 0) {
          this.verifiedOrigin = normalized;
          this.verifiedVersion = parsed.version;
          this.probeStatus = 'ok';
        } else {
          this.probeStatus = 'not_timesheet';
        }
      } else if (resp.responseCode >= 200 && resp.responseCode < 500) {
        this.probeStatus = 'not_timesheet';
      } else {
        this.probeStatus = 'unreachable';
      }
    } catch {
      this.probeStatus = 'unreachable';
    } finally {
      this.testing = false;
      req.destroy();
    }
  }

  private connectVerified(): void {
    // Hard logic gate: never persist or navigate unless exact current origin passed /api/probe.
    if (!this.canConnect()) return;
    this.serverOrigin = this.verifiedOrigin;
    this.showSetup = false;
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
            TextInput({ text: this.inputValue, placeholder: 'timesheet.example.com / 192.168.1.10:8787' })
              .type(InputType.URL)
              .direction(Direction.Ltr)
              .height(44)
              .fontColor('#F5F2EB')
              .placeholderColor('#6B7280')
              .backgroundColor('#0A0C0E')
              .border({
                width: 1,
                color: this.probeStatus === 'ok' ? '#2D9D78' : (this.probeStatus ? '#B84242' : '#262A30'),
                radius: 8,
              })
              .enabled(!this.testing)
              .onChange((val: string) => {
                this.inputValue = val;
                // Hard gate: any edit resets probe state and re-disables Connect.
                this.probeStatus = '';
                this.verifiedOrigin = '';
                this.verifiedVersion = '';
              })
            if (this.probeStatus) {
              Text(
                this.probeStatus === 'ok'
                  ? `${this.copy().verifiedPrefix}${this.verifiedVersion}`
                  : (this.probeStatus === 'not_timesheet'
                    ? this.copy().notTimesheet
                    : (this.probeStatus === 'invalid' ? `× ${this.copy().invalid}` : this.copy().unreachable))
              )
                .fontSize(13)
                .fontColor(
                  this.probeStatus === 'ok' ? '#6FE3B9' : (this.probeStatus === 'not_timesheet' ? '#F2C97D' : '#F26D6D')
                )
                .width('100%')
                .padding({ top: 8, bottom: 8, left: 10, right: 10 })
                .border({
                  width: 1,
                  color: this.probeStatus === 'ok' ? '#2D9D78' : (this.probeStatus === 'not_timesheet' ? '#C48A2C' : '#B84242'),
                  radius: 8,
                })
            }
            Row({ space: 10 }) {
              Button(this.testing ? this.copy().testing : this.copy().test)
                .width('35%')
                .height(44)
                .backgroundColor(Color.Transparent)
                .fontColor('#F5F2EB')
                .border({ width: 1, color: '#262A30', radius: 8 })
                .enabled(!this.testing)
                .onClick(() => {
                  this.runProbe();
                })
              Button(this.copy().connect)
                .layoutWeight(1)
                .height(44)
                .backgroundColor('#F5F2EB')
                .fontColor('#0A0C0E')
                .fontWeight(FontWeight.Medium)
                .borderRadius(8)
                .opacity(this.canConnect() ? 1 : 0.42)
                .enabled(this.canConnect())
                .onClick(() => {
                  this.connectVerified();
                })
            }
            .width('100%')
            .margin({ top: 4 })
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
