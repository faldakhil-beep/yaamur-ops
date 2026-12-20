import { createHash, randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  opsAudit,
  opsImportBatches,
  opsRecords,
  opsSettings,
  users,
} from "../drizzle/schema";
import { ENTITY_KINDS, type EntityKind, type OpsRecord } from "../shared/ops";
import { protectedProcedure, router } from "./_core/trpc";
import {
  authenticatedActor,
  assetUniqueKey,
  isIsoDate,
  opsDb,
  requireAdmission,
  requireOpsAdmin,
  serializeRecord,
  type OpsActor,
} from "./ops-service";

type Db = Awaited<ReturnType<typeof opsDb>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type ImportError = { row: number; reason: string };
type MissingFile = {
  row: number;
  recordId: string;
  sourceId: string;
  fileName: string | null;
  url: string | null;
  reason: string;
  metadata: any;
};
type Candidate = {
  row: number;
  sourceId: string;
  original: any;
  record: OpsRecord;
  attachments: any[];
  duplicate: boolean;
};
type Validation = {
  valid: Candidate[];
  errors: ImportError[];
  duplicates: number;
  skippedIds: string[];
  total: number;
  missingFiles: MissingFile[];
  idMap: Record<string, string>;
};
const relationKinds: Record<string, EntityKind> = {
  institutionId: "institution",
  institutionIds: "institution",
  mosqueId: "mosque",
  mosqueIds: "mosque",
  visitedMosqueIds: "mosque",
  assigneeId: "employee",
  assigneeIds: "employee",
  employeeId: "employee",
  employeeIds: "employee",
  taskId: "task",
  taskIds: "task",
  visitId: "visit",
  visitIds: "visit",
  scheduleId: "schedule",
  scheduleIds: "schedule",
  maintenanceId: "maintenance",
  maintenanceIds: "maintenance",
  requestId: "maintenance",
  requestIds: "maintenance",
  newRequestIds: "maintenance",
  productId: "product",
  productIds: "product",
  balanceId: "balance",
  balanceIds: "balance",
  supplyId: "supply",
  supplyIds: "supply",
  movementId: "movement",
  movementIds: "movement",
  reportId: "report",
  reportIds: "report",
  sourceReportIds: "report",
  assetId: "asset",
  assetIds: "asset",
};
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const naturalId = (kind: EntityKind, source: string, id: string) =>
  "import_" + hash(JSON.stringify([kind, source, id])).slice(0, 56);
const keyOf = (kind: string, id: string) => JSON.stringify([kind, id]);
const plain = (value: any) =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  !(value instanceof Date);
const clone = (value: any) => JSON.parse(JSON.stringify(value));
const stable = (value: any): string =>
  JSON.stringify(value, (_key, v) =>
    plain(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(key => [key, v[key]])
        )
      : v
  );
function text(
  value: any,
  label: string,
  max: number,
  required = false
): string | null {
  if (value === null || value === undefined || value === "") {
    if (required) throw new Error(`${label} مفقود؛ لا يُستنتج من بيانات أخرى.`);
    return null;
  }
  if (typeof value !== "string" && typeof value !== "number")
    throw new Error(`${label} يجب أن يكون نصًا أو معرّفًا رقميًا صريحًا.`);
  const result = String(value).trim();
  if ((required && !result) || result.length > max)
    throw new Error(`${label} مطلوب وبحد أقصى ${max} حرفًا.`);
  return result || null;
}
function sourceTimestamp(
  value: any,
  label: string,
  required = false
): string | null {
  if (value === null || value === undefined || value === "") {
    if (required)
      throw new Error(`${label} الأصلي مطلوب؛ لا يُستبدل بوقت الاستيراد.`);
    return null;
  }
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime()))
      throw new Error(`${label} غير صالح.`);
    return value.toISOString();
  }
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value
    )
  )
    throw new Error(
      `${label} يجب أن يكون وقت ISO صريحًا مع المنطقة الزمنية، وليس رقم Excel تسلسليًا.`
    );
  if (!isIsoDate(value.slice(0, 10)))
    throw new Error(`${label} يحتوي تاريخًا غير صحيح.`);
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) throw new Error(`${label} غير صالح.`);
  return time.toISOString();
}
function day(value: any, label: string): string | null {
  if (value == null || value === "") return null;
  if (!isIsoDate(value))
    throw new Error(`${label} يجب أن يكون تاريخًا حقيقيًا YYYY-MM-DD.`);
  return value;
}
function link(value: any): string | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    )
      return null;
    return value;
  } catch {
    return null;
  }
}
function attachmentsOf(row: any, data: any): any[] {
  const combined: any[] = [];
  for (const [label, value] of [
    ["attachments", row.attachments],
    ["files", row.files],
    ["data.attachments", data.attachments],
    ["data.originalAttachments", data.originalAttachments],
    ["data.images", data.images],
    ["data.completionImages", data.completionImages],
  ] as const) {
    if (value == null) continue;
    if (!Array.isArray(value))
      throw new Error(
        `فهرس ${label} يجب أن يكون مصفوفة من بيانات الملفات الأصلية.`
      );
    for (const item of value) {
      if (typeof item === "string") {
        if (!item.trim()) throw new Error(`مرجع مرفق فارغ في ${label}.`);
        combined.push(link(item) ? { url: item } : { sourceReference: item });
      } else if (plain(item)) {
        if (["bytes", "base64", "content"].some(key => item[key] != null))
          throw new Error(
            `استيراد ${label} يقبل فهرس الملفات فقط؛ ارفع بايتات المرفقات من ملف السجل.`
          );
        const raw = item.url ?? item.link ?? item.originalUrl;
        if (raw != null && raw !== "" && !link(raw))
          throw new Error(`رابط مرفق ${label} غير صالح أو يحتوي بيانات دخول.`);
        combined.push(clone(item));
      } else throw new Error(`عنصر غير صالح في ${label}.`);
    }
  }
  return [...new Map(combined.map(item => [stable(item), item])).values()];
}
function sourceIdOf(row: any): string {
  return text(
    row.sourceId ?? row.data?.sourceId ?? row.id,
    "المعرّف الأصلي",
    500,
    true
  )!;
}
function missingFor(candidate: Candidate): MissingFile[] {
  return candidate.attachments.map(metadata => ({
    row: candidate.row,
    recordId: candidate.record.id,
    sourceId: candidate.sourceId,
    fileName: text(metadata.fileName ?? metadata.name, "اسم الملف", 500),
    url: link(metadata.url ?? metadata.link ?? metadata.originalUrl),
    reason: link(metadata.url ?? metadata.link ?? metadata.originalUrl)
      ? "رابط المصدر محفوظ؛ لم تُنقل بايتات الملف ولم تُختبر صلاحية الوصول إليه."
      : "بيانات ملف أصلية دون رابط متاح؛ بايتات الملف غير مقدمة ولم تُنقل.",
    metadata,
  }));
}
function candidateFor(
  input: any,
  row: number,
  sourceName: string,
  actor: OpsActor,
  now: string
): Candidate {
  if (!plain(input))
    throw new Error("الصف يجب أن يكون كائن سجل، وليس قيمة أو مصفوفة.");
  const original = clone(input),
    kind = original.kind as EntityKind;
  if (!ENTITY_KINDS.includes(kind)) throw new Error("نوع السجل kind غير صحيح.");
  if (original.data != null && !plain(original.data))
    throw new Error("حقل data يجب أن يكون كائن JSON.");
  const business = original.data || {},
    sourceId = sourceIdOf(original);
  for (const origin of [original.sourceName, business.sourceName])
    if (origin != null && String(origin).trim() !== sourceName)
      throw new Error(
        "اسم المصدر في الصف لا يطابق مصدر الدفعة؛ لا تُخلط مصادر متعددة."
      );
  const createdAt = sourceTimestamp(original.createdAt, "وقت الإنشاء", true)!,
    updatedAt = sourceTimestamp(original.updatedAt, "وقت آخر تحديث", true)!;
  const originalAttachments = attachmentsOf(original, business);
  const reserved = new Set([
    "id",
    "sourceId",
    "sourceName",
    "kind",
    "name",
    "status",
    "priority",
    "institutionId",
    "mosqueId",
    "assigneeId",
    "date",
    "dueDate",
    "completedAt",
    "createdAt",
    "updatedAt",
    "archivedAt",
    "createdBy",
    "data",
    "attachments",
    "files",
  ]);
  const extra = Object.fromEntries(
    Object.entries(original).filter(([key]) => !reserved.has(key))
  );
  const record: OpsRecord = {
    id: naturalId(kind, sourceName, sourceId),
    kind,
    name: text(original.name, "اسم السجل", 500, true)!,
    status: text(original.status, "الحالة الأصلية", 100, true)!,
    priority: text(original.priority, "الأولوية", 40) || "",
    institutionId: original.institutionId ?? null,
    mosqueId: original.mosqueId ?? null,
    assigneeId: original.assigneeId ?? null,
    date: day(original.date, "تاريخ السجل"),
    dueDate: day(original.dueDate, "موعد التنفيذ"),
    completedAt: sourceTimestamp(original.completedAt, "وقت الإنجاز"),
    data: {
      ...business,
      sourceId,
      sourceName,
      sourceFields: {
        ...(plain(business.sourceFields) ? business.sourceFields : {}),
        ...extra,
      },
      originalAttachments,
      importProvenance: {
        actorId: actor.id,
        actorName: actor.name,
        importedAt: now,
        sourceCreatedBy: original.createdBy ?? null,
        originalId: original.id ?? null,
        originalDataSourceId: business.sourceId ?? null,
        sourceCreatedAt: original.createdAt,
        sourceUpdatedAt: original.updatedAt,
        sourceCompletedAt: original.completedAt ?? null,
        sourceArchivedAt: original.archivedAt ?? null,
      },
    },
    createdBy: actor.id,
    createdAt,
    updatedAt,
    archivedAt: sourceTimestamp(original.archivedAt, "وقت الأرشفة"),
  };
  if (kind === "mosque" && !record.institutionId)
    throw new Error("المسجد يحتاج معرّف مؤسسته الأصلي.");
  if (["task", "visit", "schedule"].includes(kind) && !record.assigneeId)
    throw new Error(
      "السجل يحتاج معرّف سجل الموظف الأصلي وليس رقم حساب المستخدم."
    );
  if (kind === "task" && !record.dueDate && !record.date)
    throw new Error("المهمة تحتاج تاريخ التنفيذ الأصلي في date أو dueDate.");
  if (kind === "visit" && !record.date)
    throw new Error("الزيارة تحتاج تاريخها الأصلي.");
  if (
    ["maintenance", "balance", "movement", "supply"].includes(kind) &&
    !record.mosqueId
  )
    throw new Error("السجل يحتاج معرّف المسجد الأصلي.");
  if (["balance", "movement"].includes(kind) && !business.productId)
    throw new Error("رصيد المخزون أو الحركة يحتاج معرّف المنتج الأصلي.");
  if (
    kind === "balance" &&
    (!Number.isFinite(Number(business.quantity)) ||
      business.quantity === null ||
      business.quantity === "" ||
      Number(business.quantity) < 0)
  )
    throw new Error("رصيد المخزون الأصلي يجب أن يكون عددًا غير سالب.");
  for (const field of ["quantity", "before", "after"])
    if (
      kind === "movement" &&
      business[field] != null &&
      !Number.isFinite(Number(business[field]))
    )
      throw new Error(`حقل ${field} في الحركة ليس عددًا صالحًا.`);
  if (kind === "supply" && record.status === "معتمد") {
    // Guard against replaying a historical supply through the normal approval service.
    record.data.sourceFields.originalStockApplied =
      business.stockApplied ?? null;
    record.data.stockApplied = true;
    record.data.importProvenance.preventStockReplay = true;
  }
  const result = {
    row,
    sourceId,
    original,
    record,
    attachments: originalAttachments,
    duplicate: false,
  };
  record.data.missingFiles = missingFor(result);
  return result;
}

/** Resolve originals using (kind, source, source ID), never array order or account user IDs. */
function validate(
  sourceName: string,
  inputs: any[],
  existing: OpsRecord[],
  actor: OpsActor,
  now: string
): Validation {
  const errors: ImportError[] = [],
    candidates: Candidate[] = [],
    seen = new Map<string, Candidate>(),
    skippedIds: string[] = [];
  let duplicates = 0;
  const local = new Map(existing.map(record => [record.id, record]));
  const originalMap = new Map<string, OpsRecord>();
  for (const record of existing)
    if (record.data.sourceName === sourceName && record.data.sourceId != null)
      originalMap.set(keyOf(record.kind, String(record.data.sourceId)), record);
  inputs.forEach((input, index) => {
    try {
      const candidate = candidateFor(input, index + 1, sourceName, actor, now),
        key = keyOf(candidate.record.kind, candidate.sourceId),
        earlier = seen.get(key);
      if (earlier) {
        if (stable(earlier.original) !== stable(candidate.original))
          throw new Error(
            "المعرّف مكرر في الدفعة بقيم متعارضة؛ حدّد النسخة الأصلية المعتمدة."
          );
        duplicates++;
        skippedIds.push(candidate.record.id);
        return;
      }
      seen.set(key, candidate);
      const saved = originalMap.get(key),
        collision = local.get(candidate.record.id);
      if (
        collision &&
        !(
          collision.data.sourceName === sourceName &&
          String(collision.data.sourceId) === candidate.sourceId &&
          collision.kind === candidate.record.kind
        )
      )
        throw new Error("تعارض المعرّف المحدد مع سجل مختلف.");
      if (saved) {
        candidate.record.id = saved.id;
        candidate.duplicate = true;
        duplicates++;
        skippedIds.push(saved.id);
      }
      candidates.push(candidate);
    } catch (e: any) {
      errors.push({ row: index + 1, reason: e.message || "صف غير صالح." });
    }
  });
  for (const candidate of candidates)
    if (!candidate.duplicate)
      originalMap.set(
        keyOf(candidate.record.kind, candidate.sourceId),
        candidate.record
      );
  const failed = new Set<number>();
  const recordsById = new Map(
    [
      ...existing,
      ...candidates.filter(c => !c.duplicate).map(c => c.record),
    ].map(r => [r.id, r])
  );
  function resolve(value: any, kind: EntityKind, field: string): string | null {
    if (value == null || value === "") return null;
    if (plain(value)) {
      if (value.kind != null && value.kind !== kind)
        throw new Error(`نوع المرجع ${field} لا يطابق ${kind}.`);
      if (value.sourceName != null && value.sourceName !== sourceName)
        throw new Error(`مرجع ${field} يشير إلى مصدر أجنبي غير مسموح.`);
      value = value.sourceId ?? value.id;
    }
    const sourceId = text(value, `مرجع ${field}`, 500, true)!;
    const original = originalMap.get(keyOf(kind, sourceId));
    if (original) return original.id;
    const direct = recordsById.get(sourceId);
    if (direct) {
      if (direct.kind !== kind)
        throw new Error(`مرجع ${field} نوعه ${direct.kind} وليس ${kind}.`);
      if (direct.data.sourceName && direct.data.sourceName !== sourceName)
        throw new Error(
          `مرجع ${field} مرتبط بمصدر أجنبي؛ قدّمه في حصر المصدر الحالي.`
        );
      return direct.id;
    }
    if (
      [...originalMap.entries()].some(
        ([_key, r]) => String(r.data.sourceId) === sourceId && r.kind !== kind
      )
    )
      throw new Error(`مرجع ${field} موجود لكن نوعه لا يطابق ${kind}.`);
    throw new Error(
      `مرجع ${field} (${sourceId}) غير موجود في الدفعة أو المصدر الحالي؛ لن تُنشأ علاقة وهمية.`
    );
  }
  function relations(value: any, path = "data"): any {
    if (Array.isArray(value))
      return value.map((v, i) => relations(v, `${path}[${i}]`));
    if (!plain(value)) return value;
    const output: Record<string, any> = {};
    for (const [key, item] of Object.entries(value)) {
      // Provenance, original source fields and attachment metadata are immutable source evidence, not operational links.
      if (
        [
          "sourceFields",
          "importProvenance",
          "originalAttachments",
          "attachments",
          "missingFiles",
          "history",
        ].includes(key)
      ) {
        output[key] = item;
        continue;
      }
      const expected = relationKinds[key];
      if (expected) {
        if (key.endsWith("Ids")) {
          if (item != null && !Array.isArray(item))
            throw new Error(`${path}.${key} يجب أن يكون مصفوفة معرّفات.`);
          output[key] =
            item == null
              ? item
              : (item as any[]).map(ref =>
                  resolve(ref, expected, `${path}.${key}`)
                );
        } else output[key] = resolve(item, expected, `${path}.${key}`);
      } else output[key] = relations(item, `${path}.${key}`);
    }
    return output;
  }
  for (const candidate of candidates) {
    if (candidate.duplicate) continue;
    try {
      const record = candidate.record;
      record.institutionId = resolve(
        record.institutionId,
        "institution",
        "institutionId"
      );
      record.mosqueId = resolve(record.mosqueId, "mosque", "mosqueId");
      record.assigneeId = resolve(record.assigneeId, "employee", "assigneeId");
      record.data = relations(record.data);
      if (record.mosqueId && record.institutionId) {
        const mosque = recordsById.get(record.mosqueId);
        const institution = mosque?.institutionId
          ? resolve(mosque.institutionId, "institution", "مؤسسة المسجد")
          : null;
        if (institution && institution !== record.institutionId)
          throw new Error("المسجد لا يتبع المؤسسة المحددة في السجل الأصلي.");
      }
      if (record.kind === "asset") {
        const key = assetUniqueKey(record.data.assetCode);
        const other = [
          ...existing,
          ...candidates.filter(c => c !== candidate).map(c => c.record),
        ].find(
          r =>
            r.kind === "asset" &&
            r.id !== record.id &&
            typeof r.data.assetCode === "string" &&
            assetUniqueKey(r.data.assetCode) === key
        );
        if (other)
          throw new Error(
            "الرقم التعريفي الأصلي للأصل مكرر، بما في ذلك الأرشيف؛ يلزم مطابقة المصدر قبل الاستيراد."
          );
      }
      if (record.kind === "balance") {
        const other = [
          ...existing,
          ...candidates.filter(c => c !== candidate).map(c => c.record),
        ].find(
          r =>
            r.kind === "balance" &&
            r.mosqueId === record.mosqueId &&
            r.data.productId === record.data.productId &&
            r.id !== record.id
        );
        if (other)
          throw new Error(
            "يوجد رصيد آخر للمسجد والمنتج نفسيهما؛ لا يُسمح بإنشاء رصيد تاريخي موازٍ أو الكتابة فوق الرصيد الحالي."
          );
      }
    } catch (e: any) {
      failed.add(candidate.row);
      errors.push({
        row: candidate.row,
        reason: e.message || "علاقة غير صالحة.",
      });
    }
  }
  // Propagate invalid dependency errors so preview cannot call a dependent row valid.
  let changed = true;
  while (changed) {
    changed = false;
    const invalidIds = new Set(
      candidates.filter(c => failed.has(c.row)).map(c => c.record.id)
    );
    for (const candidate of candidates) {
      if (candidate.duplicate || failed.has(candidate.row)) continue;
      const serialized = JSON.stringify([
        candidate.record.institutionId,
        candidate.record.mosqueId,
        candidate.record.assigneeId,
        candidate.record.data,
      ]);
      if ([...invalidIds].some(id => serialized.includes(JSON.stringify(id)))) {
        failed.add(candidate.row);
        errors.push({
          row: candidate.row,
          reason: "السجل مرتبط بصف مصدر مرفوض؛ صحّح السجل المشار إليه أولًا.",
        });
        changed = true;
      }
    }
  }
  const valid = candidates.filter(c => !c.duplicate && !failed.has(c.row));
  return {
    valid,
    errors: errors.sort((a, b) => a.row - b.row),
    duplicates,
    skippedIds,
    total: inputs.length,
    missingFiles: candidates
      .filter(c => !failed.has(c.row))
      .flatMap(missingFor),
    idMap: Object.fromEntries(
      candidates
        .filter(c => !failed.has(c.row))
        .map(c => [keyOf(c.record.kind, c.sourceId), c.record.id])
    ),
  };
}
function inventory(
  records: OpsRecord[],
  sourceName: string
): Record<string, number> {
  const scoped = records.filter(r => r.data.sourceName === sourceName);
  const counts: Record<string, number> = Object.fromEntries(
    ENTITY_KINDS.map(kind => [kind, scoped.filter(r => r.kind === kind).length])
  );
  counts.records = scoped.length;
  counts.attachments = scoped.reduce(
    (sum, r) =>
      sum +
      (Array.isArray(r.data.originalAttachments)
        ? r.data.originalAttachments.length
        : 0),
    0
  );
  counts.transferredFiles = 0;
  return counts;
}
function countErrors(
  counts: Record<string, number>,
  expected?: Record<string, number>
): ImportError[] {
  const result: ImportError[] = [];
  for (const [kind, total] of Object.entries(expected || {})) {
    if (counts[kind] !== total)
      result.push({
        row: 0,
        reason: `مطابقة ${kind}: المصدر ${total}، المحفوظ ${counts[kind] ?? 0}. لم يُعتمد الترحيل.`,
      });
  }
  if (expected?.attachments && expected.attachments > 0)
    result.push({
      row: 0,
      reason: `المصدر يضم ${expected.attachments} مرفقًا؛ لم تُنقل بايتات الملفات في استيراد البيانات. مطابقة المرفقات غير مكتملة.`,
    });
  return result;
}
function values(record: OpsRecord): typeof opsRecords.$inferInsert {
  return {
    ...record,
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
    completedAt: record.completedAt ? new Date(record.completedAt) : null,
    archivedAt: record.archivedAt ? new Date(record.archivedAt) : null,
    // Balances must participate in the same natural-key guarantee as normal stock operations.
    uniqueKey:
      record.kind === "asset"
        ? assetUniqueKey(record.data.assetCode)
        : record.kind === "balance"
          ? `balance:${record.mosqueId}:${record.data.productId}`
          : `import:${hash(JSON.stringify([record.kind, record.data.sourceName, record.data.sourceId]))}`,
  };
}
async function actorFor(user: OpsActor, db: Db | Tx, lock = false) {
  const actor = await authenticatedActor(user, db, lock);
  requireAdmission(actor);
  requireOpsAdmin(actor);
  return actor;
}
async function persistBatch(
  tx: Tx,
  actor: OpsActor,
  source: string,
  batchId: string,
  validation: Validation,
  counts: Record<string, number>,
  errors: ImportError[],
  imported: number,
  expected?: Record<string, number>,
  extra: Record<string, any> = {}
) {
  const stamp = new Date();
  await tx.insert(opsImportBatches).values({
    id: batchId,
    source,
    status: errors.length
      ? imported
        ? "بانتظار المطابقة — أخطاء حصر"
        : "مرفوضة — لم تُحفظ سجلات"
      : "بانتظار اعتماد المصدر والملفات",
    importedRecords: imported,
    importedFiles: 0,
    createdBy: actor.id,
    createdAt: stamp,
    updatedAt: stamp,
    data: {
      sourceName: source,
      total: validation.total,
      imported,
      skipped: validation.duplicates,
      skippedIds: validation.skippedIds,
      counts,
      expectedCounts: expected ?? null,
      errors,
      countMismatches: errors.filter(e => e.row === 0),
      missingFiles: validation.missingFiles,
      idMap: validation.idMap,
      importActor: { id: actor.id, name: actor.name },
      startedAt: extra.startedAt ?? stamp.toISOString(),
      finishedAt: stamp.toISOString(),
      sourceInventoryProvided: !!expected && Object.keys(expected).length > 0,
      attachmentsBytesTransferred: 0,
      completed: false,
      blockedReason:
        "لم تُثبت مطابقة الحصر الكامل للمنصة القديمة وبايتات المرفقات الأصلية؛ حفظ الدفعة ليس اعتمادًا للترحيل.",
      ...extra,
    },
  });
  const batches = await tx
    .select({
      records: opsImportBatches.importedRecords,
      files: opsImportBatches.importedFiles,
    })
    .from(opsImportBatches);
  const migration = {
    status: "بانتظار حصر المصدر ومطابقة الملفات",
    importedRecords: batches.reduce((sum, b) => sum + b.records, 0),
    importedFiles: batches.reduce((sum, b) => sum + b.files, 0),
    notes:
      "السجلات المستوردة محفوظة مع المصدر؛ الدخول إلى النظام السابق أو تصديره الكامل وحصره وملفاته ما زال مطلوبًا. لا يعني استيراد الروابط نقل الملفات أو اكتمال الترحيل.",
  };
  await tx
    .insert(opsSettings)
    .values({ key: "migration", value: migration })
    .onDuplicateKeyUpdate({ set: { value: migration, updatedAt: stamp } });
}

const sourceName = z.string().trim().min(1).max(500);
const rows = z
  .array(z.any())
  .min(1, "لا توجد سجلات فعلية للاستيراد")
  .max(10000, "قسّم المصدر إلى دفعات لا تتجاوز 10000 صف")
  .refine(value => {
    try {
      return Buffer.byteLength(JSON.stringify(value)) <= 16 * 1024 * 1024;
    } catch {
      return false;
    }
  }, "دفعة الاستيراد أكبر من 16 ميجابايت أو لا تحتوي JSON صالحًا");
const expectedCounts = z
  .record(z.string(), z.number().int().min(0))
  .refine(
    value =>
      Object.keys(value).every(key =>
        [...ENTITY_KINDS, "records", "attachments"].includes(key as any)
      ),
    "مفاتيح الحصر يجب أن تكون kind أو records أو attachments"
  )
  .optional();
export const migrationRouter = router({
  preview: protectedProcedure
    .input(z.object({ sourceName, rows }).strict())
    .mutation(async ({ ctx, input }) => {
      const db = await opsDb(),
        actor = await actorFor(ctx.user, db);
      const existing = (await db.select().from(opsRecords)).map(
        serializeRecord
      );
      const checked = validate(
        input.sourceName,
        input.rows,
        existing,
        actor,
        new Date().toISOString()
      );
      return {
        validRows: checked.valid.map(c => ({
          ...c.record,
          sourceId: c.sourceId,
        })),
        errors: checked.errors,
        duplicates: checked.duplicates,
        total: checked.total,
      };
    }),
  commit: protectedProcedure
    .input(z.object({ sourceName, rows, expectedCounts }).strict())
    .mutation(async ({ ctx, input }) => {
      const db = await opsDb(),
        batchId = randomUUID(),
        startedAt = new Date().toISOString();
      // Authorization precedes both successful writes and failed-attempt history.
      await actorFor(ctx.user, db);
      try {
        return await db.transaction(async tx => {
          const actor = await actorFor(ctx.user, tx, true);
          // Persisted source mutex: concurrent imports by different administrators serialize.
          const lockKey =
            "migrationLock:" + hash(input.sourceName).slice(0, 50);
          await tx
            .insert(opsSettings)
            .values({ key: lockKey, value: { sourceName: input.sourceName } })
            .onDuplicateKeyUpdate({ set: { updatedAt: new Date() } });
          await tx
            .select()
            .from(opsSettings)
            .where(eq(opsSettings.key, lockKey))
            .for("update");
          const existing = (
            await tx.select().from(opsRecords).for("update")
          ).map(serializeRecord);
          const checked = validate(
            input.sourceName,
            input.rows,
            existing,
            actor,
            startedAt
          );
          if (checked.errors.length) {
            const counts = inventory(existing, input.sourceName);
            await persistBatch(
              tx,
              actor,
              input.sourceName,
              batchId,
              checked,
              counts,
              checked.errors,
              0,
              input.expectedCounts,
              { startedAt, transactionRolledBack: false }
            );
            return {
              imported: 0,
              skipped: checked.duplicates,
              errors: checked.errors,
              counts,
              batchId,
            };
          }
          // Insert all identities without FKs, then restore validated references. This permits cycles and input order independence.
          for (const candidate of checked.valid) {
            const record = candidate.record;
            await tx.insert(opsRecords).values({
              ...values(record),
              institutionId: null,
              mosqueId: null,
              assigneeId: null,
            });
          }
          for (const candidate of checked.valid) {
            const record = candidate.record;
            await tx
              .update(opsRecords)
              .set({
                institutionId: record.institutionId,
                mosqueId: record.mosqueId,
                assigneeId: record.assigneeId,
                updatedAt: new Date(record.updatedAt),
              })
              .where(eq(opsRecords.id, record.id));
            await tx.insert(opsAudit).values({
              recordId: record.id,
              actorId: actor.id,
              actorName: actor.name ?? `مستخدم ${actor.id}`,
              action: "import:source",
              note: `استيراد سجل أصلي من ${input.sourceName} (${candidate.sourceId})؛ أوقات المصدر محفوظة، وفهرس المرفقات لا يمثل نقل بايتاتها.`,
              before: null,
              after: {
                record,
                import: {
                  batchId,
                  sourceName: input.sourceName,
                  sourceId: candidate.sourceId,
                  actorId: actor.id,
                  at: startedAt,
                },
              },
              createdAt: new Date(startedAt),
            });
          }
          const counts = inventory(
              [...existing, ...checked.valid.map(c => c.record)],
              input.sourceName
            ),
            errors = countErrors(counts, input.expectedCounts);
          await persistBatch(
            tx,
            actor,
            input.sourceName,
            batchId,
            checked,
            counts,
            errors,
            checked.valid.length,
            input.expectedCounts,
            { startedAt, transactionRolledBack: false }
          );
          return {
            imported: checked.valid.length,
            skipped: checked.duplicates,
            errors,
            counts,
            batchId,
          };
        });
      } catch (error) {
        // Never conceal partial loss: the transaction is rolled back; persist a separate, explicit failed batch.
        if (
          error instanceof TRPCError &&
          ["UNAUTHORIZED", "FORBIDDEN"].includes(error.code)
        )
          throw error;
        const errors: ImportError[] = [
          {
            row: 0,
            reason:
              "تعذر حفظ الدفعة في قاعدة البيانات؛ تراجعت المعاملة كاملة ولم تُحفظ سجلات منها. راجع توفر قاعدة البيانات والتعارضات قبل إعادة المحاولة.",
          },
        ];
        return db.transaction(async tx => {
          const actor = await actorFor(ctx.user, tx, true);
          const existing = (await tx.select().from(opsRecords)).map(
              serializeRecord
            ),
            checked = validate(
              input.sourceName,
              input.rows,
              existing,
              actor,
              startedAt
            ),
            counts = inventory(existing, input.sourceName);
          await persistBatch(
            tx,
            actor,
            input.sourceName,
            batchId,
            checked,
            counts,
            errors,
            0,
            input.expectedCounts,
            {
              startedAt,
              transactionRolledBack: true,
              errorCode:
                error instanceof TRPCError
                  ? error.code
                  : "DATABASE_TRANSACTION_FAILED",
            }
          );
          return {
            imported: 0,
            skipped: checked.duplicates,
            errors,
            counts,
            batchId,
          };
        });
      }
    }),
  history: protectedProcedure.query(async ({ ctx }) => {
    const db = await opsDb();
    await actorFor(ctx.user, db);
    const batches = await db
      .select({ batch: opsImportBatches, actorName: users.name })
      .from(opsImportBatches)
      .leftJoin(users, eq(users.id, opsImportBatches.createdBy))
      .orderBy(desc(opsImportBatches.createdAt));
    return batches.map(({ batch, actorName }) => ({
      ...batch,
      actorName,
      createdAt: batch.createdAt.toISOString(),
      updatedAt: batch.updatedAt.toISOString(),
    }));
  }),
});
