import {
  EMPTY_FILTER,
  MaintenanceFilterBar,
  matchesRequest,
  type RequestFilter,
} from "@/components/ops/MaintenanceFilter";
import { isReadOnlyAccount, seesAll } from "@/lib/access";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Columns3,
  Eye,
  ImagePlus,
  List,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wrench,
} from "lucide-react";
import {
  MAINTENANCE_AWAITING_INSTITUTION,
  MAINTENANCE_CANCELLED,
  MAINTENANCE_CLOSED_STATUSES,
  MAINTENANCE_DONE_STATUSES,
  MAINTENANCE_LATE,
  MAINTENANCE_PATH,
  MAINTENANCE_STAGES,
  maintenanceStageOf,
  maintenanceStatusLabel,
  nextMaintenanceStage,
  hasMaintenanceDeletePermission,
  hasMaintenanceStatusPermission,
  maintenanceStatusOptions,
  todayRiyadh,
  type AuditEntry,
  type OpsFile,
  type OpsRecord,
  type SaveRecord,
} from "@shared/ops";
import { useOps } from "@/contexts/OpsContext";
import { useSearch } from "wouter";
import { toast } from "sonner";
import { PhotoStrip, RequestPhotos } from "@/components/ops/Photos";
import { TranslatedNote } from "@/components/ops/Translated";
import {
  CONTRACTOR_ACTIVITY_LABEL,
  contractorEntries,
  contractorStatusOf,
  contractorWorkOf,
  hasNewContractorActivity,
} from "@/lib/contractor";
import { api, downloadFile, isPreviewMode } from "@/lib/ops-api";
import {
  AttachmentBox,
  DataTable,
  EmptyState,
  ExportButton,
  Field,
  InfoNotice,
  Modal,
  PageHead,
  Panel,
  RecordHistory,
  SearchBox,
  Spinner,
  Stat,
  StatusBadge,
  formatDate,
  money,
  num,
} from "@/components/ops/ui";

const CLOSED = MAINTENANCE_CLOSED_STATUSES;
const STAGE_HELP: Record<string, string> = {
  جديد: "طلب مرفوع بانتظار المعاينة.",
  "قيد المعاينة": "تُعاين المشكلة في المسجد، ثم يُنقل الطلب إلى «قيد التسعير».",
  "قيد التسعير": "تُحدَّد المواد والتكلفة، ثم يُرسل السعر للمؤسسة.",
  [MAINTENANCE_AWAITING_INSTITUTION]: "أُرسل السعر للمؤسسة؛ بعد موافقتها يُنقل الطلب إلى «قيد التنفيذ».",
  "قيد التنفيذ": "العمل جارٍ. بعد انتهائه أرفق صور الإنجاز وحوّله إلى «مكتمل».",
  مكتمل: "اكتمل العمل. يبقى الطلب ومرفقاته وتحديثاته محفوظة.",
  [MAINTENANCE_LATE]: "تجاوز الطلب موعده ويحتاج متابعة.",
  [MAINTENANCE_CANCELLED]: "أُلغي الطلب. يبقى محفوظًا بسجله ومرفقاته.",
};
/** Plain next action shown in the requests table (owner request 2026-12-15). */
function nextAction(record: OpsRecord) {
  const stage = maintenanceStageOf(record.status);
  if (stage === "جديد") return "معاينة الطلب أو إلغاؤه";
  if (stage === "قيد المعاينة") return "إنهاء المعاينة ثم التسعير";
  if (stage === "قيد التسعير") return "تحديد التكلفة وإرسالها للمؤسسة";
  if (stage === MAINTENANCE_AWAITING_INSTITUTION) return "متابعة رد المؤسسة ثم التنفيذ";
  if (stage === "قيد التنفيذ") return "إنهاء العمل وإرفاق صور الإنجاز";
  if (stage === MAINTENANCE_LATE) return "متابعة سبب التأخر واستكمال العمل";
  if (stage === "مكتمل") return "لا شيء — الطلب مكتمل";
  if (stage === MAINTENANCE_CANCELLED) return "لا شيء — الطلب ملغي";
  return "تحديد المرحلة الحالية للطلب";
}

type MaterialDraft = {
  name: string;
  quantity: string;
  unit: string;
  cost: string;
  extra?: Record<string, unknown>;
};
type RequestDraft = {
  name: string;
  code: string;
  institutionId: string;
  mosqueId: string;
  assigneeId: string;
  date: string;
  dueDate: string;
  description: string;
  requester: string;
  supervisor: string;
  contractor: string;
  supplier: string;
  estimatedCost: string;
  actualCost: string;
  nextResponsible: string;
  notes: string;
  priority: string;
  emergency: boolean;
  emergencyReason: string;
  assetIds: string[];
  materials: MaterialDraft[];
};

function text(value: unknown): string {
  return value == null ? "" : String(value);
}
function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "تعذر حفظ التحديث. يرجى المحاولة مرة أخرى.";
}
function isClosed(record: OpsRecord) {
  return CLOSED.includes(record.status);
}
/** Table title without the repeated «طلب صيانة <number> —» prefix (owner request
 *  2026-12-15): the category, else the name with that prefix removed. */
function shortTitle(record: OpsRecord) {
  const category = text(record.data.category);
  if (category) return category;
  return (
    record.name.replace(/^طلب صيانة\s*\d*\s*[—-]?\s*/, "").trim() || record.name
  );
}
/** Whole days since the request was raised (Riyadh calendar day). */
function daysOpen(date: string | null | undefined) {
  if (!date) return null;
  const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const days = Math.round(
    (Date.parse(today) - Date.parse(String(date).slice(0, 10))) / 86400e3
  );
  return Number.isFinite(days) ? Math.max(0, days) : null;
}
/** Request date, coloured by how long an open request has waited (owner request 2026-12-15):
 *  up to 7 days green, up to 30 amber, up to 60 orange-red, older dark red; closed = grey. */
function AgeDate({ record }: { record: OpsRecord }) {
  const days = daysOpen(record.date);
  if (days == null) return <span className="muted">غير مسجل</span>;
  const closed = isClosed(record);
  const tone = closed
    ? "closed"
    : days <= 7
      ? "fresh"
      : days <= 30
        ? "aging"
        : days <= 60
          ? "old"
          : "stale";
  const label =
    days === 0 ? "اليوم" : days === 1 ? "منذ يوم" : days === 2 ? "منذ يومين" : `منذ ${days} يومًا`;
  return (
    <span className={"age-date " + tone} title={closed ? "طلب مغلق" : "مدة انتظار الطلب"}>
      {formatDate(record.date)}
      {!closed && <small>{label}</small>}
    </span>
  );
}
function isOverdue(record: OpsRecord) {
  return (
    record.status === MAINTENANCE_LATE ||
    Boolean(record.dueDate && record.dueDate < todayRiyadh() && !isClosed(record))
  );
}
function auditDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("ar-SA", {
        calendar: "gregory",
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Riyadh",
      }).format(date);
}
function materialsOf(record: OpsRecord): Record<string, any>[] {
  return Array.isArray(record.data.materials)
    ? record.data.materials.filter(
        (row: unknown) => row && typeof row === "object"
      )
    : [];
}
function displayCost(value: unknown): string {
  return value == null || value === "" ? "غير مسجلة" : money(value);
}
function initialDraft(record?: OpsRecord): RequestDraft {
  const data = record?.data ?? {};
  const assetIds = Array.from(
    new Set([
      ...(Array.isArray(data.assetIds)
        ? data.assetIds.filter(
            (id: unknown): id is string => typeof id === "string"
          )
        : []),
      ...(typeof data.assetId === "string" && data.assetId
        ? [data.assetId]
        : []),
    ])
  );
  return {
    name: record?.name ?? "",
    code: text(data.code),
    institutionId: record?.institutionId ?? "",
    mosqueId: record?.mosqueId ?? "",
    assigneeId: record?.assigneeId ?? "",
    date: record?.date?.slice(0, 10) ?? todayRiyadh(),
    dueDate: record?.dueDate?.slice(0, 10) ?? "",
    description: text(data.description),
    requester: text(data.requester),
    supervisor: text(data.supervisor),
    contractor: text(data.contractor),
    supplier: text(data.supplier),
    estimatedCost: text(data.estimatedCost),
    actualCost: text(data.actualCost),
    nextResponsible: text(data.nextResponsible),
    notes: text(data.notes),
    priority: record?.priority ?? "عادية",
    emergency: Boolean(data.emergency),
    emergencyReason: text(data.emergencyReason),
    assetIds,
    materials: record
      ? materialsOf(record).map(row => ({
          name: text(row.name),
          quantity: text(row.quantity),
          unit: text(row.unit),
          cost: text(row.cost),
          extra: row,
        }))
      : [],
  };
}

function MaintenanceForm({
  record,
  onClose,
  onSaved,
}: {
  record?: OpsRecord;
  onClose: () => void;
  onSaved: (record: OpsRecord) => void;
}) {
  const { records, user, save, busy } = useOps();
  const admin = seesAll(user);
  const notesOnly = Boolean(record && !admin);
  const [draft, setDraft] = useState<RequestDraft>(() => initialDraft(record));
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const lock = useRef(false);
  const institutions = records.filter(
    r => r.kind === "institution" && !r.archivedAt
  );
  const mosques = records.filter(
    r =>
      r.kind === "mosque" &&
      !r.archivedAt &&
      (!draft.institutionId || r.institutionId === draft.institutionId)
  );
  const assets = records.filter(
    r =>
      r.kind === "asset" &&
      !r.archivedAt &&
      Boolean(draft.mosqueId) &&
      r.mosqueId === draft.mosqueId
  );
  const legacyAssetIds = draft.assetIds.filter(
    id => !assets.some(asset => asset.id === id)
  );
  const employees = records.filter(r => r.kind === "employee" && !r.archivedAt);
  const patch = <K extends keyof RequestDraft>(
    key: K,
    value: RequestDraft[K]
  ) => setDraft(current => ({ ...current, [key]: value }));
  const patchMaterial = (
    index: number,
    key: keyof MaterialDraft,
    value: string
  ) =>
    setDraft(current => ({
      ...current,
      materials: current.materials.map((row, i) =>
        i === index ? { ...row, [key]: value } : row
      ),
    }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || busy) return;
    setError("");
    if (notesOnly && !draft.notes.trim()) {
      setError("اكتب ملاحظة ميدانية واضحة قبل الحفظ.");
      return;
    }
    if (
      !notesOnly &&
      (!draft.name.trim() ||
        !draft.description.trim() ||
        !draft.mosqueId ||
        !draft.institutionId ||
        !draft.date)
    ) {
      setError("أكمل عنوان الطلب ووصف المشكلة والمؤسسة والمسجد وتاريخ الطلب.");
      return;
    }
    if (!notesOnly && draft.emergency && !draft.emergencyReason.trim()) {
      setError(
        "اذكر سبب تصنيف الطلب طارئًا؛ التصنيف وحده لا يمنح اعتمادًا مباشرًا."
      );
      return;
    }
    if (!notesOnly && draft.dueDate && draft.dueDate < draft.date) {
      setError("تاريخ الاستحقاق لا يمكن أن يسبق تاريخ الطلب.");
      return;
    }
    if (admin && !notesOnly) {
      for (const row of draft.materials) {
        if (
          !row.name.trim() ||
          !row.unit.trim() ||
          !row.quantity.trim() ||
          !Number.isFinite(Number(row.quantity)) ||
          Number(row.quantity) <= 0 ||
          (row.cost !== "" &&
            (!Number.isFinite(Number(row.cost)) || Number(row.cost) < 0))
        ) {
          setError(
            "أكمل كل مادة باسم ووحدة وكمية أكبر من صفر، وبسعر وحدة غير سالب إن توفر."
          );
          return;
        }
      }
      if (
        [draft.estimatedCost, draft.actualCost].some(
          value =>
            value !== "" &&
            (!Number.isFinite(Number(value)) || Number(value) < 0)
        )
      ) {
        setError("التكاليف يجب أن تكون أرقامًا غير سالبة.");
        return;
      }
    }
    lock.current = true;
    setSubmitting(true);
    try {
      let input: SaveRecord;
      const currentRecord = record
        ? (records.find(item => item.id === record.id) ?? record)
        : undefined;
      if (notesOnly && record) {
        // Preserve unrelated business fields; only notes are editable for field staff.
        input = {
          id: record.id,
          kind: "maintenance",
          name: currentRecord!.name,
          data: { ...currentRecord!.data, notes: draft.notes.trim() },
        };
      } else {
        const data = {
          ...currentRecord?.data,
          description: draft.description.trim(),
          requester: draft.requester.trim(),
          supervisor: draft.supervisor.trim(),
          notes: draft.notes.trim(),
          emergency: draft.emergency,
          emergencyReason: draft.emergencyReason.trim(),
          ...(admin
            ? {
                code: draft.code.trim(),
                contractor: draft.contractor.trim(),
                supplier: draft.supplier.trim(),
                nextResponsible: draft.nextResponsible.trim(),
                estimatedCost:
                  draft.estimatedCost === ""
                    ? null
                    : Number(draft.estimatedCost),
                actualCost:
                  draft.actualCost === "" ? null : Number(draft.actualCost),
                materials: draft.materials.map(row => ({
                  ...row.extra,
                  name: row.name.trim(),
                  quantity: Number(row.quantity),
                  unit: row.unit.trim(),
                  cost: row.cost === "" ? null : Number(row.cost),
                })),
                assetIds: draft.assetIds,
                assetId: draft.assetIds.length === 1 ? draft.assetIds[0] : null,
              }
            : {}),
        };
        input = {
          ...(record ? { id: record.id } : {}),
          kind: "maintenance",
          name: draft.name.trim(),
          status: currentRecord?.status ?? "جديد",
          priority: draft.priority,
          institutionId: draft.institutionId,
          mosqueId: draft.mosqueId,
          ...(admin ? { assigneeId: draft.assigneeId || null } : {}),
          date: draft.date,
          dueDate: draft.dueDate || null,
          data,
        };
      }
      const result = (await save(input)) as OpsRecord;
      onSaved(result);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      lock.current = false;
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={event => void submit(event)}>
      <fieldset
        disabled={submitting || busy}
        style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
      >
        {notesOnly ? (
          <>
            <InfoNotice>
              تحديث ميداني للطلب «{record?.name}». تُحفظ الملاحظة في سجل
              التحديثات دون تعديل الاعتمادات أو البيانات المالية.
            </InfoNotice>
            <Field label="ملاحظات المتابعة الميدانية" required>
              <textarea
                rows={6}
                required
                value={draft.notes}
                onChange={e => patch("notes", e.target.value)}
                placeholder="ما الذي جرى؟ وما الذي يحتاج متابعة؟"
              />
            </Field>
          </>
        ) : (
          <>
            <p className="section-label">بيانات الطلب وموقع العمل</p>
            <div className="form-grid">
              <Field label="عنوان الطلب" required>
                <input
                  value={draft.name}
                  required
                  maxLength={200}
                  onChange={e => patch("name", e.target.value)}
                  placeholder="وصف مختصر يوضح أعمال الصيانة"
                />
              </Field>
              <Field label="المؤسسة" required>
                <select
                  value={draft.institutionId}
                  required
                  onChange={e => {
                    patch("institutionId", e.target.value);
                    patch("mosqueId", "");
                    patch("assetIds", []);
                  }}
                >
                  <option value="">اختر المؤسسة</option>
                  {institutions.map(r => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="المسجد"
                required
                hint={
                  mosques.length
                    ? undefined
                    : "لا يوجد مسجد متاح ضمن المؤسسة أو نطاق صلاحيتك."
                }
              >
                <select
                  value={draft.mosqueId}
                  required
                  onChange={e => {
                    if (e.target.value !== draft.mosqueId)
                      patch("assetIds", []);
                    const mosque = records.find(r => r.id === e.target.value);
                    patch("mosqueId", e.target.value);
                    if (mosque?.institutionId)
                      patch("institutionId", mosque.institutionId);
                  }}
                >
                  <option value="">اختر المسجد المصرح لك</option>
                  {mosques.map(r => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="تاريخ الطلب" required>
                <input
                  type="date"
                  required
                  value={draft.date}
                  onChange={e => patch("date", e.target.value)}
                />
              </Field>
              <Field label="الأولوية">
                <select
                  value={draft.priority}
                  onChange={e => patch("priority", e.target.value)}
                >
                  {Array.from(
                    new Set([draft.priority, "عادية", "مرتفعة", "عاجلة"])
                  )
                    .filter(Boolean)
                    .map(priority => (
                      <option key={priority}>{priority}</option>
                    ))}
                </select>
              </Field>
            </div>
            <Field label="وصف المشكلة" required>
              <textarea
                rows={4}
                required
                value={draft.description}
                onChange={e => patch("description", e.target.value)}
                placeholder="الموقع داخل المسجد، وصف العطل، ومدى أثره على الاستخدام"
              />
            </Field>
            <details className="request-extra">
              <summary>بيانات إضافية (اختياري)</summary>
              <div className="form-grid">
                {admin && (
                  <Field
                    label="رقم الطلب الأصلي"
                    hint="إن توفر في المصدر؛ لا يتم اختلاق رقم عند تركه فارغًا."
                  >
                    <input
                      value={draft.code}
                      onChange={e => patch("code", e.target.value)}
                    />
                  </Field>
                )}
              {admin && (
                <Field
                  label="الأصول المرتبطة بطلب الصيانة"
                  hint="اختياري؛ تظهر أصول المسجد المحدد فقط."
                >
                  {assets.length ? (
                    <div className="form-grid">
                      {assets.map(asset => (
                        <label key={asset.id}>
                          <input
                            type="checkbox"
                            checked={draft.assetIds.includes(asset.id)}
                            onChange={event =>
                              patch(
                                "assetIds",
                                event.target.checked
                                  ? Array.from(
                                      new Set([...draft.assetIds, asset.id])
                                    )
                                  : draft.assetIds.filter(id => id !== asset.id)
                              )
                            }
                          />{" "}
                          {asset.name}
                          {text(asset.data.assetCode) && (
                            <span className="muted">
                              {" "}
                              ({text(asset.data.assetCode)})
                            </span>
                          )}
                        </label>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">
                      لا توجد أصول نشطة مسجلة لهذا المسجد.
                    </p>
                  )}
                  {legacyAssetIds.length > 0 && (
                    <InfoNotice tone="amber">
                      توجد روابط أصول قديمة غير متاحة ضمن المسجد المحدد. ستبقى
                      محفوظة في سجل الطلب ولا يمكن تعديلها من هذا النموذج؛ غيّر
                      المسجد لمسح الروابط القديمة صراحةً.
                    </InfoNotice>
                  )}
                </Field>
              )}
              <Field label="تاريخ الاستحقاق">
                <input
                  type="date"
                  value={draft.dueDate}
                  min={draft.date || undefined}
                  onChange={e => patch("dueDate", e.target.value)}
                />
              </Field>
              <Field label="جهة رفع الطلب / العامل">
                <input
                  value={draft.requester}
                  onChange={e => patch("requester", e.target.value)}
                  placeholder="الاسم أو الصفة، إن توفر"
                />
              </Field>
              <Field label="المشرف">
                <input
                  value={draft.supervisor}
                  onChange={e => patch("supervisor", e.target.value)}
                  placeholder="اسم المشرف، إن توفر"
                />
              </Field>
              {admin && (
                <Field label="الموظف المكلّف بالمتابعة">
                  <select
                    value={draft.assigneeId}
                    onChange={e => patch("assigneeId", e.target.value)}
                  >
                    <option value="">غير معيّن</option>
                    {employees.map(r => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              </div>
            <Field
              label="طلب طارئ"
              hint="المسار المختصر يتطلب اعتماد المدير ومبررًا محفوظًا."
            >
              <span>
                <input
                  type="checkbox"
                  checked={draft.emergency}
                  onChange={e => patch("emergency", e.target.checked)}
                />{" "}
                تصنيف الحالة كطلب طارئ
              </span>
            </Field>
            {draft.emergency && (
              <Field label="مبرر الحالة الطارئة" required>
                <textarea
                  rows={2}
                  required
                  value={draft.emergencyReason}
                  onChange={e => patch("emergencyReason", e.target.value)}
                />
              </Field>
            )}
            {admin && (
              <>
                <p className="section-label">جهات التنفيذ والإجراء التالي</p>
                <div className="form-grid">
                  <Field label="المقاول المسؤول">
                    <input
                      value={draft.contractor}
                      onChange={e => patch("contractor", e.target.value)}
                    />
                  </Field>
                  <Field label="المورد">
                    <input
                      value={draft.supplier}
                      onChange={e => patch("supplier", e.target.value)}
                    />
                  </Field>
                  <Field label="المسؤول عن الإجراء التالي">
                    <input
                      value={draft.nextResponsible}
                      onChange={e => patch("nextResponsible", e.target.value)}
                      placeholder="اسم الشخص أو جهة العمل"
                    />
                  </Field>
                </div>
                <p className="section-label">قائمة المواد المطلوبة</p>
                {draft.materials.length ? (
                  <div className="table-wrap">
                    <table className="ops-table">
                      <thead>
                        <tr>
                          <th>المادة</th>
                          <th>الكمية</th>
                          <th>الوحدة</th>
                          <th>سعر الوحدة (ر.س)</th>
                          <th>الإجمالي</th>
                          <th>إجراء</th>
                        </tr>
                      </thead>
                      <tbody>
                        {draft.materials.map((row, index) => (
                          <tr key={index}>
                            <td>
                              <input
                                aria-label={`اسم المادة ${index + 1}`}
                                required
                                value={row.name}
                                onChange={e =>
                                  patchMaterial(index, "name", e.target.value)
                                }
                              />
                            </td>
                            <td>
                              <input
                                aria-label={`كمية المادة ${index + 1}`}
                                type="number"
                                min="0.001"
                                step="any"
                                required
                                value={row.quantity}
                                onChange={e =>
                                  patchMaterial(
                                    index,
                                    "quantity",
                                    e.target.value
                                  )
                                }
                              />
                            </td>
                            <td>
                              <input
                                aria-label={`وحدة المادة ${index + 1}`}
                                required
                                value={row.unit}
                                onChange={e =>
                                  patchMaterial(index, "unit", e.target.value)
                                }
                              />
                            </td>
                            <td>
                              <input
                                aria-label={`سعر المادة ${index + 1}`}
                                type="number"
                                min="0"
                                step="any"
                                value={row.cost}
                                onChange={e =>
                                  patchMaterial(index, "cost", e.target.value)
                                }
                              />
                            </td>
                            <td>
                              {row.cost === "" || row.quantity === ""
                                ? "—"
                                : money(
                                    Number(row.quantity) * Number(row.cost)
                                  )}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="icon-btn"
                                aria-label={`إزالة المادة ${index + 1} من المسودة`}
                                onClick={() =>
                                  patch(
                                    "materials",
                                    draft.materials.filter(
                                      (_, i) => i !== index
                                    )
                                  )
                                }
                              >
                                <Trash2 size={17} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="muted">
                    لم تُسجّل مواد لهذا الطلب. أضف القائمة عند استلامها من
                    المقاول.
                  </p>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() =>
                    patch("materials", [
                      ...draft.materials,
                      { name: "", quantity: "", unit: "", cost: "" },
                    ])
                  }
                >
                  <Plus size={16} />
                  إضافة مادة
                </button>
                <div className="form-grid">
                  <Field label="التكلفة التقديرية (ر.س)">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={draft.estimatedCost}
                      onChange={e => patch("estimatedCost", e.target.value)}
                    />
                  </Field>
                  <Field label="التكلفة الفعلية (ر.س)">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={draft.actualCost}
                      onChange={e => patch("actualCost", e.target.value)}
                    />
                  </Field>
                </div>
              </>
            )}
            </details>
            <Field label="ملاحظات المتابعة">
              <textarea
                rows={3}
                value={draft.notes}
                onChange={e => patch("notes", e.target.value)}
              />
            </Field>
            <InfoNotice>
              تُرفق الصور بعد حفظ الطلب. تغيير الحالة من زر «تغيير الحالة» في
              تفاصيل الطلب.
            </InfoNotice>
          </>
        )}
      </fieldset>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button
          type="submit"
          className="btn btn-primary"
          disabled={submitting || busy}
        >
          {submitting ? (
            <Loader2 size={17} className="spin" />
          ) : (
            <CheckCircle2 size={17} />
          )}
          {submitting
            ? "جاري الحفظ…"
            : notesOnly
              ? "حفظ الملاحظة الميدانية"
              : record
                ? "حفظ تعديلات الطلب"
                : "حفظ الطلب وإرفاق الصور"}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={submitting}
          onClick={onClose}
        >
          إلغاء
        </button>
      </div>
    </form>
  );
}

function WorkflowTimeline({ record }: { record: OpsRecord }) {
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api
      .audit(record.id)
      .then(entries => {
        if (active) setAudit(entries);
      })
      .catch(failure => {
        if (active) setError(errorMessage(failure));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [record.id, record.updatedAt]);
  const moves = audit
    .filter(e => e.after?.status && e.after.status !== e.before?.status)
    .map(e => ({ ...e, stage: maintenanceStageOf(e.after.status) }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const current = maintenanceStageOf(record.status);
  const steps = MAINTENANCE_PATH.map(stage => ({
    stage,
    last: moves.filter(e => e.stage === stage).at(-1),
    now: current === stage,
  }));
  for (const stage of [MAINTENANCE_LATE, MAINTENANCE_CANCELLED]) {
    const last = moves.filter(e => e.stage === stage).at(-1);
    if (last || current === stage) steps.push({ stage, last, now: current === stage });
  }
  return (
    <Panel
      title="مسار الطلب"
      subtitle="التواريخ أدناه من الانتقالات المسجلة فعلًا؛ ترتيب المراحل يوضح المسار الاعتيادي ولا يثبت حدوثها."
    >
      {error && (
        <p className="error-text" role="alert">
          تعذر تحميل توقيت المراحل: {error}
        </p>
      )}
      {loading && <p className="muted">جاري قراءة انتقالات الطلب…</p>}
      <ol className="detail-grid" style={{ paddingInlineStart: "1.5rem" }}>
        {steps.map(({ stage, last, now }, index) => {
          return (
            <li key={index} aria-current={now ? "step" : undefined}>
              <div className="row-actions">
                {now ? (
                  <ArrowLeft size={16} className="text-green" />
                ) : last ? (
                  <CheckCircle2 size={16} className="text-green" />
                ) : (
                  <Clock3 size={16} className="muted" />
                )}
                <strong className={now ? "text-green" : undefined}>
                  {maintenanceStatusLabel(stage)}
                </strong>
              </div>
              <p className="small muted">
                {last
                  ? `${auditDate(last.createdAt)} · ${new Date(last.createdAt).toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Riyadh" })} · ${last.actorName}`
                  : now
                    ? "الحالة الحالية؛ لا يوجد توقيت انتقال موثّق متاح."
                    : "لا يوجد انتقال موثّق لهذه المرحلة."}
              </p>
              {last?.note && <p className="small">{last.note}</p>}
            </li>
          );
        })}
      </ol>
      {record.data.parallelWork && (
        <InfoNotice tone="amber">
          موثّق على الطلب: المعاينة والتسعير والتوريد بالتوازي ضمن المسار
          الطارئ. راجع سجل التحديثات لمعرفة الاعتماد الفعلي.
        </InfoNotice>
      )}
    </Panel>
  );
}

/**
 * «تغيير الحالة»: the admin picks any stage with a short note; a granted employee picks any
 * stage but cancelling. «مكتمل» needs at least one completion photo.
 */
function StatusChanger({
  record,
  onDone,
}: {
  record: OpsRecord;
  onDone: () => void;
}) {
  const { user, transition, busy } = useOps();
  const options = maintenanceStatusOptions(record.status, seesAll(user));
  // Every stage is listed in order, the current one marked, so none looks missing.
  const current = maintenanceStageOf(record.status);
  const shown = MAINTENANCE_STAGES.filter(s => s === current || options.includes(s));
  const next = nextMaintenanceStage(current);
  const [target, setTarget] = useState(
    next && options.includes(next) ? next : (options[0] ?? "")
  );
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<OpsFile[]>([]);
  const [proofIds, setProofIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const lock = useRef(false);
  const isImage = (f: OpsFile) => f.mimeType.startsWith("image/");
  useEffect(() => {
    if (target !== "مكتمل") return;
    let alive = true;
    api
      .files(record.id)
      .then(list => {
        if (!alive) return;
        const images = list.filter(isImage);
        setFiles(images);
        // Pre-select photos already marked as completion proof, else the newest photo.
        const marked = images
          .map(f => f.id)
          .filter(id =>
            Array.isArray(record.data.completionImages)
              ? record.data.completionImages.includes(id)
              : false
          );
        setProofIds(marked.length ? marked : images.slice(-1).map(f => f.id));
      })
      .catch(e => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [target, record.id]);

  if (!options.length)
    return (
      <InfoNotice>
        {STAGE_HELP[maintenanceStageOf(record.status)] || "تغيير حالة الطلب لدى مسؤول التشغيل."}
      </InfoNotice>
    );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || busy || !target) return;
    setError("");
    if (!note.trim()) {
      setError("اكتب ملاحظة قصيرة توضح سبب تغيير الحالة.");
      return;
    }
    const data: Record<string, unknown> = {};
    if (target === "مكتمل") {
      if (!proofIds.length) {
        setError(
          "أرفق صورة للإنجاز في «الصور والمستندات» ثم اخترها هنا قبل تحويل الطلب إلى «مكتمل»."
        );
        return;
      }
      data.completionImages = Array.from(
        new Set([
          ...(Array.isArray(record.data.completionImages)
            ? record.data.completionImages
            : []),
          ...proofIds,
        ])
      );
    }
    lock.current = true;
    setSubmitting(true);
    try {
      await transition({ id: record.id, status: target, note: note.trim(), data });
      onDone();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      lock.current = false;
      setSubmitting(false);
    }
  }

  return (
    <form className="status-changer" onSubmit={event => void submit(event)}>
      <fieldset
        disabled={submitting || busy}
        style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
      >
        <p className="section-label">اختر حالة الطلب</p>
        <div className="status-options" role="radiogroup" aria-label="الحالة الجديدة">
          {shown.map(s => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={target === s}
              disabled={!options.includes(s)}
              className={
                "status-option" +
                (target === s ? " active" : "") +
                (options.includes(s) ? "" : " current") +
                (s === MAINTENANCE_CANCELLED ? " reject" : "")
              }
              onClick={() => {
                setTarget(s);
                setError("");
              }}
            >
              {maintenanceStatusLabel(s)}
              {!options.includes(s) && " (الحالية)"}
            </button>
          ))}
        </div>
        <Field label="ملاحظة" required>
          <textarea
            rows={2}
            required
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder="مثال: تمت المعاينة وبدأ تحديد التكلفة"
          />
        </Field>
        {target === "مكتمل" && (
          <Field label="صور الإنجاز" required>
            {files.length ? (
              <div className="form-grid">
                {files.map(file => (
                  <label key={file.id}>
                    <input
                      type="checkbox"
                      checked={proofIds.includes(file.id)}
                      onChange={e =>
                        setProofIds(current =>
                          e.target.checked
                            ? [...current, file.id]
                            : current.filter(id => id !== file.id)
                        )
                      }
                    />{" "}
                    {file.fileName}
                  </label>
                ))}
              </div>
            ) : (
              <p className="muted">
                لا توجد صور مرفقة بعد. ارفع صورة الإنجاز من «الصور والمستندات»
                أسفل الطلب ثم ارجع هنا.
              </p>
            )}
          </Field>
        )}
      </fieldset>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button
          className="btn btn-primary"
          type="submit"
          disabled={submitting || busy || !target}
        >
          {submitting ? (
            <Loader2 size={17} className="spin" />
          ) : (
            <CheckCircle2 size={17} />
          )}
          {submitting ? "جاري الحفظ…" : `حفظ الحالة: «${maintenanceStatusLabel(target)}»`}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onDone}>
          إلغاء
        </button>
      </div>
    </form>
  );
}


function CompletionImages({ record }: { record: OpsRecord }) {
  const ids: string[] = Array.isArray(record.data.completionImages)
    ? record.data.completionImages.filter(
        (id: unknown): id is string => typeof id === "string"
      )
    : [];
  const [files, setFiles] = useState<OpsFile[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api
      .files(record.id)
      .then(result => {
        if (active) setFiles(result);
      })
      .catch(failure => {
        if (active) setError(errorMessage(failure));
      });
    return () => {
      active = false;
    };
  }, [record.id, record.updatedAt]);
  if (!ids.length && !isClosed(record)) return null;
  const proof = files.filter(file => ids.includes(file.id));
  return (
    <Panel
      title="صور الإنجاز المعتمدة"
      subtitle="مرفقات الإثبات التي حُفظت عند إكمال الطلب."
    >
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {proof.length ? (
        <div className="row-actions">
          {proof.map(file => (
            <button
              key={file.id}
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setError("");
                void downloadFile(file.id, file.fileName).catch(failure =>
                  setError(errorMessage(failure))
                );
              }}
            >
              <ImagePlus size={17} />
              {file.fileName}
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">
          لا تتوفر صور إنجاز مرتبطة يمكن عرضها. المرفقات الأصلية محفوظة في قسم
          المرفقات أدناه إن كانت موجودة.
        </p>
      )}
    </Panel>
  );
}

/** Admin-only: assign the request to a contractor account; it then appears on their page. */
function ContractorAssign({ record }: { record: OpsRecord }) {
  const { records, refresh } = useOps();
  const current = text(record.data.contractorId);
  const work = contractorWorkOf(record);
  const rejection =
    record.data.contractorRejection && typeof record.data.contractorRejection === "object"
      ? (record.data.contractorRejection as Record<string, unknown>)
      : null;
  const [choice, setChoice] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setChoice(current), [current]);
  const contractors = records
    .filter(
      r =>
        r.kind === "employee" &&
        !r.archivedAt &&
        r.data.scope === "contractor" &&
        (r.data.active === true || r.id === current)
    )
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
  async function apply() {
    setBusy(true);
    setError("");
    try {
      await api.assignContractor(record.id, choice || null);
      await refresh();
      toast.success(choice ? "تم إسناد الطلب للمقاول" : "تم إلغاء إسناد المقاول");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="contractor-assign">
      <label>
        <span className="section-label">إسناد لمقاول</span>
        <select value={choice} disabled={busy} onChange={e => setChoice(e.target.value)}>
          <option value="">بدون مقاول</option>
          {contractors.map(c => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="btn btn-primary"
        disabled={busy || choice === current}
        onClick={() => void apply()}
      >
        {busy ? "جارٍ الحفظ…" : choice || !current ? "إسناد" : "إلغاء الإسناد"}
      </button>
      {!contractors.length && (
        <small className="muted">
          لا توجد حسابات مقاولين بعد؛ أضفها من «فريق التشغيل» بنطاق «مقاول».
        </small>
      )}
      {current && (
        <p className="contractor-assign-status">
          {work.decision === "pending" ? (
            <StatusBadge status="بانتظار رد المقاول" />
          ) : (
            <>
              <StatusBadge status="قبل المقاول" />{" "}
              <span className="muted">
                {work.decidedAt ? `بتاريخ ${formatDate(work.decidedAt.slice(0, 10))} · ` : ""}
                التحديثات: {num(work.progressUpdates)} · صور العمل: {num(work.progressPhotos)}
              </span>
            </>
          )}
        </p>
      )}
      {rejection && (
        <InfoNotice tone="amber">
          اعتذر المقاول <b>{text(rejection.contractorName)}</b>
          {rejection.at ? ` بتاريخ ${formatDate(String(rejection.at).slice(0, 10))}` : ""}:{" "}
          <TranslatedNote text={text(rejection.reason)} />
          {!current && " — أسند الطلب لمقاول آخر."}
        </InfoNotice>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function dateTime(value: unknown) {
  const d = new Date(String(value ?? ""));
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ar-SA-u-ca-gregory-nu-latn", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Everything the contractor sent on this request: decision, progress notes, photos, completion. */
function ContractorUpdates({ record }: { record: OpsRecord }) {
  const entries = contractorEntries(record);
  if (!entries.length) return null;
  return (
    <div className="contractor-updates">
      <p className="section-label">تحديثات المقاول</p>
      <ol>
        {[...entries].reverse().map((e, i) => (
          <li key={`${e.at}-${i}`} className={`contractor-update kind-${text(e.kind)}`}>
            <div className="contractor-update-head">
              <b>{text(e.contractorName) || "المقاول"}</b>
              <span className="contractor-update-kind">
                {CONTRACTOR_ACTIVITY_LABEL[text(e.kind)] || "تحديث"}
              </span>
              <time className="muted small">{dateTime(e.at)}</time>
            </div>
            {text(e.note) && (
              <p>
                <TranslatedNote text={text(e.note)} />
              </p>
            )}
            {Array.isArray(e.images) && e.images.length > 0 && (
              <PhotoStrip title="صور مرفقة" ids={e.images.map(String)} />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Contractor state of a request in the list, plus a "new update" marker for the admin. */
function ContractorBadge({ record }: { record: OpsRecord }) {
  const { user } = useOps();
  const status = contractorStatusOf(record);
  if (!status) return null;
  const fresh = seesAll(user) && hasNewContractorActivity(record);
  return (
    <p className="contractor-badge-line">
      <span className={`contractor-badge${status === "اعتذر المقاول" ? " is-rejected" : ""}`}>
        {status}
      </span>
      {fresh && <span className="contractor-new">تحديث جديد</span>}
    </p>
  );
}

function DeleteRequest({
  record,
  onClose,
  onDeleted,
}: {
  record: OpsRecord;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const ops = useOps();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function confirm() {
    setPending(true);
    setError("");
    try {
      await ops.run(() => api.remove(record.id), "تم حذف الطلب");
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر حذف الطلب");
      setPending(false);
    }
  }
  return (
    <Modal open title="حذف طلب الصيانة" onClose={() => !pending && onClose()}>
      <p className="emp-delete-question">
        هل تريد حذف الطلب <b>{record.name}</b>؟
      </p>
      <ul className="emp-delete-list">
        <li>يختفي الطلب من كل الحسابات والإحصائيات والتقارير.</li>
        <li>لا يمكن استرجاعه من المنصة بعد حذفه.</li>
      </ul>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button
          type="button"
          className="btn btn-danger"
          disabled={pending || ops.busy}
          onClick={() => void confirm()}
        >
          <Trash2 size={16} /> {pending ? "جارٍ الحذف…" : "نعم، احذف الطلب"}
        </button>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={onClose}>
          إلغاء
        </button>
      </div>
    </Modal>
  );
}

function MaintenanceDetails({
  record,
  onEdit,
  onDeleted,
}: {
  record: OpsRecord;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const { records, user, refresh } = useOps();
  const admin = seesAll(user);
  const unseen = admin && hasNewContractorActivity(record);
  const activityAt = text(record.data.contractorActivity?.at);
  // Opening the request clears its "new contractor update" marker (admin only; ignored in preview).
  useEffect(() => {
    if (!unseen || isPreviewMode()) return;
    let cancelled = false;
    api
      .markContractorSeen(record.id)
      .then(() => {
        if (!cancelled) void refresh();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record.id, activityAt, unseen]);
  const nameOf = (id: string | null) =>
    records.find(r => r.id === id)?.name || "غير مسجل";
  const materials = materialsOf(record);
  const [changingStatus, setChangingStatus] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const canDelete =
    !record.archivedAt &&
    !isReadOnlyAccount(user) &&
    (user?.role === "admin" ||
      hasMaintenanceDeletePermission(records.find(r => r.id === user?.employeeId)));
  const canChangeStatus =
    !record.archivedAt &&
    !isReadOnlyAccount(user) &&
    (admin ||
      (hasMaintenanceStatusPermission(records.find(r => r.id === user?.employeeId)) &&
        maintenanceStatusOptions(record.status, false).length > 0));
  // Photos uploaded through «الصور والمستندات» that aren't already shown in a photo strip above.
  const [attached, setAttached] = useState<OpsFile[]>([]);
  const shown = new Set(
    ["images", "contractorImages", "completionImages"].flatMap(k =>
      Array.isArray(record.data[k]) ? (record.data[k] as string[]) : []
    )
  );
  const extraPhotoIds = attached
    .filter(
      f =>
        (f.mimeType.startsWith("image/") ||
          /\.(jpe?g|png|webp|gif|heic)$/i.test(f.fileName)) &&
        !shown.has(f.id)
    )
    .map(f => f.id);
  return (
    <div className="page-grid">
      <Panel
        title={record.name}
        action={
          <div className="row-actions">
            {canChangeStatus && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setChangingStatus(v => !v)}
                aria-expanded={changingStatus}
              >
                <RefreshCw size={16} />
                تغيير الحالة
              </button>
            )}
            <button type="button" className="btn btn-secondary" onClick={onEdit}>
              <Pencil size={16} />
              {admin ? "تعديل بيانات الطلب" : "إضافة متابعة ميدانية"}
            </button>
            {canDelete && (
              <button type="button" className="btn btn-danger" onClick={() => setDeleting(true)}>
                <Trash2 size={16} />
                حذف الطلب
              </button>
            )}
            {deleting && (
              <DeleteRequest
                record={record}
                onClose={() => setDeleting(false)}
                onDeleted={onDeleted}
              />
            )}
          </div>
        }
      >
        <div className="row-actions">
          <StatusBadge status={record.status} />
          {record.data.emergency && <StatusBadge status="طارئ" />}
          {isOverdue(record) && record.status !== MAINTENANCE_LATE && (
            <StatusBadge status={MAINTENANCE_LATE} />
          )}
        </div>
        {changingStatus && (
          <StatusChanger
            key={`${record.id}-${record.status}`}
            record={record}
            onDone={() => setChangingStatus(false)}
          />
        )}
        <p>
          {text(record.data.description) ? (
            <TranslatedNote text={text(record.data.description)} />
          ) : (
            "لم يُسجّل وصف للمشكلة."
          )}
        </p>
        <RequestPhotos record={record} />
        <PhotoStrip title="الصور المرفقة بالطلب" ids={extraPhotoIds} />
        <ContractorUpdates record={record} />
        {/* The essentials; everything else is under «بيانات إضافية». */}
        <div className="detail-grid">
          <div>
            <small>المسجد</small>
            <b>{nameOf(record.mosqueId)}</b>
            <span className="muted small">{nameOf(record.institutionId)}</span>
          </div>
          <div>
            <small>تاريخ الطلب</small>
            <b>{formatDate(record.date)}</b>
          </div>
          <div>
            <small>الأولوية</small>
            <b>{record.priority || "عادية"}</b>
          </div>
          <div>
            <small>رافع الطلب</small>
            <b>{text(record.data.requester) || nameOf(record.assigneeId)}</b>
          </div>
          <div>
            <small>المقاول</small>
            <b>
              {records.find(r => r.id === record.data.contractorId)?.name ||
                text(record.data.contractor) ||
                "غير معيّن"}
            </b>
          </div>
          {admin && (
            <div>
              <small>التكلفة</small>
              <b>
                {displayCost(
                  record.data.actualCost ?? record.data.estimatedCost
                )}
              </b>
            </div>
          )}
        </div>
        {admin && !record.archivedAt && <ContractorAssign record={record} />}
        {text(record.data.notes) && (
          <>
            <p className="section-label">آخر ملاحظة متابعة</p>
            <p style={{ whiteSpace: "pre-wrap" }}>
              <TranslatedNote text={text(record.data.notes)} />
            </p>
          </>
        )}
        <details className="request-extra">
          <summary>بيانات إضافية</summary>
          <div className="detail-grid">
            <div>
              <small>رقم الطلب الأصلي</small>
              <b>{text(record.data.code) || "غير مسجل"}</b>
            </div>
            {text(record.data.category) && (
              <div>
                <small>فئة الصيانة</small>
                <b>{text(record.data.category)}</b>
              </div>
            )}
            <div>
              <small>تاريخ الاستحقاق</small>
              <b>{formatDate(record.dueDate)}</b>
            </div>
            <div>
              <small>تاريخ الإنجاز الفعلي</small>
              <b>{formatDate(record.completedAt)}</b>
            </div>
            <div>
              <small>موظف المتابعة</small>
              <b>{nameOf(record.assigneeId)}</b>
            </div>
            <div>
              <small>المشرف</small>
              <b>{text(record.data.supervisor) || "غير مسجل"}</b>
            </div>
            <div>
              <small>المسؤول عن الإجراء التالي</small>
              <b>{text(record.data.nextResponsible) || "غير معيّن"}</b>
            </div>
            <div>
              <small>المورد</small>
              <b>{text(record.data.supplier) || "غير معيّن"}</b>
            </div>
            {admin && (
              <>
                <div>
                  <small>التكلفة التقديرية</small>
                  <b>{displayCost(record.data.estimatedCost)}</b>
                </div>
                <div>
                  <small>التكلفة الفعلية</small>
                  <b>{displayCost(record.data.actualCost)}</b>
                </div>
              </>
            )}
            <div>
              <small>تاريخ تسجيل السجل</small>
              <b>{formatDate(record.createdAt)}</b>
            </div>
            <div>
              <small>آخر تحديث</small>
              <b>{formatDate(record.updatedAt)}</b>
            </div>
          </div>
          {record.data.emergency && (
            <InfoNotice tone="amber">
              <strong>مبرر الطوارئ: </strong>
              {text(record.data.emergencyReason) || "غير مسجل"}
            </InfoNotice>
          )}
        </details>
      </Panel>
      <WorkflowTimeline record={record} />
      {materials.length > 0 && (
      <Panel
        title="المواد المطلوبة"
        subtitle="القائمة المسجلة على الطلب، دون افتراض كميات أو أسعار غير متوفرة."
      >
        <DataTable
          columns={[
            { key: "name", label: "المادة" },
            {
              key: "quantity",
              label: "الكمية",
              render: row => (row.quantity == null ? "—" : num(row.quantity)),
            },
            { key: "unit", label: "الوحدة" },
            ...(admin
              ? [
                  {
                    key: "cost",
                    label: "سعر الوحدة",
                    render: (row: Record<string, any>) => displayCost(row.cost),
                  },
                  {
                    key: "total",
                    label: "الإجمالي",
                    render: (row: Record<string, any>) =>
                      row.cost == null || row.quantity == null
                        ? "—"
                        : money(Number(row.cost) * Number(row.quantity)),
                  },
                ]
              : []),
          ]}
          rows={materials}
          emptyTitle="لم تُسجّل قائمة مواد"
          emptyDescription="تُضاف المواد بعد المعاينة من بيانات الطلب لدى مسؤول التشغيل."
        />
      </Panel>
      )}
      <CompletionImages record={record} />
      <Panel
        title="الصور والمستندات"
        subtitle="صور المشكلة والمعاينة وعروض الأسعار وإثبات الإنجاز تُحفظ مع الطلب الأصلي."
      >
        <AttachmentBox recordId={record.id} onFiles={setAttached} />
      </Panel>
      <Panel
        title="سجل الطلب الكامل"
        subtitle="التحديثات والاعتمادات وهوية المنفذ محفوظة دون حذف الأعمال المكتملة."
      >
        <RecordHistory record={record} />
      </Panel>
    </div>
  );
}

export function MaintenancePage() {
  const { records, user, loading, error, refresh, busy } = useOps();
  const search = useSearch();
  // One filter object (search, status, mosque, institution, type, urgency, dates, overdue).
  const [rf, setRf] = useState<RequestFilter>(() => ({
    ...EMPTY_FILTER,
    status: new URLSearchParams(search).get("status") || "",
  }));
  const { query, status, institutionId } = rf;
  const setQuery = (v: string) => setRf(f => ({ ...f, query: v }));
  const setStatus = (v: string) => setRf(f => ({ ...f, status: v }));
  const setInstitutionId = (v: string) => setRf(f => ({ ...f, institutionId: v }));
  const [newOnly, setNewOnly] = useState(
    () => new URLSearchParams(search).get("contractor") === "new"
  );
  // Top-bar counters link here: ?status=جديد (incoming) and ?contractor=new (contractor updates).
  useEffect(() => {
    const params = new URLSearchParams(search);
    const s = params.get("status");
    const fresh = params.get("contractor") === "new";
    if (s || fresh) {
      setStatus(s || "");
      setNewOnly(fresh);
    }
    if (fresh) setTab("all");
  }, [search]);
  const [tab, setTab] = useState<"active" | "closed" | "all">(() =>
    new URLSearchParams(search).get("contractor") === "new" ? "all" : "active"
  );
  const [view, setView] = useState<"table" | "board">("table");
  // ?id=<request> opens that request (links from the visit report's raised requests).
  const [selectedId, setSelectedId] = useState<string | null>(
    () => new URLSearchParams(search).get("id")
  );
  useEffect(() => {
    const id = new URLSearchParams(search).get("id");
    if (id) setSelectedId(id);
  }, [search]);
  const [editor, setEditor] = useState<{ record?: OpsRecord } | null>(null);
  const admin = seesAll(user);
  const maintenance = useMemo(
    () => records.filter(r => r.kind === "maintenance" && !r.archivedAt),
    [records]
  );
  const institutionRecords = records.filter(
    r => r.kind === "institution" && !r.archivedAt
  );
  const nameOf = (id: string | null) =>
    records.find(r => r.id === id)?.name || "غير مسجل";
  const scoped = maintenance.filter(
    r => !institutionId || r.institutionId === institutionId
  );
  const filtered = scoped
    .filter(
      r =>
        (tab === "all" || (tab === "closed" ? isClosed(r) : !isClosed(r))) &&
        (!newOnly || hasNewContractorActivity(r)) &&
        matchesRequest(r, rf, nameOf)
    )
    .sort(
      (a, b) =>
        Number(isOverdue(b)) - Number(isOverdue(a)) ||
        Number(Boolean(b.data.emergency)) - Number(Boolean(a.data.emergency)) ||
        b.updatedAt.localeCompare(a.updatedAt)
    );
  const selected = maintenance.find(r => r.id === selectedId);
  const stages = Array.from(
    new Set([...MAINTENANCE_STAGES, ...maintenance.map(r => r.status)])
  );
  const overdue = scoped.filter(isOverdue).length;
  const emergency = scoped.filter(r => r.data.emergency && !isClosed(r)).length;
  const inStage = (stage: string) =>
    scoped.filter(r => maintenanceStageOf(r.status) === stage).length;
  const openCount = scoped.filter(r => !isClosed(r)).length;
  const newContractor = admin ? scoped.filter(hasNewContractorActivity).length : 0;
  function changeTab(next: "active" | "closed" | "all") {
    setTab(next);
    setStatus("");
  }

  if (loading) return <Spinner label="جاري تحميل طلبات الصيانة…" />;
  return (
    <div className="page-grid">
      <PageHead
        eyebrow="متابعة العناية بالمساجد"
        title="طلبات الصيانة"
        subtitle="من وصف المشكلة إلى إثبات الإنجاز؛ مسؤول واضح وإثبات محفوظ لكل إجراء."
        action={
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !user}
            onClick={() => setEditor({})}
          >
            <Plus size={18} />
            رفع طلب صيانة
          </button>
        }
      />
      {error && (
        <InfoNotice tone="red">
          <span role="alert">{error}</span>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => void refresh()}
          >
            <RefreshCw size={16} />
            إعادة المحاولة
          </button>
        </InfoNotice>
      )}
      <div className="stats-grid">
        <Stat
          label="طلبات نشطة"
          value={num(openCount)}
          note={`${num(scoped.length)} طلبًا محفوظًا${institutionId ? " في المؤسسة المختارة" : " ضمن صلاحيتك"}`}
          icon={<Wrench size={21} />}
        />
        <Stat
          label="طلبات جديدة"
          value={num(inStage("جديد"))}
          note="بانتظار المعاينة"
          icon={<ClipboardList size={21} />}
        />
        <Stat
          label="قيد المعاينة"
          value={num(inStage("قيد المعاينة"))}
          note="تحديد المشكلة في المسجد"
          icon={<Eye size={21} />}
        />
        <Stat
          label="قيد التسعير"
          value={num(inStage("قيد التسعير"))}
          note="تحديد المواد والتكلفة"
          icon={<ClipboardList size={21} />}
        />
        <Stat
          label={MAINTENANCE_AWAITING_INSTITUTION}
          value={num(inStage(MAINTENANCE_AWAITING_INSTITUTION))}
          note="بانتظار الموافقة على السعر"
          icon={<Clock3 size={21} />}
        />
        <Stat
          label="قيد التنفيذ"
          value={num(inStage("قيد التنفيذ"))}
          note={`${num(emergency)} طلب طارئ نشط`}
          icon={<Wrench size={21} />}
        />
        <Stat
          label="مكتملة"
          value={num(scoped.filter(r => MAINTENANCE_DONE_STATUSES.includes(r.status)).length)}
          note={`${num(inStage(MAINTENANCE_CANCELLED))} ملغاة`}
          icon={<ShieldCheck size={21} />}
        />
        <Stat
          label="متأخرة"
          value={num(overdue)}
          note="تجاوزت الاستحقاق ولم تُكمل"
          tone={overdue ? "red" : "green"}
          icon={<Clock3 size={21} />}
        />
      </div>
      {(overdue > 0 || emergency > 0) && (
        <InfoNotice tone="amber">
          <strong>أولوية المتابعة: </strong>
          {num(overdue)} طلب متأخر، و{num(emergency)} طارئ نشط. تبدأ القائمة
          بالمتأخر ثم الطارئ.
        </InfoNotice>
      )}
      <Panel
        title="سجل الصيانة"
        subtitle="المكتمل والملغي يبقيان في السجل؛ الطلبات المؤرشفة منطقيًا متاحة في الأرشيف العام."
        action={
          admin && filtered.length > 0 ? (
            <div className="row-actions">
              <ExportButton
                kind="maintenance"
                ids={filtered.map(r => r.id)}
                format="xlsx"
              />
              <ExportButton
                kind="maintenance"
                ids={filtered.map(r => r.id)}
                format="pdf"
              />
            </div>
          ) : undefined
        }
      >
        <div className="tabs" role="tablist" aria-label="نطاق طلبات الصيانة">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "active"}
            className={tab === "active" ? "active" : ""}
            onClick={() => changeTab("active")}
          >
            النشطة <span>{num(openCount)}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "closed"}
            className={tab === "closed" ? "active" : ""}
            onClick={() => changeTab("closed")}
          >
            المكتملة والملغاة{" "}
            <span>{num(scoped.filter(isClosed).length)}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "all"}
            className={tab === "all" ? "active" : ""}
            onClick={() => changeTab("all")}
          >
            كل الطلبات <span>{num(scoped.length)}</span>
          </button>
        </div>
        <div className="filter-bar">
          <MaintenanceFilterBar
            requests={maintenance}
            value={rf}
            nameOf={nameOf}
            placeholder="رقم الطلب، المسجد، نوع الخلل، المقاول أو المسؤول التالي…"
            onChange={next => {
              setRf(next);
              const value = next.status;
              if (
                value &&
                value !== status &&
                ((tab === "active" && CLOSED.includes(value)) ||
                  (tab === "closed" && !CLOSED.includes(value)))
              )
                setTab("all");
            }}
          />
          {admin && (newContractor > 0 || newOnly) && (
            <button
              type="button"
              className={`btn ${newOnly ? "btn-primary" : "btn-secondary"}`}
              aria-pressed={newOnly}
              onClick={() => setNewOnly(v => !v)}
            >
              تحديثات مقاولين جديدة <span>{num(newContractor)}</span>
            </button>
          )}
          <div className="row-actions" aria-label="طريقة العرض">
            <button
              type="button"
              className={`btn ${view === "table" ? "btn-primary" : "btn-secondary"}`}
              aria-pressed={view === "table"}
              onClick={() => setView("table")}
            >
              <List size={17} />
              قائمة
            </button>
            <button
              type="button"
              className={`btn ${view === "board" ? "btn-primary" : "btn-secondary"}`}
              aria-pressed={view === "board"}
              onClick={() => setView("board")}
            >
              <Columns3 size={17} />
              مراحل
            </button>
          </div>
        </div>
        <p className="small muted">
          {num(filtered.length)} طلب في النتائج · المؤشرات مشتقة من السجلات
          المتاحة والمؤسسة المختارة.
        </p>
        {!filtered.length ? (
          <EmptyState
            title={
              maintenance.length
                ? "لا توجد طلبات مطابقة"
                : "لم تُسجّل طلبات صيانة بعد"
            }
            description={
              maintenance.length
                ? "غيّر نطاق الحالات أو المؤسسة أو عبارة البحث. الطلبات المكتملة موجودة في تبويبها."
                : "ارفع طلبًا مرتبطًا بمسجد مصرح لك، ثم أرفق وصف المشكلة وصورها. لا توجد سجلات تاريخية افتراضية."
            }
            icon={<Wrench size={28} />}
            action={
              maintenance.length ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setRf(EMPTY_FILTER);
                    setNewOnly(false);
                    setTab("all");
                  }}
                >
                  عرض كل الطلبات
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !user}
                  onClick={() => setEditor({})}
                >
                  <Plus size={16} />
                  رفع أول طلب
                </button>
              )
            }
          />
        ) : view === "table" ? (
          <DataTable<OpsRecord>
            rows={filtered}
            pageSize={25}
            onRow={record => setSelectedId(record.id)}
            columns={[
              {
                key: "request",
                label: "الطلب",
                render: record => (
                  <div>
                    <b>{shortTitle(record)}</b>
                    <p className="small muted">
                      {record.data.code
                        ? `رقم ${record.data.code}`
                        : "رقم المصدر غير مسجل"}
                      {record.data.emergency && " · طارئ"}
                    </p>
                  </div>
                ),
              },
              {
                key: "location",
                label: "المسجد / المؤسسة",
                render: record => (
                  <div>
                    {nameOf(record.mosqueId)}
                    <p className="small muted">
                      {nameOf(record.institutionId)}
                    </p>
                  </div>
                ),
              },
              {
                key: "status",
                label: "الحالة",
                render: record => (
                  <div>
                    <StatusBadge status={record.status} />
                    {isOverdue(record) && record.status !== MAINTENANCE_LATE && (
                      <p className="small error-text">متأخر عن الاستحقاق</p>
                    )}
                    <ContractorBadge record={record} />
                  </div>
                ),
              },
              {
                key: "dueDate",
                label: "الطلب / الاستحقاق",
                render: record => (
                  <div>
                    <AgeDate record={record} />
                    {record.dueDate && (
                      <p className="small muted">
                        استحقاق: {formatDate(record.dueDate)}
                      </p>
                    )}
                  </div>
                ),
              },
              {
                key: "nextResponsible",
                label: "الإجراء التالي",
                render: record => {
                  const who = text(record.data.nextResponsible);
                  const closed = isClosed(record);
                  return (
                    <div>
                      <b>{nextAction(record)}</b>
                      {!closed && (
                        <p className="small muted">
                          {who ? `المسؤول: ${who}` : "المسؤول: لم يُحدَّد"}
                        </p>
                      )}
                    </div>
                  );
                },
              },
              ...(admin
                ? [
                    {
                      key: "cost",
                      label: "التكلفة",
                      render: (record: OpsRecord) => (
                        <div>
                          {displayCost(
                            record.data.actualCost ?? record.data.estimatedCost
                          )}
                          <p className="small muted">
                            {record.data.actualCost != null
                              ? "فعلية"
                              : record.data.estimatedCost != null
                                ? "تقديرية"
                                : "غير متوفرة"}
                          </p>
                        </div>
                      ),
                    },
                  ]
                : []),
              {
                key: "updatedAt",
                label: "آخر تحديث",
                render: record => formatDate(record.updatedAt),
              },
              {
                key: "actions",
                label: "التفاصيل",
                render: record => (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`فتح طلب ${record.name}`}
                    onClick={event => {
                      event.stopPropagation();
                      setSelectedId(record.id);
                    }}
                  >
                    <ArrowLeft size={18} />
                  </button>
                ),
              },
            ]}
          />
        ) : (
          <div className="page-grid">
            {stages
              .filter(stage => filtered.some(r => r.status === stage))
              .map(stage => {
                const stageRows = filtered.filter(r => r.status === stage);
                return (
                  <Panel
                    key={stage}
                    title={maintenanceStatusLabel(stage)}
                    subtitle={`${num(stageRows.length)} طلب · ${STAGE_HELP[maintenanceStageOf(stage)] || "متابعة الحالة المسجلة"}`}
                  >
                    {stageRows.map(record => (
                      <article
                        className="panel"
                        key={record.id}
                        style={{ padding: "1rem", marginBlockEnd: ".75rem" }}
                      >
                        <div className="row-actions">
                          <StatusBadge status={record.priority || "عادية"} />
                          {record.data.emergency && (
                            <StatusBadge status="طارئ" />
                          )}
                          {isOverdue(record) && record.status !== MAINTENANCE_LATE && (
                            <StatusBadge status={MAINTENANCE_LATE} />
                          )}
                        </div>
                        <h3>{record.name}</h3>
                        <p className="small muted">
                          {text(record.data.code)
                            ? `رقم ${record.data.code} · `
                            : ""}
                          {nameOf(record.mosqueId)} ·{" "}
                          {nameOf(record.institutionId)}
                        </p>
                        <p>
                          {text(record.data.description) ||
                            "لم يُسجل وصف للمشكلة."}
                        </p>
                        <div className="detail-grid">
                          <div>
                            <small>الإجراء لدى</small>
                            <b>
                              {text(record.data.nextResponsible) || "غير معيّن"}
                            </b>
                          </div>
                          <div>
                            <small>الاستحقاق</small>
                            <b>{formatDate(record.dueDate)}</b>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => setSelectedId(record.id)}
                        >
                          تفاصيل ومتابعة <ArrowLeft size={16} />
                        </button>
                      </article>
                    ))}
                  </Panel>
                );
              })}
          </div>
        )}
      </Panel>
      <Modal
        wide
        open={Boolean(selected && !editor)}
        title="تفاصيل طلب الصيانة"
        onClose={() => {
          if (!busy) setSelectedId(null);
        }}
      >
        {selected && (
          <MaintenanceDetails
            record={selected}
            onEdit={() => setEditor({ record: selected })}
            onDeleted={() => setSelectedId(null)}
          />
        )}
      </Modal>
      <Modal
        wide
        open={Boolean(editor)}
        title={
          editor?.record
            ? admin
              ? "تعديل طلب الصيانة"
              : "تحديث المتابعة الميدانية"
            : "رفع طلب صيانة جديد"
        }
        onClose={() => {
          if (!busy) setEditor(null);
        }}
      >
        {editor && (
          <MaintenanceForm
            key={editor.record?.id || "new"}
            record={editor.record}
            onClose={() => setEditor(null)}
            onSaved={record => {
              setEditor(null);
              setSelectedId(record.id);
            }}
          />
        )}
      </Modal>
    </div>
  );
}
