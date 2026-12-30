import {
  MAINTENANCE_CANCELLED_STATUSES,
  MAINTENANCE_DONE_STATUSES,
  type OpsRecord,
} from "./ops";

/**
 * Per-mosque indicators shown on each mosque page (owner decisions 2026-12-07):
 *  - Stock %:     average fill of the mosque's balances, quantity ÷ maximum (balance maximum,
 *                 else the product's), capped at 100%. Balances without a maximum are not counted.
 *  - Tasks %:     completed ÷ tasks of the mosque's worker(s), this month up to today.
 *  - Cleaning %:  the same, for cleaning tasks only (type "نظافة المسجد", or a name/type
 *                 containing نظافة/تنظيف).
 *  - Maintenance: total / open / completed requests of the mosque, completion = completed ÷ total.
 * Pure function over the records the viewer is allowed to see.
 */
export const CLEANING_TASK_TYPE = "نظافة المسجد";
const DONE_TASK = ["مكتمل", "تمت المراجعة"];

export interface Ratio {
  percent: number | null; // null when there is nothing to measure
  done: number;
  total: number;
}
export interface MosqueIndicators {
  period: { from: string; to: string };
  stock: { percent: number | null; measured: number; withoutMax: number; total: number };
  tasks: Ratio & { workers: { id: string; name: string }[] };
  cleaning: Ratio;
  maintenance: Ratio & { open: number };
}

const positive = (v: unknown): number | null => {
  const n = Number(v);
  return v !== null && v !== undefined && v !== "" && Number.isFinite(n) && n > 0 ? n : null;
};
const ratio = (done: number, total: number): Ratio => ({
  done,
  total,
  percent: total ? Math.round((done / total) * 100) : null,
});
export const isCleaningTask = (t: OpsRecord) => {
  const type = String(t.data.type ?? t.data.taskType ?? "");
  return type === CLEANING_TASK_TYPE || /نظاف|تنظيف/.test(`${t.name} ${type}`);
};
/** Same rule as the server's employeeScopeOf, for a mosque worker. */
export function isMosqueWorkerProfile(p: OpsRecord) {
  const scope = p.data.scope;
  if (scope === "mosque") return true;
  if (scope !== undefined && scope !== null) return false; // institution, all, donor
  return p.data.supervisesAllMosques !== true;
}
/** Read-only performance view of a donor institution's mosques (computed on the server). */
export interface DonorRequest {
  id: string;
  name: string;
  status: string;
  priority: string;
  date: string | null;
  completedAt: string | null;
}
export interface DonorMosque {
  id: string;
  name: string;
  address: string | null;
  indicators: MosqueIndicators;
  openRequests: DonorRequest[];
  recentDone: DonorRequest[];
  /** What the mosque has in stock: product and quantity only (owner request 2026-12-28). */
  stock: { name: string; quantity: number; unit: string }[];
  /** Visit reports the admin approved and published to the institution, newest first. */
  reports: DonorReport[];
}
export interface DonorReport {
  visitId: string;
  date: string | null;
  approvedAt: string | null;
  score: number | null;
  remarks: number;
  pdfFileId: string;
}
export interface DonorDashboard {
  institution: { id: string; name: string; logoFileId: string | null };
  /** The institution's own contract with the association, without the admin's internal notes. */
  contract?: import("./contract").InstitutionContract | null;
  today: string;
  /** Requests of its mosques in each approved stage, in order (owner request 2026-12-30). */
  stages: { status: string; count: number }[];
  /** Its wallet balance and everything recorded as spent this year; null without any entry. */
  wallet: { remaining: number; year: string; yearSpent: number } | null;
  mosques: DonorMosque[];
}
/**
 * How much of a mosque's product list is in stock (owner choice 2026-12-30): products with a
 * quantity ÷ products listed. 0% and 100% are kept for "nothing" and "everything".
 */
export function stockAvailability(m: Pick<DonorMosque, "stock" | "indicators">) {
  const total = m.indicators.stock.total;
  const available = Math.min(total, m.stock?.length ?? 0);
  const percent = !total
    ? null
    : available === 0 || available === total
      ? (available / total) * 100
      : Math.min(99, Math.max(1, Math.round((available / total) * 100)));
  return { total, available, out: total - available, percent };
}
export function mosqueIndicators(
  records: OpsRecord[],
  mosqueId: string,
  today: string
): MosqueIndicators {
  const from = `${today.slice(0, 7)}-01`;
  const live = records.filter(r => !r.archivedAt);
  const products = new Map(
    live.filter(r => r.kind === "product").map(r => [r.id, r])
  );
  // Stock
  const balances = live.filter(
    r => r.kind === "balance" && r.mosqueId === mosqueId && products.has(r.data.productId)
  );
  let fill = 0;
  let measured = 0;
  for (const b of balances) {
    const max = positive(b.data.maxStock) ?? positive(products.get(b.data.productId)?.data.maxStock);
    if (max == null) continue;
    const qty = Math.max(0, Number(b.data.quantity) || 0);
    fill += Math.min(1, qty / max);
    measured++;
  }
  // Workers of this mosque and their tasks this month
  const workers = live
    .filter(
      r =>
        r.kind === "employee" &&
        r.data.active !== false &&
        isMosqueWorkerProfile(r) &&
        ((Array.isArray(r.data.mosqueIds) && r.data.mosqueIds[0]) || r.mosqueId) === mosqueId
    )
    .map(r => ({ id: r.id, name: r.name }));
  const workerIds = new Set(workers.map(w => w.id));
  const tasks = live.filter(r => {
    const d = r.dueDate ?? r.date;
    return r.kind === "task" && !!r.assigneeId && workerIds.has(r.assigneeId) && !!d && d >= from && d <= today;
  });
  const taskDone = (t: OpsRecord) => DONE_TASK.includes(t.status) || !!t.completedAt;
  const cleaning = tasks.filter(isCleaningTask);
  // Maintenance
  // Cancelled requests are neither open nor completed work.
  const requests = live.filter(
    r =>
      r.kind === "maintenance" &&
      r.mosqueId === mosqueId &&
      !MAINTENANCE_CANCELLED_STATUSES.includes(r.status)
  );
  const completed = requests.filter(r => MAINTENANCE_DONE_STATUSES.includes(r.status)).length;
  return {
    period: { from, to: today },
    stock: {
      percent: measured ? Math.round((fill / measured) * 100) : null,
      measured,
      withoutMax: balances.length - measured,
      total: balances.length,
    },
    tasks: { ...ratio(tasks.filter(taskDone).length, tasks.length), workers },
    cleaning: ratio(cleaning.filter(taskDone).length, cleaning.length),
    maintenance: { ...ratio(completed, requests.length), open: requests.length - completed },
  };
}
