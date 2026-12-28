/**
 * Finance ledger (owner request 2026-12-08): one wallet per supporting institution.
 *
 * - "funding" records credit an institution's wallet (إيداع) or correct it (تسوية, signed).
 *   Admin only.
 * - "expense" records are invoices. One is created as «بانتظار الفاتورة» and is only deducted
 *   from the wallet once the invoice file is attached and it is confirmed («مدونة»).
 *   An expense may be linked to a maintenance request; confirmed invoices then set that
 *   request's actual cost.
 *
 * Shared by client (page, summaries) and server (validation), so the wallet figures shown
 * are computed by the same tested function. Amounts are stored in riyals with at most 2
 * decimals and summed in halalas to avoid floating-point drift.
 */
import type { OpsRecord } from "./ops";

export const FINANCE_KINDS = ["expense", "funding"] as const;
export type FinanceKind = (typeof FINANCE_KINDS)[number];
export function isFinanceKind(kind: string): kind is FinanceKind {
  return (FINANCE_KINDS as readonly string[]).includes(kind);
}

export const FINANCE_PERMISSION_LABEL = "صلاحية المالية (رفع الفواتير وتدوينها)";
/**
 * Admin always; plus employee accounts the admin explicitly grants it to
 * (employee profile data.finance === true). Never donor or contractor accounts.
 */
export function hasFinancePermission(
  profile:
    | { kind?: string; archivedAt?: string | null; data?: Record<string, any> }
    | null
    | undefined
): boolean {
  return (
    !!profile &&
    profile.kind === "employee" &&
    !profile.archivedAt &&
    profile.data?.active === true &&
    profile.data?.finance === true &&
    profile.data?.scope !== "donor" &&
    profile.data?.scope !== "contractor"
  );
}

/** The spending tracks («المسارات») of the owner's approved reports. */
export const EXPENSE_TRACKS = ["الصيانة", "السقيا", "العناية", "الهوية"] as const;
/** Salaries and running costs: reported apart from the mosques' tracks. */
export const EXPENSE_OPERATING = "رواتب ومصروفات تشغيلية";
export const EXPENSE_CATEGORIES = [...EXPENSE_TRACKS, EXPENSE_OPERATING] as const;

export const EXPENSE_PENDING = "بانتظار الفاتورة";
export const EXPENSE_RECORDED = "مدونة";
export const FUNDING_TYPES = ["إيداع", "تسوية"] as const;
export type FundingType = (typeof FUNDING_TYPES)[number];

export const MAX_AMOUNT = 10_000_000;

/** Riyals → integer halalas; null when not a valid amount with at most 2 decimals. */
export function toHalalas(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const h = Math.round(n * 100);
  if (Math.abs(h - n * 100) > 1e-6) return null; // more than 2 decimals
  return h;
}
export const fromHalalas = (h: number) => h / 100;

/** Returns an Arabic problem message, or null when the amount is acceptable. */
export function checkAmount(value: unknown, allowNegative = false): string | null {
  const h = toHalalas(value);
  if (h === null) return "المبلغ غير صحيح (رقم بحد أقصى منزلتين عشريتين)";
  if (h === 0) return "المبلغ لا يكون صفرًا";
  if (h < 0 && !allowNegative) return "المبلغ يجب أن يكون موجبًا";
  if (Math.abs(h) > MAX_AMOUNT * 100) return "المبلغ يتجاوز الحد المسموح";
  return null;
}

/** Splits an amount evenly over mosques to the halala; the first ones carry the remainder. */
export function equalShares(halalas: number, mosqueIds: string[]) {
  const base = Math.floor(halalas / mosqueIds.length);
  const extra = halalas - base * mosqueIds.length;
  return mosqueIds.map((mosqueId, i) => ({ mosqueId, halalas: base + (i < extra ? 1 : 0) }));
}
/**
 * The recorded part of each mosque (data.shares, riyals) when it was not an equal split.
 * Ignored unless it covers exactly the entry's mosques and adds up to its amount.
 */
export function unequalShares(data: Record<string, any> | undefined) {
  const ids: string[] = Array.isArray(data?.mosqueIds) ? data.mosqueIds : [];
  if (ids.length < 2 || !Array.isArray(data?.shares) || data.shares.length !== ids.length) return null;
  const parts = ids.map(mosqueId => ({
    mosqueId,
    halalas: toHalalas(data.shares.find((s: any) => s?.mosqueId === mosqueId)?.amount) ?? -1,
  }));
  return parts.every(p => p.halalas >= 0) &&
    parts.reduce((s, p) => s + p.halalas, 0) === toHalalas(data.amount)
    ? parts
    : null;
}
/** What each mosque bears of an expense: one mosque, several (data.mosqueIds), or none. */
export function expenseShares(r: OpsRecord): { mosqueId: string | null; halalas: number }[] {
  const halalas = toHalalas(r.data?.amount) ?? 0;
  const ids: string[] = Array.isArray(r.data?.mosqueIds) ? r.data.mosqueIds : [];
  return !r.mosqueId && ids.length > 1
    ? (unequalShares(r.data) ?? equalShares(halalas, ids))
    : [{ mosqueId: r.mosqueId, halalas }];
}

export interface WalletSummary {
  institutionId: string;
  funded: number;
  spent: number;
  remaining: number;
  pending: number;
  pendingCount: number;
  recordedCount: number;
  byCategory: { category: string; amount: number }[];
  byMosque: { mosqueId: string | null; amount: number }[];
  byMonth: { month: string; amount: number }[];
}

const live = (r: OpsRecord) => !r.archivedAt;

/** Wallet figures for one institution from its funding and expense records. */
export function walletSummary(records: OpsRecord[], institutionId: string): WalletSummary {
  let funded = 0,
    spent = 0,
    pending = 0,
    pendingCount = 0,
    recordedCount = 0;
  const cat = new Map<string, number>(),
    mosque = new Map<string | null, number>(),
    month = new Map<string, number>();
  for (const r of records) {
    if (!live(r) || r.institutionId !== institutionId) continue;
    const h = toHalalas(r.data?.amount) ?? 0;
    if (r.kind === "funding") funded += h;
    else if (r.kind === "expense") {
      if (r.status === EXPENSE_RECORDED) {
        spent += h;
        recordedCount++;
        const c = String(r.data?.category || EXPENSE_OPERATING);
        cat.set(c, (cat.get(c) ?? 0) + h);
        for (const s of expenseShares(r))
          mosque.set(s.mosqueId, (mosque.get(s.mosqueId) ?? 0) + s.halalas);
        const m = (r.date || "").slice(0, 7);
        if (m) month.set(m, (month.get(m) ?? 0) + h);
      } else {
        pending += h;
        pendingCount++;
      }
    }
  }
  const out = <K>(m: Map<K, number>) =>
    [...m.entries()].map(([k, v]) => [k, fromHalalas(v)] as const);
  return {
    institutionId,
    funded: fromHalalas(funded),
    spent: fromHalalas(spent),
    remaining: fromHalalas(funded - spent),
    pending: fromHalalas(pending),
    pendingCount,
    recordedCount,
    byCategory: out(cat)
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount),
    byMosque: out(mosque)
      .map(([mosqueId, amount]) => ({ mosqueId, amount }))
      .sort((a, b) => b.amount - a.amount),
    byMonth: out(month)
      .map(([m, amount]) => ({ month: m, amount }))
      .sort((a, b) => a.month.localeCompare(b.month)),
  };
}

/**
 * Wallet consumption (owner request 2026-12-10): warn at 70% of the deposits spent, so the
 * recharge request (due after 80% per the institution contracts) is prepared in time.
 */
export const WALLET_WARN_PERCENT = 70;
export const WALLET_RECHARGE_PERCENT = 80;
export type WalletLevel = "none" | "ok" | "warn" | "recharge" | "empty";
export function walletUsage(w: Pick<WalletSummary, "funded" | "spent">): {
  percent: number;
  level: WalletLevel;
} {
  if (w.funded <= 0) return { percent: w.spent > 0 ? 100 : 0, level: w.spent > 0 ? "empty" : "none" };
  const percent = Math.round((w.spent / w.funded) * 100);
  return {
    percent,
    level:
      percent >= 100
        ? "empty"
        : percent >= WALLET_RECHARGE_PERCENT
          ? "recharge"
          : percent >= WALLET_WARN_PERCENT
            ? "warn"
            : "ok",
  };
}
export const WALLET_LEVEL_LABEL: Record<WalletLevel, string> = {
  none: "",
  ok: "",
  warn: "تجاوز الاستهلاك 70% · جهّز طلب إعادة الشحن",
  recharge: "تجاوز الاستهلاك 80% · ارفع مطالبة إعادة الشحن",
  empty: "نفد رصيد المحفظة",
};

/** Sum of confirmed invoices linked to a maintenance request, in riyals (null when none). */
export function linkedInvoicesTotal(records: OpsRecord[], maintenanceId: string): number | null {
  const linked = records.filter(
    r =>
      r.kind === "expense" &&
      live(r) &&
      r.status === EXPENSE_RECORDED &&
      r.data?.maintenanceId === maintenanceId
  );
  if (!linked.length) return null;
  return fromHalalas(linked.reduce((s, r) => s + (toHalalas(r.data?.amount) ?? 0), 0));
}
