import { Show, effect, h, signal } from "signal-dom";
import {
  SESSION_TIMEOUT_MAX_HOURS,
  SESSION_TIMEOUT_MIN_HOURS,
  SESSION_TIMEOUT_PRESET_HOURS,
  USER_LOCALES,
  type PatchMePreferencesRequest,
  type UserLocale,
  type UserPreferences,
} from "@shared/contract";
import { ApiError } from "../api/errors";
import { GuideEntryCard } from "./GuidePage";
import { ServerSwitchBar } from "../components/ServerSwitchBar";
import {
  LOCALE_NAMES,
  accountBackHash,
  applyDocumentLang,
  browserLocale,
  createLocaleProxy,
  localeChoiceLabel,
  optionLang,
  resolveLocale,
  useLocale,
  type ResolvedLocale,
} from "../locale";
import { APP_COPY } from "./copy";
import { useEnv } from "./env";
import { isRedirecting } from "./errors";
import { Back, Notice, Sheet } from "./ui";
import { DesktopAppRow } from "./PwaInstallUi";
import { WorkScheduleCard } from "./WorkScheduleCard";
import { PayRatesCard } from "./PayRatesCard";
import type { LiveText } from "./errors";

/** v1.11 + v1.14 account page copy in 4 languages (zh-CN, zh-HK, en-GB, hi). */
const V111_ZH_CN = {
  title: "个人账号",
  back: "返回",
  email: "登录邮箱",
  roleEmployee: "员工",
  roleAdmin: "管理员",
  profile: "资料",
  displayName: "显示名",
  edit: "修改",
  preferences: "偏好设置",
  language: "界面语言",
  timeout: "登录状态超时",
  timeoutNote: "无操作超过该时长后需重新登录。新登录立即生效；已登录会话在下次操作时按新时长校验。",
  defaultSuffix: "（默认）",
  editTimeoutTitle: "修改登录状态超时",
  presets: "常用时长",
  custom: "自定义",
  unit: "单位",
  hours: "小时",
  days: "天",
  rangeHint: "可填 1 小时至 30 天的整数。",
  rangeError: "请填写 1 小时至 30 天内的整数时长。",
  cancel: "取消",
  save: "保存设置",
  timeoutSaved: "已更新登录状态超时时长。",
  localeSaved: "已切换界面语言。",
  localeAllDevices: "保存后在所有设备生效。",
  security: "登录与安全",
  password: "密码",
  passwordNote: "修改后，其他设备都要重新登录。",
  changePassword: "修改密码",
  currentPassword: "当前密码",
  newPassword: "新密码",
  newPasswordAgain: "再输一次新密码",
  savePassword: "保存密码",
  passwordSaved: "已修改密码，其他设备已退出登录。",
  wrongPassword: "当前密码不对。",
  mfa: "两步验证",
  mfaOn: "已开两步验证",
  mfaOff: "没开两步验证",
  signOut: "退出登录",
  signOutNote: "退出这台设备。",
  signOutAll: "退出所有设备",
  signOutAllNote: "所有设备都要重新登录。",
  editNameTitle: "修改显示名",
  saveName: "保存显示名",
  nameSaved: "已修改显示名。",
  nameInvalid: "显示名要 1 到 60 个字。",
  nameTaken: "这个名字已经有人用了，换一个吧",
  weakPassword: "这个密码太常见或太短，换一个，至少 12 个字符。",
  passwordMismatch: "两次输入的密码不一致。",
} as const;

export type V111Copy = { [K in keyof typeof V111_ZH_CN]: string };

const V111_ZH_HK: V111Copy = {
  title: "個人帳戶",
  back: "返回",
  email: "登入電郵",
  roleEmployee: "員工",
  roleAdmin: "管理員",
  profile: "資料",
  displayName: "顯示名稱",
  edit: "修改",
  preferences: "偏好設定",
  language: "介面語言",
  timeout: "登入狀態逾時",
  timeoutNote: "無操作超過該時長後須重新登入。新登入立即生效；現有工作階段於下次操作時按新時長校驗。",
  defaultSuffix: "（預設）",
  editTimeoutTitle: "修改登入狀態逾時",
  presets: "常用時長",
  custom: "自訂",
  unit: "單位",
  hours: "小時",
  days: "日",
  rangeHint: "可填 1 小時至 30 日的整數。",
  rangeError: "請填寫 1 小時至 30 日內的整數時長。",
  cancel: "取消",
  save: "儲存設定",
  timeoutSaved: "已更新登入狀態逾時時長。",
  localeSaved: "已切換介面語言。",
  localeAllDevices: "儲存後在所有裝置生效。",
  security: "登入與安全",
  password: "密碼",
  passwordNote: "修改後，其他裝置均須重新登入。",
  changePassword: "更改密碼",
  currentPassword: "目前密碼",
  newPassword: "新密碼",
  newPasswordAgain: "再輸入一次新密碼",
  savePassword: "儲存密碼",
  passwordSaved: "已更改密碼，其他裝置已登出。",
  wrongPassword: "目前密碼不正確。",
  mfa: "兩步驗證",
  mfaOn: "已開兩步驗證",
  mfaOff: "未開兩步驗證",
  signOut: "登出",
  signOutNote: "登出此裝置。",
  signOutAll: "登出所有裝置",
  signOutAllNote: "所有裝置均須重新登入。",
  editNameTitle: "修改顯示名稱",
  saveName: "儲存顯示名稱",
  nameSaved: "已修改顯示名稱。",
  nameInvalid: "顯示名稱須為 1 至 60 個字。",
  nameTaken: "此名稱已經有人使用，請換一個。",
  weakPassword: "此密碼太常見或太短，請換一個，至少 12 個字元。",
  passwordMismatch: "兩次輸入的密碼不一致。",
};

const V111_EN_GB: V111Copy = {
  title: "Your account",
  back: "Back",
  email: "Email",
  roleEmployee: "Employee",
  roleAdmin: "Admin",
  profile: "Profile",
  displayName: "Display name",
  edit: "Edit",
  preferences: "Preferences",
  language: "Language",
  timeout: "Session timeout",
  timeoutNote: "You will need to sign in again after this period of inactivity. Applies immediately to new sign-ins and on the next action for active sessions.",
  defaultSuffix: " (default)",
  editTimeoutTitle: "Change session timeout",
  presets: "Common durations",
  custom: "Custom",
  unit: "Unit",
  hours: "hours",
  days: "days",
  rangeHint: "Whole number from 1 hour to 30 days.",
  rangeError: "Enter a whole number between 1 hour and 30 days.",
  cancel: "Cancel",
  save: "Save settings",
  timeoutSaved: "Session timeout updated.",
  localeSaved: "Language updated.",
  localeAllDevices: "Applies across all your devices once saved.",
  security: "Sign-in & security",
  password: "Password",
  passwordNote: "Other devices will be signed out after changing your password.",
  changePassword: "Change password",
  currentPassword: "Current password",
  newPassword: "New password",
  newPasswordAgain: "Confirm new password",
  savePassword: "Save password",
  passwordSaved: "Password updated. Other devices have been signed out.",
  wrongPassword: "Current password is incorrect.",
  mfa: "Two-step verification",
  mfaOn: "Two-step verification on",
  mfaOff: "Two-step verification off",
  signOut: "Sign out",
  signOutNote: "Sign out of this device.",
  signOutAll: "Sign out of all devices",
  signOutAllNote: "You will need to sign in again on every device.",
  editNameTitle: "Edit display name",
  saveName: "Save name",
  nameSaved: "Display name updated.",
  nameInvalid: "Display name must be 1 to 60 characters.",
  nameTaken: "This display name is already taken. Please choose another.",
  weakPassword: "This password is too short or too common. Choose one with at least 12 characters.",
  passwordMismatch: "Passwords do not match.",
};

const V111_HI: V111Copy = {
  title: "आपका खाता",
  back: "वापस",
  email: "लॉग इन ईमेल",
  roleEmployee: "कर्मचारी",
  roleAdmin: "एडमिन",
  profile: "प्रोफ़ाइल",
  displayName: "प्रदर्शन नाम",
  edit: "बदलें",
  preferences: "प्राथमिकताएँ",
  language: "भाषा",
  timeout: "सत्र समय-सीमा",
  timeoutNote: "इस अवधि तक निष्क्रिय रहने पर फिर लॉग इन करना होगा। नए लॉग इन पर तुरंत और मौजूदा सत्र में अगली गतिविधि पर लागू होता है।",
  defaultSuffix: " (डिफ़ॉल्ट)",
  editTimeoutTitle: "सत्र समय-सीमा बदलें",
  presets: "आम अवधियाँ",
  custom: "अपनी पसंद",
  unit: "इकाई",
  hours: "घंटे",
  days: "दिन",
  rangeHint: "1 घंटे से 30 दिन तक पूर्ण संख्या लिखें।",
  rangeError: "कृपया 1 घंटे से 30 दिन के बीच पूर्ण संख्या लिखें।",
  cancel: "रद्द करें",
  save: "सेटिंग्स सहेजें",
  timeoutSaved: "सत्र समय-सीमा अपडेट हो गई।",
  localeSaved: "भाषा बदल दी गई।",
  localeAllDevices: "सहेजने के बाद आपके सभी डिवाइस पर लागू होगा।",
  security: "लॉग इन और सुरक्षा",
  password: "पासवर्ड",
  passwordNote: "पासवर्ड बदलने पर अन्य सभी डिवाइस से लॉग आउट हो जाएगा।",
  changePassword: "पासवर्ड बदलें",
  currentPassword: "वर्तमान पासवर्ड",
  newPassword: "नया पासवर्ड",
  newPasswordAgain: "नया पासवर्ड फिर से लिखें",
  savePassword: "पासवर्ड सहेजें",
  passwordSaved: "पासवर्ड बदल दिया गया, अन्य डिवाइस से लॉग आउट हो गया।",
  wrongPassword: "वर्तमान पासवर्ड ग़लत है।",
  mfa: "दो-चरण सत्यापन",
  mfaOn: "दो-चरण सत्यापन चालू",
  mfaOff: "दो-चरण सत्यापन बंद",
  signOut: "लॉग आउट",
  signOutNote: "इस डिवाइस से लॉग आउट करें।",
  signOutAll: "सभी डिवाइस से लॉग आउट करें",
  signOutAllNote: "सभी डिवाइस पर फिर से लॉग इन करना होगा।",
  editNameTitle: "प्रदर्शन नाम बदलें",
  saveName: "नाम सहेजें",
  nameSaved: "प्रदर्शन नाम अपडेट हो गया।",
  nameInvalid: "प्रदर्शन नाम 1 से 60 अक्षरों का होना चाहिए।",
  nameTaken: "यह नाम पहले से उपयोग में है, कृपया दूसरा चुनें।",
  weakPassword: "यह पासवर्ड बहुत छोटा या सामान्य है। कम से कम 12 अक्षरों का नया पासवर्ड चुनें।",
  passwordMismatch: "दोनों पासवर्ड मेल नहीं खाते।",
};

const V111_UR: V111Copy = {
  title: "آپ کا اکاؤنٹ",
  back: "واپس",
  email: "ای میل",
  roleEmployee: "رکن",
  roleAdmin: "ایڈمن",
  profile: "پروفائل",
  displayName: "ظاہری نام",
  edit: "تبدیل کریں",
  preferences: "ترجیحات",
  language: "زبان",
  timeout: "سیشن کی مدت",
  timeoutNote: "بغیر سرگرمی کے اتنی مدت بعد دوبارہ لاگ ان کرنا ہوگا۔ یہ نئے سیشن پر فوراً اور فعال سیشن پر اگلے عمل پر لاگو ہوتا ہے۔",
  defaultSuffix: " (ڈیفالٹ)",
  editTimeoutTitle: "سیشن کی مدت تبدیل کریں",
  presets: "عام مدتیں",
  custom: "مخصوص",
  unit: "اکائی",
  hours: "گھنٹے",
  days: "دن",
  rangeHint: "1 گھنٹے سے 30 دن کے درمیان مکمل عدد۔",
  rangeError: "براہِ کرم 1 گھنٹے سے 30 دن کے درمیان مکمل عدد درج کریں۔",
  cancel: "منسوخ",
  save: "ترتیبات محفوظ کریں",
  timeoutSaved: "سیشن کی مدت اپ ڈیٹ ہو گئی۔",
  localeSaved: "زبان اپ ڈیٹ ہو گئی۔",
  localeAllDevices: "محفوظ کرنے کے بعد یہ آپ کے تمام آلات پر لاگو ہوگی۔",
  security: "لاگ ان اور سیکیورٹی",
  password: "پاس ورڈ",
  passwordNote: "پاس ورڈ تبدیل کرنے کے بعد دیگر آلات سے لاگ آؤٹ ہو جائے گا۔",
  changePassword: "پاس ورڈ تبدیل کریں",
  currentPassword: "موجودہ پاس ورڈ",
  newPassword: "نیا پاس ورڈ",
  newPasswordAgain: "نیا پاس ورڈ دوبارہ لکھیں",
  savePassword: "پاس ورڈ محفوظ کریں",
  passwordSaved: "پاس ورڈ اپ ڈیٹ ہو گیا۔ دیگر آلات سے لاگ آؤٹ کر دیا گیا۔",
  wrongPassword: "موجودہ پاس ورڈ غلط ہے۔",
  mfa: "دو مرحلہ تصدیق",
  mfaOn: "دو مرحلہ تصدیق فعال ہے",
  mfaOff: "دو مرحلہ تصدیق بند ہے",
  signOut: "لاگ آؤٹ",
  signOutNote: "اس آلے سے لاگ آؤٹ کریں۔",
  signOutAll: "تمام آلات سے لاگ آؤٹ کریں",
  signOutAllNote: "ہر آلے پر دوبارہ لاگ ان کرنا ہوگا۔",
  editNameTitle: "ظاہری نام تبدیل کریں",
  saveName: "نام محفوظ کریں",
  nameSaved: "ظاہری نام اپ ڈیٹ ہو گیا۔",
  nameInvalid: "ظاہری نام 1 سے 60 حروف پر مشتمل ہونا چاہیے۔",
  nameTaken: "یہ نام پہلے سے زیرِ استعمال ہے، کوئی دوسرا نام منتخب کریں۔",
  weakPassword: "یہ پاس ورڈ بہت مختصر یا عام ہے۔ کم از کم 12 حروف کا نیا پاس ورڈ منتخب کریں۔",
  passwordMismatch: "دونوں پاس ورڈ مماثل نہیں ہیں۔",
};

export const V111_COPY_BY_LOCALE: Record<ResolvedLocale, V111Copy> = {
  "zh-CN": V111_ZH_CN,
  "zh-HK": V111_ZH_HK,
  "en-GB": V111_EN_GB,
  hi: V111_HI,
  ur: V111_UR,
};

export const V111_COPY: V111Copy = createLocaleProxy(V111_COPY_BY_LOCALE);

function autoLocaleNote(browserName: string, active: ResolvedLocale): string {
  if (active === "zh-HK") return "跟隨瀏覽器語言（目前：" + browserName + "），儲存後在所有裝置生效。";
  if (active === "en-GB") return "Follow browser language (current: " + browserName + "). Applies across all your devices once saved.";
  if (active === "hi") return "ब्राउज़र की भाषा के अनुसार (अभी: " + browserName + "), सहेजने के बाद सभी डिवाइस पर लागू होगा।";
  if (active === "ur") return "براؤزر کی زبان کے مطابق (فی الحال: " + browserName + ")، محفوظ کرنے پر تمام آلات پر لاگو ہوگا۔";
  return "跟随浏览器语言（当前：" + browserName + "），保存后在所有设备生效。";
}

export const DEFAULT_TIMEOUT_HOURS = { admin: 12, employee: 168 } as const;

export function formatTimeout(h: number): string {
  return h >= 24 && h % 24 === 0 ? h / 24 + " " + V111_COPY.days : h + " " + V111_COPY.hours;
}

export function timeoutLabel(hours: number | null, role: "admin" | "employee"): string {
  if (hours === null) return formatTimeout(DEFAULT_TIMEOUT_HOURS[role]) + V111_COPY.defaultSuffix;
  return formatTimeout(hours);
}

export type Unit = "hours" | "days";

export function parseDuration(text: string, unit: Unit): number | null {
  const t = text.trim();
  if (!/^\d{1,4}$/.test(t)) return null;
  const n = Number(t);
  const hours = unit === "days" ? n * 24 : n;
  if (unit === "days" && (n < 1 || n > 30)) return null;
  if (hours < SESSION_TIMEOUT_MIN_HOURS || hours > SESSION_TIMEOUT_MAX_HOURS) return null;
  return hours;
}

export function splitDuration(h: number): { text: string; unit: Unit } {
  return h >= 24 && h % 24 === 0 ? { text: String(h / 24), unit: "days" } : { text: String(h), unit: "hours" };
}

type Note = { tone: "info" | "bad"; text: LiveText } | null;

export function AccountPage() {
  const env = useEnv();
  const note = signal<Note>(null);
  const savingLocale = signal(false);
  const sheet = signal<null | "timeout" | "name" | "password">(null);
  const back = accountBackHash();

  const prefs = (): UserPreferences => env.me.preferences ?? { sessionTimeoutHours: null, locale: "auto" };

  effect(() => {
    applyDocumentLang(resolveLocale(prefs().locale));
  });

  const save = async (body: PatchMePreferencesRequest) => {
    const res = await env.ts.patchPreferences(body);
    if (body.locale) applyDocumentLang(resolveLocale(res.preferences.locale));
    env.setPreferences(res.preferences);
    return res.preferences;
  };

  const chooseLocale = async (locale: UserLocale) => {
    if (locale === prefs().locale || savingLocale.peek()) return;
    savingLocale.set(true);
    note.set(null);
    try {
      await save({ locale });
      note.set({ tone: "info", text: () => V111_COPY.localeSaved });
    } catch (e) {
      if (!isRedirecting(e)) note.set({ tone: "bad", text: () => APP_COPY.generic });
    } finally {
      savingLocale.set(false);
    }
  };

  const browserName = LOCALE_NAMES[browserLocale()];

  return h(
    "main",
    { class: "shell mid account" },
    Show({ when: () => note(), children: (n) => Notice({ tone: n.tone, children: h("b", n.text) }) }),
    Back({ href: back, children: () => V111_COPY.back }),
    h(
      "div",
      { class: "head" },
      h("h1", () => V111_COPY.title),
      h(
        "p",
        { class: "acct-meta" },
        h("span", () => env.me.user.displayName),
        h("span", () => (env.me.user.role === "admin" ? V111_COPY.roleAdmin : V111_COPY.roleEmployee)),
        h("span", () => V111_COPY.email + " " + env.me.user.email),
      ),
    ),
    h(
      "div",
      { class: "stack" },
      GuideEntryCard({ href: "#/guide" }),
      h(
        "section",
        { class: "card", "aria-labelledby": "acct-profile" },
        h("h2", { id: "acct-profile" }, () => V111_COPY.profile),
        h(
          "div",
          { class: "setrow" },
          h("div", { class: "txt" }, h("h3", () => V111_COPY.displayName), h("p", () => env.me.user.displayName)),
          h("div", { class: "act" }, h("button", { type: "button", class: "btn ghost sm", "aria-haspopup": "dialog", onClick: () => sheet.set("name") }, () => V111_COPY.edit)),
        ),
      ),
      h(
        "section",
        { class: "card", "aria-labelledby": "acct-prefs" },
        h("h2", { id: "acct-prefs" }, () => V111_COPY.preferences),
        h(
          "div",
          { class: "pref" },
          h("h3", { id: "lang-h" }, () => V111_COPY.language),
          h(
            "div",
            { class: "opts", role: "radiogroup", "aria-labelledby": "lang-h" },
            () => {
              const activeLocale = useLocale();
              const cur = prefs().locale;
              return USER_LOCALES.map((l) =>
                h(
                  "button",
                  {
                    type: "button",
                    role: "radio",
                    "aria-checked": String(cur === l),
                    lang: optionLang(l),
                    disabled: savingLocale,
                    onClick: () => void chooseLocale(l),
                  },
                  localeChoiceLabel(l, activeLocale),
                ),
              );
            },
          ),
          h("p", { class: "note" }, () => (prefs().locale === "auto" ? autoLocaleNote(browserName, useLocale()) : V111_COPY.localeAllDevices)),
        ),
        h(
          "div",
          { class: "setrow" },
          h(
            "div",
            { class: "txt" },
            h("h3", () => V111_COPY.timeout),
            h("p", { class: "val", "data-testid": "timeout-value" }, () => timeoutLabel(prefs().sessionTimeoutHours, env.me.user.role)),
            h("p", { class: "note" }, () => V111_COPY.timeoutNote),
          ),
          h("div", { class: "act" }, h("button", { type: "button", class: "btn ghost sm", "aria-haspopup": "dialog", onClick: () => sheet.set("timeout") }, () => V111_COPY.edit)),
        ),
        DesktopAppRow(),
      ),
      WorkScheduleCard({ onNotice: (n) => note.set(n) }),
      PayRatesCard({ onNotice: (n) => note.set({ tone: n.tone, text: () => n.text }) }),
    ),
    h(
      "div",
      { class: "stack" },
      h(
        "section",
        { class: "card", "aria-labelledby": "acct-security" },
        h("h2", { id: "acct-security" }, () => V111_COPY.security),
        h(
          "div",
          { class: "setrow" },
          h("div", { class: "txt" }, h("h3", () => V111_COPY.password), h("p", () => V111_COPY.passwordNote)),
          h("div", { class: "act" }, h("button", { type: "button", class: "btn ghost sm", "aria-haspopup": "dialog", onClick: () => sheet.set("password") }, () => V111_COPY.changePassword)),
        ),
        h(
          "div",
          { class: "setrow" },
          h("div", { class: "txt" }, h("h3", () => V111_COPY.mfa), h("p", () => (env.me.mfa.enrolled ? V111_COPY.mfaOn : V111_COPY.mfaOff))),
        ),
        SignOutRow({ all: false }),
        SignOutRow({ all: true }),
      ),
      ServerSwitchBar({ variant: "settings" }),
    ),
    Show({
      when: () => sheet() === "timeout",
      children: () =>
        TimeoutSheet({
          current: prefs().sessionTimeoutHours,
          role: env.me.user.role,
          onClose: () => sheet.set(null),
          onSave: async (hours) => {
            await save({ sessionTimeoutHours: hours });
            sheet.set(null);
            note.set({ tone: "info", text: () => V111_COPY.timeoutSaved });
          },
        }),
    }),
    Show({
      when: () => sheet() === "name",
      children: () =>
        NameSheet({
          onClose: () => sheet.set(null),
          onSaved: () => {
            sheet.set(null);
            note.set({ tone: "info", text: () => V111_COPY.nameSaved });
          },
        }),
    }),
    Show({
      when: () => sheet() === "password",
      children: () =>
        PasswordSheet({
          onClose: () => sheet.set(null),
          onSaved: () => {
            sheet.set(null);
            note.set({ tone: "info", text: () => V111_COPY.passwordSaved });
          },
        }),
    }),
  );
}

function SignOutRow({ all }: { all: boolean }) {
  const env = useEnv();
  const busy = signal(false);
  const err = signal(false);
  const label = () => (all ? V111_COPY.signOutAll : V111_COPY.signOut);
  return h(
    "div",
    { class: "setrow" },
    h(
      "div",
      { class: "txt" },
      h("h3", label),
      h("p", () => (all ? V111_COPY.signOutAllNote : V111_COPY.signOutNote)),
      Show({ when: () => err(), children: () => h("p", { class: "note bad" }, () => APP_COPY.generic) }),
    ),
    h(
      "div",
      { class: "act" },
      h(
        "button",
        {
          type: "button",
          class: "btn ghost sm",
          disabled: busy,
          onClick: async () => {
            busy.set(true);
            err.set(false);
            try {
              await env.ts.logout(all);
              env.signedOut();
            } catch (e) {
              if (!isRedirecting(e)) err.set(true);
              busy.set(false);
            }
          },
        },
        label,
      ),
    ),
  );
}

export function TimeoutSheet({
  current,
  role,
  onClose,
  onSave,
}: {
  current: number | null;
  role: "admin" | "employee";
  onClose(): void;
  onSave(hours: number): Promise<void>;
}) {
  const base = current ?? DEFAULT_TIMEOUT_HOURS[role];
  const init = splitDuration(base);
  const text = signal(init.text);
  const unit = signal<Unit>(init.unit);
  const busy = signal(false);
  const error = signal<LiveText | null>(null);

  const hours = () => parseDuration(text(), unit());
  const invalid = () => hours() === null;
  const canSave = () => {
    const hv = hours();
    return hv !== null && hv !== base && !busy();
  };

  const submit = async (e?: Event) => {
    e?.preventDefault();
    const hv = hours();
    if (!canSave() || hv === null) return;
    busy.set(true);
    error.set(null);
    try {
      await onSave(hv);
    } catch (err) {
      if (!isRedirecting(err)) error.set(() => APP_COPY.generic);
      busy.set(false);
    }
  };

  return Sheet({
    label: () => V111_COPY.editTimeoutTitle,
    onClose,
    children: h(
      "form",
      { class: "dur-form", novalidate: true, onSubmit: (e: Event) => void submit(e) },
      h("div", { class: "sheet-title" }, h("h2", () => V111_COPY.editTimeoutTitle)),
      h(
        "div",
        { class: "dur-group" },
        h("span", { class: "lab", id: "pre-lab" }, () => V111_COPY.presets),
        h(
          "div",
          { class: "opts", role: "group", "aria-labelledby": "pre-lab" },
          SESSION_TIMEOUT_PRESET_HOURS.map((p) =>
            h(
              "button",
              {
                type: "button",
                "aria-pressed": () => String(hours() === p),
                onClick: () => {
                  const s = splitDuration(p);
                  text.set(s.text);
                  unit.set(s.unit);
                },
              },
              () => (p === 24 ? "24 " + V111_COPY.hours : formatTimeout(p)),
            ),
          ),
        ),
      ),
      h(
        "div",
        { class: "dur-group" },
        h("label", { class: "lab", for: "dur-n" }, () => V111_COPY.custom),
        h(
          "div",
          { class: "custom" },
          h("input", {
            id: "dur-n",
            type: "text",
            inputmode: "numeric",
            autocomplete: "off",
            value: text,
            "aria-invalid": () => (invalid() ? "true" : null),
            "aria-describedby": () => (invalid() ? "dur-err" : "dur-hint"),
            onInput: (e: Event) => text.set((e.target as HTMLInputElement).value),
            onChange: (e: Event) => text.set((e.target as HTMLInputElement).value),
          }),
          h(
            "div",
            { class: "seg", role: "radiogroup", "aria-label": () => V111_COPY.unit },
            (["hours", "days"] as const).map((u) =>
              h(
                "button",
                {
                  type: "button",
                  role: "radio",
                  "aria-checked": () => String(unit() === u),
                  class: () => (unit() === u ? "on" : ""),
                  onClick: () => unit.set(u),
                },
                () => (u === "hours" ? V111_COPY.hours : V111_COPY.days),
              ),
            ),
          ),
        ),
        Show({
          when: invalid,
          children: () => h("p", { class: "effect err", id: "dur-err", role: "alert" }, () => V111_COPY.rangeError),
          fallback: () => h("p", { class: "effect", id: "dur-hint" }, () => V111_COPY.rangeHint),
        }),
      ),
      h("p", { class: "effect" }, () => V111_COPY.timeoutNote),
      Show({ when: () => error(), children: (err) => Notice({ tone: "bad", children: h("b", err) }) }),
      h(
        "div",
        { class: "actions end" },
        h("button", { type: "button", class: "btn ghost", onClick: onClose }, () => V111_COPY.cancel),
        h("button", { type: "submit", class: "btn", disabled: () => !canSave(), "aria-busy": () => (busy() ? "true" : null) }, () => V111_COPY.save),
      ),
    ),
  });
}

function NameSheet({ onClose, onSaved }: { onClose(): void; onSaved(): void }) {
  const env = useEnv();
  const name = signal(env.me.user.displayName);
  const busy = signal(false);
  const fieldErr = signal<LiveText | null>(null);
  const error = signal<LiveText | null>(null);

  const submit = async (e: Event) => {
    e.preventDefault();
    const trimmed = name.peek().trim();
    if (busy.peek()) return;
    if (trimmed.length < 1 || trimmed.length > 60) {
      fieldErr.set(() => V111_COPY.nameInvalid);
      return;
    }
    busy.set(true);
    fieldErr.set(null);
    error.set(null);
    try {
      const u = await env.ts.patchMe({ displayName: trimmed });
      env.setUser(u);
      onSaved();
    } catch (err) {
      if (isRedirecting(err)) return;
      if (err instanceof ApiError && err.code === "display_name_taken") fieldErr.set(() => V111_COPY.nameTaken);
      else error.set(() => APP_COPY.generic);
      busy.set(false);
    }
  };

  return Sheet({
    label: () => V111_COPY.displayName,
    onClose,
    children: h(
      "form",
      { class: "dur-form", novalidate: true, onSubmit: (e: Event) => void submit(e) },
      h("div", { class: "sheet-title" }, h("h2", () => V111_COPY.editNameTitle)),
      h(
        "div",
        { class: () => (fieldErr() ? "fld err" : "fld") },
        h("label", { for: "acct-name" }, () => V111_COPY.displayName),
        h("input", {
          id: "acct-name",
          value: name,
          maxlength: "120",
          autocomplete: "nickname",
          "aria-invalid": () => (fieldErr() ? "true" : null),
          onInput: (e: Event) => name.set((e.target as HTMLInputElement).value),
          onChange: (e: Event) => name.set((e.target as HTMLInputElement).value),
        }),
        Show({ when: () => fieldErr(), children: (msg) => h("p", { class: "msg" }, msg) }),
      ),
      Show({ when: () => error(), children: (err) => Notice({ tone: "bad", children: h("b", err) }) }),
      h(
        "div",
        { class: "actions end" },
        h("button", { type: "button", class: "btn ghost", onClick: onClose }, () => V111_COPY.cancel),
        h("button", { type: "submit", class: "btn", disabled: () => busy() || name().trim() === env.me.user.displayName }, () => V111_COPY.saveName),
      ),
    ),
  });
}

function PasswordSheet({ onClose, onSaved }: { onClose(): void; onSaved(): void }) {
  const env = useEnv();
  const cur = signal("");
  const pw = signal("");
  const again = signal("");
  const busy = signal(false);
  const errs = signal<{ cur?: LiveText; pw?: LiveText; again?: LiveText }>({});
  const error = signal<LiveText | null>(null);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy.peek()) return;
    const next: { cur?: LiveText; pw?: LiveText; again?: LiveText } = {};
    if (pw.peek().length < 12) next.pw = () => V111_COPY.weakPassword;
    if (again.peek() !== pw.peek()) next.again = () => V111_COPY.passwordMismatch;
    errs.set(next);
    if (next.pw || next.again || cur.peek() === "") return;
    busy.set(true);
    error.set(null);
    try {
      await env.ts.changePassword({ currentPassword: cur.peek(), newPassword: pw.peek() });
      onSaved();
    } catch (err) {
      if (isRedirecting(err)) return;
      if (err instanceof ApiError && err.code === "invalid_credentials") errs.set({ cur: () => V111_COPY.wrongPassword });
      else if (err instanceof ApiError && err.code === "weak_password") errs.set({ pw: () => V111_COPY.weakPassword });
      else error.set(() => APP_COPY.generic);
      busy.set(false);
    }
  };

  const field = (
    id: string,
    label: () => string,
    sig: ReturnType<typeof signal<string>>,
    getErr: () => LiveText | undefined,
    auto: string,
  ) =>
    h(
      "div",
      { class: () => (getErr() ? "fld err" : "fld") },
      h("label", { for: id }, label),
      h("input", {
        id,
        type: "password",
        autocomplete: auto,
        value: sig,
        "aria-invalid": () => (getErr() ? "true" : null),
        onInput: (e: Event) => sig.set((e.target as HTMLInputElement).value),
        onChange: (e: Event) => sig.set((e.target as HTMLInputElement).value),
      }),
      Show({ when: getErr, children: (msg) => h("p", { class: "msg" }, msg) }),
    );

  return Sheet({
    label: () => V111_COPY.changePassword,
    onClose,
    children: h(
      "form",
      { class: "dur-form", novalidate: true, onSubmit: (e: Event) => void submit(e) },
      h("div", { class: "sheet-title" }, h("h2", () => V111_COPY.changePassword)),
      field("acct-cur", () => V111_COPY.currentPassword, cur, () => errs().cur, "current-password"),
      field("acct-pw", () => V111_COPY.newPassword, pw, () => errs().pw, "new-password"),
      field("acct-pw2", () => V111_COPY.newPasswordAgain, again, () => errs().again, "new-password"),
      Show({ when: () => error(), children: (err) => Notice({ tone: "bad", children: h("b", err) }) }),
      h(
        "div",
        { class: "actions end" },
        h("button", { type: "button", class: "btn ghost", onClick: onClose }, () => V111_COPY.cancel),
        h("button", { type: "submit", class: "btn", disabled: () => busy() || cur() === "" || pw() === "" }, () => V111_COPY.savePassword),
      ),
    ),
  });
}
