import { MAINTENANCE_STAGES as REQUEST_STAGES, hasMaintenanceDeletePermission, maintenanceStageOf as requestStageOf } from "../shared/ops";
import { walletSummary } from "../shared/finance";
import { STAGE_LIMITS_KEY, isStageLimits } from "../shared/stage-limits";
import { executiveMayView } from "../shared/executive-view";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "./db";
import {
  opsAudit,
  opsFiles,
  opsImportBatches,
  opsJobs,
  opsRecords,
  opsSettings,
  users,
  type User,
} from "../drizzle/schema";
import {
  DEVELOPMENT_STATUSES,
  MAINTENANCE_CANCELLED_STATUSES,
  MAINTENANCE_CLOSED_STATUSES,
  MAINTENANCE_DONE_STATUSES,
  MAINTENANCE_LATE,
  MAINTENANCE_STAGES,
  hasMaintenanceStatusPermission,
  maintenanceStatusOptions,
  MAINTENANCE_STATUSES,
  TASK_TYPES,
  DAILY_TASK_TYPES,
  VISIT_TASK_DESCRIPTION,
  VISIT_TASK_TYPE,
  isDone,
  isExecutiveProfile,
  todayRiyadh,
  visitTaskName,
  type AuditEntry,
  type DailyTaskTemplate,
  type EntityKind,
  type OpsFile,
  type OpsRecord,
  type OpsSnapshot,
  type OpsUser,
  type SaveRecord,
} from "../shared/ops";
import {
  checkVisitReport,
  hasVisitReportPermission,
  isPendingReport,
  isReportFiled,
  reportImageIds,
  reportScore,
  type VisitReport,
} from "../shared/visit-report";
import { checkContract, type InstitutionContract } from "../shared/contract";
import {
  PLAN_ACTIVE,
  PLAN_PAUSED,
  addDays,
  checkPlan,
  planDueDates,
  planPeriodLabel,
  planRequestKey,
} from "../shared/plans";
import {
  FINANCE_KINDS,
  hasFinancePermission,
  isFinanceKind,
} from "../shared/finance";
import {
  mosqueIndicators,
  type DonorDashboard,
  type DonorRequest,
} from "../shared/ops-indicators";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Executor = Db | Tx;
export type OpsActor = Pick<
  User,
  "id" | "name" | "email" | "role" | "active" | "employeeId"
> &
  Partial<Pick<User, "openId">>;
type Row = typeof opsRecords.$inferSelect;
export const DEFAULT_MIGRATION = {
  status: "بانتظار بيانات النظام السابق",
  importedRecords: 0,
  importedFiles: 0,
  notes:
    "لم تُستورد بيانات تاريخية أو ملفات من النظام السابق. التعريفات الأولية إعدادات وليست أرشيفاً مرحلاً.",
};
export function fail(
  message: string,
  code:
    | "BAD_REQUEST"
    | "FORBIDDEN"
    | "NOT_FOUND"
    | "CONFLICT"
    | "UNAUTHORIZED" = "BAD_REQUEST"
): never {
  throw new TRPCError({ code, message });
}
export async function opsDb(): Promise<Db> {
  const db = await getDb();
  if (!db)
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "قاعدة البيانات غير متاحة",
    });
  return db;
}

/** Authentication does not imply admission. No first-user or development bypass. */
export function requireAdmission(
  user: OpsActor | null | undefined
): asserts user is OpsActor {
  if (!user || !Number.isInteger(user.id) || user.id <= 0)
    fail("يلزم تسجيل الدخول", "UNAUTHORIZED");
  if (user.active !== true || (user.role !== "admin" && !user.employeeId))
    fail("بانتظار اعتماد حسابك وربطه بملف موظف من المدير", "FORBIDDEN");
}
export function requireOpsAdmin(user: OpsActor) {
  requireAdmission(user);
  if (user.role !== "admin") fail("هذا الإجراء للمدير فقط", "FORBIDDEN");
}
export async function authenticatedActor(
  user: OpsActor | null | undefined,
  executor?: Executor,
  lock = false
): Promise<User> {
  if (!user || !Number.isInteger(user.id) || user.id <= 0)
    fail("يلزم تسجيل الدخول", "UNAUTHORIZED");
  const db = executor ?? (await opsDb());
  const query = db.select().from(users).where(eq(users.id, user.id)).limit(1);
  const rows = lock ? await query.for("update") : await query;
  const actual = rows[0];
  if (!actual || (user.openId !== undefined && user.openId !== actual.openId))
    fail("المستخدم غير موثق", "UNAUTHORIZED");
  return actual;
}
const asIso = (value: Date | string | null | undefined) =>
  value == null
    ? null
    : value instanceof Date
      ? value.toISOString()
      : new Date(value).toISOString();
export function serializeRecord(row: Row): OpsRecord {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    status: row.status,
    priority: row.priority,
    institutionId: row.institutionId,
    mosqueId: row.mosqueId,
    assigneeId: row.assigneeId,
    date: row.date,
    dueDate: row.dueDate,
    completedAt: asIso(row.completedAt),
    data:
      row.kind === "employee"
        ? {
            ...row.data,
            supervisesAllMosques: row.data?.supervisesAllMosques === true,
          }
        : (row.data ?? {}),
    createdBy: row.createdBy ?? 0,
    createdAt: asIso(row.createdAt)!,
    updatedAt: asIso(row.updatedAt)!,
    archivedAt: asIso(row.archivedAt),
  };
}
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
function validateDate(value: unknown, field: string, required = false) {
  if (value == null && !required) return;
  if (!isIsoDate(value))
    fail(`حقل ${field} يجب أن يكون تاريخاً صحيحاً YYYY-MM-DD`);
}
const recordDate = (r: OpsRecord) => r.dueDate ?? r.date;
const listOfStrings = (x: unknown): string[] =>
  Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : [];
const mosqueLinks = (r: OpsRecord) => [
  ...(r.mosqueId ? [r.mosqueId] : []),
  ...listOfStrings(r.data.mosqueIds),
];
const maintenanceLinks = (r: OpsRecord) => [
  ...listOfStrings(r.data.maintenanceIds),
  ...listOfStrings(r.data.requestIds),
];
const employeeDataKeys: Partial<Record<EntityKind, string[]>> = {
  institution: ["description", "contact", "phone"],
  mosque: [
    "code",
    "mapUrl",
    "description",
    "location",
    "address",
    "phone",
    "contact",
    "workers",
    "latitude",
    "longitude",
    "notes",
  ],
  employee: [
    "phone",
    "jobTitle",
    "department",
    "title",
    "email",
    "active",
    "scope",
    "visitReports",
    "maintenanceStatus",
    "maintenanceDelete",
    "finance",
  ],
  task: [
    "taskType",
    "type",
    "description",
    "notes",
    "images",
    "completionImages",
    "mosqueIds",
    "visitedMosqueIds",
    "newRequestIds",
    "requestedUpdates",
    "maintenanceIds",
    "requestIds",
    "visitIds",
    "scheduleId",
    "noUpdates",
    "updates",
    "history",
    "completedBy",
    "completionNote",
  ],
  visit: [
    "taskId",
    "scheduleId",
    "description",
    "notes",
    "observations",
    "requestedUpdates",
    "newRequestIds",
    "updateDate",
    "images",
    "completionImages",
    "mosqueIds",
    "maintenanceIds",
    "updates",
    "history",
    "updatedVisit",
    "completedBy",
    "completionNote",
    "report",
  ],
  maintenance: [
    "taskId",
    "code",
    "description",
    "requester",
    "supervisor",
    "contractor",
    "nextResponsible",
    "notes",
    "images",
    "completionImages",
    "contractorImages",
    "updates",
    "history",
    "area",
    "category",
    "type",
    "subType",
    "location",
    "emergency",
    "emergencyReason",
    "parallelFlags",
    "parallelWork",
    "nextAction",
    "completedBy",
    "completionNote",
    "planId",
    "planDue",
  ],
  // The institution that raised it sees the request, its photos and the admin's answers.
  development: ["description", "requester", "history"],
};
/** Allowlist rather than cost-key denylist: never return arbitrary financial payloads. */
export function employeeProjection(record: OpsRecord): OpsRecord {
  return projectWith(record, employeeDataKeys[record.kind] ?? []);
}
/**
 * Contractors (owner request 2026-12-07) see only what the work needs: the request itself,
 * its defect photos and updates, and where the mosque is. Never costs, suppliers, materials,
 * internal notes, the stage history, or who raised it.
 */
const contractorDataKeys: Partial<Record<EntityKind, string[]>> = {
  mosque: ["code", "mapUrl", "location", "address", "latitude", "longitude"],
  maintenance: [
    "code",
    "description",
    "category",
    "type",
    "subType",
    "area",
    "location",
    "emergency",
    "images",
    "contractorImages",
    "completionImages",
    "updates",
    "contractorId",
    "contractor",
    "contractorWork",
    "completionNote",
  ],
};
export function contractorProjection(record: OpsRecord): OpsRecord {
  if (record.kind === "employee") return employeeProjection(record);
  const projected = projectWith(record, contractorDataKeys[record.kind] ?? []);
  return { ...projected, assigneeId: null, createdBy: 0 };
}
function projectWith(record: OpsRecord, keys: string[]): OpsRecord {
  const data: Record<string, any> = {};
  for (const key of keys)
    if (record.data[key] !== undefined) data[key] = record.data[key];
  if (record.kind === "employee")
    data.supervisesAllMosques = record.data.supervisesAllMosques === true;
  // Histories/updates contain only operational notes, never raw before/after payloads.
  for (const key of ["history", "updates"])
    if (Array.isArray(data[key]))
      data[key] = data[key].map((entry: any) =>
        typeof entry === "string"
          ? entry
          : {
              status: entry?.status,
              note: entry?.note,
              actorId: entry?.actorId,
              actorName: entry?.actorName,
              at: entry?.at,
            }
      );
  return { ...record, data };
}
/** Shared pure scope function, tested without touching production data. Future tasks are excluded even if archived. */
export function scopeRecords(
  user: OpsActor,
  records: OpsRecord[],
  today = todayRiyadh()
): OpsRecord[] {
  requireAdmission(user);
  if (user.role === "admin") return records;
  const employeeProfile = records.find(
    r => r.kind === "employee" && r.id === user.employeeId
  );
  const profileActive =
    !!employeeProfile &&
    !employeeProfile.archivedAt &&
    employeeProfile.data.active === true;
  const scope = profileActive ? employeeScopeOf(employeeProfile!) : null;
  // Executive director: every record, unprojected (finance included), for viewing only.
  // Writes are refused for this scope by assertWritable on every mutation.
  if (scope === "executive") return records;
  // Donor performance accounts read nothing operational from the snapshot: only their own
  // profile, institution and the development requests of that institution. Their figures come from donorDashboard (computed, read-only),
  // and with no records in scope every write path refuses them.
  if (scope === "donor")
    return records
      .filter(
        r =>
          (r.kind === "employee" && r.id === user.employeeId) ||
          (r.kind === "institution" && r.id === employeeProfile!.institutionId) ||
          (r.kind === "development" &&
            !r.archivedAt &&
            !!employeeProfile!.institutionId &&
            r.institutionId === employeeProfile!.institutionId)
      )
      .map(employeeProjection);
  // Contractors: only the maintenance requests the admin assigned to them (assignContractor),
  // and the mosques those requests are in. Writes go through contractorUpdate only.
  if (scope === "contractor") {
    const assigned = new Set(
      records
        .filter(
          r =>
            r.kind === "maintenance" &&
            !r.archivedAt &&
            r.data.contractorId === user.employeeId
        )
        .map(r => r.id)
    );
    const mosqueIds = new Set(
      records
        .filter(r => assigned.has(r.id) && r.mosqueId)
        .map(r => r.mosqueId!)
    );
    return records
      .filter(
        r =>
          assigned.has(r.id) ||
          (r.kind === "mosque" && mosqueIds.has(r.id)) ||
          (r.kind === "employee" && r.id === user.employeeId)
      )
      .map(contractorProjection);
  }
  const liveMosques = records.filter(r => r.kind === "mosque" && !r.archivedAt);
  const liveMosqueIds = new Set(liveMosques.map(r => r.id));
  // Field monitor ("all"): every mosque. Supervisor ("institution"): the mosques of their
  // institution only. Both have supervisor reach over those mosques' maintenance.
  // Resolve on every read: newly added mosques need no persisted assignment.
  const supervisedMosqueIds = new Set(
    scope === "all" && employeeProfile!.data.supervisesAllMosques === true
      ? liveMosques.map(r => r.id)
      : scope === "institution" && employeeProfile!.institutionId
        ? liveMosques
            .filter(r => r.institutionId === employeeProfile!.institutionId)
            .map(r => r.id)
        : []
  );
  // Mosque worker ("mosque"): their single assigned mosque, so they can raise maintenance
  // requests for it without first having a task or visit there. Same reach as
  // task-derived mosques (own + unassigned requests), not supervisor reach.
  const assignedMosqueIds =
    scope === "mosque"
      ? listOfStrings(employeeProfile!.data.mosqueIds)
          .filter(id => liveMosqueIds.has(id))
          .slice(0, 1)
      : [];
  const own = (r: OpsRecord) => r.assigneeId === user.employeeId;
  const pastOrToday = (r: OpsRecord) =>
    !!recordDate(r) && recordDate(r)! <= today;
  const tasks = records.filter(
    r => r.kind === "task" && own(r) && pastOrToday(r)
  );
  const taskIds = new Set(tasks.map(r => r.id));
  const visits = records.filter(
    r =>
      r.kind === "visit" &&
      own(r) &&
      pastOrToday(r) &&
      (!r.data.taskId || taskIds.has(r.data.taskId))
  );
  const mosqueIds = new Set([
    ...[...tasks, ...visits].flatMap(mosqueLinks),
    ...supervisedMosqueIds,
    ...assignedMosqueIds,
  ]);
  const maintenanceIds = new Set(
    [...tasks, ...visits].flatMap(maintenanceLinks)
  );
  const maintenance = records.filter(
    r =>
      r.kind === "maintenance" &&
      (own(r) ||
        r.createdBy === user.id ||
        maintenanceIds.has(r.id) ||
        (r.mosqueId !== null && supervisedMosqueIds.has(r.mosqueId)) ||
        (r.assigneeId === null &&
          r.mosqueId !== null &&
          mosqueIds.has(r.mosqueId))) &&
      (!r.data.taskId || taskIds.has(r.data.taskId))
  );
  maintenance.forEach(r => {
    if (r.mosqueId) mosqueIds.add(r.mosqueId);
  });
  // Supervisors and the field monitor follow (read-only) the tasks of employees in the
  // mosques they supervise, with those employees' names. Updating stays assignee-only
  // (currentEmployeeTask), so this widens what they see, not what they can change.
  const followedTasks = supervisedMosqueIds.size
    ? records.filter(
        r =>
          r.kind === "task" &&
          !own(r) &&
          !r.archivedAt &&
          pastOrToday(r) &&
          mosqueLinks(r).some(id => supervisedMosqueIds.has(id))
      )
    : [];
  const followedEmployeeIds = new Set(
    followedTasks.map(r => r.assigneeId).filter(Boolean)
  );
  const mosques = records.filter(
    r => r.kind === "mosque" && mosqueIds.has(r.id)
  );
  const institutions = new Set(
    [...tasks, ...visits, ...maintenance, ...mosques]
      .map(r => r.institutionId)
      .filter(Boolean)
  );
  // Finance permission: the invoices and wallet records (all institutions). Their figures
  // and names come from financeOverview; here they are only resolvable for attachments.
  const finance = hasFinancePermission(employeeProfile)
    ? records.filter(r => isFinanceKind(r.kind))
    : [];
  const allowed = new Set(
    [
      ...tasks,
      ...followedTasks,
      ...visits,
      ...maintenance,
      ...mosques,
      ...finance,
      ...records.filter(
        r =>
          (r.kind === "institution" && institutions.has(r.id)) ||
          (r.kind === "employee" &&
            (r.id === user.employeeId || followedEmployeeIds.has(r.id)))
      ),
    ].map(r => r.id)
  );
  return records.filter(r => allowed.has(r.id)).map(employeeProjection);
}
async function accessibleRows(
  user: OpsActor,
  db: Executor
): Promise<OpsRecord[]> {
  requireAdmission(user);
  // Exclude all administrative entity types at SQL level for employees.
  const query = db.select().from(opsRecords);
  const rows =
    user.role === "admin" || isExecutiveProfile(await activeProfileOf(db, user))
      ? await query
      : await query.where(
          inArray(opsRecords.kind, [
            "task",
            "visit",
            "maintenance",
            "mosque",
            "institution",
            "employee",
            // Kept only for the institution's own account by scopeRecords.
            "development",
            // Kept only for finance-permission profiles by scopeRecords.
            ...FINANCE_KINDS,
          ])
        );
  return scopeRecords(user, rows.map(serializeRecord));
}
export async function visibleRecords(user: OpsActor): Promise<OpsRecord[]> {
  const db = await opsDb();
  const actual = await authenticatedActor(user, db);
  requireAdmission(actual);
  return accessibleRows(actual, db);
}
export async function findAccessibleRecord(
  user: OpsActor,
  id: string
): Promise<OpsRecord> {
  const records = await visibleRecords(user);
  const record = records.find(r => r.id === id);
  if (!record) fail("السجل غير موجود أو خارج صلاحيتك", "NOT_FOUND");
  return record;
}
export async function lockedRow(db: Executor, id: string): Promise<Row> {
  const [row] = await db
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.id, id))
    .limit(1)
    .for("update");
  if (!row) fail("السجل غير موجود", "NOT_FOUND");
  return row;
}
export async function entity(
  db: Executor,
  id: string,
  kind: EntityKind,
  lock = false
): Promise<Row> {
  const q = db.select().from(opsRecords).where(eq(opsRecords.id, id)).limit(1);
  const [row] = lock ? await q.for("update") : await q;
  if (!row || row.kind !== kind || row.archivedAt)
    fail(`الرابط لا يشير إلى ${kind} نشط`);
  return row;
}
async function validateLinks(
  db: Executor,
  record: OpsRecord,
  before?: OpsRecord | null
) {
  if (record.institutionId)
    await entity(db, record.institutionId, "institution");
  if (record.mosqueId) {
    const mosque = await entity(
      db,
      record.mosqueId,
      "mosque",
      record.kind === "asset"
    );
    if (record.institutionId && mosque.institutionId !== record.institutionId)
      fail("المسجد لا يتبع المؤسسة المحددة");
    if (!record.institutionId) record.institutionId = mosque.institutionId;
  }
  if (record.assigneeId) await entity(db, record.assigneeId, "employee");
  for (const id of listOfStrings(record.data.mosqueIds))
    await entity(db, id, "mosque");
  for (const id of maintenanceLinks(record))
    await entity(db, id, "maintenance");
  if (record.data.taskId) await entity(db, record.data.taskId, "task");
  if (record.data.scheduleId)
    await entity(db, record.data.scheduleId, "schedule");
  if (record.kind === "maintenance") {
    const assetIds = [
      ...(record.data.assetId == null
        ? []
        : validateIdList([record.data.assetId], "الأصل المرتبط")),
      ...(record.data.assetIds == null
        ? []
        : validateIdList(record.data.assetIds, "الأصول المرتبطة")),
    ];
    const previousAssets = new Set([
      ...(before?.data.assetId ? [before.data.assetId] : []),
      ...listOfStrings(before?.data.assetIds),
    ]);
    for (const id of new Set(assetIds)) {
      const preserved =
        before?.kind === "maintenance" &&
        before.mosqueId === record.mosqueId &&
        previousAssets.has(id);
      const [existing] = preserved
        ? await db
            .select()
            .from(opsRecords)
            .where(eq(opsRecords.id, id))
            .limit(1)
            .for("update")
        : [];
      const asset = preserved ? existing : await entity(db, id, "asset", true);
      if (!asset || asset.kind !== "asset")
        fail("رابط الأصل التاريخي غير صالح");
      if (!record.mosqueId || asset.mosqueId !== record.mosqueId)
        fail("الأصل المرتبط لا يتبع مسجد طلب الصيانة");
    }
  }
  if (["balance", "movement"].includes(record.kind) && record.data.productId)
    await entity(db, record.data.productId, "product");
  if (record.kind === "mosque" && !record.institutionId)
    fail("يجب ربط المسجد بمؤسسة");
  if (["task", "schedule", "visit"].includes(record.kind) && !record.assigneeId)
    fail("يجب إسناد السجل إلى موظف");
  if (record.kind === "maintenance" && !record.mosqueId)
    fail("طلب الصيانة يحتاج مسجداً مرتبطاً");
  if (record.kind === "asset" && (!record.mosqueId || !record.institutionId))
    fail("يجب ربط الأصل بمسجد تابع للمؤسسة المحددة");
}
function auditValue(value: any) {
  return value === undefined ? null : JSON.parse(JSON.stringify(value));
}
export async function auditIn(
  db: Executor,
  user: OpsActor,
  recordId: string,
  action: string,
  note: string | null,
  before: any,
  after: any
) {
  await db.insert(opsAudit).values({
    recordId,
    actorId: user.id,
    actorName: user.name ?? `مستخدم ${user.id}`,
    action,
    note,
    before: auditValue(before),
    after: auditValue(after),
  });
}
async function lockInventoryGate(tx: Tx) {
  await tx
    .insert(opsSettings)
    .values({ key: "inventoryGate", value: {} })
    .onDuplicateKeyUpdate({ set: { key: "inventoryGate" } });
  await tx
    .select()
    .from(opsSettings)
    .where(eq(opsSettings.key, "inventoryGate"))
    .for("update");
}
export async function writeAudit(
  user: OpsActor,
  recordId: string,
  action: string,
  note: string | null,
  before: any,
  after: any
) {
  const db = await opsDb();
  await db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    requireAdmission(actual);
    await assertAccessible(actual, recordId, tx);
    await auditIn(tx, actual, recordId, action, note, before, after);
  });
}
async function assertAccessible(user: OpsActor, id: string, db: Executor) {
  const found = (await accessibleRows(user, db)).find(r => r.id === id);
  if (!found) fail("السجل غير موجود أو خارج صلاحيتك", "NOT_FOUND");
  return found;
}
function toValues(r: OpsRecord): typeof opsRecords.$inferInsert {
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    status: r.status,
    priority: r.priority,
    institutionId: r.institutionId,
    mosqueId: r.mosqueId,
    assigneeId: r.assigneeId,
    date: r.date,
    dueDate: r.dueDate,
    completedAt: r.completedAt ? new Date(r.completedAt) : null,
    data: r.data,
    createdBy: r.createdBy || null,
    createdAt: new Date(r.createdAt),
    updatedAt: new Date(r.updatedAt),
    archivedAt: r.archivedAt ? new Date(r.archivedAt) : null,
  };
}
export function newRecord(user: OpsActor, input: SaveRecord): OpsRecord {
  const now = new Date().toISOString();
  return {
    id: input.id ?? randomUUID(),
    kind: input.kind,
    name: input.name.trim(),
    status:
      input.status ??
      (input.kind === "task"
        ? "مطلوب"
        : input.kind === "visit"
          ? "مجدولة"
          : "جديد"),
    priority: input.priority ?? "عادي",
    institutionId: input.institutionId ?? null,
    mosqueId: input.mosqueId ?? null,
    assigneeId: input.assigneeId ?? null,
    date: input.date ?? (input.kind === "maintenance" ? todayRiyadh() : null),
    dueDate: input.dueDate ?? null,
    completedAt: null,
    data: input.data ?? {},
    createdBy: user.id,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
  };
}
/** Match the asset form's normalization; archived records retain this reserved key. */
export function assetUniqueKey(code: unknown): string {
  if (typeof code !== "string") fail("الرقم التعريفي الفريد للأصل مطلوب");
  const normalized = code.trim().toLocaleLowerCase("ar");
  if (
    !normalized ||
    normalized.length > 185 ||
    /[\u0000-\u001f\u007f]/.test(normalized)
  )
    fail("الرقم التعريفي للأصل مطلوب وبحد أقصى 185 حرفاً دون محارف تحكم");
  return `asset:${normalized}`;
}
function isDuplicateEntry(error: unknown): boolean {
  let current: any = error;
  for (let depth = 0; current && depth < 5; depth++, current = current.cause)
    if (current.code === "ER_DUP_ENTRY" || current.errno === 1062) return true;
  return false;
}
export async function persist(
  db: Executor,
  r: OpsRecord,
  exists: boolean,
  uniqueKey?: string
) {
  r.updatedAt = new Date().toISOString();
  const key = r.kind === "asset" ? assetUniqueKey(r.data.assetCode) : uniqueKey;
  try {
    if (exists) {
      const { id, kind, createdBy, createdAt, ...set } = toValues(r);
      await db
        .update(opsRecords)
        .set({ ...set, ...(key === undefined ? {} : { uniqueKey: key }) })
        .where(eq(opsRecords.id, r.id));
    } else
      await db.insert(opsRecords).values({ ...toValues(r), uniqueKey: key });
  } catch (error) {
    if (r.kind === "asset" && isDuplicateEntry(error))
      fail(
        "الرقم التعريفي مستخدم في أصل آخر، بما في ذلك الأرشيف؛ اختر رقماً فريداً",
        "CONFLICT"
      );
    throw error;
  }
}
const mutableEmployeeData = new Set([
  "description",
  "notes",
  "images",
  "completionImages",
  "updates",
  "area",
  "type",
  "location",
]);
const newMaintenanceEmployeeData = new Set([
  ...mutableEmployeeData,
  "subType",
  "requester",
  "supervisor",
  "emergency",
  "emergencyReason",
]);
function rejectUnallowedKeys(data: Record<string, any>, allowed: Set<string>) {
  for (const key of Object.keys(data))
    if (!allowed.has(key)) fail(`لا تملك تعديل الحقل ${key}`, "FORBIDDEN");
}
const mutableTaskEmployeeData = new Set([
  "notes",
  "images",
  "completionImages",
  "updates",
  "visitedMosqueIds",
  "newRequestIds",
  "requestedUpdates",
]);
const mutableVisitEmployeeData = new Set([
  "report",
  "notes",
  "observations",
  "requestedUpdates",
  "newRequestIds",
  "updateDate",
  "images",
  "updates",
]);
function employeeMutableData(kind: EntityKind): Set<string> {
  return kind === "task"
    ? mutableTaskEmployeeData
    : kind === "visit"
      ? mutableVisitEmployeeData
      : mutableEmployeeData;
}
function validateIdList(value: unknown, field: string): string[] {
  if (
    !Array.isArray(value) ||
    value.length > 200 ||
    value.some(
      id =>
        typeof id !== "string" ||
        !id.length ||
        id.length > 64 ||
        id.trim() !== id ||
        /[\u0000-\u001f\u007f]/.test(id)
    ) ||
    new Set(value).size !== value.length
  )
    fail(`حقل ${field} يجب أن يكون قائمة معرّفات فريدة صحيحة وبحد أقصى 200`);
  return value;
}
/** Scope comes only from the stored assignment and pre-patch accessible maintenance, never submitted links. */
export function validateEmployeeOperationalPatch(
  before: OpsRecord,
  patch: Record<string, any>,
  accessible: OpsRecord[]
): void {
  rejectUnallowedKeys(patch, employeeMutableData(before.kind));
  for (const field of ["requestedUpdates", "observations"])
    if (
      patch[field] !== undefined &&
      (typeof patch[field] !== "string" || patch[field].length > 20000)
    )
      fail(`حقل ${field} يجب أن يكون نصاً وبحد أقصى 20000 حرف`);
  if (patch.updateDate !== undefined)
    validateDate(patch.updateDate, "تاريخ تحديث الزيارة", true);
  const assigned = new Set(mosqueLinks(before));
  const data = { ...before.data, ...patch };
  let visited: string[] | undefined;
  if (
    patch.visitedMosqueIds !== undefined ||
    patch.newRequestIds !== undefined
  ) {
    if (data.visitedMosqueIds !== undefined) {
      visited = validateIdList(
        data.visitedMosqueIds,
        "المساجد التي تمت زيارتها"
      );
      if (visited.some(id => !assigned.has(id)))
        fail("المسجد الذي تمت زيارته خارج نطاق المهمة", "FORBIDDEN");
    }
    if (data.newRequestIds !== undefined) {
      const ids = validateIdList(data.newRequestIds, "طلبات الصيانة المرتبطة");
      const visitTask =
        before.kind === "task" &&
        (before.data.type ?? before.data.taskType) === "زيارة مسجد";
      const mosques =
        visitTask && visited !== undefined
          ? new Set(visited)
          : new Set(assigned);
      if (before.kind === "task" && !visitTask)
        for (const id of maintenanceLinks(before)) {
          const request = accessible.find(
            r => r.id === id && r.kind === "maintenance" && !r.archivedAt
          );
          if (request?.mosqueId) mosques.add(request.mosqueId);
        }
      for (const id of ids) {
        const request = accessible.find(
          r => r.id === id && r.kind === "maintenance" && !r.archivedAt
        );
        if (!request?.mosqueId || !mosques.has(request.mosqueId))
          fail(
            "طلب الصيانة غير متاح أو خارج نطاق المساجد المسندة التي تمت زيارتها",
            "FORBIDDEN"
          );
      }
    }
  }
}
function currentEmployeeTask(user: OpsActor, r: OpsRecord) {
  if (
    r.kind !== "task" ||
    r.assigneeId !== user.employeeId ||
    recordDate(r) !== todayRiyadh() ||
    r.archivedAt
  )
    fail("يمكن تحديث مهمتك المسندة لليوم فقط", "FORBIDDEN");
}
/**
 * Adds a stage to a request's history. Requests imported from أجر hold their original log there as
 * one text object: it moves to data.sourceHistory, which the response-time figures also read.
 */
export function withHistory(data: Record<string, any>, entry: unknown): Record<string, any> {
  const imported = data.history && !Array.isArray(data.history) ? data.history : null;
  return {
    ...data,
    ...(imported && !data.sourceHistory ? { sourceHistory: imported } : {}),
    history: [...(Array.isArray(data.history) ? data.history : []), entry],
  };
}
function historyEntry(user: OpsActor, status: string, note: string) {
  return {
    status,
    note,
    actorId: user.id,
    actorName: user.name,
    at: new Date().toISOString(),
  };
}
export function validateMaintenanceTransition(
  before: string,
  after: string,
  admin: boolean,
  emergency: boolean,
  reason: string | undefined,
  proofCount: number,
  granted = false
) {
  // The admin may move a request to any stage with a documented note. Owner decision
  // 2026-12-27: accounts granted data.maintenanceStatus may too, except cancelling.
  if (!MAINTENANCE_STATUSES.includes(before)) fail("مرحلة صيانة غير صحيحة");
  if (before === after) return;
  if (!MAINTENANCE_STAGES.includes(after)) fail("مرحلة صيانة غير صحيحة");
  if (!admin && !granted)
    fail("تغيير حالة الطلب لمسؤول التشغيل فقط أو لمن منحه الصلاحية", "FORBIDDEN");
  if (!admin && !maintenanceStatusOptions(before, false).includes(after))
    fail("إلغاء الطلب وإعادة فتح الملغي لمسؤول التشغيل فقط", "FORBIDDEN");
  if (emergency && !reason?.trim())
    fail("المسار الطارئ يتطلب سبب اعتماد محفوظ");
  if (after === "مكتمل" && proofCount < 1)
    fail("يجب إرفاق صور إنجاز قبل إكمال الصيانة");
}
async function applyMaintenanceStage(
  db: Executor,
  user: OpsActor,
  before: OpsRecord,
  after: OpsRecord,
  note: string
) {
  const images = await db
    .select()
    .from(opsFiles)
    .where(eq(opsFiles.recordId, before.id));
  const verified = images.filter(
    f =>
      f.mimeType.startsWith("image/") &&
      listOfStrings(after.data.completionImages).includes(f.id)
  );
  const proofCount = verified.length;
  validateMaintenanceTransition(
    before.status,
    after.status,
    user.role === "admin",
    after.data.emergencyApproved === true,
    after.data.emergencyReason,
    proofCount,
    user.role !== "admin" &&
      before.status !== after.status &&
      hasMaintenanceStatusPermission(await activeProfileOf(db, user))
  );
  if (before.status !== after.status) {
    if (!note.trim()) fail("ملاحظة المرحلة مطلوبة");
    after.data = withHistory(
      { ...after.data, history: before.data.history },
      historyEntry(user, after.status, note)
    );
    if (after.data.emergencyApproved === true)
      after.data.parallelFlags = {
        inspection: false,
        pricing: false,
        supply: false,
        ...(after.data.parallelFlags ?? {}),
      };
    if (after.status === "مكتمل") {
      after.completedAt = new Date().toISOString();
      after.data.completedBy = user.id;
    } else after.completedAt = null; // reopened, late or cancelled: not finished work
  }
}
/**
 * Responsibility rules (owner decision 2026-12-07):
 *  - "mosque":      an employee is responsible for exactly ONE mosque.
 *  - "institution": a supervisor covers the mosques of ONE institution only.
 *  - "all":         the field monitor covers every mosque.
 * The scope is normalised so the stored fields can never disagree with it.
 */
export function validateDailyTasks(value: unknown): void {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > 20)
    fail("المهام اليومية يجب أن تكون قائمة وبحد أقصى 20 مهمة");
  const ids = new Set<string>();
  for (const t of value as any[]) {
    if (!t || typeof t !== "object") fail("مهمة يومية غير صالحة");
    if (typeof t.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(t.id) || ids.has(t.id))
      fail("معرّف المهمة اليومية غير صالح أو مكرر");
    ids.add(t.id);
    if (typeof t.name !== "string" || !t.name.trim() || t.name.length > 200)
      fail("اسم المهمة اليومية مطلوب وبحد أقصى 200 حرف");
    if (!DAILY_TASK_TYPES.includes(t.type))
      fail("نوع المهمة اليومية غير صحيح؛ الزيارات تأتي من جدول الزيارات فقط");
    if (t.description !== undefined && (typeof t.description !== "string" || t.description.length > 2000))
      fail("وصف المهمة اليومية بحد أقصى 2000 حرف");
    if (
      !Array.isArray(t.weekdays) ||
      !t.weekdays.length ||
      t.weekdays.some((d: unknown) => !Number.isInteger(d) || (d as number) < 0 || (d as number) > 6) ||
      new Set(t.weekdays).size !== t.weekdays.length
    )
      fail("حدد أيام المهمة اليومية (الأحد 0 إلى السبت 6)");
  }
}
/**
 * Creates today's tasks from every active employee's daily templates (owner decision
 * 2026-12-07). Idempotent per employee/template/day through the unique key, so it is safe
 * to run on every start and on a timer. Recorded and audited as the first active admin.
 */
export async function ensureDailyTasks(day = todayRiyadh()): Promise<number> {
  validateDate(day, "اليوم", true);
  const db = await opsDb();
  const [adminRow] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, "admin"))
    .orderBy(asc(users.id))
    .limit(1);
  if (!adminRow) return 0;
  const actor = await authenticatedActor({ id: adminRow.id } as OpsActor, db);
  if (actor.role !== "admin" || actor.active !== true) return 0;
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const profiles = (
    await db.select().from(opsRecords).where(eq(opsRecords.kind, "employee"))
  )
    .map(serializeRecord)
    .filter(
      p =>
        !p.archivedAt &&
        p.data.active === true &&
        Array.isArray(p.data.dailyTasks) &&
        p.data.dailyTasks.length
    );
  let created = 0;
  for (const profile of profiles) {
    const ownMosque =
      employeeScopeOf(profile) === "mosque"
        ? (listOfStrings(profile.data.mosqueIds)[0] ?? profile.mosqueId)
        : null;
    for (const t of profile.data.dailyTasks as DailyTaskTemplate[]) {
      if (!Array.isArray(t?.weekdays) || !t.weekdays.includes(weekday)) continue;
      const key = `daily-task:${profile.id}:${t.id}:${day}`;
      try {
        await db.transaction(async tx => {
          const [exists] = await tx
            .select({ id: opsRecords.id })
            .from(opsRecords)
            .where(eq(opsRecords.uniqueKey, key))
            .limit(1);
          if (exists) return;
          const task = newRecord(actor, {
            kind: "task",
            name: t.name,
            status: "مطلوب",
            institutionId: profile.institutionId,
            mosqueId: ownMosque,
            assigneeId: profile.id,
            date: day,
            dueDate: day,
            data: {
              taskType: t.type,
              type: t.type,
              ...(t.description ? { description: t.description } : {}),
              dailyTemplateId: t.id,
            },
          });
          validateRecord(task);
          await persist(tx, task, false, key);
          await auditIn(tx, actor, task.id, "daily:generate", "مهمة يومية متكررة مولدة تلقائياً", null, task);
          created++;
        });
      } catch (error) {
        if (!isDuplicateEntry(error)) throw error;
      }
    }
  }
  return created;
}
/** The first active admin, as whom scheduled work is recorded and audited. */
async function scheduleActor(db: Executor): Promise<User | null> {
  const [adminRow] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, "admin"))
    .orderBy(asc(users.id))
    .limit(1);
  if (!adminRow) return null;
  const actor = await authenticatedActor({ id: adminRow.id } as OpsActor, db);
  return actor.role === "admin" && actor.active === true ? actor : null;
}
/** How far back a missed due date is still raised (server down, plan resumed). */
const PLAN_CATCH_UP_DAYS = 31;
/**
 * Raises the maintenance requests of the active preventive plans (owner request 2026-12-28): one
 * per mosque and due date, `leadDays` ahead. The unique key makes it idempotent, and a request
 * the admin cancelled or archived is never raised again.
 */
export async function ensurePlanRequests(day = todayRiyadh()): Promise<number> {
  validateDate(day, "اليوم", true);
  const db = await opsDb();
  const plans = (await db.select().from(opsRecords).where(eq(opsRecords.kind, "plan")))
    .map(serializeRecord)
    .filter(p => !p.archivedAt && p.status === PLAN_ACTIVE && !checkPlan(p.data));
  if (!plans.length) return 0;
  const mosques = new Map(
    (await db.select().from(opsRecords).where(eq(opsRecords.kind, "mosque")))
      .filter(m => !m.archivedAt)
      .map(m => [m.id, m])
  );
  const planned = plans.flatMap(plan =>
    planDueDates(
      plan.data,
      addDays(day, -PLAN_CATCH_UP_DAYS),
      addDays(day, plan.data.leadDays)
    ).flatMap(due =>
      listOfStrings(plan.data.mosqueIds)
        .filter(id => mosques.has(id))
        .map(mosqueId => ({ plan, due, mosqueId, key: planRequestKey(plan.id, mosqueId, due) }))
    )
  );
  if (!planned.length) return 0;
  const existing = new Set(
    (
      await db
        .select({ uniqueKey: opsRecords.uniqueKey })
        .from(opsRecords)
        .where(inArray(opsRecords.uniqueKey, planned.map(p => p.key)))
    ).map(r => r.uniqueKey)
  );
  const missing = planned.filter(p => !existing.has(p.key));
  const actor = missing.length ? await scheduleActor(db) : null;
  if (!actor) return 0;
  let created = 0;
  for (const { plan, due, mosqueId, key } of missing) {
    const note = `طلب دوري من خطة «${plan.name}» (${plan.data.frequency})، موعده ${due}`;
    try {
      await db.transaction(async tx => {
        const request = newRecord(actor, {
          kind: "maintenance",
          name: `${plan.name} — ${planPeriodLabel(plan.data.frequency, due)}`,
          status: "جديد",
          priority: "عادية",
          institutionId: mosques.get(mosqueId)!.institutionId,
          mosqueId,
          date: day,
          dueDate: due,
          data: {
            type: plan.data.category,
            subType: plan.data.subType,
            description: plan.data.description,
            requester: "خطة الصيانة الدورية",
            planId: plan.id,
            planDue: due,
            history: [historyEntry(actor, "جديد", note)],
          },
        });
        validateRecord(request);
        await persist(tx, request, false, key);
        await auditIn(tx, actor, request.id, "plan:generate", note, null, request);
      });
      created++;
    } catch (error) {
      if (!isDuplicateEntry(error)) throw error;
    }
  }
  return created;
}
/**
 * Moves open requests past their due date to «متأخر» (owner request 2026-12-28). Once per due
 * date, so a request the admin moves on is not pulled back.
 */
export async function markLateRequests(day = todayRiyadh()): Promise<number> {
  validateDate(day, "اليوم", true);
  const db = await opsDb();
  const overdue = (r: OpsRecord) =>
    r.kind === "maintenance" &&
    !r.archivedAt &&
    !!r.dueDate &&
    r.dueDate < day &&
    r.status !== MAINTENANCE_LATE &&
    !MAINTENANCE_CLOSED_STATUSES.includes(r.status) &&
    r.data.lateMarkedFor !== r.dueDate;
  const rows = (await db.select().from(opsRecords).where(eq(opsRecords.kind, "maintenance")))
    .map(serializeRecord)
    .filter(overdue);
  const actor = rows.length ? await scheduleActor(db) : null;
  if (!actor) return 0;
  let marked = 0;
  for (const { id } of rows)
    await db.transaction(async tx => {
      const before = serializeRecord(await lockedRow(tx, id));
      if (!overdue(before)) return;
      const note = `تجاوز الطلب تاريخ الاستحقاق ${before.dueDate}`;
      const after: OpsRecord = {
        ...before,
        status: MAINTENANCE_LATE,
        data: withHistory(
          { ...before.data, lateMarkedFor: before.dueDate },
          historyEntry(actor, MAINTENANCE_LATE, note)
        ),
      };
      await persist(tx, after, true);
      await auditIn(tx, actor, id, "maintenance:late", note, before, after);
      marked++;
    });
  return marked;
}
/** "donor": read-only performance account of a donor institution (owner request 2026-12-07). */
export const EMPLOYEE_SCOPES = [
  "mosque",
  "institution",
  "all",
  "donor",
  "contractor",
  // Executive director: read-only view of everything (owner request 2026-12-09).
  "executive",
] as const;
export function employeeScopeOf(profile: OpsRecord): string {
  const s = profile.data.scope;
  if (typeof s === "string" && (EMPLOYEE_SCOPES as readonly string[]).includes(s))
    return s;
  return profile.data.supervisesAllMosques === true ? "all" : "mosque";
}
function validateEmployeeScope(r: OpsRecord) {
  const scope = r.data.scope;
  if (scope === undefined) {
    // Legacy profiles without an explicit scope: never allow several mosques.
    if (
      r.data.supervisesAllMosques !== true &&
      listOfStrings(r.data.mosqueIds).length > 1
    )
      fail("الموظف مسؤول عن مسجد واحد فقط");
    return;
  }
  if (!(EMPLOYEE_SCOPES as readonly string[]).includes(scope))
    fail("نطاق مسؤولية الموظف غير صحيح");
  if (scope === "executive") {
    // Sees everything by scope, owns nothing: no mosque, institution or assigned work.
    r.data.supervisesAllMosques = false;
    r.data.mosqueIds = [];
    r.data.dailyTasks = [];
    r.mosqueId = null;
    r.institutionId = null;
  } else if (scope === "contractor") {
    // Reach comes only from requests assigned to them, never from mosques or institutions.
    r.data.supervisesAllMosques = false;
    r.data.mosqueIds = [];
    r.data.dailyTasks = [];
    r.mosqueId = null;
    r.institutionId = null;
  } else if (scope === "all") {
    r.data.supervisesAllMosques = true;
    r.data.mosqueIds = [];
    r.mosqueId = null;
    r.institutionId = null;
  } else if (scope === "institution" || scope === "donor") {
    if (!r.institutionId)
      fail(
        scope === "donor"
          ? "اختر المؤسسة المانحة لحساب متابعة الأداء"
          : "اختر المؤسسة التي يشرف عليها المشرف"
      );
    r.data.supervisesAllMosques = false;
    r.data.mosqueIds = [];
    r.mosqueId = null;
    if (scope === "donor") r.data.dailyTasks = []; // read-only account: never assigned work
  } else {
    const ids = [...new Set(listOfStrings(r.data.mosqueIds))];
    if (ids.length !== 1) fail("الموظف مسؤول عن مسجد واحد فقط؛ اختر مسجده");
    r.data.supervisesAllMosques = false;
    r.data.mosqueIds = ids;
    r.mosqueId = ids[0];
    r.institutionId = null; // resolved from the mosque itself
  }
}
function validateRecord(r: OpsRecord) {
  if (!r.name || r.name.length > 500) fail("اسم السجل مطلوب وبحد أقصى 500 حرف");
  if (r.kind === "employee") {
    if (r.data.supervisesAllMosques === undefined)
      r.data.supervisesAllMosques = false;
    if (typeof r.data.supervisesAllMosques !== "boolean")
      fail("حقل متابعة جميع المساجد يجب أن يكون قيمة منطقية");
    validateEmployeeScope(r);
    validateDailyTasks(r.data.dailyTasks);
    if (r.data.visitReports === undefined) r.data.visitReports = false;
    if (typeof r.data.visitReports !== "boolean")
      fail("صلاحية محضر الزيارة يجب أن تكون قيمة منطقية");
    if (r.data.maintenanceStatus === undefined) r.data.maintenanceStatus = false;
    if (typeof r.data.maintenanceStatus !== "boolean")
      fail("صلاحية تحديث حالة الصيانة يجب أن تكون قيمة منطقية");
    if (r.data.maintenanceDelete === undefined) r.data.maintenanceDelete = false;
    if (typeof r.data.maintenanceDelete !== "boolean")
      fail("صلاحية حذف طلبات الصيانة يجب أن تكون قيمة منطقية");
    if (r.data.finance === undefined) r.data.finance = false;
    if (typeof r.data.finance !== "boolean")
      fail("صلاحية المالية يجب أن تكون قيمة منطقية");
    // Read-only and contractor accounts never fill reports or touch finance.
    if (["donor", "contractor", "executive"].includes(r.data.scope)) {
      r.data.visitReports = false;
      r.data.maintenanceStatus = false;
      r.data.maintenanceDelete = false;
      r.data.finance = false;
    }
  }
  validateDate(r.date, "التاريخ");
  validateDate(r.dueDate, "تاريخ التنفيذ", r.kind === "task");
  if (r.kind === "visit") validateDate(r.date, "تاريخ الزيارة", true);
  if (r.kind === "maintenance" && !MAINTENANCE_STATUSES.includes(r.status))
    fail("مرحلة الصيانة غير صحيحة");
  if (r.kind === "development" && !DEVELOPMENT_STATUSES.includes(r.status))
    fail("حالة الطلب التطويري غير صحيحة");
  if (r.kind === "plan") {
    const problem = checkPlan(r.data);
    if (problem) fail(problem);
    if (![PLAN_ACTIVE, PLAN_PAUSED].includes(r.status)) fail("حالة الخطة غير صحيحة");
  }
  if (
    r.kind === "task" &&
    r.data.taskType &&
    !TASK_TYPES.includes(r.data.taskType)
  )
    fail("نوع المهمة غير صحيح");
  if (r.completedAt && !Number.isFinite(new Date(r.completedAt).getTime()))
    fail("وقت الإنجاز غير صحيح");
}
/**
 * Photos referenced by a request become viewable by everyone who can read it (requestPhoto),
 * so a non-admin may only add references to images they uploaded to this same request.
 */
async function assertOwnNewPhotos(
  db: Executor,
  actual: OpsActor,
  recordId: string,
  before: OpsRecord | null,
  patch: Record<string, any>
) {
  const added = ["images", "completionImages"].flatMap(key =>
    patch[key] === undefined
      ? []
      : listOfStrings(patch[key]).filter(
          id => !listOfStrings(before?.data[key]).includes(id)
        )
  );
  if (!added.length) return;
  const files = await db
    .select()
    .from(opsFiles)
    .where(inArray(opsFiles.id, [...new Set(added)]));
  for (const id of added) {
    const file = files.find(f => f.id === id);
    if (
      !file ||
      file.recordId !== recordId ||
      // Their own upload, or a photo already shown on this request (e.g. the contractor's).
      (file.createdBy !== actual.id && !(before && requestPhoto(before, id))) ||
      !file.mimeType.startsWith("image/")
    )
      fail("صورة غير صالحة لهذا الطلب", "FORBIDDEN");
  }
}
/**
 * Visit report drafts go through the normal save. Approval (status معتمد, stamps, PDF) only
 * happens in tools.submitVisitReport, so a save can never approve, back-date or re-open a report.
 */
async function normalizeVisitReportDraft(
  db: Executor,
  actual: OpsActor,
  before: OpsRecord | null,
  value: unknown
) {
  const prior = before?.data.report;
  if (JSON.stringify(value) === JSON.stringify(prior)) return prior;
  if (prior?.status === "معتمد")
    fail("المحضر معتمد ولا يمكن تعديله", "FORBIDDEN");
  if (isPendingReport(prior))
    fail(
      "المحضر مرفوع للاعتماد النهائي ولا يمكن تعديله؛ يعيده مسؤول التشغيل إن احتاج تعديلًا",
      "FORBIDDEN"
    );
  if (actual.role !== "admin") {
    if (!hasVisitReportPermission(await activeProfileOf(db, actual)))
      fail("لا تملك صلاحية تعبئة محضر الزيارة الميدانية؛ اطلبها من المدير", "FORBIDDEN");
    if (!before || before.assigneeId !== actual.employeeId)
      fail("يعبّئ المحضر المراقب المسندة إليه الزيارة", "FORBIDDEN");
  }
  const problem = checkVisitReport(value);
  if (problem) fail(problem);
  const report = value as VisitReport;
  if (report.status !== "مسودة")
    fail("رفع المحضر للاعتماد يتم من زر «رفع للاعتماد النهائي» فقط", "FORBIDDEN");
  if (actual.role !== "admin" && before)
    await assertOwnNewPhotos(db, actual, before.id, null, {
      // General photos and the photos attached to each item's note.
      images: reportImageIds(report).filter(
        id => !reportImageIds(prior).includes(id)
      ),
    });
  const {
    submittedAt: _a,
    submittedBy: _b,
    submittedById: _c,
    pdfFileId: _d,
    approvedAt: _e,
    approvedBy: _f,
    approvedById: _g,
    returnedAt: _h,
    returnedBy: _i,
    returnNote: _j,
    maintenanceRequestIds: _k,
    ...rest
  } = report;
  // The admin's return note stays with the draft until it is submitted again.
  const returned = prior?.returnNote
    ? { returnedAt: prior.returnedAt, returnedBy: prior.returnedBy, returnNote: prior.returnNote }
    : {};
  return {
    ...rest,
    ...returned,
    status: "مسودة",
    savedAt: new Date().toISOString(),
    savedBy: actual.name || `مستخدم ${actual.id}`,
  };
}
/** Full admin CRUD; restricted operational patches for employees, enforced here and not just in the UI. */
export async function saveOpsRecord(
  user: OpsActor,
  input: SaveRecord
): Promise<OpsRecord> {
  const db = await opsDb();
  return db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    requireAdmission(actual);
    if (input.kind === "movement")
      fail("الحركات غير قابلة للتعديل وتُنشأ بمعاملة المخزون فقط", "FORBIDDEN");
    if (isFinanceKind(input.kind))
      fail("السجلات المالية تُدار من صفحة «المالية والمحافظ» فقط", "FORBIDDEN");
    // Institution contracts: the admin only, and always well-formed.
    if (input.kind === "institution" && input.data && "contract" in input.data) {
      if (actual.role !== "admin") fail("عقود المؤسسات يديرها مسؤول التشغيل فقط", "FORBIDDEN");
      if (input.data.contract !== null) {
        const problem = checkContract(input.data.contract);
        if (problem) fail(problem);
      }
    }
    if (
      actual.role === "admin" &&
      ["balance", "product", "supply"].includes(input.kind)
    )
      await lockInventoryGate(tx);
    const oldRow = input.id
      ? (
          await tx
            .select()
            .from(opsRecords)
            .where(eq(opsRecords.id, input.id))
            .limit(1)
            .for("update")
        )[0]
      : undefined;
    const before = oldRow ? serializeRecord(oldRow) : null;
    if (before && before.kind !== input.kind) fail("لا يمكن تغيير نوع السجل");
    if (before?.archivedAt) fail("السجل مؤرشف ولا يجوز تعديله", "CONFLICT");
    const dataPatch = { ...(input.data ?? {}) };
    // Read-only keys may be round-tripped unchanged by existing forms, but are never writable.
    const protectedData = [
      "history",
      "unitHistory",
      "completedBy",
      "completionNote",
      "stockApplied",
      "stockAppliedAt",
      "approvedBy",
      "approvedAt",
      "noUpdates",
      "emergencyApprovedBy",
      "emergencyApprovedAt",
      "contractorWork",
      "contractorRejection",
      "contractorImages",
      "contractorActivity",
      "contractorSeenAt",
    ];
    for (const key of protectedData)
      if (key in dataPatch) {
        if (
          before &&
          JSON.stringify(dataPatch[key]) === JSON.stringify(before.data[key])
        )
          delete dataPatch[key];
        else fail(`الحقل ${key} يضبطه الخادم`);
      }
    if (actual.role !== "admin" && before)
      for (const key of Object.keys(dataPatch)) {
        const allowed = employeeMutableData(before.kind);
        if (
          !allowed.has(key) &&
          JSON.stringify(dataPatch[key]) === JSON.stringify(before.data[key])
        )
          delete dataPatch[key];
      }
    if (dataPatch.updates !== undefined) {
      if (!Array.isArray(dataPatch.updates))
        fail("التحديثات يجب أن تكون قائمة");
      // Entries already stored keep their original author and time; only new entries are
      // stamped with the current actor (previously every save re-stamped the whole list).
      const prior: any[] = Array.isArray(before?.data.updates)
        ? before!.data.updates
        : [];
      dataPatch.updates = dataPatch.updates.map((entry: any) => {
        const kept =
          entry &&
          typeof entry === "object" &&
          prior.find(
            p =>
              p &&
              typeof p === "object" &&
              p.at === entry.at &&
              p.actorId === entry.actorId &&
              p.note === entry.note
          );
        return (
          kept ||
          historyEntry(
            actual,
            before?.status ?? "جديد",
            typeof entry === "string" ? entry : String(entry?.note ?? "")
          )
        );
      });
    }
    if ((before?.kind ?? input.kind) === "visit" && "report" in dataPatch)
      dataPatch.report = await normalizeVisitReportDraft(
        tx,
        actual,
        before,
        dataPatch.report
      );
    let after = before
      ? {
          ...before,
          ...input,
          id: before.id,
          kind: before.kind,
          data: { ...before.data, ...dataPatch },
          createdBy: before.createdBy,
          createdAt: before.createdAt,
          updatedAt: new Date().toISOString(),
          archivedAt: before.archivedAt,
        }
      : newRecord(actual, input);
    if (!before) after.data = dataPatch;
    if (input.completedAt !== undefined)
      fail("وقت الإنجاز يضبطه الخادم؛ استخدم إكمال المهمة", "FORBIDDEN");
    if (
      "contractorId" in dataPatch &&
      (dataPatch.contractorId ?? null) !== (before?.data.contractorId ?? null)
    )
      fail("إسناد المقاول يتم من إجراء «إسناد لمقاول» فقط", "FORBIDDEN");
    if (actual.role !== "admin") {
      if (!["task", "visit", "maintenance"].includes(input.kind))
        fail("لا تملك تعديل هذا النوع", "FORBIDDEN");
      const scope = await activeScopeOf(tx, actual);
      if (scope === "executive")
        fail("حساب المدير التنفيذي للاطلاع فقط ولا يسمح بالتعديل", "FORBIDDEN");
      if (scope === "donor" || scope === "contractor")
        fail(
          scope === "donor"
            ? "حساب متابعة الأداء للعرض فقط"
            : "يحدّث المقاول طلباته من صفحة المقاول فقط",
          "FORBIDDEN"
        );
      if (before) {
        const available = await accessibleRows(actual, tx);
        if (!available.some(r => r.id === before.id))
          fail("السجل غير موجود أو خارج صلاحيتك", "NOT_FOUND");
        for (const key of [
          "name",
          "priority",
          "institutionId",
          "mosqueId",
          "assigneeId",
          "date",
          "dueDate",
        ] as const)
          if (input[key] !== undefined && input[key] !== before[key])
            fail(
              "لا يمكن تعديل التعيين أو الروابط أو بيانات الإدارة",
              "FORBIDDEN"
            );
        if (before.kind === "task") {
          currentEmployeeTask(actual, before);
          validateEmployeeOperationalPatch(before, dataPatch, available);
          if (input.status === "مكتمل")
            return completeTaskIn(
              tx,
              actual,
              before,
              String(dataPatch.notes ?? ""),
              false,
              dataPatch
            );
          if (
            input.status &&
            ![before.status, "قيد التنفيذ", "مطلوب"].includes(input.status)
          )
            fail("حالة المهمة غير مسموحة");
        } else if (before.kind === "visit") {
          if (before.assigneeId !== actual.employeeId)
            fail("الزيارة ليست مسندة إليك", "FORBIDDEN");
          validateEmployeeOperationalPatch(before, dataPatch, available);
          if (input.status !== undefined && input.status !== before.status)
            fail("تنفيذ الزيارة يتم عند إكمال المهمة المرتبطة", "FORBIDDEN");
        } else rejectUnallowedKeys(dataPatch, mutableEmployeeData);
      } else {
        if (input.kind !== "maintenance")
          fail("يسمح للموظف بإنشاء طلب صيانة فقط", "FORBIDDEN");
        rejectUnallowedKeys(dataPatch, newMaintenanceEmployeeData);
        if (input.status && input.status !== "جديد")
          fail("طلب الصيانة يبدأ بحالة «جديد»");
        if (!input.mosqueId) fail("يجب اختيار المسجد");
        const available = await accessibleRows(actual, tx);
        if (
          !available.some(r => r.id === input.mosqueId && r.kind === "mosque")
        )
          fail("المسجد خارج نطاقك", "FORBIDDEN");
        after = {
          ...after,
          assigneeId: actual.employeeId,
          createdBy: actual.id,
          date: todayRiyadh(),
          completedAt: null,
        };
      }
    }
    if (actual.role !== "admin" && after.kind === "maintenance")
      await assertOwnNewPhotos(tx, actual, after.id, before, dataPatch);
    validateRecord(after);
    await validateLinks(tx, after, before);
    if (before?.kind === "task") {
      const priorMosques = new Set(mosqueLinks(before));
      const nextMosques = new Set(mosqueLinks(after));
      const changed =
        before.assigneeId !== after.assigneeId ||
        before.date !== after.date ||
        before.dueDate !== after.dueDate ||
        before.mosqueId !== after.mosqueId ||
        before.institutionId !== after.institutionId ||
        (before.data.type ?? before.data.taskType) !==
          (after.data.type ?? after.data.taskType) ||
        priorMosques.size !== nextMosques.size ||
        [...priorMosques].some(id => !nextMosques.has(id));
      if (changed) {
        const visits = await tx
          .select()
          .from(opsRecords)
          .where(eq(opsRecords.kind, "visit"))
          .for("update");
        if (
          visits.some(v => v.data.taskId === before.id) ||
          listOfStrings(before.data.visitIds).length
        )
          fail(
            "لا يمكن تغيير تعيين أو تاريخ أو نطاق أو نوع مهمة مرتبطة بزيارات؛ يلزم إجراء مستقل يحفظ اتساق المهمة والزيارات",
            "CONFLICT"
          );
      }
    }
    if (after.kind === "maintenance") {
      if (!before && after.status !== "جديد")
        fail("الطلب الجديد يبدأ بمرحلة الرفع");
      if (
        before &&
        actual.role === "admin" &&
        dataPatch.emergency === true &&
        before.status !== after.status
      )
        after.data.emergencyApproved = true;
      if (dataPatch.emergencyApproved === true) {
        requireOpsAdmin(actual);
        if (!String(after.data.emergencyReason ?? "").trim())
          fail("سبب المسار الطارئ مطلوب");
        after.data.emergencyApprovedBy = actual.id;
        after.data.emergencyApprovedAt = new Date().toISOString();
      }
      if (
        after.data.emergencyApproved === true &&
        before?.data.emergencyApproved !== true
      ) {
        requireOpsAdmin(actual);
        if (!String(after.data.emergencyReason ?? "").trim())
          fail("سبب المسار الطارئ مطلوب");
        after.data.emergencyApprovedBy = actual.id;
        after.data.emergencyApprovedAt = new Date().toISOString();
        after.data.parallelFlags = {
          inspection: !!after.data.parallelWork,
          pricing: !!after.data.parallelWork,
          supply: !!after.data.parallelWork,
        };
      }
      if (before)
        await applyMaintenanceStage(
          tx,
          actual,
          before,
          after,
          String(dataPatch.notes ?? "")
        );
      else
        after.data.history = [
          historyEntry(
            actual,
            after.status,
            String(after.data.notes ?? "رفع طلب الصيانة")
          ),
        ];
    }
    if (after.kind === "development") {
      if (!before) fail("الطلبات التطويرية تُرفع من حساب المؤسسة", "FORBIDDEN");
      if (before.status !== after.status) {
        const note = String(dataPatch.notes ?? "").trim();
        if (!note) fail("اكتب ردًا يوضح للمؤسسة سبب تغيير الحالة");
        after.data.history = [
          ...(Array.isArray(before.data.history) ? before.data.history : []),
          historyEntry(actual, after.status, note),
        ];
        after.completedAt = after.status === "مكتمل" ? new Date().toISOString() : null;
      }
    }
    if (after.kind === "institution")
      for (const key of ["logoFileId", "coverFileId"]) {
        if (!dataPatch[key]) continue;
        const [image] = await tx
          .select()
          .from(opsFiles)
          .where(eq(opsFiles.id, String(dataPatch[key])))
          .limit(1);
        if (
          !image ||
          image.recordId !== after.id ||
          !["image/png", "image/jpeg"].includes(image.mimeType)
        )
          fail("شعار المؤسسة وغلاف تقريرها صورة PNG أو JPG مرفوعة على سجلها");
      }
    if (after.kind === "balance")
      return saveBalanceIn(tx, actual, before, after);
    if (after.kind === "product")
      await validateProductChange(
        tx,
        actual,
        before,
        after,
        dataPatch.unitConversionFactor
      );
    if (after.kind === "supply") {
      requireOpsAdmin(actual);
      if (before?.data.stockApplied) {
        // Approved supply lines, rates, links and status are immutable. Notes can be appended.
        const original = { ...before.data };
        const revised = { ...after.data };
        delete original.notes;
        delete revised.notes;
        if (
          JSON.stringify(original) !== JSON.stringify(revised) ||
          after.mosqueId !== before.mosqueId ||
          after.status !== before.status ||
          after.date !== before.date
        )
          fail("التوريد المعتمد ثابت؛ سجل حركة تصحيح مستقلة", "CONFLICT");
      }
    }
    if (
      after.kind === "task" &&
      after.status === "مكتمل" &&
      before?.status !== "مكتمل"
    ) {
      // Validate completion before persisting any task changes; the completion workflow owns the write/audit.
      return completeTaskIn(
        tx,
        actual,
        { ...after, status: before?.status ?? "مطلوب" },
        String(after.data.notes ?? "إكمال بواسطة المدير"),
        false,
        {},
        !!before
      );
    }
    // Owner decision 2026-12-27: a visit is done only by filing its report, for every role.
    if (
      after.kind === "visit" &&
      isDone(after) &&
      !(before && isDone(before)) &&
      !isReportFiled(after.data.report)
    )
      fail("تصبح الزيارة منفذة عند رفع محضرها فقط؛ عبّئ المحضر ثم ارفعه للاعتماد");
    await persist(tx, after, !!before);
    if (
      !before &&
      after.kind === "task" &&
      (after.data.type ?? after.data.taskType) === VISIT_TASK_TYPE
    ) {
      const mosques: OpsRecord[] = [];
      for (const id of new Set(mosqueLinks(after)))
        mosques.push(serializeRecord(await entity(tx, id, "mosque")));
      if (mosques.length) await createTaskVisits(tx, actual, after, mosques);
    }
    if (
      after.kind === "supply" &&
      after.status === "معتمد" &&
      !after.data.stockApplied
    )
      after = await approveSupplyIn(tx, actual, after);
    await auditIn(
      tx,
      actual,
      after.id,
      before ? "update" : "create",
      String(dataPatch.notes ?? "") || null,
      before,
      after
    );
    return actual.role === "admin" ? after : employeeProjection(after);
  });
}

export function stockQuantity(
  quantity: number,
  unit: string | undefined,
  product: { unit?: string; cartonFactor?: number }
): number {
  if (!Number.isFinite(quantity)) fail("الكمية غير صالحة");
  let result = quantity;
  if (unit && unit !== product.unit) {
    if (!["كرتون", "carton"].includes(unit))
      fail("الوحدة تختلف عن وحدة المنتج ولا يوجد تحويل معتمد");
    if (
      !Number.isFinite(product.cartonFactor) ||
      Number(product.cartonFactor) <= 0
    )
      fail("معامل الكرتون غير مضبوط");
    result *= Number(product.cartonFactor);
  }
  if (!Number.isFinite(result) || Math.abs(result) > 1e12)
    fail("الكمية تتجاوز النطاق المسموح");
  return Math.round(result * 1e6) / 1e6;
}
export function nextStockBalance(
  before: number,
  quantity: number,
  type: "supply" | "issue" | "adjust"
) {
  if (!Number.isFinite(before) || before < 0) fail("الرصيد السابق غير صالح");
  if (!Number.isFinite(quantity)) fail("كمية الحركة غير صالحة");
  if (type !== "adjust" && quantity <= 0)
    fail("كمية التوريد والصرف يجب أن تكون موجبة");
  if (type === "adjust" && quantity < 0) fail("الرصيد المطلوب غير صالح");
  const after =
    Math.round(
      (type === "adjust"
        ? quantity
        : before + (type === "issue" ? -quantity : quantity)) * 1e6
    ) / 1e6;
  if (!Number.isFinite(after) || after > 1e12)
    fail("الرصيد يتجاوز النطاق المسموح");
  if (after < 0) fail("لا يسمح برصيد سالب");
  return after;
}
export interface StockMoveInput {
  mosqueId: string;
  productId: string;
  quantity: number;
  type: "supply" | "issue" | "adjust";
  unit?: string;
  date: string;
  supplier?: string;
  notes?: string;
}
async function stockMoveIn(
  tx: Tx,
  user: OpsActor,
  input: StockMoveInput,
  rate?: number,
  sourceId?: string
): Promise<{ balance: OpsRecord; movement: OpsRecord }> {
  requireOpsAdmin(user);
  return applyStockMove(tx, user, input, rate, sourceId);
}
/** No permission check here: callers are stockMoveIn (admin) or issueMyStock (own mosque, issue only). */
async function applyStockMove(
  tx: Tx,
  user: OpsActor,
  input: StockMoveInput,
  rate?: number,
  sourceId?: string
): Promise<{ balance: OpsRecord; movement: OpsRecord }> {
  validateDate(input.date, "تاريخ الحركة", true);
  // A mosque row is the mutex even when the balance does not exist yet. UniqueKey is an additional DB guarantee.
  const mosque = await entity(tx, input.mosqueId, "mosque", true);
  const product = await entity(tx, input.productId, "product", true);
  const quantity = stockQuantity(input.quantity, input.unit, product.data);
  const key = `balance:${input.mosqueId}:${input.productId}`;
  const [existing] = await tx
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.uniqueKey, key))
    .limit(1)
    .for("update");
  const before = existing ? serializeRecord(existing) : null;
  const previous = Number(before?.data.quantity ?? 0);
  if (before?.data.unit && before.data.unit !== product.data.unit)
    fail("وحدة الرصيد تختلف عن المنتج؛ يلزم تحويل موثق", "CONFLICT");
  const next = nextStockBalance(previous, quantity, input.type);
  const balance =
    before ??
    newRecord(user, {
      kind: "balance",
      name: `${mosque.name} — ${product.name}`,
      mosqueId: mosque.id,
      institutionId: mosque.institutionId,
      data: {
        productId: product.id,
        unit: product.data.unit,
        quantity: 0,
        max: 0,
        alert: 0,
      },
    });
  balance.archivedAt = null; // preserve the natural key/history when reactivating an archived balance
  const priorData = { ...balance.data };
  balance.data = {
    ...balance.data,
    quantity: next,
    unit: product.data.unit,
    ...(input.type === "supply"
      ? { lastSupply: input.date }
      : input.type === "issue"
        ? { lastIssue: input.date }
        : { lastAdjustment: input.date }),
  };
  if (input.type === "issue") {
    const first =
      balance.data.firstIssueDate && balance.data.firstIssueDate < input.date
        ? balance.data.firstIssueDate
        : input.date;
    const last =
      balance.data.latestIssueDate && balance.data.latestIssueDate > input.date
        ? balance.data.latestIssueDate
        : input.date;
    const days = Math.max(
      1,
      (new Date(`${last}T00:00:00Z`).getTime() -
        new Date(`${first}T00:00:00Z`).getTime()) /
        86400000 +
        1
    );
    balance.data.totalIssued = Number(balance.data.totalIssued ?? 0) + quantity;
    balance.data.firstIssueDate = first;
    balance.data.latestIssueDate = last;
    balance.data.consumptionRate =
      Math.round((balance.data.totalIssued / days) * 1e6) / 1e6;
  }
  const now = new Date().toISOString();
  const unitFactor =
    input.unit && input.unit !== product.data.unit
      ? Number(product.data.cartonFactor)
      : 1;
  const baseRate = rate == null ? null : rate / unitFactor;
  const movement = newRecord(user, {
    kind: "movement",
    name: `${input.type === "supply" ? "توريد" : input.type === "issue" ? "صرف" : "تعديل"} — ${product.name}`,
    status: "مسجل",
    mosqueId: mosque.id,
    institutionId: mosque.institutionId,
    date: input.date,
    data: {
      productId: product.id,
      balanceId: balance.id,
      type: input.type,
      quantity,
      inputQuantity: input.quantity,
      inputUnit: input.unit ?? product.data.unit,
      unit: product.data.unit,
      cartonFactor: product.data.cartonFactor ?? null,
      before: previous,
      after: next,
      beforeData: priorData,
      afterData: { ...balance.data },
      actorId: user.id,
      actorName: user.name,
      operatedAt: now,
      date: input.date,
      supplier: input.supplier ?? null,
      notes: input.notes ?? null,
      inputRate: rate ?? null,
      rate: baseRate,
      amount: rate == null ? null : input.quantity * rate,
      sourceId: sourceId ?? null,
    },
  });
  await persist(tx, balance, !!before, key);
  await persist(tx, movement, false);
  await auditIn(
    tx,
    user,
    balance.id,
    "stock:balance",
    input.notes ?? null,
    before,
    balance
  );
  await auditIn(
    tx,
    user,
    movement.id,
    `stock:${input.type}`,
    input.notes ?? null,
    null,
    movement
  );
  return { balance, movement };
}
export async function stockMove(user: OpsActor, input: StockMoveInput) {
  const db = await opsDb();
  return db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    requireOpsAdmin(actual);
    await lockInventoryGate(tx);
    return stockMoveIn(tx, actual, input);
  });
}
/**
 * Mosque worker stock (owner decision 2026-12-07): a mosque employee sees the stock of
 * their own single mosque and can only withdraw (issue) from it. The mosque comes from the
 * stored employee profile, never from the request.
 */
async function ownMosqueOf(db: Executor, actual: OpsActor): Promise<Row> {
  if (actual.role === "admin" || !actual.employeeId)
    fail("السحب من المخزون متاح لموظف المسجد فقط", "FORBIDDEN");
  const [row] = await db
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.id, actual.employeeId))
    .limit(1);
  const profile = row ? serializeRecord(row) : null;
  if (
    !profile ||
    profile.kind !== "employee" ||
    profile.archivedAt ||
    profile.data.active !== true
  )
    fail("ملف الموظف غير نشط", "FORBIDDEN");
  if (employeeScopeOf(profile) !== "mosque")
    fail("السحب من المخزون متاح لموظف المسجد فقط", "FORBIDDEN");
  const mosqueId = listOfStrings(profile.data.mosqueIds)[0] ?? profile.mosqueId;
  if (!mosqueId) fail("لا يوجد مسجد مرتبط بملفك", "FORBIDDEN");
  const [mosque] = await db
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.id, mosqueId))
    .limit(1);
  if (!mosque || mosque.kind !== "mosque" || mosque.archivedAt)
    fail("المسجد المرتبط بملفك غير نشط", "FORBIDDEN");
  return mosque;
}
export interface MyStock {
  mosque: { id: string; name: string };
  items: { productId: string; name: string; unit: string; quantity: number }[];
  recent: {
    id: string;
    date: string | null;
    productName: string;
    quantity: number;
    unit: string;
    notes: string | null;
    actorName: string | null;
  }[];
}
export async function myMosqueStock(user: OpsActor): Promise<MyStock> {
  const db = await opsDb();
  const actual = await authenticatedActor(user, db);
  requireAdmission(actual);
  return myMosqueStockIn(db, actual);
}
async function myMosqueStockIn(db: Executor, actual: OpsActor): Promise<MyStock> {
  const mosque = await ownMosqueOf(db, actual);
  const rows = (
    await db
      .select()
      .from(opsRecords)
      .where(inArray(opsRecords.kind, ["product", "balance", "movement"]))
  ).map(serializeRecord);
  const productName = new Map(
    rows.filter(r => r.kind === "product").map(r => [r.id, r.name])
  );
  return {
    mosque: { id: mosque.id, name: mosque.name },
    items: availableStock(rows, mosque.id),
    // Only withdrawals at this mosque; no supplier, rate or amount fields leave the server.
    recent: rows
      .filter(
        r =>
          r.kind === "movement" &&
          r.mosqueId === mosque.id &&
          r.data.type === "issue"
      )
      .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1))
      .slice(0, 15)
      .map(r => ({
        id: r.id,
        date: r.date,
        productName: productName.get(r.data.productId) ?? "—",
        quantity: Number(r.data.quantity ?? 0),
        unit: String(r.data.unit ?? ""),
        notes: r.data.notes ?? null,
        actorName: r.data.actorName ?? null,
      })),
  };
}
/** Owner request 2026-12-28: only what the mosque actually has in stock, never the catalogue. */
function availableStock(rows: OpsRecord[], mosqueId: string) {
  const products = new Map(
    rows.filter(r => r.kind === "product" && !r.archivedAt).map(r => [r.id, r])
  );
  return rows
    .filter(
      r =>
        r.kind === "balance" &&
        !r.archivedAt &&
        r.mosqueId === mosqueId &&
        products.has(r.data.productId) &&
        Number(r.data.quantity) > 0
    )
    .map(b => {
      const product = products.get(b.data.productId)!;
      return {
        productId: product.id,
        name: product.name,
        unit: String(product.data.unit ?? ""),
        quantity: Number(b.data.quantity),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
}
/**
 * Donor performance account (owner request 2026-12-07): read-only indicators for the
 * mosques of the donor's institution only — maintenance, stock %, cleanliness, worker tasks.
 * Only computed figures and request titles/status leave the server (no costs, notes,
 * descriptions, suppliers or files). The institution comes from the stored profile.
 */
/** The active institution account's profile; FORBIDDEN for everyone else. */
export async function institutionProfileOf(
  db: Executor,
  actual: OpsActor
): Promise<OpsRecord & { institutionId: string }> {
  const profile = actual.role === "admin" ? null : await activeProfileOf(db, actual);
  if (!profile || employeeScopeOf(profile) !== "donor" || !profile.institutionId)
    fail("هذا الإجراء لحسابات المؤسسات فقط", "FORBIDDEN");
  return profile as OpsRecord & { institutionId: string };
}
/** An institution's account submits a development request (its photos are uploaded after). */
export async function submitDevelopment(
  user: OpsActor,
  input: { title: string; description: string; mosqueId?: string | null }
): Promise<OpsRecord> {
  const title = input.title.trim();
  const description = input.description.trim();
  if (!title || title.length > 200) fail("اكتب عنوان الطلب (حتى 200 حرف)");
  if (!description || description.length > 5000) fail("اكتب تفاصيل الطلب (حتى 5000 حرف)");
  const db = await opsDb();
  return db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    requireAdmission(actual);
    const profile = await institutionProfileOf(tx, actual);
    await entity(tx, profile.institutionId, "institution");
    if (input.mosqueId) {
      const mosque = await entity(tx, input.mosqueId, "mosque");
      if (mosque.institutionId !== profile.institutionId)
        fail("المسجد لا يتبع مؤسستك", "FORBIDDEN");
    }
    const request = newRecord(actual, {
      kind: "development",
      name: title,
      status: "جديد",
      institutionId: profile.institutionId,
      mosqueId: input.mosqueId ?? null,
      date: todayRiyadh(),
      data: {
        description,
        requester: profile.name,
        history: [historyEntry(actual, "جديد", "رفع الطلب التطويري")],
      },
    });
    validateRecord(request);
    await persist(tx, request, false);
    await auditIn(tx, actual, request.id, "create", null, null, request);
    return employeeProjection(request);
  });
}
async function donorDashboardFor(db: Executor, actual: OpsActor): Promise<DonorDashboard> {
  if (actual.role === "admin" || !actual.employeeId)
    fail("هذه الصفحة لحسابات متابعة الأداء فقط", "FORBIDDEN");
  const [row] = await db
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.id, actual.employeeId))
    .limit(1);
  const profile = row ? serializeRecord(row) : null;
  if (
    !profile ||
    profile.kind !== "employee" ||
    profile.archivedAt ||
    profile.data.active !== true ||
    employeeScopeOf(profile) !== "donor" ||
    !profile.institutionId
  )
    fail("هذه الصفحة لحسابات متابعة الأداء فقط", "FORBIDDEN");
  const records = (
    await db
      .select()
      .from(opsRecords)
      .where(
        inArray(opsRecords.kind, [
          "institution",
          "mosque",
          "employee",
          "task",
          "maintenance",
          "product",
          "balance",
          "visit",
          "funding",
          "expense",
        ])
      )
  ).map(serializeRecord);
  const institution = records.find(
    r => r.kind === "institution" && r.id === profile.institutionId && !r.archivedAt
  );
  if (!institution) fail("المؤسسة غير نشطة", "FORBIDDEN");
  const today = todayRiyadh();
  const request = (r: OpsRecord): DonorRequest => ({
    id: r.id,
    name: r.name,
    status: r.status,
    priority: r.priority,
    date: r.date,
    completedAt: r.completedAt,
  });
  const done = MAINTENANCE_DONE_STATUSES;
  const mosques = records
    .filter(r => r.kind === "mosque" && !r.archivedAt && r.institutionId === institution.id)
    .sort((a, b) => a.name.localeCompare(b.name, "ar"))
    .map(m => {
      const requests = records.filter(
        r =>
          r.kind === "maintenance" &&
          !r.archivedAt &&
          r.mosqueId === m.id &&
          !MAINTENANCE_CANCELLED_STATUSES.includes(r.status)
      );
      return {
        id: m.id,
        name: m.name,
        address: typeof m.data.address === "string" ? m.data.address : null,
        indicators: mosqueIndicators(records, m.id, today),
        stock: availableStock(records, m.id).map(({ name, quantity, unit }) => ({ name, quantity, unit })),
        openRequests: requests
          .filter(r => !done.includes(r.status))
          .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")))
          .map(request),
        recentDone: requests
          .filter(r => done.includes(r.status))
          .sort((a, b) =>
            String(b.completedAt ?? b.date ?? "").localeCompare(String(a.completedAt ?? a.date ?? ""))
          )
          .slice(0, 10)
          .map(request),
        reports: records
          .filter(
            r =>
              r.kind === "visit" &&
              !r.archivedAt &&
              r.mosqueId === m.id &&
              r.data.report?.status === "معتمد" &&
              typeof r.data.report.pdfFileId === "string"
          )
          .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")))
          .map(r => ({
            visitId: r.id,
            date: r.date,
            approvedAt: r.data.report.approvedAt ?? r.data.report.submittedAt ?? null,
            score: reportScore(r.data.report).score,
            remarks: reportScore(r.data.report).counts["يوجد"] ?? 0,
            pdfFileId: r.data.report.pdfFileId,
          })),
      };
    });
  // The institution sees its own contract (owner request 2026-12-10), minus internal notes.
  const stored = institution.data.contract;
  let contract: InstitutionContract | null = null;
  if (stored && !checkContract(stored)) {
    const { notes: _notes, ...shared } = stored as InstitutionContract;
    contract = shared;
  }
  const logo = institution.data.logoFileId;
  const mosqueIds = new Set(mosques.map(m => m.id));
  const stageOf = records
    .filter(r => r.kind === "maintenance" && !r.archivedAt && !!r.mosqueId && mosqueIds.has(r.mosqueId))
    .map(r => requestStageOf(r.status));
  const money = walletSummary(records, institution.id);
  const year = today.slice(0, 4);
  return {
    stages: REQUEST_STAGES.map(status => ({
      status,
      count: stageOf.filter(s => s === status).length,
    })),
    wallet:
      money.funded || money.spent
        ? {
            remaining: money.remaining,
            year,
            yearSpent:
              money.byMonth
                .filter(m => m.month.startsWith(year))
                .reduce((sum, m) => sum + Math.round(m.amount * 100), 0) / 100,
          }
        : null,
    institution: {
      id: institution.id,
      name: institution.name,
      logoFileId: typeof logo === "string" ? logo : null,
    },
    today,
    mosques,
    contract,
  };
}
/** The actor's own active employee profile, or null (inactive, archived or missing). */
export async function activeProfileOf(db: Executor, actual: OpsActor): Promise<OpsRecord | null> {
  if (!actual.employeeId) return null;
  const [row] = await db
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.id, actual.employeeId))
    .limit(1);
  const profile = row ? serializeRecord(row) : null;
  return profile &&
    profile.kind === "employee" &&
    !profile.archivedAt &&
    profile.data.active === true
    ? profile
    : null;
}
/**
 * Every mutation passes here (router middleware): the executive director's account is
 * view-only, whatever endpoint or button is used.
 */
export async function assertWritable(user: OpsActor | null | undefined): Promise<void> {
  const db = await opsDb();
  const actual = await authenticatedActor(user, db);
  if (actual.role === "admin") return;
  if (isExecutiveProfile(await activeProfileOf(db, actual)))
    fail("حساب المدير التنفيذي للاطلاع فقط ولا يسمح بالتعديل", "FORBIDDEN");
}
/** Admin, or the executive director (view-only): may see administrative attachments. */
async function seesAdminFiles(db: Executor, actual: OpsActor): Promise<boolean> {
  return actual.role === "admin" || isExecutiveProfile(await activeProfileOf(db, actual));
}
async function activeScopeOf(db: Executor, actual: OpsActor): Promise<string | null> {
  const profile = await activeProfileOf(db, actual);
  return profile ? employeeScopeOf(profile) : null;
}
/**
 * Admin assigns (or unassigns) a contractor to a maintenance request. Works for every
 * open request, including imported ones whose legacy status predates the stage flow;
 * it changes only the assignment, never the stage.
 */
export async function assignContractor(
  user: OpsActor,
  input: { id: string; contractorId: string | null }
): Promise<OpsRecord> {
  const db = await opsDb();
  return db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    requireOpsAdmin(actual);
    const before = serializeRecord(await lockedRow(tx, input.id));
    if (before.kind !== "maintenance") fail("الإسناد للمقاول لطلبات الصيانة فقط");
    if (before.archivedAt) fail("الطلب مؤرشف", "CONFLICT");
    let name = "";
    if (input.contractorId) {
      const [row] = await tx
        .select()
        .from(opsRecords)
        .where(eq(opsRecords.id, input.contractorId))
        .limit(1);
      const profile = row ? serializeRecord(row) : null;
      if (
        !profile ||
        profile.kind !== "employee" ||
        profile.archivedAt ||
        profile.data.active !== true ||
        employeeScopeOf(profile) !== "contractor"
      )
        fail("المقاول غير موجود أو غير نشط");
      name = profile.name;
    }
    if ((before.data.contractorId ?? null) === input.contractorId) return before;
    const note = input.contractorId
      ? `إسناد الطلب للمقاول: ${name}`
      : "إلغاء إسناد المقاول";
    const data = withHistory(
      { ...before.data, contractor: name },
      historyEntry(actual, before.status, note)
    );
    if (input.contractorId) {
      data.contractorId = input.contractorId;
      // Every (re)assignment starts a fresh engagement awaiting the contractor's decision.
      data.contractorWork = {
        contractorId: input.contractorId,
        assignedAt: new Date().toISOString(),
        decision: "pending",
        progressUpdates: 0,
        progressPhotos: 0,
      } satisfies ContractorWork;
    } else {
      delete data.contractorId;
      delete data.contractorWork;
    }
    const after: OpsRecord = { ...before, data };
    await persist(tx, after, true);
    await auditIn(tx, actual, before.id, "contractor:assign", note, before, after);
    return after;
  });
}
/**
 * The contractor's engagement on a request (owner request 2026-12-07): they first accept or
 * reject after reviewing it; after accepting, they must post at least one progress update
 * with photos before they can report the work done.
 */
export interface ContractorWork {
  contractorId: string;
  assignedAt: string;
  decision: "pending" | "accepted";
  decidedAt?: string;
  progressUpdates: number;
  progressPhotos: number;
}
export function contractorWorkOf(r: OpsRecord): ContractorWork {
  const w = r.data.contractorWork;
  // Assignments made before this flow (no engagement record) start as awaiting a decision.
  if (!w || typeof w !== "object" || w.contractorId !== r.data.contractorId)
    return {
      contractorId: String(r.data.contractorId ?? ""),
      assignedAt: r.updatedAt,
      decision: "pending",
      progressUpdates: 0,
      progressPhotos: 0,
    };
  return {
    contractorId: String(w.contractorId),
    assignedAt: String(w.assignedAt ?? r.updatedAt),
    decision: w.decision === "accepted" ? "accepted" : "pending",
    ...(typeof w.decidedAt === "string" ? { decidedAt: w.decidedAt } : {}),
    progressUpdates: Number(w.progressUpdates) || 0,
    progressPhotos: Number(w.progressPhotos) || 0,
  };
}
/** An entry in data.updates / data.history written by a contractor, tagged for the admin view. */
function contractorEntry(
  actual: OpsActor,
  profile: OpsRecord,
  status: string,
  note: string,
  kind: ContractorActivityKind,
  images: string[]
) {
  return {
    ...historyEntry(actual, status, note),
    source: "contractor",
    kind,
    contractorId: profile.id,
    contractorName: profile.name,
    ...(images.length ? { images } : {}),
  };
}
export type ContractorActivityKind = "accept" | "reject" | "update" | "done";
/** The latest contractor action on a request; "new" for the admin until contractorSeenAt passes it. */
function contractorActivity(profile: OpsRecord, kind: ContractorActivityKind, at: string) {
  return { at, kind, contractorId: profile.id, contractorName: profile.name };
}
/**
 * Admin opened the request: contractor activity up to now counts as seen. Changes nothing
 * else and keeps updatedAt, so «آخر تحديث» still reflects real work on the request.
 */
export async function markContractorSeen(user: OpsActor, input: { id: string }) {
  const db = await opsDb();
  return db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    requireOpsAdmin(actual);
    const before = serializeRecord(await lockedRow(tx, input.id));
    if (before.kind !== "maintenance") fail("طلب الصيانة غير موجود", "NOT_FOUND");
    const activity = before.data.contractorActivity;
    if (!activity?.at || String(before.data.contractorSeenAt ?? "") >= String(activity.at))
      return { success: true as const };
    await tx
      .update(opsRecords)
      .set({
        data: { ...before.data, contractorSeenAt: new Date().toISOString() },
        updatedAt: new Date(before.updatedAt),
      })
      .where(eq(opsRecords.id, before.id));
    return { success: true as const };
  });
}
async function assignedOpenRequest(
  tx: Executor,
  actual: OpsActor,
  id: string
): Promise<{ profile: OpsRecord; before: OpsRecord; work: ContractorWork }> {
  const profile = actual.role === "admin" ? null : await activeProfileOf(tx, actual);
  if (!profile || employeeScopeOf(profile) !== "contractor")
    fail("هذا الإجراء لحسابات المقاولين فقط", "FORBIDDEN");
  const before = serializeRecord(await lockedRow(tx, id));
  if (
    before.kind !== "maintenance" ||
    before.archivedAt ||
    before.data.contractorId !== profile.id
  )
    fail("الطلب غير مسند إليك", "NOT_FOUND");
  if (MAINTENANCE_CLOSED_STATUSES.includes(before.status))
    fail("الطلب مغلق ولا يقبل تحديثات", "CONFLICT");
  return { profile, before, work: contractorWorkOf(before) };
}
/**
 * Accept or reject an assigned request after reviewing it. Rejecting (with a reason) returns
 * the request to the admin unassigned, keeping the reason on the request for reassignment.
 */
export async function contractorRespond(
  user: OpsActor,
  input: { id: string; decision: "accept" | "reject"; reason?: string }
): Promise<OpsRecord | { rejected: true }> {
  const reason = String(input.reason ?? "").trim();
  if (input.decision === "reject" && (!reason || reason.length > 1000))
    fail("اكتب سبب الرفض (حتى 1000 حرف)");
  const db = await opsDb();
  return db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    requireAdmission(actual);
    const { profile, before, work } = await assignedOpenRequest(tx, actual, input.id);
    if (work.decision !== "pending") fail("سبق أن قبلت هذا الطلب", "CONFLICT");
    const now = new Date().toISOString();
    const accept = input.decision === "accept";
    const note = accept
      ? `قبل المقاول ${profile.name} تنفيذ الطلب`
      : `اعتذر المقاول ${profile.name} عن الطلب: ${reason}`;
    const entry = contractorEntry(
      actual,
      profile,
      before.status,
      note,
      accept ? "accept" : "reject",
      []
    );
    const data: Record<string, any> = {
      ...withHistory(before.data, entry),
      updates: [
        ...(Array.isArray(before.data.updates) ? before.data.updates : []),
        entry,
      ],
      contractorActivity: contractorActivity(profile, accept ? "accept" : "reject", now),
    };
    if (accept) data.contractorWork = { ...work, decision: "accepted", decidedAt: now };
    else {
      delete data.contractorId;
      delete data.contractorWork;
      data.contractor = "";
      data.contractorRejection = {
        contractorId: profile.id,
        contractorName: profile.name,
        at: now,
        reason,
      };
    }
    const after: OpsRecord = { ...before, data };
    await persist(tx, after, true);
    await auditIn(
      tx,
      actual,
      before.id,
      accept ? "contractor:accept" : "contractor:reject",
      note,
      before,
      after
    );
    return accept ? contractorProjection(after) : { rejected: true as const };
  });
}
/**
 * A contractor's only write: a progress update (note + photos) on an open request assigned
 * to them, or reporting it done with completion photos, which moves it to «مكتمل» for the
 * admin's final review. The admin's assignment is the go-ahead, so completion is allowed
 * from any open stage, including imported legacy statuses.
 */
export async function contractorUpdate(
  user: OpsActor,
  input: { id: string; action: "update" | "done"; note: string; imageIds: string[] }
): Promise<OpsRecord> {
  const note = String(input.note ?? "").trim();
  if (!note || note.length > 2000) fail("اكتب ملاحظة التحديث (حتى 2000 حرف)");
  const ids = validateIdList(input.imageIds ?? [], "الصور");
  if (ids.length > 10) fail("بحد أقصى 10 صور في التحديث الواحد");
  if (input.action === "done" && !ids.length)
    fail("أرفق صورة واحدة على الأقل للعمل المنجز");
  const db = await opsDb();
  return db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    requireAdmission(actual);
    const { profile, before, work } = await assignedOpenRequest(tx, actual, input.id);
    if (work.decision !== "accepted")
      fail("اقبل الطلب أولًا بعد معاينته، ثم أرسل التحديثات", "CONFLICT");
    if (
      input.action === "done" &&
      (work.progressUpdates < 1 || work.progressPhotos < 1)
    )
      fail(
        "لا يمكن اختيار «تم التنفيذ» قبل إرسال تحديث واحد على الأقل مع صور العمل",
        "CONFLICT"
      );
    if (ids.length) {
      const files = await tx
        .select()
        .from(opsFiles)
        .where(inArray(opsFiles.id, ids));
      for (const id of ids) {
        const file = files.find(f => f.id === id);
        if (
          !file ||
          file.recordId !== before.id ||
          file.createdBy !== actual.id ||
          !file.mimeType.startsWith("image/")
        )
          fail("صورة غير صالحة لهذا الطلب", "FORBIDDEN");
      }
    }
    const done = input.action === "done";
    const entry = contractorEntry(
      actual,
      profile,
      done ? "مكتمل" : before.status,
      note,
      done ? "done" : "update",
      ids
    );
    const merge = (key: string) => [
      ...new Set([...listOfStrings(before.data[key]), ...ids]),
    ];
    const data: Record<string, any> = {
      ...before.data,
      updates: [
        ...(Array.isArray(before.data.updates) ? before.data.updates : []),
        entry,
      ],
      contractorActivity: contractorActivity(profile, done ? "done" : "update", entry.at),
    };
    const after: OpsRecord = { ...before, data };
    if (done) {
      after.status = "مكتمل";
      after.completedAt = new Date().toISOString();
      data.completionImages = merge("completionImages");
      data.completedBy = actual.id;
      data.completionNote = note;
      Object.assign(data, withHistory(before.data, entry), {
        updates: data.updates,
        contractorActivity: data.contractorActivity,
        completionImages: data.completionImages,
        completedBy: data.completedBy,
        completionNote: data.completionNote,
      });
    } else {
      if (ids.length) data.contractorImages = merge("contractorImages");
      data.contractorWork = {
        ...work,
        progressUpdates: work.progressUpdates + 1,
        progressPhotos: work.progressPhotos + ids.length,
      };
    }
    await persist(tx, after, true);
    await auditIn(
      tx,
      actual,
      before.id,
      done ? "contractor:done" : "contractor:update",
      note,
      before,
      after
    );
    return contractorProjection(after);
  });
}
export async function donorDashboard(user: OpsActor): Promise<DonorDashboard> {
  const db = await opsDb();
  const actual = await authenticatedActor(user, db);
  requireAdmission(actual);
  return donorDashboardFor(db, actual);
}
/**
 * Read-only "view as" (owner request 2026-12-07), for the admin; the executive director may view
 * institution and mosque worker accounts only (owner request 2026-12-28). Returns exactly what the given
 * employee would see, computed with the same scope functions as their own login. Nothing is
 * written except an audit entry when a preview starts; the admin session is never switched.
 * Employees without a login account are previewed with an actor that matches no real user.
 */
const PREVIEW_NO_ACCOUNT_USER_ID = 2 ** 31 - 1;
export async function previewAs(
  user: OpsActor,
  input: { employeeId: string; start?: boolean }
): Promise<{
  snapshot: OpsSnapshot;
  stock: MyStock | null;
  donor: DonorDashboard | null;
}> {
  const db = await opsDb();
  const actual = await authenticatedActor(user, db);
  const executive =
    actual.role !== "admin" && isExecutiveProfile(await activeProfileOf(db, actual));
  if (!executive) requireOpsAdmin(actual);
  const [profileRow] = await db
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.id, input.employeeId))
    .limit(1);
  if (!profileRow || profileRow.kind !== "employee")
    fail("ملف الموظف غير موجود", "NOT_FOUND");
  if (executive && !executiveMayView(serializeRecord(profileRow)))
    fail("عرض الحسابات متاح لحسابات المؤسسات والعمال فقط", "FORBIDDEN");
  const [account] = await db
    .select()
    .from(users)
    .where(eq(users.employeeId, input.employeeId))
    .limit(1);
  const target: OpsActor = account
    ? { ...account, role: "user", active: true }
    : {
        id: PREVIEW_NO_ACCOUNT_USER_ID,
        name: profileRow.name,
        email: null,
        role: "user",
        active: true,
        employeeId: input.employeeId,
      } as OpsActor;
  if (input.start)
    await auditIn(
      db,
      actual,
      input.employeeId,
      "preview:view-as",
      `معاينة المنصة بصلاحيات ${profileRow.name} (للعرض فقط)`,
      null,
      null
    );
  const records = await accessibleRows(target, db);
  let stock: MyStock | null = null;
  try {
    stock = await myMosqueStockIn(db, target);
  } catch {
    stock = null; // not a mosque worker, or no active mosque
  }
  let donor: DonorDashboard | null = null;
  try {
    donor = await donorDashboardFor(db, target);
  } catch {
    donor = null; // not a donor performance account
  }
  return {
    donor,
    snapshot: {
      records,
      user: {
        ...toOpsUser(target),
        active: true,
        executive: isExecutiveProfile(serializeRecord(profileRow)),
      },
      users: [],
      migration: { ...DEFAULT_MIGRATION },
      backups: [],
      settings: { timezone: "Asia/Riyadh", bootstrapAvailable: false },
    },
    stock,
  };
}
export async function issueMyStock(
  user: OpsActor,
  input: { productId: string; quantity: number; notes?: string }
) {
  if (!Number.isFinite(input.quantity) || input.quantity <= 0)
    fail("الكمية يجب أن تكون أكبر من صفر");
  const db = await opsDb();
  return db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    requireAdmission(actual);
    await lockInventoryGate(tx);
    const mosque = await ownMosqueOf(tx, actual);
    const note = String(input.notes ?? "").trim();
    const { balance } = await applyStockMove(tx, actual, {
      mosqueId: mosque.id,
      productId: input.productId,
      quantity: input.quantity,
      type: "issue",
      date: todayRiyadh(),
      notes: note ? `سحب موظف المسجد: ${note}` : "سحب موظف المسجد",
    });
    return { quantity: Number(balance.data.quantity ?? 0) };
  });
}
async function saveBalanceIn(
  tx: Tx,
  user: OpsActor,
  before: OpsRecord | null,
  after: OpsRecord
): Promise<OpsRecord> {
  requireOpsAdmin(user);
  if (!after.mosqueId || !after.data.productId)
    fail("يجب تحديد المسجد والمنتج للرصيد");
  if (
    before &&
    (before.mosqueId !== after.mosqueId ||
      before.data.productId !== after.data.productId)
  )
    fail("لا يمكن إعادة ربط رصيد موجود");
  if (after.data.unit !== undefined) {
    const p = await entity(tx, after.data.productId, "product");
    if (after.data.unit !== p.data.unit)
      fail("وحدة الرصيد تحدد من المنتج ولا تُغير ضمن الرصيد");
  }
  const target = Number(after.data.quantity ?? 0);
  if (!Number.isFinite(target) || target < 0) fail("الرصيد المطلوب غير صالح");
  const mosque = await entity(tx, after.mosqueId, "mosque", true);
  const key = `balance:${after.mosqueId}:${after.data.productId}`;
  const [current] = await tx
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.uniqueKey, key))
    .limit(1)
    .for("update");
  if (before && current?.id !== before.id)
    fail("الرصيد غير مطابق لمفتاح المخزون", "CONFLICT");
  if (!before && current)
    fail("يوجد رصيد لهذا المسجد والمنتج؛ حدّث الرصيد الموجود", "CONFLICT");
  const previous = Number(current?.data.quantity ?? 0);
  const result =
    before && target === previous
      ? { balance: { ...before, data: { ...before.data } } }
      : await stockMoveIn(tx, user, {
          mosqueId: mosque.id,
          productId: after.data.productId,
          quantity: target,
          type: "adjust",
          date: after.date ?? todayRiyadh(),
          notes: String(after.data.notes ?? "تعديل رصيد إداري"),
        });
  const reserved = [
    "quantity",
    "unit",
    "productId",
    "lastSupply",
    "lastIssue",
    "lastAdjustment",
    "totalIssued",
    "firstIssueDate",
    "latestIssueDate",
    "consumptionRate",
    "unitHistory",
  ];
  const metadata = Object.fromEntries(
    Object.entries(after.data).filter(([k]) => !reserved.includes(k))
  );
  for (const k of [
    "maxStock",
    "alertAt",
    "max",
    "alert",
    "maxQuantity",
    "alertQuantity",
    "consumptionRate",
  ])
    if (
      metadata[k] !== undefined &&
      (!Number.isFinite(Number(metadata[k])) || Number(metadata[k]) < 0)
    )
      fail("حدود المخزون يجب أن تكون أرقاماً غير سالبة");
  if (
    metadata.maxStock !== undefined &&
    metadata.alertAt !== undefined &&
    Number(metadata.alertAt) > Number(metadata.maxStock)
  )
    fail("حد التنبيه لا يتجاوز الحد الأعلى");
  result.balance.name = after.name;
  result.balance.data = { ...result.balance.data, ...metadata };
  await persist(tx, result.balance, true);
  await auditIn(
    tx,
    user,
    result.balance.id,
    "balance:configuration",
    null,
    before,
    result.balance
  );
  return result.balance;
}
async function validateProductChange(
  tx: Tx,
  user: OpsActor,
  before: OpsRecord | null,
  after: OpsRecord,
  explicitConversionFactor: unknown
) {
  if (!String(after.data.unit ?? "").trim()) fail("وحدة المنتج مطلوبة");
  if (
    after.data.cartonFactor !== undefined &&
    (!Number.isFinite(Number(after.data.cartonFactor)) ||
      Number(after.data.cartonFactor) <= 0)
  )
    fail("معامل الكرتون يجب أن يكون موجباً");
  for (const key of ["maxStock", "alertAt"])
    if (
      after.data[key] !== undefined &&
      (!Number.isFinite(Number(after.data[key])) || Number(after.data[key]) < 0)
    )
      fail("حدود المنتج يجب أن تكون غير سالبة");
  if (
    after.data.maxStock !== undefined &&
    after.data.alertAt !== undefined &&
    Number(after.data.alertAt) > Number(after.data.maxStock)
  )
    fail("حد التنبيه لا يتجاوز الحد الأعلى");
  if (before && before.data.unit !== after.data.unit) {
    // The merged record may contain an old factor; only this request's explicit factor is valid.
    const factor = Number(explicitConversionFactor);
    if (!Number.isFinite(factor) || factor <= 0 || factor > 1e9)
      fail(
        "حدد unitConversionFactor صريحاً جديداً لكل تغيير وحدة: عدد الوحدات الجديدة لكل وحدة قديمة",
        "CONFLICT"
      );
    const balances = (
      await tx
        .select()
        .from(opsRecords)
        .where(eq(opsRecords.kind, "balance"))
        .for("update")
    ).filter(b => b.data.productId === before.id);
    const reason = String(
      after.data.unitChangeNote ?? after.data.unitConversionReason ?? ""
    ).trim();
    if (!reason) fail("تغيير الوحدة يتطلب سبباً محفوظاً");
    if (balances.length) {
      for (const row of balances) {
        const oldBalance = serializeRecord(row);
        const balance = { ...oldBalance, data: { ...oldBalance.data } };
        if (balance.data.unit !== before.data.unit)
          fail("الرصيد لا يطابق وحدة المنتج السابقة", "CONFLICT");
        for (const key of [
          "quantity",
          "maxStock",
          "alertAt",
          "max",
          "alert",
          "maxQuantity",
          "alertQuantity",
          "consumptionRate",
          "totalIssued",
        ])
          if (balance.data[key] != null)
            balance.data[key] = stockQuantity(
              Number(balance.data[key]) * factor,
              undefined,
              {}
            );
        balance.data.unit = after.data.unit;
        balance.data.unitHistory = [
          ...(balance.data.unitHistory ?? []),
          {
            beforeUnit: before.data.unit,
            afterUnit: after.data.unit,
            factor,
            reason,
            actorId: user.id,
            at: new Date().toISOString(),
          },
        ];
        const movement = newRecord(user, {
          kind: "movement",
          name: `تحويل وحدة — ${after.name}`,
          status: "مسجل",
          mosqueId: balance.mosqueId,
          institutionId: balance.institutionId,
          date: todayRiyadh(),
          data: {
            productId: after.id,
            balanceId: balance.id,
            type: "adjust",
            operation: "unit-conversion",
            before: oldBalance.data.quantity,
            after: balance.data.quantity,
            beforeUnit: before.data.unit,
            unit: after.data.unit,
            conversionFactor: factor,
            beforeData: oldBalance.data,
            afterData: balance.data,
            actorId: user.id,
            actorName: user.name,
            date: todayRiyadh(),
            operatedAt: new Date().toISOString(),
            notes: reason,
            rate: null,
          },
        });
        await persist(tx, balance, true);
        await persist(tx, movement, false);
        await auditIn(
          tx,
          user,
          balance.id,
          "stock:unit-conversion",
          reason,
          oldBalance,
          balance
        );
        await auditIn(
          tx,
          user,
          movement.id,
          "stock:unit-conversion",
          reason,
          null,
          movement
        );
      }
    }
    after.data.unitHistory = [
      ...(before.data.unitHistory ?? []),
      {
        beforeUnit: before.data.unit,
        afterUnit: after.data.unit,
        factor: after.data.unitConversionFactor ?? null,
        reason,
        actorId: user.id,
        at: new Date().toISOString(),
      },
    ];
  }
}
async function approveSupplyIn(
  tx: Tx,
  user: OpsActor,
  supply: OpsRecord
): Promise<OpsRecord> {
  requireOpsAdmin(user);
  if (!supply.mosqueId || !supply.date)
    fail("اعتماد التوريد يتطلب مسجداً وتاريخاً");
  const lines = supply.data.lines ?? supply.data.items;
  if (!Array.isArray(lines) || !lines.length || lines.length > 200)
    fail("يجب إدخال بنود التوريد (lines أو items)");
  // Validate all lines first, then commit all balances, movements and approval together.
  for (const line of lines) {
    if (
      !line ||
      typeof line.productId !== "string" ||
      !Number.isFinite(Number(line.quantity)) ||
      Number(line.quantity) <= 0
    )
      fail("بند توريد غير صالح");
    await entity(tx, line.productId, "product");
    if (
      line.rate !== undefined &&
      (!Number.isFinite(Number(line.rate)) || Number(line.rate) < 0)
    )
      fail("سعر الوحدة غير صالح");
  }
  const movements: string[] = [];
  for (const line of [...lines].sort((a, b) =>
    a.productId.localeCompare(b.productId)
  )) {
    const { movement } = await stockMoveIn(
      tx,
      user,
      {
        mosqueId: supply.mosqueId,
        productId: line.productId,
        quantity: Number(line.quantity),
        type: "supply",
        unit: line.unit,
        date: supply.date,
        supplier: supply.data.supplier,
        notes: supply.data.notes,
      },
      line.rate === undefined ? undefined : Number(line.rate),
      supply.id
    );
    movements.push(movement.id);
  }
  supply.data = {
    ...supply.data,
    stockApplied: true,
    stockAppliedAt: new Date().toISOString(),
    approvedBy: user.id,
    approvedAt: new Date().toISOString(),
    movementIds: movements,
  };
  await persist(tx, supply, true);
  return supply;
}

/** Completion consumes stored evidence, not the client-only coverage check. */
export function validateVisitTaskCompletion(
  task: OpsRecord,
  linkedVisits: OpsRecord[]
): void {
  const visitTask = (task.data.type ?? task.data.taskType) === "زيارة مسجد";
  if (!visitTask) {
    if (linkedVisits.length)
      fail("الزيارات مرتبطة بمهمة ليست من نوع زيارة مسجد", "CONFLICT");
    return;
  }
  const assigned = new Set(mosqueLinks(task));
  const visited = new Set(
    validateIdList(task.data.visitedMosqueIds ?? [], "المساجد التي تمت زيارتها")
  );
  if (
    !assigned.size ||
    [...assigned].some(id => !visited.has(id)) ||
    [...visited].some(id => !assigned.has(id))
  )
    fail("يجب توثيق زيارة جميع المساجد المسندة فقط قبل إكمال مهمة الزيارة");
  const linkedIds = new Set(linkedVisits.map(v => v.id));
  if (
    task.data.visitIds !== undefined &&
    validateIdList(task.data.visitIds, "الزيارات المرتبطة").some(
      id => !linkedIds.has(id)
    )
  )
    fail("زيارة مرتبطة بالمهمة مفقودة أو لا تطابق رابط المهمة", "CONFLICT");
  for (const visit of linkedVisits) {
    if (
      visit.kind !== "visit" ||
      visit.data.taskId !== task.id ||
      visit.archivedAt ||
      visit.assigneeId !== task.assigneeId ||
      visit.date !== recordDate(task) ||
      (visit.dueDate !== null && visit.dueDate !== recordDate(task)) ||
      !visit.mosqueId ||
      !assigned.has(visit.mosqueId) ||
      mosqueLinks(visit).some(id => !assigned.has(id))
    )
      fail(
        "الزيارة المرتبطة مؤرشفة أو لا تطابق تعيين وتاريخ ونطاق المهمة",
        "CONFLICT"
      );
  }
}
async function completeTaskIn(
  tx: Tx,
  user: OpsActor,
  before: OpsRecord,
  note: string,
  noUpdates: boolean,
  patch: Record<string, any> = {},
  exists = true
): Promise<OpsRecord> {
  requireAdmission(user);
  if (before.kind !== "task") fail("السجل ليس مهمة");
  if (user.role !== "admin") currentEmployeeTask(user, before);
  if (before.archivedAt) fail("المهمة مؤرشفة");
  if (before.completedAt)
    return user.role === "admin" ? before : employeeProjection(before);
  if (!note.trim())
    fail("ملاحظة الإنجاز مطلوبة (يمكن الإكمال بالملاحظات دون صور)");
  if (
    noUpdates &&
    (before.data.taskType ?? before.data.type) !== "تحديث طلبات الصيانة"
  )
    fail("خيار لا توجد تحديثات مخصص لمهمة تحديث الصيانة");
  const after: OpsRecord = {
    ...before,
    status: "مكتمل",
    completedAt: new Date().toISOString(),
    data: {
      ...before.data,
      ...patch,
      notes: note,
      completionNote: note,
      completedBy: user.id,
      noUpdates,
      history: [
        ...(before.data.history ?? []),
        historyEntry(user, "مكتمل", note),
      ],
    },
  };
  const visits = await tx
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.kind, "visit"))
    .for("update");
  const linkedVisits = visits
    .filter(v => v.data.taskId === before.id)
    .map(serializeRecord);
  validateVisitTaskCompletion(after, linkedVisits);
  if (
    (after.data.type ?? after.data.taskType) === VISIT_TASK_TYPE &&
    (!linkedVisits.length ||
      linkedVisits.some(v => !isReportFiled(v.data.report)))
  )
    fail("تكتمل مهمة الزيارة برفع محضر كل مسجد فيها؛ عبّئ المحضر ثم ارفعه للاعتماد");
  await persist(tx, after, exists);
  for (const oldVisit of linkedVisits) {
    if (
      oldVisit.completedAt ||
      ["منفذة", "مكتمل", "تمت المراجعة"].includes(oldVisit.status)
    )
      continue;
    const visit = {
      ...oldVisit,
      status: "منفذة",
      completedAt: after.completedAt,
      data: {
        ...oldVisit.data,
        notes: oldVisit.data.notes ?? note,
        updatedVisit: true,
        completedBy: user.id,
        completionNote: oldVisit.data.completionNote ?? note,
        history: [
          ...(Array.isArray(oldVisit.data.history)
            ? oldVisit.data.history
            : []),
          historyEntry(user, "منفذة", note),
        ],
      },
    };
    await persist(tx, visit, true);
    await auditIn(tx, user, visit.id, "visit:complete", note, oldVisit, visit);
  }
  await auditIn(
    tx,
    user,
    after.id,
    noUpdates ? "task:no-updates" : "task:complete",
    note,
    before,
    after
  );
  return user.role === "admin" ? after : employeeProjection(after);
}
export async function completeTask(
  user: OpsActor,
  input: { id: string; note: string; noUpdates?: boolean }
) {
  const db = await opsDb();
  return db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    requireAdmission(actual);
    await assertAccessible(actual, input.id, tx);
    const before = serializeRecord(await lockedRow(tx, input.id));
    return completeTaskIn(
      tx,
      actual,
      before,
      input.note,
      input.noUpdates ?? false
    );
  });
}
export async function transitionRecord(
  user: OpsActor,
  input: {
    id: string;
    status: string;
    note: string;
    data?: Record<string, any>;
  }
): Promise<OpsRecord> {
  const db = await opsDb();
  // saveOpsRecord performs its own locked permission/state checks; no snapshot-derived authorization.
  const actual = await authenticatedActor(user, db);
  requireAdmission(actual);
  const record = await findAccessibleRecord(actual, input.id);
  if (!input.note.trim()) fail("ملاحظة التحديث مطلوبة");
  if (record.kind === "task" && input.status === "مكتمل" && !input.data)
    return completeTask(actual, { id: input.id, note: input.note });
  return saveOpsRecord(actual, {
    id: record.id,
    kind: record.kind,
    name: record.name,
    status: input.status,
    data: { ...(input.data ?? {}), notes: input.note },
  });
}
export async function removeRecord(user: OpsActor, id: string) {
  const db = await opsDb();
  return db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    if (actual.role !== "admin") {
      // Owner decision 2026-12-30: granted accounts delete maintenance requests they can see.
      requireAdmission(actual);
      const granted = hasMaintenanceDeletePermission(await activeProfileOf(tx, actual));
      if (!granted || (await assertAccessible(actual, id, tx)).kind !== "maintenance")
        requireOpsAdmin(actual);
    }
    const before = serializeRecord(await lockedRow(tx, id));
    if (before.kind === "movement")
      fail("حركات المخزون ثابتة ولا يجوز حذفها أو إخفاؤها", "FORBIDDEN");
    if (isFinanceKind(before.kind))
      fail("يُلغى القيد المالي من صفحة «المالية والمحافظ» مع ذكر السبب", "FORBIDDEN");
    if (before.archivedAt) return { success: true as const };
    const after = { ...before, archivedAt: new Date().toISOString() };
    await persist(tx, after, true);
    await auditIn(
      tx,
      actual,
      id,
      "archive",
      "أرشفة منطقية؛ تم حفظ التاريخ والمرفقات والحركات",
      before,
      after
    );
    return { success: true as const };
  });
}
/** One visit (and so one report) per mosque of a visit task; links them through data.visitIds. */
async function createTaskVisits(
  tx: Tx,
  actual: OpsActor,
  task: OpsRecord,
  mosques: { id: string; name: string; institutionId: string | null }[],
  keyOf?: (mosqueId: string) => string
) {
  const day = recordDate(task);
  const visitIds: string[] = [];
  for (const mosque of mosques) {
    const visit = newRecord(actual, {
      kind: "visit",
      name: `${mosque.name} — ${day}`,
      status: "مجدولة",
      assigneeId: task.assigneeId,
      date: day,
      dueDate: day,
      mosqueId: mosque.id,
      institutionId: mosque.institutionId,
      data: {
        taskId: task.id,
        ...(task.data.scheduleId ? { scheduleId: task.data.scheduleId } : {}),
        mosqueIds: [mosque.id],
        updatedVisit: false,
      },
    });
    await persist(tx, visit, false, keyOf?.(mosque.id));
    await auditIn(
      tx,
      actual,
      visit.id,
      task.data.scheduleId ? "schedule:generate" : "create",
      "زيارة مرتبطة بالمهمة والتاريخ",
      null,
      visit
    );
    visitIds.push(visit.id);
  }
  task.data.visitIds = visitIds;
  await persist(tx, task, true);
}
export async function generateVisits(
  user: OpsActor,
  input: { scheduleId: string; from: string; to: string }
): Promise<{ created: number }> {
  validateDate(input.from, "بداية الفترة", true);
  validateDate(input.to, "نهاية الفترة", true);
  const start = new Date(`${input.from}T00:00:00Z`),
    end = new Date(`${input.to}T00:00:00Z`);
  if (end < start || (end.getTime() - start.getTime()) / 86400000 > 366)
    fail("الفترة يجب أن تكون مرتبة وبحد أقصى سنة");
  const db = await opsDb();
  return db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    requireOpsAdmin(actual);
    const schedule = serializeRecord(
      await entity(tx, input.scheduleId, "schedule", true)
    );
    if (!["معتمد", "نشط"].includes(schedule.status))
      fail("جدول الزيارات غير معتمد");
    if (!schedule.assigneeId) fail("الجدول يحتاج موظفاً مسنداً");
    await entity(tx, schedule.assigneeId, "employee");
    const mosqueIds = [...new Set(mosqueLinks(schedule))];
    if (!mosqueIds.length) fail("يجب تحديد مسجد واحد على الأقل");
    const mosqueRows = await Promise.all(
      mosqueIds.map(id => entity(tx, id, "mosque"))
    );
    const recurrence =
      schedule.data.recurrence ?? schedule.data.frequency ?? "weekly";
    if (!["weekly", "daily", "أسبوعي", "يومي"].includes(recurrence))
      fail("نوع تكرار الجدول غير مدعوم");
    const weekday = Number(schedule.data.weekday ?? schedule.data.dayOfWeek);
    const weekdays = Array.isArray(schedule.data.weekdays)
      ? schedule.data.weekdays.map(Number)
      : [weekday];
    const weekly = recurrence === "weekly" || recurrence === "أسبوعي";
    if (
      weekly &&
      (!weekdays.length ||
        weekdays.some((d: number) => !Number.isInteger(d) || d < 0 || d > 6))
    )
      fail("حدد يوم الأسبوع: الأحد 0 إلى السبت 6");
    let created = 0;
    for (
      const date = new Date(start);
      date <= end;
      date.setUTCDate(date.getUTCDate() + 1)
    ) {
      const day = date.toISOString().slice(0, 10);
      if (weekly && !weekdays.includes(date.getUTCDay())) continue;
      if (schedule.data.startDate && day < schedule.data.startDate) continue;
      if (schedule.data.endDate && day > schedule.data.endDate) continue;
      const key = `schedule-task:${schedule.id}:${day}`;
      const [exists] = await tx
        .select({ id: opsRecords.id })
        .from(opsRecords)
        .where(eq(opsRecords.uniqueKey, key))
        .limit(1);
      if (exists) continue;
      const common = {
        institutionId: schedule.institutionId ?? mosqueRows[0].institutionId,
        mosqueId: mosqueIds[0],
        assigneeId: schedule.assigneeId,
        date: day,
        dueDate: day,
      };
      const task = newRecord(actual, {
        kind: "task",
        name: visitTaskName(mosqueRows.map(m => m.name)),
        status: "مطلوب",
        ...common,
        data: {
          taskType: "زيارة مسجد",
          type: "زيارة مسجد",
          scheduleId: schedule.id,
          mosqueIds,
          description: schedule.data.description ?? VISIT_TASK_DESCRIPTION,
        },
      });
      await persist(tx, task, false, key);
      await auditIn(
        tx,
        actual,
        task.id,
        "schedule:generate",
        "مهمة زيارة مولدة من الجدول المعتمد",
        null,
        task
      );
      await createTaskVisits(
        tx,
        actual,
        task,
        mosqueRows,
        id => `schedule-visit:${schedule.id}:${day}:${id}`
      );
      created++;
    }
    return { created };
  });
}

const toOpsUser = (u: OpsActor): OpsUser => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.role,
  employeeId: u.employeeId,
  active: u.active,
});
const safeSettingsKeys = new Set([
  "organization",
  "notifications",
  "stockAlerts",
  "warrantyAlertDays",
  "reportDefaults",
  "backupPolicy",
  "visitDefaults",
  "timezone",
  STAGE_LIMITS_KEY,
]);
const readableSettingsKeys = new Set([...safeSettingsKeys, "backupSchedule"]);
export async function snapshot(user: OpsActor): Promise<OpsSnapshot> {
  const db = await opsDb();
  const actual = await authenticatedActor(user, db);
  const settingRows = await db.select().from(opsSettings);
  const privateSettings = Object.fromEntries(
    settingRows.map(r => [r.key, r.value])
  );
  const admins = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, "admin"))
    .limit(1);
  const bootstrapAvailable =
    !!privateSettings.initialAdminHash &&
    !privateSettings.initialAdminConsumed &&
    admins.length === 0;
  const admitted =
    actual.active === true && (actual.role === "admin" || !!actual.employeeId);
  if (!admitted)
    return {
      records: [],
      user: { ...toOpsUser(actual), active: false },
      users: [],
      migration: { ...DEFAULT_MIGRATION },
      backups: [],
      settings: { bootstrapAvailable },
    };
  const records = await accessibleRows(actual, db);
  if (actual.role !== "admin")
    return {
      records,
      user: {
        ...toOpsUser(actual),
        executive: isExecutiveProfile(await activeProfileOf(db, actual)),
      },
      users: [],
      migration: { ...DEFAULT_MIGRATION },
      backups: [],
      settings: { timezone: "Asia/Riyadh", bootstrapAvailable: false },
    };
  const allUsers = await db.select().from(users);
  const batches = await db
    .select({
      importedRecords: opsImportBatches.importedRecords,
      importedFiles: opsImportBatches.importedFiles,
    })
    .from(opsImportBatches);
  const jobs = await db
    .select()
    .from(opsJobs)
    .where(inArray(opsJobs.kind, ["backup", "scheduled-backup", "backup-run"]))
    .orderBy(desc(opsJobs.createdAt))
    .limit(50);
  const backups = Array.isArray(privateSettings.backups)
    ? privateSettings.backups.map(({ storageKey, ...meta }: any) => meta)
    : [];
  const settings = Object.fromEntries(
    settingRows
      .filter(r => readableSettingsKeys.has(r.key))
      .map(r => [r.key, r.value])
  );
  const migration = {
    ...DEFAULT_MIGRATION,
    ...(privateSettings.migration ?? {}),
    importedRecords: batches.reduce((sum, b) => sum + b.importedRecords, 0),
    importedFiles: batches.reduce((sum, b) => sum + b.importedFiles, 0),
  };
  const scheduled = jobs.find(j => j.kind === "scheduled-backup");
  if (scheduled)
    settings.backupSchedule = {
      id: scheduled.id,
      taskUid: scheduled.taskUid,
      status: scheduled.status,
      error: scheduled.error,
      nextExecutionAt: scheduled.data.nextExecutionAt ?? null,
      updatedAt: asIso(scheduled.updatedAt),
    };
  return {
    records,
    user: toOpsUser(actual),
    users: allUsers.map(toOpsUser),
    migration,
    backups,
    settings: {
      ...settings,
      timezone: "Asia/Riyadh",
      bootstrapAvailable: false,
    },
  };
}
export async function listAudit(
  user: OpsActor,
  id: string
): Promise<AuditEntry[]> {
  const db = await opsDb();
  const actual = await authenticatedActor(user, db);
  requireAdmission(actual);
  const record = await assertAccessible(actual, id, db);
  const rows = await db
    .select()
    .from(opsAudit)
    .where(eq(opsAudit.recordId, id))
    .orderBy(asc(opsAudit.id));
  const fullAudit = await seesAdminFiles(db, actual);
  const clean = (value: any) =>
    fullAudit || value == null
      ? value
      : value.kind && value.data
        ? employeeProjection(value)
        : null;
  return rows.map(r => ({
    id: r.id,
    recordId: r.recordId,
    actorName: r.actorName,
    action: r.action,
    note:
      actual.role === "admin" ||
      !["supply", "product", "balance"].includes(record.kind)
        ? r.note
        : null,
    before: clean(r.before),
    after: clean(r.after),
    createdAt: asIso(r.createdAt)!,
  }));
}
export async function listFiles(
  user: OpsActor,
  id: string
): Promise<OpsFile[]> {
  const db = await opsDb();
  const actual = await authenticatedActor(user, db);
  requireAdmission(actual);
  const record = await assertAccessible(actual, id, db);
  const rows = await db
    .select()
    .from(opsFiles)
    .where(eq(opsFiles.recordId, id))
    .orderBy(asc(opsFiles.createdAt));
  const allFiles = await seesAdminFiles(db, actual);
  return rows
    .filter(
      r =>
        allFiles ||
        // Institution attachments (contracts) are administrative.
        (record.kind !== "maintenance" && record.kind !== "institution") ||
        r.createdBy === actual.id ||
        requestPhoto(record, r.id)
    )
    .map(r => ({
      id: r.id,
      recordId: r.recordId,
      fileName: r.fileName,
      mimeType: r.mimeType,
      size: r.size,
      createdAt: asIso(r.createdAt)!,
    }));
}
/** Trusted tools/download routes must use this instead of authorizing only the parent record. */
export async function findAccessibleFile(
  user: OpsActor,
  id: string
): Promise<typeof opsFiles.$inferSelect> {
  const db = await opsDb();
  const actual = await authenticatedActor(user, db);
  requireAdmission(actual);
  const [file] = await db
    .select()
    .from(opsFiles)
    .where(eq(opsFiles.id, id))
    .limit(1);
  if (!file) fail("المرفق غير موجود أو خارج صلاحيتك", "NOT_FOUND");
  if (await isPublishedReportForDonor(db, actual, file)) return file;
  if (await isOwnInstitutionFileForDonor(db, actual, file)) return file;
  const record = await assertAccessible(actual, file.recordId, db);
  if (record.kind === "institution" && !(await seesAdminFiles(db, actual)))
    fail("هذا المرفق إداري ولا يحق لك تنزيله", "NOT_FOUND");
  if (
    record.kind === "maintenance" &&
    file.createdBy !== actual.id &&
    !requestPhoto(record, file.id) &&
    !(await seesAdminFiles(db, actual))
  )
    fail("هذا المرفق إداري ولا يحق لك تنزيله", "NOT_FOUND");
  return file;
}
/** A donor account may read its own institution's contract file and logo, and no other institution file. */
async function isOwnInstitutionFileForDonor(
  db: Executor,
  actual: OpsActor,
  file: typeof opsFiles.$inferSelect
): Promise<boolean> {
  if (actual.role === "admin") return false;
  const profile = await activeProfileOf(db, actual);
  if (!profile || employeeScopeOf(profile) !== "donor" || !profile.institutionId) return false;
  if (file.recordId !== profile.institutionId) return false;
  const [row] = await db
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.id, profile.institutionId))
    .limit(1);
  const inst = row ? serializeRecord(row) : null;
  if (!inst || inst.kind !== "institution" || inst.archivedAt) return false;
  return file.mimeType === "application/pdf"
    ? inst.data.contract?.fileId === file.id
    : file.mimeType.startsWith("image/") && inst.data.logoFileId === file.id;
}
/**
 * A donor account may download only the PDF of a visit report the admin approved and published,
 * for a mosque of its own institution. Nothing else of the visit (photos, drafts) is reachable.
 */
async function isPublishedReportForDonor(
  db: Executor,
  actual: OpsActor,
  file: typeof opsFiles.$inferSelect
): Promise<boolean> {
  if (actual.role === "admin" || file.mimeType !== "application/pdf") return false;
  const profile = await activeProfileOf(db, actual);
  if (!profile || employeeScopeOf(profile) !== "donor" || !profile.institutionId) return false;
  const [visitRow] = await db
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.id, file.recordId))
    .limit(1);
  const visit = visitRow ? serializeRecord(visitRow) : null;
  if (!visit || visit.kind !== "visit" || visit.archivedAt || !visit.mosqueId) return false;
  if (visit.data.report?.status !== "معتمد" || visit.data.report.pdfFileId !== file.id) return false;
  const [mosqueRow] = await db
    .select()
    .from(opsRecords)
    .where(eq(opsRecords.id, visit.mosqueId))
    .limit(1);
  return !!mosqueRow && mosqueRow.institutionId === profile.institutionId;
}
/**
 * Anyone who can read a maintenance request (record already resolved through their scope:
 * worker, supervisor, field monitor, assigned contractor) may view the photos the request
 * itself references: the defect photos (data.images, including those imported from Ajer)
 * and the work/completion photos. Every other attachment (quotes, invoices, documents)
 * stays administrative.
 */
function requestPhoto(record: OpsRecord, fileId: string) {
  return (
    record.kind === "maintenance" &&
    ["images", "contractorImages", "completionImages"].some(key =>
      listOfStrings(record.data[key]).includes(fileId)
    )
  );
}

/** Attachment creation is a mutation, not mere read access to an institution or historical task. */
export function assertAttachmentWriteAccess(
  user: OpsActor,
  record: OpsRecord
): void {
  requireAdmission(user);
  if (record.archivedAt) fail("السجل مؤرشف", "CONFLICT");
  if (user.role === "admin") return;
  if (record.kind === "task") {
    currentEmployeeTask(user, record);
    return;
  }
  if (
    record.kind === "visit" &&
    record.assigneeId === user.employeeId &&
    !!recordDate(record) &&
    recordDate(record)! <= todayRiyadh()
  )
    return;
  if (record.kind === "maintenance") return; // caller must first resolve through findAccessibleRecord
  // The institution's own request, while it is still new.
  if (
    record.kind === "development" &&
    record.createdBy === user.id &&
    record.status === "جديد"
  )
    return;
  // Invoice files: resolvable through findAccessibleRecord only for finance-permission profiles.
  if (record.kind === "expense") return;
  fail("لا يسمح برفع مرفقات لهذا النوع", "FORBIDDEN");
}

export async function patchSettings(
  user: OpsActor,
  patch: Record<string, any>
) {
  const db = await opsDb();
  return db.transaction(async tx => {
    const actual = await authenticatedActor(user, tx, true);
    requireOpsAdmin(actual);
    for (const [key, value] of Object.entries(patch)) {
      if (!safeSettingsKeys.has(key))
        fail(`الإعداد ${key} محمي ولا يمكن تعديله`);
      if (key === "timezone" && value !== "Asia/Riyadh")
        fail("منطقة التشغيل هي الرياض");
      if (key === STAGE_LIMITS_KEY && !isStageLimits(value))
        fail("مدة كل حالة عدد أيام صحيح من 1 إلى 365");
      if (
        key === "backupPolicy" &&
        value &&
        typeof value === "object" &&
        Object.keys(value).some(k =>
          [
            "status",
            "lastRun",
            "lastSuccess",
            "verified",
            "taskUid",
            "scheduleId",
          ].includes(k)
        )
      )
        fail("حالة تنفيذ النسخ الاحتياطية تضبطها الخدمة لا الإعدادات");
      await tx
        .insert(opsSettings)
        .values({ key, value })
        .onDuplicateKeyUpdate({ set: { value, updatedAt: new Date() } });
    }
    return { success: true as const };
  });
}
/** Both claiming and changing administrators lock the same permanent singleton row. */
async function lockAdminGate(tx: Tx) {
  await tx
    .insert(opsSettings)
    .values({ key: "adminGate", value: {} })
    .onDuplicateKeyUpdate({ set: { key: "adminGate" } });
  await tx
    .select()
    .from(opsSettings)
    .where(eq(opsSettings.key, "adminGate"))
    .for("update");
}
export function matchesSetupCode(code: string, storedHash: unknown): boolean {
  if (typeof storedHash !== "string" || !/^[a-f0-9]{64}$/i.test(storedHash))
    return false;
  return timingSafeEqual(
    createHash("sha256").update(code).digest(),
    Buffer.from(storedHash, "hex")
  );
}
export async function claimAdmin(
  user: OpsActor,
  code: string
): Promise<{ success: true }> {
  if (typeof code !== "string" || code.length < 8 || code.length > 512)
    fail("رمز التهيئة غير صحيح", "FORBIDDEN");
  const db = await opsDb();
  return db.transaction(async tx => {
    await lockAdminGate(tx);
    const actual = await authenticatedActor(user, tx, true);
    const settings = await tx
      .select()
      .from(opsSettings)
      .where(
        inArray(opsSettings.key, ["initialAdminHash", "initialAdminConsumed"])
      )
      .for("update");
    const map = Object.fromEntries(settings.map(r => [r.key, r.value]));
    const admins = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, "admin"))
      .limit(1)
      .for("update");
    if (
      admins.length ||
      map.initialAdminConsumed ||
      !matchesSetupCode(code, map.initialAdminHash)
    )
      fail("التهيئة غير متاحة أو الرمز غير صحيح", "FORBIDDEN");
    await tx
      .update(users)
      .set({ role: "admin", active: true, updatedAt: new Date() })
      .where(eq(users.id, actual.id));
    await tx
      .insert(opsSettings)
      .values({
        key: "initialAdminConsumed",
        value: { userId: actual.id, consumedAt: new Date().toISOString() },
      })
      .onDuplicateKeyUpdate({
        set: {
          value: { userId: actual.id, consumedAt: new Date().toISOString() },
        },
      });
    // Remove the verifier after consumption; reseeding is forbidden by the seed script.
    await tx.delete(opsSettings).where(eq(opsSettings.key, "initialAdminHash"));
    return { success: true };
  });
}
export async function setOpsUser(
  user: OpsActor,
  input: {
    id: number;
    role: "admin" | "user";
    active: boolean;
    employeeId?: string | null;
  }
) {
  const db = await opsDb();
  return db.transaction(async tx => {
    await lockAdminGate(tx);
    const actual = await authenticatedActor(user, tx, true);
    requireOpsAdmin(actual);
    const [target] = await tx
      .select()
      .from(users)
      .where(eq(users.id, input.id))
      .limit(1)
      .for("update");
    if (!target) fail("المستخدم غير موجود", "NOT_FOUND");
    const employeeId =
      input.employeeId === undefined ? target.employeeId : input.employeeId;
    if (employeeId) await entity(tx, employeeId, "employee");
    if (input.active && input.role !== "admin" && !employeeId)
      fail("يجب ربط المستخدم الموظف بملف موظف قبل تفعيله");
    if (
      target.role === "admin" &&
      target.active &&
      (input.role !== "admin" || !input.active)
    ) {
      const admins = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.role, "admin"), eq(users.active, true)))
        .for("update");
      if (admins.length <= 1)
        fail("لا يمكن تعطيل أو تخفيض صلاحية آخر مدير نشط", "CONFLICT");
    }
    if (employeeId) {
      const links = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.employeeId, employeeId));
      if (links.some(r => r.id !== target.id))
        fail("ملف الموظف مرتبط بمستخدم آخر", "CONFLICT");
    }
    await tx
      .update(users)
      .set({
        role: input.role,
        active: input.active,
        employeeId,
        updatedAt: new Date(),
      })
      .where(eq(users.id, target.id));
    await tx.insert(opsSettings).values({
      key: `userAdmission:${target.id}:${randomUUID()}`,
      value: {
        actorId: actual.id,
        at: new Date().toISOString(),
        before: toOpsUser(target),
        after: { role: input.role, active: input.active, employeeId },
      },
    });
    return { success: true as const };
  });
}
