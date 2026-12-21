/**
 * v2.1 custom member positions & charging/fuel reimbursement helpers.
 * Extends @shared/contract types locally without modifying shared/contract.ts.
 */
import type {
  CreateRegistrationCodeRequest,
  PatchUserRequest,
  Position,
  PositionBrief,
  PositionI18n,
  RegistrationCodeItem,
  ReimbursementCategory,
  SessionUser,
  UserSummary,
} from "@shared/contract";
import type { ResolvedLocale } from "../locale";

export type SessionUserWithPosition = SessionUser & {
  positionId?: string | null;
  position?: PositionBrief | null;
};

export type UserSummaryWithPosition = UserSummary & {
  positionId?: string | null;
  position?: PositionBrief | null;
};

export type PatchUserRequestV21 = PatchUserRequest & {
  positionId?: string | null;
};

export type CreateRegistrationCodeRequestV21 = CreateRegistrationCodeRequest & {
  presetPositionId?: string | null;
};

export type RegistrationCodeItemV21 = RegistrationCodeItem & {
  presetPositionId?: string | null;
  presetPosition?: PositionBrief | null;
};

export interface AdminPositionsResponse {
  positions: Position[];
}

export interface PositionResponse {
  position: Position;
}

export const POSITION_NAME_MAX = 60;

/** Allowed image MIME types for photos and mandatory charging/fuel receipts (no SVG, no PDF). */
export const RECEIPT_IMAGE_TYPES: readonly string[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/avif",
  "image/gif",
  "image/bmp",
];

/** File picker accept string covering all 8 image MIME types plus extensions for iOS/desktop pickers. */
export const IMAGE_FILE_ACCEPT =
  "image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,image/gif,image/bmp,.heic,.heif,.avif";

export const BASE_REIMBURSEMENT_CATEGORIES: readonly ReimbursementCategory[] = [
  "transport",
  "meals",
  "lodging",
  "supplies",
  "other",
];

export const VEHICLE_ENERGY_CATEGORIES: readonly ReimbursementCategory[] = ["charging", "fuel"];

export function isVehicleEnergyCategory(cat: string): boolean {
  return cat === "charging" || cat === "fuel";
}

export function isAllowedImageReceiptMime(mime: string | null | undefined): boolean {
  return typeof mime === "string" && RECEIPT_IMAGE_TYPES.includes(mime.toLowerCase());
}

/** 3 built-in 5-language positions per v2.1 contract (docs/contract.md). */
export const BUILT_IN_POSITIONS: readonly Omit<Position, "createdAt" | "updatedAt">[] = [
  {
    id: "pos_driver_safety",
    code: "driver_safety",
    name: "司机 / 安全员",
    nameI18n: {
      "zh-CN": "司机 / 安全员",
      "zh-HK": "司機 / 安全員",
      "en-GB": "Driver / Safety Operator",
      hi: "ड्राइवर / सेफ़्टी ऑपरेटर",
      ur: "ڈرائیور / سیفٹی آپریٹر",
    },
    allowChargingFuel: true,
    archivedAt: null,
  },
  {
    id: "pos_test_engineer",
    code: "test_engineer",
    name: "测试工程师",
    nameI18n: {
      "zh-CN": "测试工程师",
      "zh-HK": "測試工程師",
      "en-GB": "Test Engineer",
      hi: "टेस्ट इंजीनियर",
      ur: "ٹیسٹ انجینئر",
    },
    allowChargingFuel: false,
    archivedAt: null,
  },
  {
    id: "pos_field_app_engineer",
    code: "field_app_engineer",
    name: "前方应用工程师",
    nameI18n: {
      "zh-CN": "前方应用工程师",
      "zh-HK": "現場應用工程師",
      "en-GB": "Field Application Engineer",
      hi: "फ़ील्ड एप्लिकेशन इंजीनियर",
      ur: "فیلڈ ایپلیکیشن انجینئر",
    },
    allowChargingFuel: false,
    archivedAt: null,
  },
];

/** Localized display label for a position: current locale override, falling back to default name. */
export function positionLabel(
  pos: Pick<PositionBrief, "name" | "nameI18n"> | null | undefined,
  locale: ResolvedLocale,
): string {
  if (!pos) return "";
  const localized = pos.nameI18n?.[locale]?.trim();
  return localized || pos.name;
}

/** True when a user's assigned position allows charging/fuel reimbursements. */
export function userAllowsChargingFuel(user: SessionUser | UserSummary | null | undefined): boolean {
  const u = user as SessionUserWithPosition | UserSummaryWithPosition | null | undefined;
  return u?.position?.allowChargingFuel === true;
}

/** Categories shown in reimbursement forms: base 5, plus charging/fuel when allowed or already set on the item. */
export function availableReimbursementCategories(
  allowChargingFuel: boolean,
  existing?: ReimbursementCategory | "",
): ReimbursementCategory[] {
  const out: ReimbursementCategory[] = [...BASE_REIMBURSEMENT_CATEGORIES];
  if (allowChargingFuel) {
    out.push("charging", "fuel");
  } else if (existing && isVehicleEnergyCategory(existing)) {
    out.push(existing);
  }
  return out;
}

/** Clean optional nameI18n map: keep only non-empty trimmed values, or return undefined when empty. */
export function cleanPositionI18n(raw: PositionI18n): PositionI18n | undefined {
  const out: PositionI18n = {};
  let hasAny = false;
  for (const [k, v] of Object.entries(raw) as [ResolvedLocale, string | undefined][]) {
    const trimmed = v?.trim();
    if (trimmed) {
      out[k] = trimmed;
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}
