/**
 * Institution reports in the owner's approved templates (owner decision 2026-12-28):
 *  - monthly: the landscape «التقرير الفني والمالي الشهري» of November 2026 (financial, technical
 *    or both);
 *  - half-year: the portrait «التقرير المالي والتشغيلي» of the first half of 2026 (one type).
 * This file only computes the figures; the layouts live in server/institution-report-*.ts.
 */
import {
  MAINTENANCE_AWAITING_INSTITUTION,
  MAINTENANCE_CANCELLED_STATUSES,
  MAINTENANCE_DONE_STATUSES,
  maintenanceStageOf,
  type OpsRecord,
} from "./ops";
import {
  EXPENSE_OPERATING,
  EXPENSE_RECORDED,
  EXPENSE_TRACKS,
  expenseShares,
  fromHalalas,
  toHalalas,
} from "./finance";
import { addMonths } from "./plans";

export const INSTITUTION_REPORT_TYPES = {
  financial: "مالي",
  technical: "فني",
  both: "مالي وفني",
} as const;
export type InstitutionReportType = keyof typeof INSTITUTION_REPORT_TYPES;
export type InstitutionReportPeriod = "monthly" | "half";
export const MONTHS_AR = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];

/** «start» is the first month of the period, YYYY-MM; a half starts in January or July. */
export function reportRange(period: string, start: string): { from: string; to: string } | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(start)) return null;
  if (period === "half" && !["01", "07"].includes(start.slice(5))) return null;
  if (period !== "half" && period !== "monthly") return null;
  const from = `${start}-01`;
  const next = addMonths(from, period === "half" ? 6 : 1);
  return { from, to: new Date(Date.parse(next + "T00:00:00Z") - 86400000).toISOString().slice(0, 10) };
}

/** How the institution's own reports name it and its mosques (institution data.report). */
export interface ReportNames {
  /** e.g. «جوامع العجيمي» */
  title: string;
  /** e.g. «القريان لخدمة المجتمع» */
  party: string;
  one: "جامع" | "مسجد";
  many: "جوامع" | "مساجد";
}
export interface TrackAmount {
  track: string;
  amount: number;
  percent: number;
}
export interface MosqueFinance {
  mosque: string;
  operations: number;
  total: number;
  percent: number;
  tracks: TrackAmount[];
  /** Half-year only: the two quarters. */
  quarters: [number, number];
}
export interface FinanceEntry {
  date: string;
  statement: string;
  track: string;
  amount: number;
}
export interface FinancePart {
  total: number;
  operations: number;
  /** Mosques with spending in the period. */
  served: number;
  /** Funding less spending up to the end of the period; null when no funding is recorded. */
  remaining: number | null;
  tracks: TrackAmount[];
  mosques: MosqueFinance[];
  entries: FinanceEntry[];
  /** Spending on no track of the mosques: salaries and running costs. */
  operating: number;
  /** Funding up to the end of the period, less what was spent before it. */
  available: number;
  /** Half-year: per month, amounts in the order of `tracks`. */
  months: { month: string; tracks: number[]; total: number }[];
  quarters: { tracks: number[]; total: number }[];
}
export type Closure = "within" | "after" | "unknown" | "open" | "cancelled";
export interface ReportRequest {
  id: string;
  code: string;
  title: string;
  mosque: string;
  stage: string;
  priority: Priority;
  /** Who entered it: the mosque's account, or the association's employee. */
  entry: string;
  closure: Closure;
  photo: string | null;
}
export type Priority = "عالي" | "متوسط" | "منخفض";
export interface TechnicalPart {
  total: number;
  done: number;
  open: number;
  documented: number;
  /** Status columns of the mosque table: the stages that occur, in their order. */
  stages: string[];
  mosques: { mosque: string; total: number; stages: number[]; documented: number }[];
  sla: { priority: Priority; label: string; closed: number; within: number; after: number }[];
  /** Completed requests whose completion time is not recorded, so not in the figures above. */
  untimed: number;
  entries: { account: string; count: number }[];
  requests: ReportRequest[];
}
export interface InstitutionReport {
  type: InstitutionReportType;
  period: InstitutionReportPeriod;
  from: string;
  to: string;
  institution: { id: string; name: string } & ReportNames;
  mosqueCount: number;
  finance: FinancePart | null;
  technical: TechnicalPart | null;
}

const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const percentOf = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export function reportNames(institution: OpsRecord | undefined): ReportNames {
  const r = institution?.data?.report ?? {};
  const name = institution?.name ?? "";
  const one = r.one === "جامع" ? "جامع" : "مسجد";
  return {
    title: str(r.title) || `مساجد ${name}`,
    party: str(r.party) || name,
    one,
    many: one === "جامع" ? "جوامع" : "مساجد",
  };
}

// ── Response time ──
const MONTH_INDEX = new Map(MONTHS_AR.map((m, i) => [m, i]));
/**
 * When the request first became «مكتمل». Requests imported from أجر keep their original log as
 * text («الحالة: مقبول ← مكتمل … نوفمبر 15, 2026 14:56:22», Riyadh time).
 */
export function firstCompletedAt(r: OpsRecord): string | null {
  const times: number[] = [];
  for (const source of [r.data.history, r.data.sourceHistory]) {
    if (Array.isArray(source)) {
      for (const h of source)
        // An entry that only renamed the older status says nothing about when the work ended.
        if (h?.status === "مكتمل" && !h.renamed && Number.isFinite(Date.parse(h.at))) times.push(Date.parse(h.at));
    } else if (typeof source?.sourceText === "string") {
      const log = /الحالة:\s*[^←]*←\s*(\S+(?:\s\S+)?)|([ء-ي]+) (\d{1,2}), (\d{4}) (\d{2}):(\d{2}):(\d{2})/g;
      let completed = false;
      for (const m of source.sourceText.matchAll(log)) {
        if (m[1] !== undefined) completed = m[1].startsWith("مكتمل");
        else if (completed && MONTH_INDEX.has(m[2])) {
          times.push(Date.UTC(+m[4], MONTH_INDEX.get(m[2])!, +m[3], +m[5] - 3, +m[6], +m[7]));
          completed = false;
        }
      }
    }
  }
  if (!times.length && r.completedAt) times.push(Date.parse(r.completedAt));
  return times.length ? new Date(Math.min(...times)).toISOString() : null;
}
export function requestCreatedAt(r: OpsRecord): string {
  const source = r.data.importProvenance?.sourceCreatedAt;
  return typeof source === "string" && Number.isFinite(Date.parse(source)) ? source : r.createdAt;
}
export function requestPriority(r: OpsRecord): Priority {
  const p = str(r.priority);
  if (r.data.emergency === true || /^(عال|عاجل|طارئ|مرتفع)/.test(p)) return "عالي";
  return p.startsWith("منخفض") ? "منخفض" : "متوسط";
}
/** عالي 48 ساعة · متوسط 5 أيام عمل (دون الجمعة والسبت) · منخفض شهر. */
export function responseDeadline(createdAt: string, priority: Priority): number {
  const start = Date.parse(createdAt);
  if (priority === "عالي") return start + 48 * 3600e3;
  const riyadh = new Date(start + 3 * 3600e3);
  if (priority === "منخفض") {
    const day = addMonths(riyadh.toISOString().slice(0, 10), 1);
    return Date.parse(day + riyadh.toISOString().slice(10)) - 3 * 3600e3;
  }
  for (let left = 5; left > 0; ) {
    riyadh.setUTCDate(riyadh.getUTCDate() + 1);
    if (![5, 6].includes(riyadh.getUTCDay())) left--;
  }
  return riyadh.getTime() - 3 * 3600e3;
}
export function requestClosure(r: OpsRecord): Closure {
  if (MAINTENANCE_CANCELLED_STATUSES.includes(r.status)) return "cancelled";
  if (!MAINTENANCE_DONE_STATUSES.includes(r.status)) return "open";
  const done = firstCompletedAt(r);
  if (!done) return "unknown";
  return Date.parse(done) <= responseDeadline(requestCreatedAt(r), requestPriority(r))
    ? "within"
    : "after";
}
const TRADES: [RegExp, string][] = [
  [/سباك|مياه/, "سباكة"],
  [/كهرب|إنارة/, "كهرباء"],
  [/تكي/, "تكييف"],
  [/نجار|أبواب/, "نجارة"],
  [/صوت/, "صوتيات"],
  [/دهان/, "دهان"],
  [/فرش|سجاد/, "فرش"],
  [/حشر|نظاف/, "نظافة"],
  [/سلامة/, "سلامة"],
];
function requestTitle(r: OpsRecord) {
  const kind = `${str(r.data.category)} ${str(r.data.type)}`;
  const trade = TRADES.find(([re]) => re.test(kind))?.[1] ?? "أخرى";
  const detail =
    str(r.data.description) ||
    str(r.data.subType) ||
    str(r.data.category).split("/").pop()!.trim() ||
    r.name;
  return `${trade} - ${detail}`;
}

export function buildInstitutionReport(
  records: OpsRecord[],
  input: {
    type: InstitutionReportType;
    period: InstitutionReportPeriod;
    from: string;
    to: string;
    institutionId: string;
  }
): InstitutionReport {
  const { period, from, to, institutionId } = input;
  const type = period === "half" ? "financial" : input.type;
  const institution = records.find(r => r.kind === "institution" && r.id === institutionId);
  const names = reportNames(institution);
  const mosqueRows = records
    .filter(r => r.kind === "mosque" && r.institutionId === institutionId && !r.archivedAt)
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
  const mosqueName = new Map(mosqueRows.map(r => [r.id, str(r.data.reportName) || r.name]));
  return {
    type,
    period,
    from,
    to,
    institution: { id: institutionId, name: institution?.name ?? "", ...names },
    mosqueCount: mosqueRows.length,
    finance: type === "technical" ? null : financePart(records, institutionId, mosqueName, from, to),
    technical:
      type === "financial" ? null : technicalPart(records, mosqueName, from, to, names.one),
  };
}

function financePart(
  records: OpsRecord[],
  institutionId: string,
  mosqueName: Map<string, string>,
  from: string,
  to: string
): FinancePart {
  const live = records.filter(
    r => r.institutionId === institutionId && !r.archivedAt && !!r.date && r.date <= to
  );
  const amount = (r: OpsRecord) => toHalalas(r.data.amount) ?? 0;
  const funded = live.filter(r => r.kind === "funding");
  const recorded = live.filter(r => r.kind === "expense" && r.status === EXPENSE_RECORDED);
  const inPeriod = recorded
    .filter(r => r.date! >= from)
    .sort((a, b) => a.date!.localeCompare(b.date!));
  const operating = inPeriod.filter(r => r.data.category === EXPENSE_OPERATING);
  const works = inPeriod.filter(r => r.data.category !== EXPENSE_OPERATING);
  const trackOf = (r: OpsRecord) =>
    (EXPENSE_TRACKS as readonly string[]).includes(r.data.category) ? r.data.category : "الصيانة";
  const trackSums = (parts: { track: string; halalas: number }[]) =>
    EXPENSE_TRACKS.map(t => sum(parts.filter(p => p.track === t).map(p => p.halalas)));
  const shares = works.flatMap(r =>
    expenseShares(r).map(s => ({
      entry: r.id,
      mosqueId: s.mosqueId,
      track: trackOf(r),
      halalas: s.halalas,
      month: r.date!.slice(0, 7),
    }))
  );
  const totalWorks = sum(shares.map(s => s.halalas));
  const total = totalWorks + sum(operating.map(amount));
  const asTracks = (values: number[], whole: number): TrackAmount[] =>
    EXPENSE_TRACKS.map((track, i) => ({
      track,
      amount: fromHalalas(values[i]),
      percent: percentOf(values[i], whole),
    }));
  const middle = addMonths(from, 3).slice(0, 7);
  const rows = [
    ...[...mosqueName.entries()].map(([id, mosque]) => ({ id: id as string | null, mosque })),
    { id: null as string | null, mosque: "عام للمؤسسة" },
  ].map(({ id, mosque }) => {
    const own = shares.filter(s => (s.mosqueId && mosqueName.has(s.mosqueId) ? s.mosqueId : null) === id);
    const h = sum(own.map(s => s.halalas));
    return {
      id,
      mosque,
      operations: new Set(own.map(s => s.entry)).size,
      total: fromHalalas(h),
      percent: percentOf(h, totalWorks),
      tracks: asTracks(trackSums(own), h),
      quarters: [
        fromHalalas(sum(own.filter(s => s.month < middle).map(s => s.halalas))),
        fromHalalas(sum(own.filter(s => s.month >= middle).map(s => s.halalas))),
      ] as [number, number],
    };
  });
  const mosques = rows
    .filter(r => r.id || r.operations)
    .sort((a, b) => Number(!a.id) - Number(!b.id) || b.total - a.total)
    .map(({ id: _id, ...rest }) => rest);
  const months = Array.from({ length: 6 }, (_, i) => addMonths(from, i).slice(0, 7))
    .filter(m => m <= to.slice(0, 7))
    .map(month => {
      const values = trackSums(shares.filter(s => s.month === month));
      return { month, tracks: values.map(fromHalalas), total: fromHalalas(sum(values)) };
    });
  const quarters = [
    shares.filter(s => s.month < middle),
    shares.filter(s => s.month >= middle),
  ].map(part => {
    const values = trackSums(part);
    return { tracks: values.map(fromHalalas), total: fromHalalas(sum(values)) };
  });
  const fundedTotal = sum(funded.map(amount));
  const spentBefore = sum(recorded.filter(r => r.date! < from).map(amount));
  return {
    total: fromHalalas(total),
    operations: inPeriod.length,
    served: rows.filter(r => r.id && r.operations).length,
    remaining: funded.length ? fromHalalas(fundedTotal - spentBefore - total) : null,
    tracks: asTracks(trackSums(shares), totalWorks),
    mosques,
    entries: inPeriod.map(r => ({
      date: r.date!,
      statement: [str(r.data.description), str(r.data.vendor)].filter(Boolean).join(" – ") || "—",
      track: r.data.category === EXPENSE_OPERATING ? "تشغيلية" : trackOf(r),
      amount: fromHalalas(amount(r)),
    })),
    operating: fromHalalas(sum(operating.map(amount))),
    available: fromHalalas(fundedTotal - spentBefore),
    months,
    quarters,
  };
}

function technicalPart(
  records: OpsRecord[],
  mosqueName: Map<string, string>,
  from: string,
  to: string,
  one: string
): TechnicalPart {
  const workers = new Set(
    records
      .filter(r => r.kind === "employee" && (r.data.scope ?? "mosque") === "mosque" && !r.data.supervisesAllMosques)
      .map(r => r.name)
  );
  const rows = records
    .filter(
      r =>
        r.kind === "maintenance" &&
        !r.archivedAt &&
        !!r.mosqueId &&
        mosqueName.has(r.mosqueId) &&
        !!r.date &&
        r.date >= from &&
        r.date <= to &&
        !MAINTENANCE_CANCELLED_STATUSES.includes(r.status)
    )
    .sort((a, b) => a.date!.localeCompare(b.date!));
  const own = `حساب ${one === "جامع" ? "الجامع" : "المسجد"}`;
  const requests = rows.map((r): ReportRequest => {
    const requester = str(r.data.requester);
    const byMosque =
      String(r.data.sourceFields?.requestable_type ?? "").includes("MosqueUser") ||
      workers.has(requester);
    const after = list(r.data.completionImages);
    const during = list(r.data.contractorImages);
    const images = list(r.data.images);
    const done = MAINTENANCE_DONE_STATUSES.includes(r.status);
    return {
      id: r.id,
      code: str(r.data.code) || r.id.slice(0, 8),
      title: requestTitle(r),
      mosque: mosqueName.get(r.mosqueId!)!,
      stage: maintenanceStageOf(r.status),
      priority: requestPriority(r),
      entry: byMosque || !requester ? own : `${requester} (يعمر)`,
      closure: requestClosure(r),
      // The finished work when there is a photo of it (أجر adds it after the request's), else the request's.
      photo: after[0] ?? (done ? (during.at(-1) ?? images.at(-1)) : images[0]) ?? null,
    };
  });
  const documented = (l: ReportRequest[]) => l.filter(r => r.photo).length;
  const done = requests.filter(r => r.stage === "مكتمل");
  const stages = [
    "مكتمل",
    "قيد التنفيذ",
    MAINTENANCE_AWAITING_INSTITUTION,
    "قيد التسعير",
    "قيد المعاينة",
    "جديد",
    "متأخر",
  ].filter(
    s => ["مكتمل", "قيد التنفيذ", "جديد"].includes(s) || requests.some(r => r.stage === s)
  );
  const accounts = new Map<string, number>();
  for (const r of requests) accounts.set(r.entry, (accounts.get(r.entry) ?? 0) + 1);
  return {
    total: requests.length,
    done: done.length,
    open: requests.length - done.length,
    documented: documented(requests),
    stages,
    mosques: [...mosqueName.values()].map(mosque => {
      const l = requests.filter(r => r.mosque === mosque);
      return {
        mosque,
        total: l.length,
        stages: stages.map(s => l.filter(r => r.stage === s).length),
        documented: documented(l),
      };
    }),
    sla: (
      [
        ["عالي", "عالي - 48 ساعة"],
        ["متوسط", "متوسط - 5 أيام عمل"],
        ["منخفض", "منخفض - شهر"],
      ] as [Priority, string][]
    ).map(([priority, label]) => {
      const l = done.filter(r => r.priority === priority && r.closure !== "unknown");
      const within = l.filter(r => r.closure === "within").length;
      return { priority, label, closed: l.length, within, after: l.length - within };
    }),
    untimed: done.filter(r => r.closure === "unknown").length,
    entries: [...accounts.entries()]
      .map(([account, count]) => ({ account, count }))
      .sort((a, b) => b.count - a.count),
    requests: [...done, ...requests.filter(r => r.stage !== "مكتمل")],
  };
}
