export const ENTITY_KINDS = [
  "institution",
  "mosque",
  "employee",
  "task",
  "visit",
  "schedule",
  "maintenance",
  "product",
  "balance",
  "supply",
  "movement",
  "report",
  "asset",
  "expense",
  "funding",
] as const;
export type EntityKind = (typeof ENTITY_KINDS)[number];
export type OpsData = Record<string, any>;
export interface OpsRecord {
  id: string;
  kind: EntityKind;
  name: string;
  status: string;
  priority: string;
  institutionId: string | null;
  mosqueId: string | null;
  assigneeId: string | null;
  date: string | null;
  dueDate: string | null;
  completedAt: string | null;
  data: OpsData;
  createdBy: number;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}
export type SaveRecord = Partial<
  Omit<OpsRecord, "createdAt" | "updatedAt" | "createdBy" | "archivedAt">
> & { kind: EntityKind; name: string };
export interface OpsUser {
  id: number;
  name: string | null;
  email: string | null;
  role: "admin" | "user";
  employeeId: string | null;
  active: boolean;
  /** Set by the server on the signed-in user only: view-only executive director account. */
  executive?: boolean;
}
export interface OpsSnapshot {
  records: OpsRecord[];
  user: OpsUser;
  users: OpsUser[];
  migration: {
    status: string;
    importedRecords: number;
    importedFiles: number;
    notes: string;
  };
  backups: any[];
  settings: Record<string, any>;
}
export interface AuditEntry {
  id: number;
  recordId: string;
  actorName: string;
  action: string;
  note: string | null;
  before: any;
  after: any;
  createdAt: string;
}
export interface OpsFile {
  id: string;
  recordId: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: string;
}
export const KIND_LABELS: Record<EntityKind, string> = {
  institution: "المؤسسات",
  mosque: "المساجد",
  employee: "الموظفون",
  task: "المهام",
  visit: "الزيارات",
  schedule: "جداول الزيارات",
  maintenance: "طلبات الصيانة",
  product: "المنتجات",
  balance: "أرصدة المخزون",
  supply: "التوريدات",
  movement: "حركات المخزون",
  report: "التقارير",
  asset: "الأصول والضمانات",
  expense: "الفواتير والمصروفات",
  funding: "تغذية المحافظ",
};
/**
 * The request lifecycle (owner decision 2026-12-13: six stages replacing the earlier nine,
 * then «بانتظار التمويل» added after inspection the same day).
 */
export const MAINTENANCE_STAGES = [
  "جديد",
  "مقبول",
  "قيد المعاينة",
  "بانتظار التمويل",
  "قيد التنفيذ",
  "مكتمل",
  "تمت المراجعة",
];
/** Closes a request without doing it; the admin may set it from any open stage. */
export const MAINTENANCE_REJECTED = "مرفوض";
/**
 * Older statuses (the nine-stage flow and the imported أجر records). Requests may still carry
 * them and stay valid; the admin moves them to one of MAINTENANCE_STAGES, never into them.
 */
export const LEGACY_MAINTENANCE_STATUSES = [
  "بانتظار الاعتماد",
  "معتمد",
  "قيد التسعير",
  "بانتظار التوريد",
  "قيد الانتظار",
];
export const MAINTENANCE_STATUSES = [
  ...MAINTENANCE_STAGES,
  MAINTENANCE_REJECTED,
  ...LEGACY_MAINTENANCE_STATUSES,
];
/**
 * Owner decision 2026-12-27: employee accounts the admin grants it to (the field monitor) may
 * update a request's status. The final review and the rejection stay with the admin, and a
 * request the admin closed that way is no longer theirs to move.
 */
export const MAINTENANCE_STATUS_PERMISSION_LABEL = "صلاحية تحديث حالة طلبات الصيانة";
export function hasMaintenanceStatusPermission(
  profile: { kind?: string; archivedAt?: string | null; data?: Record<string, any> } | null | undefined
): boolean {
  return (
    !!profile &&
    profile.kind === "employee" &&
    !profile.archivedAt &&
    profile.data?.active === true &&
    profile.data?.maintenanceStatus === true &&
    !["donor", "contractor", "executive"].includes(profile.data?.scope)
  );
}
const ADMIN_ONLY_STAGES = ["تمت المراجعة", MAINTENANCE_REJECTED];
/** The statuses a request may be moved to, for the admin or for a granted employee. */
export function maintenanceStatusOptions(status: string, admin: boolean): string[] {
  if (!admin && ADMIN_ONLY_STAGES.includes(status)) return [];
  return [...MAINTENANCE_STAGES, MAINTENANCE_REJECTED].filter(
    s =>
      s !== status &&
      (s !== "تمت المراجعة" || status === "مكتمل") &&
      (admin || !ADMIN_ONLY_STAGES.includes(s))
  );
}
export const TASK_TYPES = [
  "زيارة مسجد",
  "تحديث طلبات الصيانة",
  "رفع طلبات صيانة جديدة",
  "متابعة أعمال المقاولين",
  "متابعة التوريدات",
  "زيارة ميدانية حسب الجدول",
  "متابعة مهام العمال",
  "نظافة المسجد",
  "مهام إدارية أخرى",
];
/** The field visit task: one task per visit day, closed only by the visit reports (owner decision 2026-12-27). */
export const VISIT_TASK_TYPE = "زيارة مسجد";
/** Types offered for recurring daily tasks; visits come from the visit schedule only, never twice. */
export const DAILY_TASK_TYPES = TASK_TYPES.filter(
  t => ![VISIT_TASK_TYPE, "زيارة ميدانية حسب الجدول"].includes(t)
);
export const VISIT_TASK_DESCRIPTION =
  "زيارة المسجد وتعبئة محضر الزيارة ورفعه للاعتماد. تكتمل المهمة تلقائيًا عند رفع محضر كل مسجد، وتُرفع طلبات الصيانة المحددة في المحضر عند اعتماده.";
/** One wording for every field visit task, naming the mosques to visit: «زيارة ميدانية لمسجد …، وتعبئة المحضر». */
export function visitTaskName(mosqueNames: string[]): string {
  const joined = mosqueNames.join(" و");
  const to = /^(مسجد|جامع|مصلى)\s/.test(joined) ? "ل" : "إلى ";
  return `زيارة ميدانية ${to}${joined}`.slice(0, 480) + "، وتعبئة المحضر";
}
/** Recurring daily task template, stored on the employee profile as data.dailyTasks. */
export interface DailyTaskTemplate {
  id: string;
  name: string;
  type: string;
  description?: string;
  weekdays: number[]; // 0 = الأحد … 6 = السبت
}
export const WEEKDAY_LABELS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
export const AREAS = [
  "مصلى الرجال",
  "مصلى النساء",
  "دورات مياه الرجال",
  "دورات مياه النساء",
  "المداخل",
  "الساحات",
  "المرافق الأخرى",
];
/** Maintenance request type: main category -> sub-options (stored as data.type / data.subType). */
export const MAINTENANCE_CATEGORIES: Record<string, string[]> = {
  "كهرباء وإنارة": ["إنارة لا تعمل", "أفياش ومقابس", "لوحة كهرباء وقواطع", "انقطاع الكهرباء", "مراوح"],
  "تكييف": ["المكيف لا يبرد", "تسريب ماء من المكيف", "صوت مرتفع", "ريموت أو ثرموستات", "تنظيف الفلاتر"],
  "سباكة ودورات مياه": ["تسريب ماء", "انسداد", "صنابير وخلاطات", "سخانات", "خزان أو مضخة مياه", "كراسي وسيفونات", "شطافات"],
  "صوتيات": ["سماعات", "مايكروفون", "مكبر الصوت", "صوت المنارة"],
  "أبواب ونوافذ ونجارة": ["أبواب", "نوافذ", "أقفال ومفاتيح", "رفوف ودواليب", "كراسي المصلين"],
  "دهانات وتشطيبات": ["دهان الجدران", "بلاط وأرضيات", "أسقف وجبس", "تشققات"],
  "فرش وسجاد": ["سجاد تالف", "تنظيف السجاد", "فرش ناقص"],
  "نظافة ومكافحة حشرات": ["نظافة عامة", "مكافحة حشرات", "تنظيف الخزانات"],
  "أمن وسلامة": ["طفايات الحريق", "إنذار الحريق", "مخارج الطوارئ", "كاميرات المراقبة"],
  "أخرى": ["أخرى"],
};
export const ASSET_TYPES = [
  "المكيفات",
  "الأبواب",
  "الإنارة",
  "دورات المياه",
  "الولف",
  "الشطافات",
  "السيفونات",
  "الكراسي",
  "التجهيزات الكهربائية",
];
export const REPORT_TYPES = [
  "شهري",
  "ربع سنوي",
  "نصف سنوي",
  "فني",
  "إنجاز",
  "خاص",
];
export const INSTITUTIONS = ["مؤسسة العجيمي", "مؤسسة القريان", "مؤسسة الضويان"];
export const PRODUCT_DEFAULTS = [
  { name: "مبيد رايد", unit: "علبة", cartonFactor: 12 },
  { name: "الأسيد", unit: "جالون", cartonFactor: 4 },
  { name: "الفلاش", unit: "علبة", cartonFactor: 12 },
  { name: "معطر فريدة", unit: "علبة", cartonFactor: 6 },
  { name: "FORESAN", unit: "علبة", cartonFactor: 24 },
];
/**
 * Executive director account (owner request 2026-12-09): employee profile with scope
 * "executive". Sees everything the admin sees (except login accounts, settings and backups)
 * and can change nothing; every write is refused on the server.
 */
export const EXECUTIVE_LABEL = "المدير التنفيذي · اطلاع فقط";
export function isExecutiveProfile(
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
    profile.data?.scope === "executive"
  );
}
export function todayRiyadh(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
export function isDone(r: OpsRecord) {
  if (r.kind === "maintenance")
    return ["مكتمل", "تمت المراجعة"].includes(r.status);
  if (r.kind === "supply" || r.kind === "report")
    return ["معتمد", "مؤرشف"].includes(r.status);
  if (r.kind === "visit") return ["منفذة", "مكتمل"].includes(r.status);
  return ["مكتمل", "تمت المراجعة", "منفذة"].includes(r.status);
}
export function isLate(r: OpsRecord) {
  return !!r.dueDate && r.dueDate < todayRiyadh() && !isDone(r);
}
