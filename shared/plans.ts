/**
 * Preventive maintenance plans (owner request 2026-12-28): recurring work such as the quarterly
 * AC service or the yearly carpet wash. A plan is a record of kind "plan"; the server raises one
 * ordinary maintenance request per mosque and due date, `leadDays` before it is due.
 */
import { MAINTENANCE_CATEGORIES } from "./ops";

export const PLAN_FREQUENCIES = ["ربعي", "سنوي"] as const;
export type PlanFrequency = (typeof PLAN_FREQUENCIES)[number];
export const PLAN_ACTIVE = "نشط";
export const PLAN_PAUSED = "موقوف";
export interface PlanData {
  frequency: PlanFrequency;
  category: string;
  subType: string;
  description: string;
  mosqueIds: string[];
  /** First due date; the next ones follow every 3 or 12 months. */
  startDate: string;
  /** The request is raised this many days before the due date. */
  leadDays: number;
}
export const PLAN_TEMPLATES: (Pick<PlanData, "frequency" | "category" | "subType" | "description"> & {
  name: string;
})[] = [
  {
    name: "صيانة التكييف",
    frequency: "ربعي",
    category: "تكييف",
    subType: "تنظيف الفلاتر",
    description:
      "تنظيف الفلاتر والمواسير، وفحص الغاز والتبريد والتصريف والتوصيلات الكهربائية لجميع المكيفات، مع صور قبل العمل وبعده.",
  },
  {
    name: "غسيل السجاد",
    frequency: "سنوي",
    category: "فرش وسجاد",
    subType: "تنظيف السجاد",
    description: "غسيل سجاد المصليات كاملًا وتجفيفه وتعقيمه، مع صور قبل العمل وبعده.",
  },
  {
    name: "رش مبيدات حشرية",
    frequency: "سنوي",
    category: "نظافة ومكافحة حشرات",
    subType: "مكافحة حشرات",
    description:
      "رش المصليات ودورات المياه والساحات والمستودعات بمبيدات آمنة ومصرح بها، خارج أوقات الصلاة.",
  },
];

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v: unknown): v is string =>
  typeof v === "string" &&
  DATE.test(v) &&
  !Number.isNaN(Date.parse(v + "T00:00:00Z")) &&
  new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;

/** Returns an Arabic problem message, or null when the plan is valid. */
export function checkPlan(value: Record<string, any>): string | null {
  if (!PLAN_FREQUENCIES.includes(value.frequency)) return "اختر تكرار الخطة: ربعي أو سنوي";
  if (!MAINTENANCE_CATEGORIES[value.category]) return "اختر نوع أعمال الخطة";
  if (!MAINTENANCE_CATEGORIES[value.category].includes(value.subType)) return "اختر تفصيل نوع الأعمال";
  if (typeof value.description !== "string" || !value.description.trim() || value.description.length > 5000)
    return "اكتب وصف الأعمال المطلوبة (حتى 5000 حرف)";
  if (
    !Array.isArray(value.mosqueIds) ||
    !value.mosqueIds.length ||
    value.mosqueIds.length > 200 ||
    new Set(value.mosqueIds).size !== value.mosqueIds.length
  )
    return "اختر مسجدًا واحدًا على الأقل للخطة";
  if (!isDate(value.startDate)) return "حدد موعد أول تنفيذ";
  if (!Number.isInteger(value.leadDays) || value.leadDays < 0 || value.leadDays > 60)
    return "مدة رفع الطلب قبل الموعد بين 0 و60 يومًا";
  return null;
}
/** Adds whole months, keeping to the last day of shorter months (31 Jan + 3 = 30 Apr). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
}
/** The plan's due dates within [from, to], both included. */
export function planDueDates(
  plan: { frequency?: string; startDate?: string },
  from: string,
  to: string
): string[] {
  if (!isDate(plan.startDate)) return [];
  const step = plan.frequency === "ربعي" ? 3 : 12;
  const out: string[] = [];
  for (let i = 0; i < 400; i++) {
    const due = addMonths(plan.startDate, i * step);
    if (due > to) break;
    if (due >= from) out.push(due);
  }
  return out;
}
const QUARTERS = ["الأول", "الثاني", "الثالث", "الرابع"];
export function planPeriodLabel(frequency: string, due: string): string {
  const year = due.slice(0, 4);
  return frequency === "ربعي"
    ? `الربع ${QUARTERS[Math.floor((Number(due.slice(5, 7)) - 1) / 3)]} ${year}`
    : `سنة ${year}`;
}
export const planRequestKey = (planId: string, mosqueId: string, due: string) =>
  `plan:${planId}:${mosqueId}:${due}`;
