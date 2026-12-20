/**
 * Institution contracts (owner request 2026-12-10). Each institution record carries its
 * contract in data.contract; the PDF itself is a file attached to the institution record.
 * Visible to the admin and the executive director only: the employee projection of an
 * institution never includes data.contract, and institution files are administrative.
 */
export interface ContractItem {
  label: string;
  amount: number;
}
export interface ContractDeadline {
  label: string;
  /** e.g. "5 أيام عمل" */
  limit: string;
}
export interface ContractAuthority {
  action: string;
  /** Who approves, and any limit. */
  rule: string;
}
export interface InstitutionContract {
  title: string;
  reference?: string;
  /** YYYY-MM-DD */
  signedAt?: string;
  startDate?: string;
  endDate?: string;
  /** How the term is defined, as written in the contract. */
  termNote?: string;
  renewal?: string;
  firstParty?: string;
  firstPartyRep?: string;
  secondPartyRep?: string;
  totalValue?: number;
  items: ContractItem[];
  payment: string[];
  mosques: string[];
  scope: string[];
  firstObligations: string[];
  secondObligations: string[];
  deadlines: ContractDeadline[];
  authority: ContractAuthority[];
  general: string[];
  annexes: string[];
  notes?: string;
  fileId?: string;
  fileName?: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TEXT_FIELDS = [
  "title",
  "reference",
  "termNote",
  "renewal",
  "firstParty",
  "firstPartyRep",
  "secondPartyRep",
  "notes",
  "fileId",
  "fileName",
] as const;
const LIST_FIELDS = [
  "payment",
  "mosques",
  "scope",
  "firstObligations",
  "secondObligations",
  "general",
  "annexes",
] as const;
const KNOWN = new Set<string>([
  ...TEXT_FIELDS,
  ...LIST_FIELDS,
  "signedAt",
  "startDate",
  "endDate",
  "totalValue",
  "items",
  "deadlines",
  "authority",
]);
const text = (v: unknown, max = 2000) => typeof v === "string" && v.length <= max;

/** Returns an Arabic error message, or null when the contract is valid. */
export function checkContract(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "بيانات العقد غير صالحة";
  const c = value as Record<string, any>;
  for (const key of Object.keys(c)) if (!KNOWN.has(key)) return `حقل غير معروف في العقد: ${key}`;
  if (!text(c.title, 300) || !c.title.trim()) return "اكتب عنوان العقد";
  for (const key of TEXT_FIELDS)
    if (c[key] !== undefined && !text(c[key])) return "نص في بيانات العقد طويل أو غير صالح";
  for (const key of ["signedAt", "startDate", "endDate"])
    if (c[key] !== undefined && c[key] !== "" && !(typeof c[key] === "string" && DATE.test(c[key])))
      return "صيغة التاريخ في العقد غير صحيحة";
  if (c.startDate && c.endDate && c.endDate < c.startDate)
    return "تاريخ نهاية العقد قبل تاريخ بدايته";
  if (
    c.totalValue !== undefined &&
    !(typeof c.totalValue === "number" && Number.isFinite(c.totalValue) && c.totalValue >= 0)
  )
    return "قيمة العقد غير صحيحة";
  for (const key of LIST_FIELDS) {
    const list = c[key];
    if (!Array.isArray(list) || list.length > 80 || !list.every(x => text(x)))
      return "قائمة في بيانات العقد غير صالحة";
  }
  const rows = (v: unknown, ok: (r: any) => boolean) =>
    Array.isArray(v) && v.length <= 80 && v.every(r => r && typeof r === "object" && ok(r));
  if (
    !rows(
      c.items,
      r => text(r.label, 300) && typeof r.amount === "number" && Number.isFinite(r.amount) && r.amount >= 0
    )
  )
    return "بنود قيمة العقد غير صالحة";
  if (!rows(c.deadlines, r => text(r.label, 500) && text(r.limit, 200)))
    return "المهل الزمنية في العقد غير صالحة";
  if (!rows(c.authority, r => text(r.action, 500) && text(r.rule, 500)))
    return "مصفوفة الصلاحيات في العقد غير صالحة";
  return null;
}

export type ContractState = "none" | "active" | "ending" | "expired" | "undated";
/** Days left until the end date (negative once it has passed), and the contract's state. */
export function contractStatus(
  contract: Partial<InstitutionContract> | null | undefined,
  today: string,
  warnDays = 60
): { state: ContractState; daysLeft: number | null; elapsed: number | null } {
  if (!contract || !contract.title) return { state: "none", daysLeft: null, elapsed: null };
  if (!contract.endDate) return { state: "undated", daysLeft: null, elapsed: null };
  const day = (d: string) => Date.parse(d + "T00:00:00Z") / 86400000;
  const daysLeft = Math.round(day(contract.endDate) - day(today));
  const start = contract.startDate || contract.signedAt;
  const elapsed = start
    ? Math.min(
        100,
        Math.max(0, Math.round(((day(today) - day(start)) / Math.max(1, day(contract.endDate) - day(start))) * 100))
      )
    : null;
  return {
    state: daysLeft < 0 ? "expired" : daysLeft <= warnDays ? "ending" : "active",
    daysLeft,
    elapsed,
  };
}
export const CONTRACT_STATE_LABEL: Record<ContractState, string> = {
  none: "لا يوجد عقد مسجل",
  active: "ساري",
  ending: "يقترب من الانتهاء",
  expired: "منتهي",
  undated: "ساري · دون تاريخ نهاية",
};
