/**
 * Finance ledger: wallets per institution, invoices (expense) and deposits (funding).
 * Rules live in shared/finance.ts; every write is re-authorized against the DB actor inside
 * its transaction, and audited.
 */
import { eq, inArray } from "drizzle-orm";
import { opsFiles, opsRecords } from "../drizzle/schema";
import {
  EXPENSE_CATEGORIES,
  EXPENSE_PENDING,
  EXPENSE_RECORDED,
  FUNDING_TYPES,
  checkAmount,
  fromHalalas,
  hasFinancePermission,
  linkedInvoicesTotal,
  toHalalas,
  unequalShares,
} from "../shared/finance";
import { isExecutiveProfile, todayRiyadh, type OpsRecord } from "../shared/ops";
import {
  activeProfileOf,
  auditIn,
  authenticatedActor,
  entity,
  fail,
  isIsoDate,
  lockedRow,
  newRecord,
  opsDb,
  persist,
  requireAdmission,
  serializeRecord,
  type Executor,
  type OpsActor,
} from "./ops-service";

/** Admin, or an active employee profile granted the finance permission. */
async function financeActor(db: Executor, user: OpsActor, lock = false) {
  const actual = await authenticatedActor(user, db, lock);
  requireAdmission(actual);
  if (actual.role === "admin") return actual;
  const profile = await activeProfileOf(db, actual);
  // Executive director reads the ledger; the router refuses every finance write for them.
  if (isExecutiveProfile(profile)) return actual;
  if (!hasFinancePermission(profile))
    fail("لا تملك صلاحية المالية؛ اطلبها من المدير", "FORBIDDEN");
  return actual;
}

const text = (v: unknown, max: number, field: string, required = false) => {
  const s = typeof v === "string" ? v.trim() : v == null ? "" : fail(`${field} غير صحيح`);
  if (required && !s) fail(`${field} مطلوب`);
  if (s.length > max) fail(`${field} بحد أقصى ${max} حرف`);
  return s;
};
const amountOf = (v: unknown, allowNegative = false) => {
  const problem = checkAmount(v, allowNegative);
  if (problem) fail(problem);
  return fromHalalas(toHalalas(v)!);
};
const dateOf = (v: unknown) => {
  if (!isIsoDate(v)) fail("التاريخ مطلوب بصيغة YYYY-MM-DD");
  if (v > todayRiyadh()) fail("لا يُقبل تاريخ في المستقبل");
  return v;
};

export interface FinanceOverview {
  canFund: boolean;
  institutions: { id: string; name: string }[];
  mosques: { id: string; name: string; institutionId: string | null }[];
  maintenance: { id: string; name: string; mosqueId: string | null; code: string | null; status: string }[];
  entries: OpsRecord[];
  files: Record<string, number>;
}

export async function financeOverview(user: OpsActor): Promise<FinanceOverview> {
  const db = await opsDb();
  const actual = await financeActor(db, user);
  const rows = (
    await db
      .select()
      .from(opsRecords)
      .where(
        inArray(opsRecords.kind, ["institution", "mosque", "maintenance", "expense", "funding"])
      )
  ).map(serializeRecord);
  const entries = rows.filter(r => r.kind === "expense" || r.kind === "funding");
  const ids = entries.map(r => r.id);
  const files: Record<string, number> = {};
  if (ids.length)
    for (const f of await db
      .select({ recordId: opsFiles.recordId })
      .from(opsFiles)
      .where(inArray(opsFiles.recordId, ids)))
      files[f.recordId] = (files[f.recordId] ?? 0) + 1;
  const liveOf = (kind: string) => rows.filter(r => r.kind === kind && !r.archivedAt);
  return {
    canFund: actual.role === "admin",
    institutions: liveOf("institution").map(r => ({ id: r.id, name: r.name })),
    mosques: liveOf("mosque").map(r => ({ id: r.id, name: r.name, institutionId: r.institutionId })),
    maintenance: liveOf("maintenance").map(r => ({
      id: r.id,
      name: r.name,
      mosqueId: r.mosqueId,
      code: r.data.code ? String(r.data.code) : null,
      status: r.status,
    })),
    entries,
    files,
  };
}

export interface ExpenseInput {
  id?: string;
  institutionId?: string | null;
  mosqueId?: string | null;
  /** Several mosques sharing the amount equally, instead of mosqueId. */
  mosqueIds?: string[];
  maintenanceId?: string | null;
  date: string;
  amount: number;
  vendor: string;
  invoiceNo?: string;
  category: string;
  description?: string;
  /**
   * An amount already transferred to a service provider (owner request 2026-12-28): the admin
   * records it directly, without waiting for the invoice file. Fixed when the entry is created.
   */
  transfer?: boolean;
}

/** Confirmed invoices linked to a request set its actual cost; audited on the request. */
async function syncMaintenanceCost(
  tx: Executor,
  actor: OpsActor,
  maintenanceId: string,
  changed: OpsRecord
) {
  const request = serializeRecord(await lockedRow(tx, maintenanceId));
  if (request.kind !== "maintenance") return;
  // linkedInvoicesTotal skips cancelled (archived) and unrecorded invoices.
  const linked = (
    await tx.select().from(opsRecords).where(eq(opsRecords.kind, "expense"))
  )
    .map(serializeRecord)
    .map(r => (r.id === changed.id ? changed : r));
  if (!linked.some(r => r.id === changed.id)) linked.push(changed);
  const total = linkedInvoicesTotal(linked, maintenanceId);
  const fromInvoices = request.data.actualCostSource === "invoices";
  if (total === null && !fromInvoices) return; // never clear a cost the admin typed by hand
  const next = total === null ? null : total;
  if (request.data.actualCost === next && fromInvoices === (total !== null)) return;
  const after: OpsRecord = {
    ...request,
    data: {
      ...request.data,
      actualCost: next,
      actualCostSource: total === null ? null : "invoices",
    },
  };
  await persist(tx, after, true);
  await auditIn(
    tx,
    actor,
    request.id,
    "finance:actual-cost",
    total === null
      ? "أُلغيت الفواتير المرتبطة؛ التكلفة الفعلية بلا قيمة"
      : `التكلفة الفعلية من الفواتير المدونة: ${total} ر.س`,
    { actualCost: request.data.actualCost ?? null },
    { actualCost: next }
  );
}

export async function saveExpense(user: OpsActor, input: ExpenseInput): Promise<OpsRecord> {
  const db = await opsDb();
  return db.transaction(async tx => {
    const actor = await financeActor(tx, user, true);
    const before = input.id ? serializeRecord(await lockedRow(tx, input.id)) : null;
    if (before && before.kind !== "expense") fail("السجل ليس فاتورة");
    if (before?.archivedAt) fail("القيد ملغى ولا يجوز تعديله", "CONFLICT");
    if (before?.status === EXPENSE_RECORDED && actor.role !== "admin")
      fail("الفاتورة مدونة؛ تعديلها للمدير فقط", "FORBIDDEN");

    const transfer = before ? before.data.transfer === true : input.transfer === true;
    if (transfer && actor.role !== "admin")
      fail("تسجيل التحويلات لمزودي الخدمة للمدير فقط", "FORBIDDEN");

    const date = dateOf(input.date);
    const amount = amountOf(input.amount);
    const vendor = text(input.vendor, 300, "اسم المورد / الجهة", true);
    const invoiceNo = text(input.invoiceNo, 100, "رقم الفاتورة");
    const description = text(input.description, 2000, "الوصف");
    if (!(EXPENSE_CATEGORIES as readonly string[]).includes(input.category))
      fail("تصنيف المصروف غير صحيح");

    let institutionId = input.institutionId || null;
    const mosqueId = input.mosqueId || null;
    if (mosqueId) {
      const mosque = await entity(tx, mosqueId, "mosque");
      if (institutionId && mosque.institutionId !== institutionId)
        fail("المسجد لا يتبع المؤسسة المحددة");
      institutionId = mosque.institutionId;
    }
    if (!institutionId) fail("اختر المؤسسة (المحفظة) أو المسجد");
    await entity(tx, institutionId, "institution");
    const mosqueIds = [...new Set(input.mosqueIds ?? [])];
    if (mosqueIds.length === 1 || (mosqueIds.length && mosqueId))
      fail("اختر مسجدًا واحدًا، أو أكثر من مسجد لتوزيع المبلغ بينها");
    for (const id of mosqueIds)
      if ((await entity(tx, id, "mosque")).institutionId !== institutionId)
        fail("المسجد لا يتبع المؤسسة المحددة");
    const maintenanceId = input.maintenanceId || null;
    if (maintenanceId) {
      const request = await entity(tx, maintenanceId, "maintenance");
      if (!mosqueId || request.mosqueId !== mosqueId)
        fail("طلب الصيانة المرتبط لا يتبع المسجد المحدد");
    }

    const data: Record<string, any> = {
      ...(before?.data ?? {}),
      amount,
      vendor,
      invoiceNo: invoiceNo || null,
      category: input.category,
      mosqueIds,
      description: description || null,
      maintenanceId,
      ...(transfer && !before
        ? {
            transfer: true,
            recordedBy: actor.name || `مستخدم ${actor.id}`,
            recordedAt: new Date().toISOString(),
          }
        : {}),
    };
    // An edit that changes the amount or the mosques goes back to an equal split.
    if (data.shares && !unequalShares(data)) delete data.shares;
    const name = `${transfer ? "تحويل" : "فاتورة"} — ${vendor}${invoiceNo ? ` (${invoiceNo})` : ""}`;
    const after: OpsRecord = before
      ? { ...before, name, date, institutionId, mosqueId, data }
      : newRecord(actor, {
          kind: "expense",
          name,
          status: transfer ? EXPENSE_RECORDED : EXPENSE_PENDING,
          date,
          institutionId,
          mosqueId,
          data,
        });
    await persist(tx, after, !!before);
    await auditIn(tx, actor, after.id, before ? "update" : "create", null, before, after);
    if (after.status === EXPENSE_RECORDED)
      for (const id of new Set([before?.data.maintenanceId, maintenanceId].filter(Boolean)))
        await syncMaintenanceCost(tx, actor, id as string, after);
    return after;
  });
}

/** Deducts the invoice from the wallet: only with at least one attached invoice file. */
export async function recordExpense(user: OpsActor, id: string): Promise<OpsRecord> {
  const db = await opsDb();
  return db.transaction(async tx => {
    const actor = await financeActor(tx, user, true);
    const before = serializeRecord(await lockedRow(tx, id));
    if (before.kind !== "expense") fail("السجل ليس فاتورة");
    if (before.archivedAt) fail("القيد ملغى", "CONFLICT");
    if (before.status === EXPENSE_RECORDED) return before;
    const [file] = await tx
      .select({ id: opsFiles.id })
      .from(opsFiles)
      .where(eq(opsFiles.recordId, id))
      .limit(1);
    if (!file) fail("ارفع صورة الفاتورة أو ملفها قبل تدوينها");
    const after: OpsRecord = {
      ...before,
      status: EXPENSE_RECORDED,
      data: {
        ...before.data,
        recordedBy: actor.name || `مستخدم ${actor.id}`,
        recordedAt: new Date().toISOString(),
      },
    };
    await persist(tx, after, true);
    await auditIn(tx, actor, id, "finance:record", "تدوين الفاتورة وخصمها من المحفظة", before, after);
    if (after.data.maintenanceId)
      await syncMaintenanceCost(tx, actor, after.data.maintenanceId, after);
    return after;
  });
}

export interface FundingInput {
  id?: string;
  institutionId: string;
  type: string;
  date: string;
  amount: number;
  source?: string;
  notes?: string;
}

export async function saveFunding(user: OpsActor, input: FundingInput): Promise<OpsRecord> {
  const db = await opsDb();
  return db.transaction(async tx => {
    const actor = await financeActor(tx, user, true);
    if (actor.role !== "admin") fail("تغذية المحفظة وتسويتها للمدير فقط", "FORBIDDEN");
    const before = input.id ? serializeRecord(await lockedRow(tx, input.id)) : null;
    if (before && before.kind !== "funding") fail("السجل ليس إيداعًا");
    if (before?.archivedAt) fail("القيد ملغى ولا يجوز تعديله", "CONFLICT");
    if (!(FUNDING_TYPES as readonly string[]).includes(input.type)) fail("نوع القيد غير صحيح");
    const amount = amountOf(input.amount, input.type === "تسوية");
    await entity(tx, input.institutionId, "institution");
    const source = text(input.source, 300, "مصدر المبلغ");
    const notes = text(input.notes, 2000, "الملاحظات");
    const data = { ...(before?.data ?? {}), type: input.type, amount, source: source || null, notes: notes || null };
    const name = `${input.type}${source ? ` — ${source}` : ""}`;
    const date = dateOf(input.date);
    const after: OpsRecord = before
      ? { ...before, name, date, institutionId: input.institutionId, data }
      : newRecord(actor, {
          kind: "funding",
          name,
          status: "مسجل",
          date,
          institutionId: input.institutionId,
          data,
        });
    await persist(tx, after, !!before);
    await auditIn(tx, actor, after.id, before ? "update" : "create", null, before, after);
    return after;
  });
}

/**
 * Cancels an entry (logical archive with a reason; files and audit stay).
 * Admin: any entry. Finance permission: only their own invoices not yet recorded.
 */
export async function voidFinanceEntry(
  user: OpsActor,
  input: { id: string; reason: string }
): Promise<{ success: true }> {
  const db = await opsDb();
  return db.transaction(async tx => {
    const actor = await financeActor(tx, user, true);
    const reason = text(input.reason, 1000, "سبب الإلغاء", true);
    const before = serializeRecord(await lockedRow(tx, input.id));
    if (before.kind !== "expense" && before.kind !== "funding") fail("السجل ليس قيدًا ماليًا");
    if (before.archivedAt) return { success: true as const };
    if (
      actor.role !== "admin" &&
      (before.kind !== "expense" || before.status === EXPENSE_RECORDED || before.createdBy !== actor.id)
    )
      fail("إلغاء هذا القيد للمدير فقط", "FORBIDDEN");
    const after: OpsRecord = {
      ...before,
      archivedAt: new Date().toISOString(),
      data: { ...before.data, voidReason: reason, voidedBy: actor.name || `مستخدم ${actor.id}` },
    };
    await persist(tx, after, true);
    await auditIn(tx, actor, before.id, "finance:void", reason, before, after);
    if (before.kind === "expense" && before.status === EXPENSE_RECORDED && before.data.maintenanceId)
      await syncMaintenanceCost(tx, actor, before.data.maintenanceId, after);
    return { success: true as const };
  });
}
