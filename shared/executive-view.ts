import { contractStatus } from "./contract";
import { walletSummary, walletUsage, type WalletLevel } from "./finance";
import { isMosqueWorkerProfile } from "./ops-indicators";
import {
  MAINTENANCE_CANCELLED_STATUSES,
  MAINTENANCE_LATE,
  isDone,
  type OpsRecord,
} from "./ops";
import { isPendingReport } from "./visit-report";

/**
 * The executive director's dashboard (owner request 2026-12-28), computed from the records the
 * account already reads. The account may also open, view-only, the page of any institution
 * account and of any mosque worker, and no other account.
 */
export function executiveMayView(profile: OpsRecord): boolean {
  return (
    profile.kind === "employee" &&
    !profile.archivedAt &&
    profile.data.active !== false &&
    (profile.data.scope === "donor" || isMosqueWorkerProfile(profile))
  );
}

/** An open request older than this many days is worth asking about. */
export const OLD_REQUEST_DAYS = 30;
const MONTHS_SHOWN = 8;

export interface ExecInstitution {
  id: string;
  name: string;
  logoFileId: string | null;
  /** The institution's follow-up account, opened view-only from the dashboard. */
  accountId: string | null;
  mosques: number;
  total: number;
  done: number;
  open: number;
  old: number;
  percent: number | null;
  funded: number;
  spent: number;
  remaining: number;
  usedPercent: number;
  walletLevel: WalletLevel;
  contractState: ReturnType<typeof contractStatus>["state"];
  contractDaysLeft: number | null;
}
export interface ExecWorker {
  id: string;
  name: string;
  mosqueName: string | null;
  done: number;
  total: number;
  percent: number | null;
}
export interface ExecOverview {
  mosques: number;
  requests: { total: number; done: number; open: number; late: number; old: number; percent: number | null };
  /** Visits planned this month up to today. */
  visits: { done: number; total: number };
  wallets: { remaining: number; funded: number; spent: number; lastMonth: string | null };
  /** Requests raised in each month, and how many of them are completed by now. */
  months: { month: string; done: number; open: number }[];
  pendingReports: number;
  newDevelopment: number;
  institutions: ExecInstitution[];
  workers: ExecWorker[];
}

const percent = (done: number, total: number) => (total ? Math.round((done / total) * 100) : null);
const sum = <T>(list: T[], pick: (x: T) => number) => list.reduce((t, x) => t + pick(x), 0);

export function executiveOverview(all: OpsRecord[], today: string): ExecOverview {
  const live = all.filter(r => !r.archivedAt);
  const of = (kind: string) => live.filter(r => r.kind === kind);
  const mosques = of("mosque");
  const mosqueById = new Map(mosques.map(m => [m.id, m]));
  // A cancelled request is neither open nor completed work.
  const requests = of("maintenance").filter(r => !MAINTENANCE_CANCELLED_STATUSES.includes(r.status));
  const dayOf = (r: OpsRecord) => r.date ?? r.createdAt.slice(0, 10);
  const oldBefore = new Date(Date.parse(`${today}T00:00:00Z`) - OLD_REQUEST_DAYS * 864e5)
    .toISOString()
    .slice(0, 10);
  const count = (list: OpsRecord[]) => {
    const done = list.filter(isDone).length;
    const open = list.filter(r => !isDone(r));
    return {
      total: list.length,
      done,
      open: open.length,
      late: open.filter(r => r.status === MAINTENANCE_LATE).length,
      old: open.filter(r => dayOf(r) < oldBefore).length,
      percent: percent(done, list.length),
    };
  };
  const employees = of("employee").filter(executiveMayView);
  const wallets = new Map(of("institution").map(i => [i.id, walletSummary(live, i.id)]));
  const institutions = of("institution")
    .map((i): ExecInstitution => {
      const own = new Set(mosques.filter(m => m.institutionId === i.id).map(m => m.id));
      const { late: _late, ...work } = count(requests.filter(r => !!r.mosqueId && own.has(r.mosqueId)));
      const w = wallets.get(i.id)!;
      const usage = walletUsage(w);
      const contract = contractStatus(i.data.contract, today);
      return {
        id: i.id,
        name: i.name,
        logoFileId: typeof i.data.logoFileId === "string" ? i.data.logoFileId : null,
        accountId:
          employees.find(e => e.data.scope === "donor" && e.institutionId === i.id)?.id ?? null,
        mosques: own.size,
        ...work,
        funded: w.funded,
        spent: w.spent,
        remaining: w.remaining,
        usedPercent: usage.percent,
        walletLevel: usage.level,
        contractState: contract.state,
        contractDaysLeft: contract.daysLeft,
      };
    })
    .sort((a, b) => b.mosques - a.mosques || a.name.localeCompare(b.name, "ar"));

  const from = `${today.slice(0, 7)}-01`;
  const thisMonth = (r: OpsRecord) => {
    const d = r.dueDate ?? r.date;
    return !!d && d >= from && d <= today;
  };
  const tasks = of("task").filter(thisMonth);
  const workers = employees
    .filter(isMosqueWorkerProfile)
    .map((e): ExecWorker => {
      const mosqueId = (Array.isArray(e.data.mosqueIds) && e.data.mosqueIds[0]) || e.mosqueId;
      const own = tasks.filter(t => t.assigneeId === e.id);
      const done = own.filter(t => isDone(t) || !!t.completedAt).length;
      return {
        id: e.id,
        name: e.name,
        mosqueName: mosqueById.get(mosqueId)?.name ?? null,
        done,
        total: own.length,
        percent: percent(done, own.length),
      };
    })
    .sort(
      (a, b) =>
        (a.mosqueName ?? "ي").localeCompare(b.mosqueName ?? "ي", "ar") || a.name.localeCompare(b.name, "ar")
    );

  const months = Array.from({ length: MONTHS_SHOWN }, (_, i) => {
    const d = new Date(`${from}T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - (MONTHS_SHOWN - 1 - i));
    const month = d.toISOString().slice(0, 7);
    const raised = requests.filter(r => dayOf(r).startsWith(month));
    const done = raised.filter(isDone).length;
    return { month, done, open: raised.length - done };
  });
  const visits = of("visit").filter(thisMonth);
  return {
    mosques: mosques.length,
    requests: count(requests),
    visits: { done: visits.filter(isDone).length, total: visits.length },
    wallets: {
      remaining: sum(institutions, i => i.remaining),
      funded: sum(institutions, i => i.funded),
      spent: sum(institutions, i => i.spent),
      lastMonth: [...wallets.values()].flatMap(w => w.byMonth.map(m => m.month)).sort().at(-1) ?? null,
    },
    months,
    pendingReports: of("visit").filter(v => isPendingReport(v.data.report)).length,
    newDevelopment: of("development").filter(r => r.status === "جديد").length,
    institutions,
    workers,
  };
}
