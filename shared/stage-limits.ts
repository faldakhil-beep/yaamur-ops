import {
  MAINTENANCE_AWAITING_INSTITUTION,
  MAINTENANCE_CLOSED_STATUSES,
  MAINTENANCE_LATE,
  isLate,
  maintenanceStageOf,
  todayRiyadh,
  type OpsRecord,
} from "./ops";
import { requestCreatedAt } from "./institution-report";

/**
 * How long a maintenance request may stay in each status before the admin is alerted on the
 * dashboard (owner request 2026-12-30). Work days, without Friday and Saturday. The admin
 * changes them from the dashboard; these are the starting values.
 */
export const STAGE_LIMITS_KEY = "maintenanceStageDays";
export const DEFAULT_STAGE_LIMITS: Record<string, number> = {
  جديد: 2,
  "قيد المعاينة": 3,
  "قيد التسعير": 5,
  [MAINTENANCE_AWAITING_INSTITUTION]: 5,
  "قيد التنفيذ": 7,
};
export const LIMITED_STAGES = Object.keys(DEFAULT_STAGE_LIMITS);
export const MAX_STAGE_DAYS = 365;
export const isStageDays = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_STAGE_DAYS;

/** What the admin may save: every status, each with a valid number of days. */
export const isStageLimits = (v: unknown): boolean =>
  !!v &&
  typeof v === "object" &&
  Object.keys(v).length === LIMITED_STAGES.length &&
  LIMITED_STAGES.every(s => isStageDays((v as Record<string, unknown>)[s]));

/** The saved limits; anything missing or invalid falls back to the starting value. */
export function stageLimits(saved: unknown): Record<string, number> {
  const s = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
  return Object.fromEntries(
    LIMITED_STAGES.map(k => [k, isStageDays(s[k]) ? (s[k] as number) : DEFAULT_STAGE_LIMITS[k]])
  );
}

const riyadhDay = (iso: string) =>
  new Date(Date.parse(iso) + 3 * 3600e3).toISOString().slice(0, 10);

/** Work days after `from`, up to and including `to` (YYYY-MM-DD). */
export function workDaysBetween(from: string, to: string): number {
  let count = 0;
  const end = Date.parse(to);
  for (let t = Date.parse(from) + 86400e3; t <= end; t += 86400e3)
    if (![5, 6].includes(new Date(t).getUTCDay())) count++;
  return count;
}

/** The day the request entered its current status. */
export function stageSince(r: OpsRecord): string {
  let since = requestCreatedAt(r);
  let stage = "جديد";
  for (const h of Array.isArray(r.data.history) ? r.data.history : []) {
    // An entry that only renamed the older status did not move the request.
    if (!h || h.renamed || typeof h.status !== "string" || !Number.isFinite(Date.parse(h.at)))
      continue;
    const next = maintenanceStageOf(h.status);
    if (next !== stage) since = h.at;
    stage = next;
  }
  const day = riyadhDay(since);
  // A periodic request is raised ahead of its date: its time starts on that date.
  return r.data.planId && r.status === "جديد" && r.dueDate && r.dueDate > day ? r.dueDate : day;
}

export interface OverdueStage {
  record: OpsRecord;
  /** The status shown: «متأخر» once the due date has passed. */
  status: string;
  /** Work days past the limit, or past the due date. */
  over: number;
}
/** Open requests past the time allowed for their status, the longest first. */
export function overdueStages(
  records: OpsRecord[],
  saved?: unknown,
  today = todayRiyadh()
): OverdueStage[] {
  const limits = stageLimits(saved);
  const result: OverdueStage[] = [];
  for (const r of records) {
    if (r.kind !== "maintenance" || r.archivedAt || MAINTENANCE_CLOSED_STATUSES.includes(r.status))
      continue;
    if (isLate(r)) {
      const from = r.dueDate && r.dueDate < today ? r.dueDate : stageSince(r);
      result.push({ record: r, status: MAINTENANCE_LATE, over: workDaysBetween(from, today) });
      continue;
    }
    const limit = limits[maintenanceStageOf(r.status)];
    if (!limit) continue;
    const over = workDaysBetween(stageSince(r), today) - limit;
    if (over > 0) result.push({ record: r, status: r.status, over });
  }
  return result.sort((a, b) => b.over - a.over);
}

/** «يوم عمل»، «يومي عمل»، «5 أيام عمل»، «12 يوم عمل». */
export const workDaysLabel = (n: number) =>
  n === 1 ? "يوم عمل" : n === 2 ? "يومي عمل" : `${n} ${n >= 3 && n <= 10 ? "أيام" : "يوم"} عمل`;
