import { seesAll } from "@/lib/access";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearch } from "wouter";
import {
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock3,
  MapPin,
  Plus,
  Pencil,
  Archive,
  Users,
  UserCheck,
  Repeat2,
  ArrowUpLeft,
  Play,
  Paperclip,
  Trash2,
  FileText,
} from "lucide-react";
import { useOps } from "@/contexts/OpsContext";
import { api, fileBase64 } from "@/lib/ops-api";
import {
  CreateLoginAccount,
  ResetLoginPassword,
} from "@/components/ops/LoginAccounts";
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
  RecordDetails,
  SearchBox,
  Spinner,
  Stat,
  StatusBadge,
  formatDate,
  num,
} from "@/components/ops/ui";
import { TranslatedNote } from "@/components/ops/Translated";
import {
  MAINTENANCE_STAGES,
  TASK_TYPES,
  WEEKDAY_LABELS,
  todayRiyadh,
  type DailyTaskTemplate,
  type OpsRecord,
  type OpsUser,
  type SaveRecord,
} from "@shared/ops";
import {
  VISIT_REPORT_PERMISSION_LABEL,
  hasVisitReportPermission,
} from "@shared/visit-report";
import { FINANCE_PERMISSION_LABEL } from "@shared/finance";

const TASK_DONE = ["مكتمل", "تمت المراجعة"];
const WEEKDAYS = [
  "الأحد",
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
];
const done = (r: OpsRecord) => TASK_DONE.includes(r.status);
const taskDate = (r: OpsRecord) => r.dueDate || r.date || "";
const visitStatus = (r: OpsRecord) =>
  r.status === "مجدولة" &&
  !!r.date &&
  r.date < todayRiyadh() &&
  !r.data.updateDate &&
  !r.data.updatedVisit
    ? "لم يتم التحديث"
    : r.status;
const reportActionLabel = (r: OpsRecord, canReport = true) =>
  r.data.report?.status === "معتمد" || !canReport
    ? "عرض المحضر"
    : r.data.report
      ? "إكمال المحضر"
      : "تعبئة المحضر";
const typeOf = (r: OpsRecord) => String(r.data.type || r.data.taskType || "");
const stringIds = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string")
    : [];
const mosqueIds = (r: OpsRecord) => [
  ...new Set([
    ...stringIds(r.data.mosqueIds),
    ...(r.mosqueId ? [r.mosqueId] : []),
  ]),
];
const active = (records: OpsRecord[], kind: OpsRecord["kind"]) =>
  records.filter(r => r.kind === kind && !r.archivedAt);
const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : "تعذر حفظ العملية. يرجى المحاولة مجدداً.";
function addDays(date: string, days: number) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function weekRange() {
  const date = todayRiyadh();
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  const from = addDays(date, -day);
  return { from, to: addDays(from, 6) };
}
function dateIn(date: string, from: string, to: string) {
  return (!from || date >= from) && (!to || date <= to);
}
function validateRange(from: string, to: string) {
  if (from && to && from > to)
    throw new Error("تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.");
}
// Server-managed lifecycle fields must never be replayed through generic save.
function editableData(data?: Record<string, any>) {
  const protectedKeys = new Set([
    "history",
    "completedBy",
    "completionNote",
    "stockApplied",
    "stockAppliedAt",
    "approvedBy",
    "approvedAt",
    "noUpdates",
  ]);
  return Object.fromEntries(
    Object.entries(data || {}).filter(([key]) => !protectedKeys.has(key))
  );
}
function useDeepLink(
  kind: OpsRecord["kind"] | OpsRecord["kind"][],
  openRecord: (id: string) => void,
  openNew: () => void
) {
  const ops = useOps();
  const search = useSearch();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (ops.loading || handled.current === search) return;
    const params = new URLSearchParams(search);
    if (params.get("new") === "1" && seesAll(ops.user)) {
      handled.current = search;
      openNew();
      return;
    }
    const id = params.get("record");
    if (
      id &&
      ops.records.some(
        r =>
          r.id === id &&
          (Array.isArray(kind) ? kind.includes(r.kind) : r.kind === kind)
      )
    ) {
      handled.current = search;
      openRecord(id);
    } else if (!id) handled.current = search;
  }, [
    search,
    ops.loading,
    ops.user?.role,
    ops.records,
    kind,
    openRecord,
    openNew,
  ]);
}
function useAction() {
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function perform(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  return { pending, error, perform, setError };
}
function FormError({ error }: { error: string }) {
  return error ? (
    <p className="error-text" role="alert">
      {error}
    </p>
  ) : null;
}
function MultiSelect({
  records,
  value,
  onChange,
  empty = "لا توجد سجلات متاحة للاختيار",
}: {
  records: OpsRecord[];
  value: string[];
  onChange: (v: string[]) => void;
  empty?: string;
}) {
  if (!records.length) return <p className="muted">{empty}</p>;
  return (
    <div style={{ display: "grid", gap: 8, maxHeight: 220, overflowY: "auto" }}>
      {records.map(r => (
        <label
          key={r.id}
          style={{ display: "flex", gap: 10, alignItems: "center" }}
        >
          <input
            type="checkbox"
            checked={value.includes(r.id)}
            onChange={e =>
              onChange(
                e.target.checked
                  ? [...value, r.id]
                  : value.filter(id => id !== r.id)
              )
            }
          />
          <span>
            {r.name} <span className="muted small">{r.data.code || ""}</span>
          </span>
        </label>
      ))}
    </div>
  );
}
function SelectEmployee({
  value,
  onChange,
  required = true,
}: {
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
}) {
  const { records } = useOps();
  const rows = active(records, "employee").filter(
    r => r.data.active !== false || r.id === value
  );
  return (
    <Field label="الموظف المسؤول" required={required}>
      <select
        required={required}
        value={value}
        onChange={e => onChange(e.target.value)}
      >
        <option value="">اختر الموظف</option>
        {rows.map(r => (
          <option key={r.id} value={r.id}>
            {r.name}
            {r.data.active === false ? " — غير نشط" : ""}
          </option>
        ))}
      </select>
    </Field>
  );
}
function AttachBeforeSave({
  files,
  setFiles,
}: {
  files: File[];
  setFiles: (files: File[]) => void;
}) {
  return (
    <Field
      label="صور ومستندات"
      hint="تُرفع بعد حفظ السجل. الحد الأعلى لكل ملف 15 ميجابايت."
    >
      <input
        type="file"
        multiple
        onChange={e => setFiles(Array.from(e.target.files || []))}
      />
      {files.length > 0 && (
        <span className="small">
          <Paperclip size={15} /> {files.map(f => f.name).join("، ")}
        </span>
      )}
    </Field>
  );
}
async function uploadFiles(id: string, files: File[], uploaded: Set<File>) {
  for (const file of files) {
    if (uploaded.has(file)) continue;
    if (file.size > 15 * 1024 * 1024)
      throw new Error(`المرفق ${file.name} يتجاوز 15 ميجابايت.`);
    await api.upload({
      recordId: id,
      fileName: file.name,
      mimeType: file.type || "application/octet-stream",
      base64: await fileBase64(file),
    });
    uploaded.add(file);
  }
}
function Connections({ record }: { record: OpsRecord }) {
  const { records } = useOps();
  const lookup = (id?: string | null) =>
    records.find(r => r.id === id)?.name || "—";
  return (
    <div className="detail-grid">
      <div>
        <small>نوع المهمة</small>
        <b>
          {record.kind === "task"
            ? typeOf(record) || "غير محدد"
            : "زيارة ميدانية"}
        </b>
      </div>
      <div>
        <small>المؤسسة</small>
        <b>{lookup(record.institutionId)}</b>
      </div>
      <div>
        <small>المساجد المشمولة</small>
        <b>{mosqueIds(record).map(lookup).join("، ") || "غير مرتبطة بمسجد"}</b>
      </div>
      <div>
        <small>تاريخ الإنجاز</small>
        <b>{formatDate(record.completedAt)}</b>
      </div>
      <div>
        <small>الأولوية</small>
        <b>{record.priority || "عادية"}</b>
      </div>
      {record.data.taskId && (
        <div>
          <small>المهمة المرتبطة</small>
          <b>{lookup(record.data.taskId)}</b>
        </div>
      )}
      {record.data.updateDate && (
        <div>
          <small>تاريخ تحديث الزيارة</small>
          <b>{formatDate(record.data.updateDate)}</b>
        </div>
      )}
    </div>
  );
}
function TaskForm({
  record,
  onClose,
}: {
  record?: OpsRecord;
  onClose: () => void;
}) {
  const ops = useOps();
  const action = useAction();
  const [savedId, setSavedId] = useState(record?.id || "");
  const uploaded = useRef(new Set<File>());
  const [name, setName] = useState(record?.name || "");
  const [type, setType] = useState(record ? typeOf(record) : TASK_TYPES[0]);
  const [assignee, setAssignee] = useState(record?.assigneeId || "");
  const [date, setDate] = useState(record?.date || todayRiyadh());
  const [due, setDue] = useState(record?.dueDate || todayRiyadh());
  const [priority, setPriority] = useState(record?.priority || "عادي");
  const [institution, setInstitution] = useState(record?.institutionId || "");
  const [mosques, setMosques] = useState(record ? mosqueIds(record) : []);
  const [description, setDescription] = useState(
    String(record?.data.description || "")
  );
  const [notes, setNotes] = useState(String(record?.data.notes || ""));
  const [files, setFiles] = useState<File[]>([]);
  const [maintenanceIds, setMaintenanceIds] = useState(
    stringIds(record?.data.maintenanceIds)
  );
  const allMosques = active(ops.records, "mosque");
  const institutions = active(ops.records, "institution");
  const visibleMosques = allMosques.filter(
    r =>
      !institution || r.institutionId === institution || mosques.includes(r.id)
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    void action.perform(async () => {
      if (!TASK_TYPES.includes(type))
        throw new Error("اختر نوعاً معتمداً للمهمة.");
      if (!name.trim() || !assignee || !due)
        throw new Error("أدخل عنوان المهمة والموظف وتاريخ التنفيذ.");
      if (type === TASK_TYPES[0] && !mosques.length)
        throw new Error("اختر مسجداً واحداً على الأقل لمهمة الزيارة.");
      const result: OpsRecord = await ops.save({
        id: savedId || undefined,
        kind: "task",
        name: name.trim(),
        status: record?.status || "مطلوب",
        priority,
        date,
        dueDate: due,
        assigneeId: assignee,
        institutionId: institution || null,
        mosqueId: mosques[0] || null,
        data: {
          ...editableData(record?.data),
          type,
          taskType: type,
          mosqueIds: mosques,
          maintenanceIds,
          description,
          notes,
        },
      });
      setSavedId(result.id);
      await ops.run(
        () => uploadFiles(result.id, files, uploaded.current),
        files.length ? "تم حفظ مرفقات المهمة" : ""
      );
      onClose();
    });
  }
  return (
    <>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="عنوان المهمة" required>
            <input
              required
              value={name}
              onChange={e => setName(e.target.value)}
            />
          </Field>
          <Field label="نوع المهمة" required>
            <select value={type} onChange={e => setType(e.target.value)}>
              {TASK_TYPES.map(t => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <SelectEmployee value={assignee} onChange={setAssignee} />
          <Field label="الأولوية">
            <select
              value={priority}
              onChange={e => setPriority(e.target.value)}
            >
              {[...new Set(["عادي", "مرتفعة", "عاجلة", priority])].map(t => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </Field>
          <Field label="تاريخ المهمة" required>
            <input
              type="date"
              required
              value={date}
              onChange={e => setDate(e.target.value)}
            />
          </Field>
          <Field label="تاريخ التنفيذ المطلوب" required>
            <input
              type="date"
              required
              value={due}
              onChange={e => setDue(e.target.value)}
            />
          </Field>
          <Field
            label="المؤسسة"
            hint="اختياري؛ مهام تحديث الصيانة لا تتطلب مؤسسة أو مسجداً."
          >
            <select
              value={institution}
              onChange={e => setInstitution(e.target.value)}
            >
              <option value="">دون مؤسسة محددة</option>
              {institutions.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="وصف المهمة">
            <textarea
              rows={3}
              value={description}
              onChange={e => setDescription(e.target.value)}
            />
          </Field>
          <Field label="ملاحظات التكليف">
            <textarea
              rows={3}
              value={notes}
              onChange={e => setNotes(e.target.value)}
            />
          </Field>
          <AttachBeforeSave files={files} setFiles={setFiles} />
        </div>
        <Panel
          title="نطاق العمل · المساجد"
          subtitle="يمكن أن تشمل المهمة أكثر من مسجد. الربط غير إلزامي إلا في مهمة الزيارة."
        >
          <MultiSelect
            records={visibleMosques}
            value={mosques}
            onChange={setMosques}
            empty="لا توجد مساجد متاحة. أضف المساجد من الدليل قبل إنشاء مهمة زيارة."
          />
        </Panel>
        {type === TASK_TYPES[1] && (
          <Panel
            title="طلبات الصيانة المسندة ضمن المهمة"
            subtitle="يمكن إسناد عدة طلبات دون ربط المهمة بمسجد. يحدد هذا الربط الطلبات التي يستطيع الموظف الوصول إليها."
          >
            <MultiSelect
              records={active(ops.records, "maintenance")}
              value={maintenanceIds}
              onChange={setMaintenanceIds}
              empty="لا توجد طلبات صيانة متاحة للإسناد."
            />
          </Panel>
        )}
        <FormError error={action.error} />
        <div className="form-actions">
          <button
            className="btn btn-primary"
            disabled={action.pending || ops.busy}
          >
            {action.pending ? "جاري الحفظ…" : "حفظ المهمة"}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={action.pending}
            onClick={onClose}
          >
            إلغاء
          </button>
        </div>
      </form>
      {savedId && <AttachmentBox recordId={savedId} />}
    </>
  );
}

type MaintenanceDraft = {
  id: string;
  status: string;
  notes: string;
  changed: boolean;
};
function MaintenanceUpdates({ task }: { task: OpsRecord }) {
  const ops = useOps();
  const action = useAction();
  const available = active(ops.records, "maintenance");
  const [drafts, setDrafts] = useState<MaintenanceDraft[]>([]);
  const [selected, setSelected] = useState("");
  const [message, setMessage] = useState("");
  const update = (id: string, patch: Partial<MaintenanceDraft>) =>
    setDrafts(rows =>
      rows.map(r => (r.id === id ? { ...r, ...patch, changed: true } : r))
    );
  function submit(e: FormEvent) {
    e.preventDefault();
    void action.perform(async () => {
      const changed = drafts.filter(d => d.changed);
      if (!changed.length)
        throw new Error("أضف طلباً وعدّل ملاحظاته أو حالته قبل الحفظ.");
      for (const row of changed)
        if (!row.notes.trim())
          throw new Error("أضف ملاحظة متابعة لكل طلب قبل حفظ النموذج.");
      setMessage("");
      let saved = 0;
      try {
        await ops.run(async () => {
          for (const row of changed) {
            const record = available.find(r => r.id === row.id);
            if (!record)
              throw new Error("أحد الطلبات لم يعد متاحاً ضمن صلاحياتك.");
            if (!row.notes.trim())
              throw new Error(`أضف ملاحظة متابعة للطلب «${record.name}».`);
            const data = {
              notes: row.notes,
            };
            if (row.status !== record.status)
              await api.transition({
                id: row.id,
                status: row.status,
                note: row.notes,
                data,
              });
            else
              await api.save({
                id: record.id,
                kind: "maintenance",
                name: record.name,
                data,
              });
            saved++;
            setDrafts(rows =>
              rows.map(d => (d.id === row.id ? { ...d, changed: false } : d))
            );
          }
          await api.save({
            id: task.id,
            kind: "task",
            name: task.name,
            data: {
              updates: [
                ...(Array.isArray(task.data.updates) ? task.data.updates : []),
                ...changed.map(
                  row => `طلب ${row.id} · ${row.status} · ${row.notes}`
                ),
              ],
            },
          });
        }, "تم حفظ تحديثات طلبات الصيانة");
        setMessage(
          `تم تحديث ${num(saved)} طلب. يمكنك الآن توثيق إنجاز المهمة.`
        );
      } catch (e) {
        setMessage(
          saved
            ? `حُفظ ${num(saved)} طلب قبل تعذر العملية. لم تُغلق المهمة؛ أعد محاولة التحديثات المتبقية.`
            : ""
        );
        await ops.refresh();
        throw e;
      }
    });
  }
  return (
    <Panel
      title="تحديث عدة طلبات ضمن المهمة"
      subtitle="تُحفظ التحديثات على الطلبات الأصلية وبمعرّفاتها الفعلية، ويُسجّل رابط المهمة."
    >
      <form onSubmit={submit}>
        <div className="filter-bar">
          <select
            value={selected}
            onChange={e => setSelected(e.target.value)}
            aria-label="اختيار طلب صيانة"
          >
            <option value="">اختر طلباً متاحاً</option>
            {available
              .filter(r => !drafts.some(d => d.id === r.id))
              .map(r => (
                <option key={r.id} value={r.id}>
                  {r.data.code || r.id.slice(0, 8)} · {r.name}
                </option>
              ))}
          </select>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!selected || action.pending}
            onClick={() => {
              const r = available.find(r => r.id === selected);
              if (r)
                setDrafts(rows => [
                  ...rows,
                  {
                    id: r.id,
                    status: r.status,
                    notes: String(r.data.notes || ""),
                    changed: false,
                  },
                ]);
              setSelected("");
            }}
          >
            <Plus size={16} />
            إضافة إلى النموذج
          </button>
        </div>
        {drafts.map(row => (
          <div
            className="panel"
            key={row.id}
            style={{ padding: 16, marginBlock: 12 }}
          >
            <div className="row-actions">
              <b>{available.find(r => r.id === row.id)?.name || row.id}</b>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={action.pending}
                onClick={() =>
                  setDrafts(rows => rows.filter(d => d.id !== row.id))
                }
              >
                إزالة من النموذج
              </button>
            </div>
            <div className="form-grid">
              <Field label="الحالة">
                <select
                  value={row.status}
                  onChange={e => update(row.id, { status: e.target.value })}
                >
                  {[
                    ...new Set([
                      row.status,
                      // Admin: any stage except review-before-done and «مكتمل» (needs photos,
                      // done from the request page). Staff: no status changes (2026-12-15).
                      ...(seesAll(ops.user)
                        ? MAINTENANCE_STAGES.filter(
                            s =>
                              s !== "مكتمل" &&
                              (s !== "تمت المراجعة" ||
                                available.find(r => r.id === row.id)?.status ===
                                  "مكتمل")
                          )
                        : []),
                    ]),
                  ].map(s => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </Field>
              <Field label="ملاحظة المتابعة" required>
                <textarea
                  value={row.notes}
                  onChange={e => update(row.id, { notes: e.target.value })}
                  rows={2}
                />
              </Field>
            </div>
          </div>
        ))}
        {!available.length && (
          <p className="muted">لا توجد طلبات صيانة متاحة ضمن صلاحياتك.</p>
        )}
        <FormError error={action.error} />
        {message && <InfoNotice>{message}</InfoNotice>}
        <div className="form-actions">
          <button
            className="btn btn-secondary"
            disabled={
              action.pending || ops.busy || !drafts.some(d => d.changed)
            }
          >
            حفظ تحديثات الطلبات
          </button>
          <Link className="btn btn-ghost" href="/maintenance">
            فتح قسم الصيانة <ArrowUpLeft size={16} />
          </Link>
        </div>
      </form>
    </Panel>
  );
}
function TaskExecution({
  task,
  onClose,
}: {
  task: OpsRecord;
  onClose: () => void;
}) {
  const ops = useOps();
  const action = useAction();
  const [note, setNote] = useState(String(task.data.completionNote || ""));
  const [visited, setVisited] = useState(stringIds(task.data.visitedMosqueIds));
  const [newRequests, setNewRequests] = useState(
    stringIds(task.data.newRequestIds)
  );
  const [requestedUpdates, setRequestedUpdates] = useState(
    String(task.data.requestedUpdates || "")
  );
  const [noUpdates, setNoUpdates] = useState(false);
  const isVisit = typeOf(task) === TASK_TYPES[0];
  const isUpdate = typeOf(task) === TASK_TYPES[1];
  const scope = mosqueIds(task);
  const relatedMosques = ops.records.filter(
    r => r.kind === "mosque" && scope.includes(r.id)
  );
  const canExecute =
    !done(task) &&
    !task.archivedAt &&
    (seesAll(ops.user) ||
      (!!ops.user?.employeeId &&
        task.assigneeId === ops.user.employeeId &&
        taskDate(task) === todayRiyadh()));
  function submit(e: FormEvent) {
    e.preventDefault();
    void action.perform(async () => {
      if (!canExecute) throw new Error("هذه المهمة غير متاحة للتنفيذ.");
      if (!note.trim())
        throw new Error("دوّن ملاحظة الإنجاز أو سبب عدم وجود تحديثات.");
      if (isVisit && scope.some(id => !visited.includes(id)))
        throw new Error("وثّق زيارة جميع المساجد المشمولة قبل إنهاء المهمة.");
      await ops.run(
        async () => {
          await api.save({
            id: task.id,
            kind: "task",
            name: task.name,
            data: {
              notes: note,
              ...(isVisit
                ? {
                    visitedMosqueIds: visited,
                    newRequestIds: newRequests,
                    requestedUpdates,
                  }
                : {}),
            },
          });
          await api.completeTask({
            id: task.id,
            note: note.trim(),
            noUpdates: isUpdate && noUpdates,
          });
        },
        noUpdates
          ? "أُنجزت مهمة التحديث دون مستجدات"
          : "تم إنجاز المهمة وحفظها في السجل"
      );
      onClose();
    });
  }
  return (
    <>
      <Connections record={task} />
      <RecordDetails record={task} />
      {task.data.notes && (
        <InfoNotice>
          <b>ملاحظات التكليف</b>
          <p>
            <TranslatedNote text={String(task.data.notes)} />
          </p>
        </InfoNotice>
      )}
      {task.data.completionNote && (
        <InfoNotice>
          <b>توثيق الإنجاز</b>
          <p>
            <TranslatedNote text={String(task.data.completionNote)} />
          </p>
        </InfoNotice>
      )}
      {Array.isArray(task.data.updates) && task.data.updates.length > 0 && (
        <Panel title="التحديثات المرتبطة بالمهمة">
          {task.data.updates.map((entry: any, i: number) => (
            <p key={i}>
              <TranslatedNote text={typeof entry === "string" ? entry : String(entry?.note || "")} />
            </p>
          ))}
        </Panel>
      )}
      {task.data.requestedUpdates && (
        <p>
          <b>التحديثات المطلوبة: </b>
          {task.data.requestedUpdates}
        </p>
      )}
      {stringIds(task.data.newRequestIds).length > 0 && (
        <p>
          <b>الطلبات المرتبطة: </b>
          {stringIds(task.data.newRequestIds)
            .map(id => ops.records.find(r => r.id === id)?.name || id)
            .join("، ")}
        </p>
      )}
      {canExecute && (
        <>
          {isUpdate && <MaintenanceUpdates task={task} />}
          <Panel
            title="توثيق الإنجاز"
            subtitle="لن تختفي المهمة عند إكمالها؛ تُحفظ الملاحظات والمرفقات في السجل."
          >
            <form onSubmit={submit}>
              {isVisit && (
                <>
                  <div className="section-label">
                    قائمة المساجد التي تمت زيارتها
                  </div>
                  <MultiSelect
                    records={relatedMosques}
                    value={visited}
                    onChange={setVisited}
                  />
                  <Field label="التحديثات المطلوبة">
                    <textarea
                      rows={3}
                      value={requestedUpdates}
                      onChange={e => setRequestedUpdates(e.target.value)}
                    />
                  </Field>
                  <Panel
                    title="طلبات جديدة مرتبطة بهذه الزيارة"
                    action={
                      <Link
                        className="btn btn-secondary"
                        href={`/maintenance?task=${encodeURIComponent(task.id)}`}
                      >
                        <Plus size={16} />
                        رفع طلب صيانة
                      </Link>
                    }
                  >
                    <MultiSelect
                      records={active(ops.records, "maintenance").filter(
                        r =>
                          !r.mosqueId ||
                          scope.includes(r.mosqueId) ||
                          newRequests.includes(r.id)
                      )}
                      value={newRequests}
                      onChange={setNewRequests}
                      empty="لا توجد طلبات صيانة متاحة للربط. ارفع الطلب من قسم الصيانة ثم اربطه بالزيارة."
                    />
                  </Panel>
                </>
              )}
              <Field
                label={noUpdates ? "سبب عدم وجود تحديثات" : "ملاحظة الإنجاز"}
                required
              >
                <textarea
                  required
                  rows={3}
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  placeholder="وثّق ما أُنجز وأي متابعة مطلوبة…"
                />
              </Field>
              {isUpdate && (
                <button
                  type="button"
                  className={`btn ${noUpdates ? "btn-primary" : "btn-secondary"}`}
                  aria-pressed={noUpdates}
                  disabled={action.pending}
                  onClick={() => setNoUpdates(v => !v)}
                >
                  لا توجد تحديثات مطلوبة
                </button>
              )}
              {noUpdates && (
                <InfoNotice>
                  سيُحفظ السبب ويُستخدم إجراء إكمال مهمة التحديث دون مستجدات.
                </InfoNotice>
              )}
              <FormError error={action.error} />
              <div className="form-actions">
                <button
                  className="btn btn-primary"
                  disabled={action.pending || ops.busy}
                >
                  <CheckCircle2 size={17} />
                  {action.pending
                    ? "جاري توثيق الإنجاز…"
                    : noUpdates
                      ? "تأكيد إنهاء المهمة دون تحديثات"
                      : "إنجاز المهمة"}
                </button>
                {task.status !== "قيد التنفيذ" && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={action.pending || ops.busy}
                    onClick={() =>
                      void action.perform(async () => {
                        await ops.transition({
                          id: task.id,
                          status: "قيد التنفيذ",
                          note: "بدء تنفيذ المهمة",
                        });
                      })
                    }
                  >
                    <Play size={16} />
                    بدء العمل
                  </button>
                )}
              </div>
            </form>
          </Panel>
        </>
      )}
    </>
  );
}
function ArchiveConfirm({
  record,
  onClose,
}: {
  record: OpsRecord;
  onClose: () => void;
}) {
  const ops = useOps();
  const action = useAction();
  return (
    <Modal
      open
      title="أرشفة السجل"
      onClose={() => {
        if (!action.pending) onClose();
      }}
    >
      <InfoNotice>
        سيُنقل «{record.name}» إلى الأرشيف دون حذف التفاصيل أو سجل التحديثات.
        أرشفة جدول زيارة توقف توليد زيارات جديدة منه.
      </InfoNotice>
      <FormError error={action.error} />
      <div className="form-actions">
        <button
          className="btn btn-danger"
          disabled={action.pending || ops.busy}
          onClick={() =>
            void action.perform(async () => {
              await ops.remove(record.id);
              onClose();
            })
          }
        >
          <Archive size={16} />
          تأكيد الأرشفة
        </button>
        <button
          className="btn btn-ghost"
          disabled={action.pending}
          onClick={onClose}
        >
          إلغاء
        </button>
      </div>
    </Modal>
  );
}

export function TasksPage() {
  const ops = useOps();
  const admin = seesAll(ops.user);
  const initialWeek = useMemo(weekRange, []);
  const [from, setFrom] = useState(initialWeek.from);
  const [to, setTo] = useState(initialWeek.to);
  const [query, setQuery] = useState("");
  const [employee, setEmployee] = useState("");
  const [status, setStatus] = useState("");
  const [tab, setTab] = useState<"list" | "calendar" | "history">("list");
  const [editing, setEditing] = useState<OpsRecord | "new" | null>(null);
  const [detailId, setDetailId] = useState("");
  const [archiving, setArchiving] = useState<OpsRecord | null>(null);
  useDeepLink("task", setDetailId, () => setEditing("new"));
  const own = (r: OpsRecord) =>
    admin || (!!ops.user?.employeeId && r.assigneeId === ops.user.employeeId);
  const all = ops.records.filter(r => r.kind === "task" && own(r));
  const lookup = (id: string | null) =>
    ops.records.find(r => r.id === id)?.name || "غير معيّن";
  const rows = all
    .filter(r => {
      if (!admin && tab === "history") {
        if (!done(r) || taskDate(r) > todayRiyadh()) return false;
      } else {
        if (r.archivedAt) return false;
        if (
          admin ? !dateIn(taskDate(r), from, to) : taskDate(r) !== todayRiyadh()
        )
          return false;
      }
      return (
        (!employee || r.assigneeId === employee) &&
        (!status || r.status === status) &&
        (!query ||
          [
            r.name,
            typeOf(r),
            r.data.code,
            lookup(r.assigneeId),
            ...mosqueIds(r).map(id => lookup(id)),
          ]
            .join(" ")
            .includes(query))
      );
    })
    .sort(
      (a, b) =>
        taskDate(a).localeCompare(taskDate(b)) ||
        a.createdAt.localeCompare(b.createdAt)
    );
  const required = rows.filter(r => !done(r));
  const late = required.filter(r => taskDate(r) && taskDate(r) < todayRiyadh());
  const completed = rows.filter(done);
  const rate = rows.length
    ? Math.round((completed.length / rows.length) * 100)
    : 0;
  const detail = ops.records.find(r => r.id === detailId);
  const groups = [...new Set(rows.map(taskDate))];
  return (
    <div className="page-grid">
      <PageHead
        eyebrow="الفريق الميداني"
        title={admin ? "المهام وخطة الأسبوع" : "مهامي اليومية"}
        subtitle={
          admin
            ? "تكليف واضح، نطاق عمل محدد، وإنجاز محفوظ في سجل القسم."
            : "مهام اليوم فقط في مساحة التنفيذ، والمهام المكتملة في سجلك الخاص."
        }
        action={
          admin && (
            <button
              className="btn btn-primary"
              onClick={() => setEditing("new")}
            >
              <Plus size={18} />
              إضافة مهمة
            </button>
          )
        }
      />
      {ops.loading ? (
        <Spinner />
      ) : (
        <>
          <div className="stats-grid">
            <Stat
              label="مهام الفترة"
              value={num(rows.length)}
              icon={<ClipboardList size={21} />}
              note={
                admin
                  ? "وفق نطاق التاريخ والفلاتر"
                  : tab === "history"
                    ? "من سجل الإنجاز"
                    : "اليوم بتوقيت الرياض"
              }
            />
            <Stat
              label="مطلوبة"
              value={num(required.length)}
              icon={<Clock3 size={21} />}
              note={`${num(late.length)} مهمة متأخرة`}
              tone={late.length ? "red" : "green"}
            />
            <Stat
              label="مكتملة"
              value={num(completed.length)}
              icon={<CheckCircle2 size={21} />}
            />
            <Stat
              label="نسبة الإنجاز"
              value={`${rate}%`}
              note={
                rows.length
                  ? "المكتملة ÷ مهام النطاق"
                  : "لا توجد مهام لحساب النسبة"
              }
              icon={<UserCheck size={21} />}
            />
          </div>
          {!admin && <WorkersFollowUp lookup={lookup} />}
          <Panel
            title={
              admin
                ? "خطة التنفيذ"
                : tab === "history"
                  ? "سجل مهامي المكتملة"
                  : "ما يحتاج متابعتك اليوم"
            }
            action={
              <div className="row-actions">
                <ExportButton ids={rows.map(r => r.id)} kind="task" />
                <ExportButton
                  format="pdf"
                  ids={rows.map(r => r.id)}
                  kind="task"
                />
              </div>
            }
          >
            <div className="tabs">
              <button
                className={tab === "list" ? "active" : ""}
                onClick={() => setTab("list")}
              >
                {admin ? "القائمة" : "مهام اليوم"}
              </button>
              {admin ? (
                <button
                  className={tab === "calendar" ? "active" : ""}
                  onClick={() => setTab("calendar")}
                >
                  <CalendarDays size={16} />
                  حسب الأيام
                </button>
              ) : (
                <button
                  className={tab === "history" ? "active" : ""}
                  onClick={() => setTab("history")}
                >
                  سجلي المكتمل
                </button>
              )}
            </div>
            <div className="filter-bar">
              <SearchBox
                value={query}
                onChange={setQuery}
                placeholder="اسم المهمة، الموظف، المسجد أو الرقم"
              />
              {admin && (
                <>
                  <Field label="من">
                    <input
                      type="date"
                      value={from}
                      onChange={e => setFrom(e.target.value)}
                    />
                  </Field>
                  <Field label="إلى">
                    <input
                      type="date"
                      value={to}
                      onChange={e => setTo(e.target.value)}
                    />
                  </Field>
                  <select
                    value={employee}
                    onChange={e => setEmployee(e.target.value)}
                    aria-label="الموظف"
                  >
                    <option value="">كل الموظفين</option>
                    {active(ops.records, "employee").map(r => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  <button
                    className="btn btn-ghost"
                    onClick={() => {
                      const week = weekRange();
                      setFrom(week.from);
                      setTo(week.to);
                    }}
                  >
                    الأسبوع الحالي
                  </button>
                </>
              )}
              <select
                value={status}
                onChange={e => setStatus(e.target.value)}
                aria-label="حالة المهمة"
              >
                <option value="">كل الحالات</option>
                {[
                  ...new Set([
                    "مطلوب",
                    "قيد التنفيذ",
                    "مكتمل",
                    ...all.map(r => r.status),
                  ]),
                ].map(s => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
            {from > to && admin && (
              <p className="error-text">
                اختر فترة صحيحة؛ البداية بعد النهاية.
              </p>
            )}
            {tab === "calendar" && admin ? (
              rows.length ? (
                <div style={{ display: "grid", gap: 16 }}>
                  {groups.map(date => (
                    <Panel
                      key={date}
                      title={formatDate(date)}
                      subtitle={
                        WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]
                      }
                    >
                      {rows
                        .filter(r => taskDate(r) === date)
                        .map(r => (
                          <div
                            key={r.id}
                            style={{
                              paddingBlock: 12,
                              borderBottom: "1px solid #e7ede8",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 16,
                              flexWrap: "wrap",
                            }}
                          >
                            <div>
                              <b>{r.name}</b>
                              <p className="muted small">
                                {typeOf(r)} · {lookup(r.assigneeId)} ·{" "}
                                {mosqueIds(r)
                                  .map(id => lookup(id))
                                  .join("، ") || "دون مسجد محدد"}
                              </p>
                            </div>
                            <div className="row-actions">
                              <StatusBadge status={r.status} />
                              <button
                                className="btn btn-ghost"
                                onClick={() => setDetailId(r.id)}
                              >
                                فتح المهمة <ArrowUpLeft size={16} />
                              </button>
                            </div>
                          </div>
                        ))}
                    </Panel>
                  ))}
                </div>
              ) : (
                <EmptyState
                  title="لا توجد مهام في هذه الفترة"
                  description="اختر نطاقاً آخر أو أضف تكليفاً جديداً. لا تُعرض مهام افتراضية."
                />
              )
            ) : (
              <DataTable
                rows={rows}
                onRow={r => setDetailId(r.id)}
                emptyTitle={
                  tab === "history"
                    ? "لم تُسجّل مهام مكتملة بعد"
                    : "لا توجد مهام ضمن هذا النطاق"
                }
                emptyDescription={
                  admin
                    ? "غيّر الفلاتر أو أضف مهمة للفريق."
                    : "ستظهر المهام التي أسندت إليك اليوم هنا؛ المهام المستقبلية لا تظهر في هذه القائمة."
                }
                columns={[
                  {
                    key: "name",
                    label: "المهمة",
                    render: r => (
                      <>
                        <b>{r.name}</b>
                        <p className="muted small">
                          {typeOf(r)} · {r.data.code || r.id.slice(0, 8)}
                        </p>
                      </>
                    ),
                  },
                  {
                    key: "assigneeId",
                    label: "الموظف",
                    render: r => lookup(r.assigneeId),
                  },
                  {
                    key: "dueDate",
                    label: "التنفيذ",
                    render: r => (
                      <>
                        {formatDate(taskDate(r))}
                        {!done(r) && taskDate(r) < todayRiyadh() && (
                          <p className="error-text small">متأخرة</p>
                        )}
                      </>
                    ),
                  },
                  {
                    key: "mosqueId",
                    label: "نطاق العمل",
                    render: r =>
                      mosqueIds(r)
                        .map(id => lookup(id))
                        .join("، ") || "غير مرتبط بمسجد",
                  },
                  {
                    key: "status",
                    label: "الحالة",
                    render: r => <StatusBadge status={r.status} />,
                  },
                  {
                    key: "actions",
                    label: "الإجراء",
                    render: r => (
                      <div className="row-actions">
                        <button
                          className="btn btn-ghost"
                          onClick={e => {
                            e.stopPropagation();
                            setDetailId(r.id);
                          }}
                        >
                          التفاصيل
                        </button>
                        {admin && (
                          <>
                            <button
                              className="icon-btn"
                              aria-label="تعديل المهمة"
                              onClick={e => {
                                e.stopPropagation();
                                setEditing(r);
                              }}
                            >
                              <Pencil size={16} />
                            </button>
                            <button
                              className="icon-btn"
                              aria-label="أرشفة المهمة"
                              onClick={e => {
                                e.stopPropagation();
                                setArchiving(r);
                              }}
                            >
                              <Archive size={16} />
                            </button>
                          </>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </Panel>
          {!admin && !ops.user?.employeeId && (
            <InfoNotice>
              حسابك غير مرتبط بملف موظف. يلزم ربطه من المدير لعرض المهام المصرح
              بها.
            </InfoNotice>
          )}
        </>
      )}
      {editing && (
        <Modal
          open
          wide
          title={editing === "new" ? "تكليف جديد" : "تعديل المهمة"}
          onClose={() => {
            if (!ops.busy) setEditing(null);
          }}
        >
          <TaskForm
            key={editing === "new" ? "new" : editing.id}
            record={editing === "new" ? undefined : editing}
            onClose={() => {
              if (!ops.busy) setEditing(null);
            }}
          />
        </Modal>
      )}
      {detail && (
        <Modal
          open
          wide
          title={detail.name}
          onClose={() => {
            if (!ops.busy) setDetailId("");
          }}
        >
          <TaskExecution
            key={detail.id}
            task={detail}
            onClose={() => {
              if (!ops.busy) setDetailId("");
            }}
          />
        </Modal>
      )}
      {archiving && (
        <ArchiveConfirm record={archiving} onClose={() => setArchiving(null)} />
      )}
    </div>
  );
}

function VisitForm({
  record,
  onClose,
}: {
  record?: OpsRecord;
  onClose: () => void;
}) {
  const ops = useOps();
  const admin = seesAll(ops.user);
  const action = useAction();
  const [savedId, setSavedId] = useState(record?.id || "");
  const uploaded = useRef(new Set<File>());
  const [name, setName] = useState(record?.name || "زيارة ميدانية");
  const [assignee, setAssignee] = useState(
    record?.assigneeId || ops.user?.employeeId || ""
  );
  const [date, setDate] = useState(record?.date || todayRiyadh());
  const [status, setStatus] = useState(record?.status || "مجدولة");
  const [mosques, setMosques] = useState(record ? mosqueIds(record) : []);
  const [taskId, setTaskId] = useState(String(record?.data.taskId || ""));
  const [notes, setNotes] = useState(String(record?.data.notes || ""));
  const [observations, setObservations] = useState(
    String(record?.data.observations || "")
  );
  const [updates, setUpdates] = useState(
    String(record?.data.requestedUpdates || "")
  );
  const [newRequests, setNewRequests] = useState(
    stringIds(record?.data.newRequestIds)
  );
  const [updateDate, setUpdateDate] = useState(
    String(record?.data.updateDate || todayRiyadh())
  );
  const [files, setFiles] = useState<File[]>([]);
  function submit(e: FormEvent) {
    e.preventDefault();
    void action.perform(async () => {
      if (!assignee || !mosques.length)
        throw new Error("حدد الموظف ومسجداً واحداً على الأقل.");
      if (status === "منفذة" && !notes.trim() && !observations.trim())
        throw new Error("وثّق ملاحظات أو مشاهدات الزيارة المنفذة.");
      const current = ops.records.find(r => r.id === savedId) || record;
      const mosque = ops.records.find(r => r.id === mosques[0]);
      const input: SaveRecord = {
        id: savedId || undefined,
        kind: "visit",
        name,
        status: current?.status || status,
        date,
        dueDate: date,
        assigneeId: assignee,
        institutionId: mosque?.institutionId || null,
        mosqueId: mosques[0],
        data: {
          ...editableData(current?.data),
          mosqueIds: mosques,
          taskId: taskId || null,
          notes,
          observations,
          requestedUpdates: updates,
          newRequestIds: newRequests,
          updateDate,
        },
      };
      const saved: OpsRecord = await ops.save(
        admin
          ? input
          : {
              id: savedId,
              kind: "visit",
              name,
              data: {
                notes,
                observations,
                requestedUpdates: updates,
                newRequestIds: newRequests,
                updateDate,
              },
            }
      );
      setSavedId(saved.id);
      if (admin && saved.status !== status)
        await ops.transition({
          id: saved.id,
          status,
          note: notes.trim() || observations.trim() || "تحديث حالة الزيارة",
          data: { updateDate },
        });
      await ops.run(
        () => uploadFiles(saved.id, files, uploaded.current),
        files.length ? "تم حفظ صور الزيارة" : ""
      );
      onClose();
    });
  }
  const taskOptions = active(ops.records, "task").filter(
    r =>
      typeOf(r) === TASK_TYPES[0] &&
      (r.assigneeId === assignee || r.id === taskId)
  );
  return (
    <>
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="عنوان الزيارة" required>
            <input
              required
              value={name}
              readOnly={!admin}
              onChange={e => setName(e.target.value)}
            />
          </Field>
          {admin ? (
            <SelectEmployee value={assignee} onChange={setAssignee} />
          ) : (
            <Field label="الموظف">
              <input
                readOnly
                value={
                  ops.records.find(r => r.id === assignee)?.name ||
                  "الموظف المرتبط بحسابك"
                }
              />
            </Field>
          )}
          <Field label="تاريخ الزيارة" required>
            <input
              type="date"
              required
              value={date}
              readOnly={!admin}
              onChange={e => setDate(e.target.value)}
            />
          </Field>
          <Field label="حالة الزيارة">
            <select
              disabled={!admin}
              value={status}
              onChange={e => setStatus(e.target.value)}
            >
              {["مجدولة", "منفذة", "لم يتم التحديث"].map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          <Field label="المهمة المرتبطة">
            <select
              value={taskId}
              disabled={!admin}
              onChange={e => setTaskId(e.target.value)}
            >
              <option value="">دون مهمة مرتبطة</option>
              {taskOptions.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name} · {formatDate(taskDate(r))}
                </option>
              ))}
            </select>
          </Field>
          <Field label="تاريخ التحديث" required>
            <input
              type="date"
              required
              value={updateDate}
              onChange={e => setUpdateDate(e.target.value)}
            />
          </Field>
          <Field label="ملاحظات الزيارة">
            <textarea
              rows={3}
              value={notes}
              onChange={e => setNotes(e.target.value)}
            />
          </Field>
          <Field label="المشاهدات الميدانية">
            <textarea
              rows={3}
              value={observations}
              onChange={e => setObservations(e.target.value)}
            />
          </Field>
          <Field label="التحديثات المطلوبة">
            <textarea
              rows={3}
              value={updates}
              onChange={e => setUpdates(e.target.value)}
            />
          </Field>
          <AttachBeforeSave files={files} setFiles={setFiles} />
        </div>
        {admin ? (
          <Panel title="المساجد المشمولة">
            <MultiSelect
              records={active(ops.records, "mosque")}
              value={mosques}
              onChange={setMosques}
            />
          </Panel>
        ) : (
          <InfoNotice>
            {mosques
              .map(id => ops.records.find(r => r.id === id)?.name || id)
              .join("، ")}
          </InfoNotice>
        )}
        <Panel
          title="طلبات الصيانة الجديدة"
          action={
            <Link
              className="btn btn-secondary"
              href={`/maintenance${taskId ? `?task=${encodeURIComponent(taskId)}` : ""}`}
            >
              <Plus size={16} />
              رفع طلب صيانة
            </Link>
          }
        >
          <MultiSelect
            records={active(ops.records, "maintenance").filter(
              r =>
                !r.mosqueId ||
                mosques.includes(r.mosqueId) ||
                newRequests.includes(r.id)
            )}
            value={newRequests}
            onChange={setNewRequests}
          />
        </Panel>
        <InfoNotice>
          حفظ الزيارة يوثّق الملاحظات فقط. لإثبات التنفيذ أنجز المهمة المرتبطة
          من صفحة المهام بعد توثيق جميع المساجد؛ إكمالها يحدّث الزيارات المرتبطة
          تلقائياً.
        </InfoNotice>
        <FormError error={action.error} />
        <div className="form-actions">
          <button
            className="btn btn-primary"
            disabled={action.pending || ops.busy}
          >
            {action.pending ? "جاري الحفظ…" : "حفظ تحديث الزيارة"}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={action.pending}
            onClick={onClose}
          >
            إلغاء
          </button>
        </div>
      </form>
      {savedId && <AttachmentBox recordId={savedId} />}
    </>
  );
}
function ScheduleForm({
  record,
  onClose,
}: {
  record?: OpsRecord;
  onClose: () => void;
}) {
  const ops = useOps();
  const action = useAction();
  const [savedId, setSavedId] = useState(record?.id || "");
  const [name, setName] = useState(record?.name || "");
  const [assignee, setAssignee] = useState(record?.assigneeId || "");
  const [mosques, setMosques] = useState(record ? mosqueIds(record) : []);
  const [frequency, setFrequency] = useState(
    String(record?.data.frequency || record?.data.recurrence || "weekly")
  );
  const [weekdays, setWeekdays] = useState<number[]>(
    Array.isArray(record?.data.weekdays)
      ? record.data.weekdays
      : [new Date(`${todayRiyadh()}T12:00:00Z`).getUTCDay()]
  );
  const [start, setStart] = useState(
    String(record?.data.startDate || record?.date || todayRiyadh())
  );
  const [end, setEnd] = useState(String(record?.data.endDate || ""));
  const [notes, setNotes] = useState(String(record?.data.notes || ""));
  const [generationFrom, setGenerationFrom] = useState(todayRiyadh());
  const [generationTo, setGenerationTo] = useState(addDays(todayRiyadh(), 6));
  const [generate, setGenerate] = useState(!record);
  function submit(e: FormEvent) {
    e.preventDefault();
    void action.perform(async () => {
      validateRange(start, end);
      if (!mosques.length || !assignee || !name.trim())
        throw new Error("أكمل الاسم والموظف والمساجد المشمولة.");
      if (frequency === "weekly" && !weekdays.length)
        throw new Error("اختر يوماً واحداً على الأقل للجدول الأسبوعي.");
      if (generate) {
        validateRange(generationFrom, generationTo);
        if (
          !generationFrom ||
          !generationTo ||
          generationFrom < start ||
          (end && generationTo > end)
        )
          throw new Error("يجب أن تقع فترة التوليد داخل مدة الجدول.");
        if (generationTo > addDays(generationFrom, 92))
          throw new Error("حدد فترة توليد لا تتجاوز 93 يوماً في كل مرة.");
      }
      const saved: OpsRecord = await ops.save({
        id: savedId || undefined,
        kind: "schedule",
        name: name.trim(),
        status: record?.status || "نشط",
        assigneeId: assignee,
        mosqueId: mosques[0],
        institutionId:
          ops.records.find(r => r.id === mosques[0])?.institutionId || null,
        date: start,
        dueDate: end || null,
        data: {
          ...editableData(record?.data),
          mosqueIds: mosques,
          frequency,
          recurrence: frequency,
          weekdays: frequency === "daily" ? [0, 1, 2, 3, 4, 5, 6] : weekdays,
          startDate: start,
          endDate: end || null,
          notes,
        },
      });
      setSavedId(saved.id);
      if (generate)
        await ops.run(
          () =>
            api.generateVisits({
              scheduleId: saved.id,
              from: generationFrom,
              to: generationTo,
            }),
          "تم توليد زيارات الفترة دون تكرار"
        );
      onClose();
    });
  }
  return (
    <form onSubmit={submit}>
      <div className="form-grid">
        <Field label="اسم جدول الزيارات" required>
          <input
            required
            value={name}
            onChange={e => setName(e.target.value)}
          />
        </Field>
        <SelectEmployee value={assignee} onChange={setAssignee} />
        <Field label="التكرار">
          <select
            value={frequency}
            onChange={e => setFrequency(e.target.value)}
          >
            <option value="daily">يومي</option>
            <option value="weekly">أسبوعي · أيام محددة</option>
          </select>
        </Field>
        <Field label="بداية الجدول" required>
          <input
            type="date"
            required
            value={start}
            onChange={e => {
              setStart(e.target.value);
              if (!record) {
                setGenerationFrom(e.target.value);
                if (e.target.value) setGenerationTo(addDays(e.target.value, 6));
              }
            }}
          />
        </Field>
        <Field
          label="نهاية الجدول"
          hint="اختياري للجدول المستمر؛ التوليد دائماً محدود بفترة صريحة."
        >
          <input
            type="date"
            value={end}
            min={start}
            onChange={e => {
              setEnd(e.target.value);
              if (e.target.value && generationTo > e.target.value)
                setGenerationTo(e.target.value);
            }}
          />
        </Field>
        <Field label="ملاحظات الجدول">
          <textarea
            rows={2}
            value={notes}
            onChange={e => setNotes(e.target.value)}
          />
        </Field>
      </div>
      {frequency === "weekly" && (
        <Panel title="أيام الزيارة">
          <div className="row-actions" style={{ flexWrap: "wrap" }}>
            {WEEKDAYS.map((name, i) => (
              <label
                key={name}
                style={{ display: "flex", gap: 8, alignItems: "center" }}
              >
                <input
                  type="checkbox"
                  checked={weekdays.includes(i)}
                  onChange={e =>
                    setWeekdays(days =>
                      e.target.checked
                        ? [...days, i].sort()
                        : days.filter(d => d !== i)
                    )
                  }
                />
                {name}
              </label>
            ))}
          </div>
        </Panel>
      )}
      <Panel title="المساجد المشمولة">
        <MultiSelect
          records={active(ops.records, "mosque")}
          value={mosques}
          onChange={setMosques}
        />
      </Panel>
      <Panel
        title="توليد الزيارات القادمة"
        subtitle="تُنشأ الزيارات ومهامها من الجدول؛ يعالج الخادم التكرار ولا توجد جدولة مفتوحة بلا نهاية."
      >
        {record ? (
          <label>
            <input
              type="checkbox"
              checked={generate}
              onChange={e => setGenerate(e.target.checked)}
            />{" "}
            توليد فترة بعد حفظ التعديلات
          </label>
        ) : (
          <InfoNotice>
            عند إنشاء الجدول تُولّد زيارات الفترة المحددة أدناه تلقائياً.
          </InfoNotice>
        )}
        {generate && (
          <div className="form-grid">
            <Field label="التوليد من" required>
              <input
                type="date"
                required
                value={generationFrom}
                min={start}
                onChange={e => setGenerationFrom(e.target.value)}
              />
            </Field>
            <Field label="التوليد إلى" required>
              <input
                type="date"
                required
                value={generationTo}
                min={generationFrom}
                max={end || undefined}
                onChange={e => setGenerationTo(e.target.value)}
              />
            </Field>
          </div>
        )}
        {savedId && !record && (
          <InfoNotice>
            تم حفظ الجدول. إذا تعذر التوليد يمكنك إعادة المحاولة دون إنشاء جدول
            مكرر.
          </InfoNotice>
        )}
      </Panel>
      <FormError error={action.error} />
      <div className="form-actions">
        <button
          className="btn btn-primary"
          disabled={action.pending || ops.busy}
        >
          {action.pending ? "جاري الحفظ والتوليد…" : "حفظ جدول الزيارات"}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={action.pending}
          onClick={onClose}
        >
          إلغاء
        </button>
      </div>
    </form>
  );
}
function GenerateVisitsForm({
  schedule,
  onClose,
}: {
  schedule: OpsRecord;
  onClose: () => void;
}) {
  const ops = useOps();
  const action = useAction();
  const start = String(
    schedule.data.startDate || schedule.date || todayRiyadh()
  );
  const end = String(schedule.data.endDate || "");
  const initial = start > todayRiyadh() ? start : todayRiyadh();
  const [from, setFrom] = useState(initial);
  const [to, setTo] = useState(
    end && end < addDays(initial, 6) ? end : addDays(initial, 6)
  );
  const [result, setResult] = useState<number | null>(null);
  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        void action.perform(async () => {
          validateRange(from, to);
          if (from < start || (end && to > end))
            throw new Error("الفترة المختارة خارج مدة الجدول.");
          if (to > addDays(from, 92))
            throw new Error("الحد الأعلى للتوليد 93 يوماً في كل مرة.");
          const response = await ops.run(
            () => api.generateVisits({ scheduleId: schedule.id, from, to }),
            "تم توليد الزيارات المطلوبة"
          );
          setResult(response.created);
        });
      }}
    >
      <InfoNotice>
        تُولّد فقط أيام الجدول ضمن الفترة. إعادة توليد الفترة نفسها لا تنشئ
        زيارات مكررة.
      </InfoNotice>
      <div className="form-grid">
        <Field label="من" required>
          <input
            required
            type="date"
            value={from}
            min={start}
            onChange={e => setFrom(e.target.value)}
          />
        </Field>
        <Field label="إلى" required>
          <input
            required
            type="date"
            value={to}
            min={from}
            max={end || undefined}
            onChange={e => setTo(e.target.value)}
          />
        </Field>
      </div>
      <FormError error={action.error} />
      {result !== null && (
        <InfoNotice tone="green">
          أُنشئت {num(result)} مهمة زيارة مع زيارات المساجد المرتبطة بها.
          {result === 0 && " لا توجد أيام مستحقة جديدة أو سبق توليدها."}
        </InfoNotice>
      )}
      <div className="form-actions">
        <button
          className="btn btn-primary"
          disabled={action.pending || ops.busy}
        >
          <Repeat2 size={16} />
          توليد الزيارات القادمة
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={action.pending}
          onClick={onClose}
        >
          إغلاق
        </button>
      </div>
    </form>
  );
}

export function VisitsPage() {
  const ops = useOps();
  const admin = seesAll(ops.user);
  const canReport =
    admin ||
    hasVisitReportPermission(ops.records.find(r => r.id === ops.user?.employeeId));
  const week = useMemo(weekRange, []);
  const [tab, setTab] = useState<"visits" | "schedules">("visits");
  const [from, setFrom] = useState(week.from);
  const [to, setTo] = useState(week.to);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [employee, setEmployee] = useState("");
  const [mosque, setMosque] = useState("");
  const [editing, setEditing] = useState<OpsRecord | "new" | null>(null);
  const [scheduleEdit, setScheduleEdit] = useState<OpsRecord | "new" | null>(
    null
  );
  const [generate, setGenerate] = useState<OpsRecord | null>(null);
  const [detailId, setDetailId] = useState("");
  const [archiving, setArchiving] = useState<OpsRecord | null>(null);
  useDeepLink(["visit", "schedule"], setDetailId, () => setEditing("new"));
  const lookup = (id: string | null) =>
    ops.records.find(r => r.id === id)?.name || "غير مرتبط";
  const visits = active(ops.records, "visit").filter(
    r =>
      admin ||
      (!!ops.user?.employeeId &&
        r.assigneeId === ops.user.employeeId &&
        (r.date || r.dueDate || "") <= todayRiyadh())
  );
  const rows = visits
    .filter(
      r =>
        dateIn(r.date || r.dueDate || "", from, to) &&
        (!status || visitStatus(r) === status) &&
        (!employee || r.assigneeId === employee) &&
        (!mosque || mosqueIds(r).includes(mosque)) &&
        (!query ||
          [r.name, lookup(r.assigneeId), ...mosqueIds(r).map(id => lookup(id))]
            .join(" ")
            .includes(query))
    )
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const schedules = active(ops.records, "schedule");
  const detail = ops.records.find(r => r.id === detailId);
  return (
    <div className="page-grid">
      <PageHead
        eyebrow="الحضور الميداني"
        title="الزيارات وجداول المرور"
        subtitle="من جدول معتمد إلى زيارة موثقة؛ الصور والمشاهدات وطلبات الصيانة في سجل واحد."
        action={
          admin && (
            <div className="row-actions">
              <button
                className="btn btn-secondary"
                onClick={() => setScheduleEdit("new")}
              >
                <Repeat2 size={16} />
                جدول زيارات
              </button>
              <button
                className="btn btn-primary"
                onClick={() => setEditing("new")}
              >
                <Plus size={18} />
                إضافة زيارة
              </button>
            </div>
          )
        }
      />
      {ops.loading ? (
        <Spinner />
      ) : (
        <>
          <div className="stats-grid">
            <Stat
              label="مجدولة"
              value={num(rows.filter(r => visitStatus(r) === "مجدولة").length)}
              icon={<CalendarDays size={21} />}
            />
            <Stat
              label="منفذة"
              value={num(rows.filter(r => r.status === "منفذة").length)}
              icon={<MapPin size={21} />}
            />
            <Stat
              label="لم يتم التحديث"
              value={num(
                rows.filter(r => visitStatus(r) === "لم يتم التحديث").length
              )}
              tone="amber"
              icon={<Clock3 size={21} />}
            />
            <Stat
              label="المتبقية"
              value={num(rows.filter(r => r.status !== "منفذة").length)}
              note="حسب فترة الزيارات المختارة"
              icon={<ClipboardList size={21} />}
            />
          </div>
          <Panel
            title={
              tab === "visits" ? "سجل الزيارات" : "جداول الزيارات المعتمدة"
            }
            action={
              tab === "visits" && (
                <ExportButton kind="visit" ids={rows.map(r => r.id)} />
              )
            }
          >
            <div className="tabs">
              <button
                className={tab === "visits" ? "active" : ""}
                onClick={() => setTab("visits")}
              >
                الزيارات
              </button>
              {admin && (
                <button
                  className={tab === "schedules" ? "active" : ""}
                  onClick={() => setTab("schedules")}
                >
                  جداول التكرار
                </button>
              )}
            </div>
            {tab === "visits" ? (
              <>
                <div className="filter-bar">
                  <SearchBox
                    value={query}
                    onChange={setQuery}
                    placeholder="اسم المسجد أو الموظف أو الزيارة"
                  />
                  <Field label="من">
                    <input
                      type="date"
                      value={from}
                      onChange={e => setFrom(e.target.value)}
                    />
                  </Field>
                  <Field label="إلى">
                    <input
                      type="date"
                      value={to}
                      max={!admin ? todayRiyadh() : undefined}
                      onChange={e => setTo(e.target.value)}
                    />
                  </Field>
                  <select
                    value={status}
                    onChange={e => setStatus(e.target.value)}
                    aria-label="حالة الزيارة"
                  >
                    <option value="">كل الحالات</option>
                    {["مجدولة", "منفذة", "لم يتم التحديث"].map(s => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                  {admin && (
                    <select
                      value={employee}
                      onChange={e => setEmployee(e.target.value)}
                      aria-label="الموظف"
                    >
                      <option value="">كل الموظفين</option>
                      {active(ops.records, "employee").map(r => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <select
                    value={mosque}
                    onChange={e => setMosque(e.target.value)}
                    aria-label="المسجد"
                  >
                    <option value="">كل المساجد</option>
                    {active(ops.records, "mosque").map(r => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
                {from > to && (
                  <FormError error="تاريخ البداية بعد النهاية؛ اختر نطاقاً صحيحاً." />
                )}
                <DataTable
                  rows={rows}
                  onRow={r => setDetailId(r.id)}
                  emptyTitle="لا توجد زيارات في الفترة المحددة"
                  emptyDescription={
                    admin
                      ? "أضف جدول مرور ثم ولّد زيارات الفترة، أو سجّل زيارة مستقلة."
                      : "ستظهر الزيارات المصرح بها حتى اليوم؛ اختر فترة سابقة للرجوع إلى سجلك."
                  }
                  columns={[
                    {
                      key: "name",
                      label: "الزيارة",
                      render: r => (
                        <>
                          <b>{r.name}</b>
                          <p className="muted small">
                            {mosqueIds(r)
                              .map(id => lookup(id))
                              .join("، ")}
                          </p>
                        </>
                      ),
                    },
                    {
                      key: "assigneeId",
                      label: "الموظف",
                      render: r => lookup(r.assigneeId),
                    },
                    {
                      key: "date",
                      label: "التاريخ",
                      render: r => formatDate(r.date),
                    },
                    {
                      key: "status",
                      label: "الحالة",
                      render: r => (
                        <StatusBadge
                          status={
                            r.kind === "visit" ? visitStatus(r) : r.status
                          }
                        />
                      ),
                    },
                    {
                      key: "update",
                      label: "آخر تحديث ميداني",
                      render: r => formatDate(r.data.updateDate),
                    },
                    {
                      key: "actions",
                      label: "الإجراء",
                      render: r => (
                        <div className="row-actions">
                          <button
                            className="btn btn-secondary"
                            onClick={e => {
                              e.stopPropagation();
                              setEditing(r);
                            }}
                          >
                            تحديث الزيارة
                          </button>
                          {(canReport || r.data.report) && (
                            <Link
                              className={
                                "btn " +
                                (r.data.report?.status === "معتمد" || !canReport
                                  ? "btn-ghost"
                                  : "btn-primary")
                              }
                              href={"/visit-report/" + r.id}
                              onClick={e => e.stopPropagation()}
                            >
                              <FileText size={15} />
                              {reportActionLabel(r, canReport)}
                            </Link>
                          )}
                          {admin && (
                            <button
                              className="icon-btn"
                              aria-label="أرشفة الزيارة"
                              onClick={e => {
                                e.stopPropagation();
                                setArchiving(r);
                              }}
                            >
                              <Archive size={16} />
                            </button>
                          )}
                        </div>
                      ),
                    },
                  ]}
                />
              </>
            ) : schedules.length ? (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns:
                    "repeat(auto-fit, minmax(min(100%, 310px), 1fr))",
                  gap: 16,
                }}
              >
                {schedules.map(r => (
                  <Panel
                    key={r.id}
                    title={r.name}
                    subtitle={lookup(r.assigneeId)}
                    action={
                      <StatusBadge
                        status={r.kind === "visit" ? visitStatus(r) : r.status}
                      />
                    }
                  >
                    <div className="section-label">
                      <Repeat2 size={17} />
                      {r.data.frequency === "daily"
                        ? "مرور يومي"
                        : Array.isArray(r.data.weekdays)
                          ? r.data.weekdays
                              .map((d: number) => WEEKDAYS[d])
                              .join(" · ")
                          : "جدول أسبوعي"}
                    </div>
                    <p>
                      {mosqueIds(r)
                        .map(id => lookup(id))
                        .join("، ") || "لا توجد مساجد مرتبطة"}
                    </p>
                    <p className="muted small">
                      {formatDate(r.data.startDate || r.date)} ←{" "}
                      {r.data.endDate
                        ? formatDate(r.data.endDate)
                        : "جدول مستمر · توليد محدود"}
                    </p>
                    {r.data.notes && <p className="small">{r.data.notes}</p>}
                    <div className="form-actions">
                      <button
                        className="btn btn-primary"
                        onClick={() => setGenerate(r)}
                      >
                        <CalendarDays size={16} />
                        توليد الزيارات القادمة
                      </button>
                      <button
                        className="icon-btn"
                        aria-label="تعديل الجدول"
                        onClick={() => setScheduleEdit(r)}
                      >
                        <Pencil size={16} />
                      </button>
                      <button
                        className="icon-btn"
                        aria-label="تفاصيل الجدول"
                        onClick={() => setDetailId(r.id)}
                      >
                        <ArrowUpLeft size={16} />
                      </button>
                      <button
                        className="icon-btn"
                        aria-label="أرشفة الجدول"
                        onClick={() => setArchiving(r)}
                      >
                        <Archive size={16} />
                      </button>
                    </div>
                  </Panel>
                ))}
              </div>
            ) : (
              <EmptyState
                title="ابدأ بجدول مرور واضح"
                description="حدد الموظف والمساجد والأيام، ثم ولّد الفترة القادمة تلقائياً دون تكرار."
                action={
                  <button
                    className="btn btn-primary"
                    onClick={() => setScheduleEdit("new")}
                  >
                    <Plus size={16} />
                    إنشاء أول جدول
                  </button>
                }
              />
            )}
          </Panel>
        </>
      )}
      {editing && (
        <Modal
          open
          wide
          title={editing === "new" ? "زيارة ميدانية جديدة" : "تحديث الزيارة"}
          onClose={() => {
            if (!ops.busy) setEditing(null);
          }}
        >
          <VisitForm
            key={editing === "new" ? "new" : editing.id}
            record={editing === "new" ? undefined : editing}
            onClose={() => {
              if (!ops.busy) setEditing(null);
            }}
          />
        </Modal>
      )}
      {scheduleEdit && (
        <Modal
          open
          wide
          title={
            scheduleEdit === "new" ? "جدول زيارات جديد" : "تعديل جدول الزيارات"
          }
          onClose={() => {
            if (!ops.busy) setScheduleEdit(null);
          }}
        >
          <ScheduleForm
            key={scheduleEdit === "new" ? "new" : scheduleEdit.id}
            record={scheduleEdit === "new" ? undefined : scheduleEdit}
            onClose={() => {
              if (!ops.busy) setScheduleEdit(null);
            }}
          />
        </Modal>
      )}
      {generate && (
        <Modal
          open
          title={`توليد زيارات · ${generate.name}`}
          onClose={() => {
            if (!ops.busy) setGenerate(null);
          }}
        >
          <GenerateVisitsForm
            schedule={generate}
            onClose={() => {
              if (!ops.busy) setGenerate(null);
            }}
          />
        </Modal>
      )}
      {detail && (
        <Modal
          open
          wide
          title={detail.name}
          onClose={() => {
            if (!ops.busy) setDetailId("");
          }}
        >
          <Connections record={detail} />
          <RecordDetails record={detail} />
          {detail.data.notes && (
            <InfoNotice>
              <b>الملاحظات</b>
              <p>
                <TranslatedNote text={String(detail.data.notes)} />
              </p>
            </InfoNotice>
          )}
          {detail.data.observations && (
            <p>
              <b>المشاهدات: </b>
              {detail.data.observations}
            </p>
          )}
          {detail.data.requestedUpdates && (
            <p>
              <b>التحديثات المطلوبة: </b>
              {detail.data.requestedUpdates}
            </p>
          )}
          {stringIds(detail.data.newRequestIds).length > 0 && (
            <p>
              <b>طلبات الزيارة: </b>
              {stringIds(detail.data.newRequestIds)
                .map(id => lookup(id))
                .join("، ")}
            </p>
          )}
          <div className="row-actions" style={{ marginTop: 12 }}>
            {(canReport || detail.data.report) && (
              <Link className="btn btn-primary" href={"/visit-report/" + detail.id}>
                <FileText size={16} /> {reportActionLabel(detail, canReport)}
              </Link>
            )}
            {detail.data.taskId && (
              <Link className="btn btn-secondary" href="/tasks">
                متابعة المهمة المرتبطة <ArrowUpLeft size={16} />
              </Link>
            )}
          </div>
        </Modal>
      )}
      {archiving && (
        <ArchiveConfirm record={archiving} onClose={() => setArchiving(null)} />
      )}
    </div>
  );
}

function EmployeeForm({
  record,
  onClose,
}: {
  record?: OpsRecord;
  onClose: () => void;
}) {
  const ops = useOps();
  const action = useAction();
  const [name, setName] = useState(record?.name || "");
  const [phone, setPhone] = useState(String(record?.data.phone || ""));
  const [email, setEmail] = useState(String(record?.data.email || ""));
  const [title, setTitle] = useState(String(record?.data.title || ""));
  const [enabled, setEnabled] = useState(record?.data.active !== false);
  const [scope, setScope] = useState<"mosque" | "institution" | "all" | "donor" | "contractor" | "executive">(() => {
    const s = record?.data.scope;
    if (s === "mosque" || s === "institution" || s === "all" || s === "donor" || s === "contractor" || s === "executive") return s;
    return record?.data.supervisesAllMosques === true ? "all" : "mosque";
  });
  const [mosqueId, setMosqueId] = useState(
    String(
      (Array.isArray(record?.data.mosqueIds) && record?.data.mosqueIds[0]) ||
        record?.mosqueId ||
        ""
    )
  );
  const [institutionId, setInstitutionId] = useState(
    scope === "institution" || scope === "donor" ? String(record?.institutionId || "") : ""
  );
  const [dailyTasks, setDailyTasks] = useState<DailyTaskTemplate[]>(() =>
    Array.isArray(record?.data.dailyTasks) ? record.data.dailyTasks : []
  );
  const [visitReports, setVisitReports] = useState(record?.data.visitReports === true);
  const [finance, setFinance] = useState(record?.data.finance === true);
  const mosquesList = active(ops.records, "mosque");
  const institutionsList = active(ops.records, "institution");
  return (
    <>
      <form
        onSubmit={e => {
          e.preventDefault();
          void action.perform(async () => {
            if (scope === "mosque" && !mosqueId)
              throw new Error("اختر المسجد الذي يتولى الموظف مسؤوليته.");
            if ((scope === "institution" || scope === "donor") && !institutionId)
              throw new Error("اختر المؤسسة التي يشرف عليها المشرف.");
            await ops.save({
              id: record?.id,
              kind: "employee",
              name: name.trim(),
              status: enabled ? "نشط" : "غير نشط",
              institutionId: scope === "institution" || scope === "donor" ? institutionId : null,
              mosqueId: scope === "mosque" ? mosqueId : null,
              data: {
                ...editableData(record?.data),
                phone,
                email,
                title,
                active: enabled,
                scope,
                supervisesAllMosques: scope === "all",
                mosqueIds: scope === "mosque" ? [mosqueId] : [],
                ...(seesAll(ops.user)
                  ? {
                      visitReports:
                        false === ["donor", "contractor", "executive"].includes(scope) && visitReports,
                      finance: !["donor", "contractor", "executive"].includes(scope) && finance,
                      dailyTasks: ["donor", "contractor", "executive"].includes(scope) ? [] : dailyTasks.map(t => ({
                        ...t,
                        name: t.name.trim(),
                        description: (t.description || "").trim() || undefined,
                      })),
                    }
                  : {}),
              },
            });
            onClose();
          });
        }}
      >
        <div className="form-grid">
          <Field label="اسم الموظف" required>
            <input
              required
              value={name}
              onChange={e => setName(e.target.value)}
            />
          </Field>
          <Field label="المسمى الوظيفي">
            <input value={title} onChange={e => setTitle(e.target.value)} />
          </Field>
          <Field label="الجوال">
            <input
              type="tel"
              dir="ltr"
              value={phone}
              onChange={e => setPhone(e.target.value)}
            />
          </Field>
          <Field label="البريد الإلكتروني">
            <input
              type="email"
              dir="ltr"
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </Field>
          <Field label="حالة ملف الموظف">
            <select
              value={enabled ? "active" : "inactive"}
              onChange={e => setEnabled(e.target.value === "active")}
            >
              <option value="active">نشط</option>
              <option value="inactive">غير نشط</option>
            </select>
          </Field>
          {seesAll(ops.user) && (
            <>
              <Field
                label="نطاق المسؤولية"
                required
                hint={
                  scope === "mosque"
                    ? "الموظف مسؤول عن مسجد واحد فقط، ويرفع طلبات الصيانة له."
                    : scope === "institution"
                      ? "المشرف يتابع مساجد المؤسسة المحددة فقط وطلبات صيانتها."
                      : scope === "contractor"
                        ? "المقاول يرى فقط طلبات الصيانة التي تسندها له من صفحة الطلب، ويرسل التحديثات وصور الإنجاز."
                        : scope === "executive"
                        ? "يطّلع على كل أقسام المنصة: الصيانة والمساجد والمهام والزيارات والمخزون والأصول والتقارير والمالية والمحاضر، ويصدّر التقارير، دون أي صلاحية حفظ أو تعديل أو اعتماد. لا يرى حسابات الدخول ولا الإعدادات والنسخ الاحتياطي."
                        : scope === "donor"
                        ? "حساب للعرض فقط: تتابع به المؤسسة المانحة مؤشرات مساجدها (الصيانة والمخزون والنظافة ومهام العمال) دون أي صلاحية تعديل."
                      : "المراقب الميداني يتابع جميع المساجد الحالية واللاحقة وصيانتها؛ دون البيانات المالية أو صلاحية المدير."
                }
              >
                <select
                  value={scope}
                  onChange={e =>
                    setScope(e.target.value as "mosque" | "institution" | "all" | "donor" | "contractor" | "executive")
                  }
                >
                  <option value="mosque">موظف مسجد · مسجد واحد</option>
                  <option value="institution">مشرف · مساجد مؤسسة واحدة</option>
                  <option value="all">مراقب ميداني · جميع المساجد</option>
                  <option value="donor">حساب متابعة أداء · مؤسسة مانحة</option>
                  <option value="contractor">مقاول · طلبات الصيانة المسندة</option>
                  <option value="executive">المدير التنفيذي · اطلاع كامل دون تعديل</option>
                </select>
              </Field>
              {scope === "mosque" && (
                <Field label="المسجد" required>
                  <select
                    value={mosqueId}
                    required
                    onChange={e => setMosqueId(e.target.value)}
                  >
                    <option value="">اختر المسجد</option>
                    {mosquesList.map(m => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {(scope === "institution" || scope === "donor") && (
                <Field label="المؤسسة" required>
                  <select
                    value={institutionId}
                    required
                    onChange={e => setInstitutionId(e.target.value)}
                  >
                    <option value="">اختر المؤسسة</option>
                    {institutionsList.map(i => (
                      <option key={i.id} value={i.id}>
                        {i.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {scope !== "donor" && scope !== "contractor" && scope !== "executive" && (
                <Field
                  label={VISIT_REPORT_PERMISSION_LABEL}
                  hint="تسمح للحساب المرتبط بهذا الملف بتعبئة محضر الزيارة الميدانية لزياراته المسندة إليه واعتماده وحفظه PDF."
                >
                  <select
                    value={visitReports ? "yes" : "no"}
                    onChange={e => setVisitReports(e.target.value === "yes")}
                  >
                    <option value="no">غير مفعّلة</option>
                    <option value="yes">مفعّلة</option>
                  </select>
                </Field>
              )}
              {scope !== "donor" && scope !== "contractor" && scope !== "executive" && (
                <Field
                  label={FINANCE_PERMISSION_LABEL}
                  hint="تسمح برفع الفواتير وتدوينها والاطلاع على أرصدة المحافظ. تغذية المحافظ وتعديل الفواتير المدونة تبقى للمدير."
                >
                  <select
                    value={finance ? "yes" : "no"}
                    onChange={e => setFinance(e.target.value === "yes")}
                  >
                    <option value="no">غير مفعّلة</option>
                    <option value="yes">مفعّلة</option>
                  </select>
                </Field>
              )}
            </>
          )}
        </div>
        {seesAll(ops.user) && scope !== "donor" && scope !== "contractor" && scope !== "executive" && (
          <DailyTasksEditor value={dailyTasks} onChange={setDailyTasks} />
        )}
        <InfoNotice>
          ملف الموظف ليس حساب دخول. اربط حساباً موجوداً بهذا الملف من تبويب
          «حسابات الدخول». تعطيل الملف لا يغني عن تعطيل الحساب.
        </InfoNotice>
        <FormError error={action.error} />
        <div className="form-actions">
          <button
            className="btn btn-primary"
            disabled={action.pending || ops.busy}
          >
            حفظ ملف الموظف
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={action.pending}
            onClick={onClose}
          >
            إلغاء
          </button>
        </div>
      </form>
      {record && <AttachmentBox recordId={record.id} />}
    </>
  );
}
/** Read-only follow-up of workers' tasks for supervisors / the field monitor (server-scoped). */
function WorkersFollowUp({ lookup }: { lookup: (id: string | null) => string }) {
  const ops = useOps();
  const today = todayRiyadh();
  const rows = ops.records
    .filter(
      r =>
        r.kind === "task" &&
        !r.archivedAt &&
        r.assigneeId !== ops.user?.employeeId &&
        (taskDate(r) === today || (!done(r) && taskDate(r) < today))
    )
    .sort(
      (a, b) =>
        Number(done(a)) - Number(done(b)) ||
        taskDate(a).localeCompare(taskDate(b)) ||
        lookup(a.assigneeId).localeCompare(lookup(b.assigneeId), "ar")
    );
  if (!rows.length) return null;
  const finished = rows.filter(done).length;
  return (
    <Panel
      title="متابعة مهام العمال"
      subtitle={`مهام اليوم والمتأخرة لعمال المساجد التي تتابعها · المنجز ${num(finished)} من ${num(rows.length)}`}
    >
      <div className="table-wrap">
        <table className="ops-table">
          <thead>
            <tr>
              <th>المهمة</th>
              <th>العامل</th>
              <th>المسجد</th>
              <th>التاريخ</th>
              <th>الحالة</th>
              <th>آخر تحديث</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => {
              const updates = Array.isArray(r.data.updates) ? r.data.updates : [];
              const last = updates[updates.length - 1];
              const lastNote =
                r.data.completionNote ||
                (typeof last === "string" ? last : last?.note) ||
                "—";
              const late = !done(r) && taskDate(r) < today;
              return (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>{lookup(r.assigneeId)}</td>
                  <td>{mosqueIds(r).map(id => lookup(id)).join("، ") || "—"}</td>
                  <td>{formatDate(taskDate(r))}</td>
                  <td>
                    <StatusBadge status={late ? "متأخرة" : r.status} />
                  </td>
                  <td className="muted small">{String(lastNote)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
const WORK_WEEK = [0, 1, 2, 3, 4];
function DailyTasksEditor({
  value,
  onChange,
}: {
  value: DailyTaskTemplate[];
  onChange: (v: DailyTaskTemplate[]) => void;
}) {
  const types = TASK_TYPES.filter(t => t !== "زيارة مسجد");
  const update = (i: number, patch: Partial<DailyTaskTemplate>) =>
    onChange(value.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  return (
    <div className="daily-editor">
      <div className="daily-editor-head">
        <div>
          <strong>المهام اليومية المتكررة</strong>
          <p className="muted small">
            تُنشأ تلقائيًا كل يوم عمل وتُسند لهذا الموظف، وتظهر في مهامه اليومية.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary small"
          disabled={value.length >= 20}
          onClick={() =>
            onChange([
              ...value,
              {
                id: `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
                name: "",
                type: "مهام إدارية أخرى",
                weekdays: [...WORK_WEEK],
              },
            ])
          }
        >
          <Plus size={15} /> إضافة مهمة يومية
        </button>
      </div>
      {value.map((t, i) => (
        <div key={t.id} className="daily-editor-row">
          <div className="form-grid">
            <Field label={`المهمة ${i + 1}`} required>
              <input
                required
                maxLength={200}
                value={t.name}
                onChange={e => update(i, { name: e.target.value })}
              />
            </Field>
            <Field label="نوع المهمة">
              <select value={t.type} onChange={e => update(i, { type: e.target.value })}>
                {types.map(x => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="وصف (اختياري)">
            <input
              maxLength={2000}
              value={t.description || ""}
              onChange={e => update(i, { description: e.target.value })}
            />
          </Field>
          <div className="chip-grid" role="group" aria-label="أيام التكرار">
            {WEEKDAY_LABELS.map((label, d) => {
              const on = t.weekdays.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  className={"btn small " + (on ? "btn-primary" : "btn-secondary")}
                  aria-pressed={on}
                  onClick={() =>
                    update(i, {
                      weekdays: on
                        ? t.weekdays.filter(x => x !== d)
                        : [...t.weekdays, d].sort(),
                    })
                  }
                >
                  {label}
                </button>
              );
            })}
            <button
              type="button"
              className="btn btn-ghost small"
              onClick={() => onChange(value.filter((_, j) => j !== i))}
            >
              <Trash2 size={15} /> حذف
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
function UserAccountForm({
  account,
  onClose,
}: {
  account: OpsUser;
  onClose: () => void;
}) {
  const ops = useOps();
  const action = useAction();
  const [role, setRole] = useState(account.role);
  const [enabled, setEnabled] = useState(account.active);
  const [employeeId, setEmployeeId] = useState(account.employeeId || "");
  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        void action.perform(async () => {
          await ops.run(
            () =>
              api.setUser({
                id: account.id,
                role,
                active: enabled,
                employeeId: employeeId || null,
              }),
            "تم حفظ صلاحيات الحساب وربط الموظف"
          );
          onClose();
        });
      }}
    >
      <InfoNotice>
        <b>{account.name || "حساب دون اسم"}</b>
        <p dir="ltr">{account.email || `ID: ${account.id}`}</p>هذا حساب مستخدم
        فعلي ظهر بعد تسجيل الدخول؛ لا يتم إنشاء حسابات افتراضية.
      </InfoNotice>
      <div className="form-grid">
        <Field label="مستوى الصلاحية">
          <select
            value={role}
            onChange={e => setRole(e.target.value as OpsUser["role"])}
          >
            <option value="user">موظف · مراقب ميداني</option>
            <option value="admin">مدير · مسؤول التشغيل</option>
          </select>
        </Field>
        <Field label="ملف الموظف المرتبط">
          <select
            value={employeeId}
            onChange={e => setEmployeeId(e.target.value)}
          >
            <option value="">غير مرتبط</option>
            {ops.records
              .filter(
                r =>
                  r.kind === "employee" &&
                  (!r.archivedAt || r.id === employeeId)
              )
              .map(r => (
                <option value={r.id} key={r.id}>
                  {r.name}
                  {r.archivedAt ? " — مؤرشف" : ""}
                </option>
              ))}
          </select>
        </Field>
        <Field label="حالة حساب الدخول">
          <select
            value={enabled ? "active" : "inactive"}
            onChange={e => setEnabled(e.target.value === "active")}
          >
            <option value="active">فعال</option>
            <option value="inactive">معطل</option>
          </select>
        </Field>
      </div>
      {account.id === ops.user?.id && (
        <InfoNotice>
          هذا حسابك الحالي. تغيير صلاحياته أو تعطيله يؤثر في وصولك؛ يتحقق الخادم
          من ضوابط آخر مدير.
        </InfoNotice>
      )}
      {role === "user" && !employeeId && (
        <InfoNotice>
          الموظف غير المرتبط بملف لن يستطيع عرض مهام الموظفين.
        </InfoNotice>
      )}
      <FormError error={action.error} />
      <div className="form-actions">
        <button
          className="btn btn-primary"
          disabled={action.pending || ops.busy}
        >
          حفظ الربط والصلاحيات
        </button>
        <button
          className="btn btn-ghost"
          type="button"
          disabled={action.pending}
          onClick={onClose}
        >
          إلغاء
        </button>
      </div>
    </form>
  );
}

export function EmployeesPage() {
  const ops = useOps();
  const admin = seesAll(ops.user);
  const [tab, setTab] = useState<"team" | "accounts">("team");
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [editing, setEditing] = useState<OpsRecord | "new" | null>(null);
  const [accountEdit, setAccountEdit] = useState<OpsUser | null>(null);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [resetting, setResetting] = useState<OpsUser | null>(null);
  const [detailId, setDetailId] = useState("");
  const [archiving, setArchiving] = useState<OpsRecord | null>(null);
  useDeepLink("employee", setDetailId, () => setEditing("new"));
  const employees = active(ops.records, "employee").filter(
    r =>
      (admin || r.id === ops.user?.employeeId) &&
      (!query ||
        [r.name, r.data.title, r.data.phone, r.data.email]
          .join(" ")
          .includes(query))
  );
  const tasks = ops.records.filter(
    r =>
      r.kind === "task" &&
      (admin ||
        (!!ops.user?.employeeId &&
          r.assigneeId === ops.user.employeeId &&
          taskDate(r) <= todayRiyadh())) &&
      dateIn(taskDate(r), from, to)
  );
  const performance = (id: string) => {
    const own = tasks.filter(t => t.assigneeId === id);
    const complete = own.filter(done);
    return {
      total: own.length,
      complete: complete.length,
      late: own.filter(
        r => !done(r) && taskDate(r) && taskDate(r) < todayRiyadh()
      ).length,
      rate: own.length ? Math.round((complete.length / own.length) * 100) : 0,
    };
  };
  const teamIds = new Set(employees.map(r => r.id));
  const filteredTasks = tasks.filter(
    t => t.assigneeId && teamIds.has(t.assigneeId)
  );
  const completed = filteredTasks.filter(done);
  const accountRows = ops.users.filter(
    u =>
      !query ||
      [u.name, u.email, ops.records.find(r => r.id === u.employeeId)?.name]
        .join(" ")
        .includes(query)
  );
  const detail = ops.records.find(r => r.id === detailId);
  return (
    <div className="page-grid">
      <PageHead
        eyebrow="فريق التشغيل"
        title={admin ? "الموظفون والأداء" : "ملفي وسجل أدائي"}
        subtitle="ملفات الموظفين، نتائج التكليفات، وأرشيف مستقل لكل عضو في الفريق."
        action={
          admin && (
            <button
              className="btn btn-primary"
              onClick={() => setEditing("new")}
            >
              <Plus size={18} />
              إضافة موظف
            </button>
          )
        }
      />
      {ops.loading ? (
        <Spinner />
      ) : (
        <>
          <div className="stats-grid">
            <Stat
              label={admin ? "الموظفون" : "ملف الموظف"}
              value={num(employees.length)}
              icon={<Users size={21} />}
            />
            <Stat
              label="مهام الفترة"
              value={num(filteredTasks.length)}
              icon={<ClipboardList size={21} />}
            />
            <Stat
              label="مهام مكتملة"
              value={num(completed.length)}
              icon={<CheckCircle2 size={21} />}
            />
            <Stat
              label="إنجاز الفريق"
              value={`${filteredTasks.length ? Math.round((completed.length / filteredTasks.length) * 100) : 0}%`}
              note="تشمل المهام المؤرشفة؛ وفق تاريخ التنفيذ المطلوب"
              icon={<UserCheck size={21} />}
            />
          </div>
          <Panel
            title={
              tab === "accounts" ? "حسابات المستخدمين الفعلية" : "أداء الموظفين"
            }
          >
            <div className="tabs">
              <button
                className={tab === "team" ? "active" : ""}
                onClick={() => setTab("team")}
              >
                الملفات والأداء
              </button>
              {admin && (
                <button
                  className={tab === "accounts" ? "active" : ""}
                  onClick={() => setTab("accounts")}
                >
                  حسابات الدخول
                </button>
              )}
            </div>
            <div className="filter-bar">
              <SearchBox
                value={query}
                onChange={setQuery}
                placeholder="ابحث باسم الموظف أو البريد"
              />
              {tab === "team" && (
                <>
                  <Field label="تنفيذ المهام من">
                    <input
                      type="date"
                      value={from}
                      onChange={e => setFrom(e.target.value)}
                    />
                  </Field>
                  <Field label="إلى">
                    <input
                      type="date"
                      value={to}
                      onChange={e => setTo(e.target.value)}
                    />
                  </Field>
                  <button
                    className="btn btn-ghost"
                    onClick={() => {
                      const week = weekRange();
                      setFrom(week.from);
                      setTo(week.to);
                    }}
                  >
                    هذا الأسبوع
                  </button>
                  <button
                    className="btn btn-ghost"
                    onClick={() => {
                      setFrom("");
                      setTo("");
                    }}
                  >
                    كل الفترات
                  </button>
                  <ExportButton
                    kind="task"
                    ids={filteredTasks.map(r => r.id)}
                  />
                </>
              )}
            </div>
            {from && to && from > to && (
              <FormError error="تاريخ البداية بعد النهاية؛ اختر فترة صحيحة." />
            )}
            {tab === "accounts" && admin ? (
              <>
                <InfoNotice>
                  أنشئ حساب دخول لأي موظف له ملف نشط، وتظهر لك كلمة مرور مؤقتة
                  مرة واحدة ترسلها له، ويغيّرها عند أول دخول.
                </InfoNotice>
                <div className="form-actions" style={{ marginBottom: 12 }}>
                  <button
                    className="btn btn-primary"
                    onClick={() => setCreatingAccount(true)}
                  >
                    <Plus size={18} />
                    إنشاء حساب دخول
                  </button>
                </div>
                <DataTable
                  rows={accountRows}
                  emptyTitle="لا توجد حسابات متاحة للإدارة"
                  emptyDescription="تظهر الحسابات الفعلية بعد تسجيل دخول أصحابها. لا تُنشأ حسابات أو بيانات اعتماد افتراضية."
                  columns={[
                    {
                      key: "name",
                      label: "المستخدم",
                      render: u => (
                        <>
                          <b>{u.name || "دون اسم"}</b>
                          <p className="muted small" dir="ltr">
                            {u.email || "—"}
                          </p>
                        </>
                      ),
                    },
                    {
                      key: "role",
                      label: "الصلاحية",
                      render: u =>
                        u.role === "admin" ? (
                          "مدير"
                        ) : (
                          <>
                            موظف
                            {hasVisitReportPermission(
                              ops.records.find(r => r.id === u.employeeId)
                            ) && (
                              <p className="muted small">+ محضر الزيارة الميدانية</p>
                            )}
                          </>
                        ),
                    },
                    {
                      key: "employeeId",
                      label: "ملف الموظف",
                      render: u =>
                        ops.records.find(r => r.id === u.employeeId)?.name ||
                        "غير مرتبط",
                    },
                    {
                      key: "active",
                      label: "الدخول",
                      render: u => (
                        <StatusBadge status={u.active ? "نشط" : "معطل"} />
                      ),
                    },
                    {
                      key: "actions",
                      label: "الإجراء",
                      render: u => (
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <button
                            className="btn btn-secondary"
                            onClick={() => setAccountEdit(u)}
                          >
                            <UserCheck size={16} />
                            الربط والصلاحيات
                          </button>
                          {u.role !== "admin" && (
                            <button
                              className="btn btn-ghost"
                              onClick={() => setResetting(u)}
                            >
                              إعادة ضبط كلمة المرور
                            </button>
                          )}
                        </div>
                      ),
                    },
                  ]}
                />
              </>
            ) : employees.length ? (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns:
                    "repeat(auto-fit, minmax(min(100%, 310px), 1fr))",
                  gap: 16,
                }}
              >
                {employees.map(r => {
                  const p = performance(r.id);
                  const accounts = admin
                    ? ops.users.filter(u => u.employeeId === r.id)
                    : [];
                  return (
                    <Panel
                      key={r.id}
                      title={r.name}
                      subtitle={r.data.title || "لم يُحدد المسمى الوظيفي"}
                      action={
                        <StatusBadge
                          status={r.data.active === false ? "غير نشط" : "نشط"}
                        />
                      }
                    >
                      <div className="detail-grid">
                        <div>
                          <small>المهام</small>
                          <b>{num(p.total)}</b>
                        </div>
                        <div>
                          <small>المكتملة</small>
                          <b>{num(p.complete)}</b>
                        </div>
                        <div>
                          <small>المتأخرة</small>
                          <b className={p.late ? "error-text" : ""}>
                            {num(p.late)}
                          </b>
                        </div>
                        <div>
                          <small>نسبة الإنجاز</small>
                          <b>{p.rate}%</b>
                        </div>
                      </div>
                      <div
                        className="progress-track"
                        role="progressbar"
                        aria-label={`نسبة إنجاز ${r.name}`}
                        aria-valuenow={p.rate}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div
                          className="progress-fill"
                          style={{ width: `${p.rate}%` }}
                        />
                      </div>
                      <p className="muted small">
                        {p.total
                          ? "نسبة المهام المكتملة إلى جميع المهام في الفترة."
                          : "لا توجد مهام ضمن الفترة لحساب الأداء."}
                      </p>
                      {r.data.phone && (
                        <p className="small">
                          الجوال: <span dir="ltr">{r.data.phone}</span>
                        </p>
                      )}
                      {r.data.email && (
                        <p className="small" dir="ltr">
                          {r.data.email}
                        </p>
                      )}
                      {admin && (
                        <p className="muted small">
                          {accounts.length
                            ? `حسابات مرتبطة: ${accounts.map(u => u.name || u.email || String(u.id)).join("، ")}`
                            : "لا يوجد حساب دخول مرتبط"}
                        </p>
                      )}
                      <div className="form-actions">
                        <Link
                          className="btn btn-secondary"
                          href={`/archive?employee=${encodeURIComponent(r.id)}`}
                        >
                          <Archive size={16} />
                          أرشيف الموظف
                        </Link>
                        <button
                          className="btn btn-ghost"
                          onClick={() => setDetailId(r.id)}
                        >
                          الملف
                        </button>
                        {admin && (
                          <>
                            <button
                              className="icon-btn"
                              aria-label={`تعديل ${r.name}`}
                              onClick={() => setEditing(r)}
                            >
                              <Pencil size={16} />
                            </button>
                            <button
                              className="icon-btn"
                              aria-label={`أرشفة ${r.name}`}
                              onClick={() => setArchiving(r)}
                            >
                              <Archive size={16} />
                            </button>
                          </>
                        )}
                      </div>
                    </Panel>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                title={
                  admin
                    ? "لم تُضف ملفات الموظفين بعد"
                    : "حسابك غير مرتبط بملف موظف"
                }
                description={
                  admin
                    ? "أضف ملفات الفريق، ثم اربط الحسابات الموجودة وأسند التكليفات. لا توجد بيانات أداء افتراضية."
                    : "اطلب من المدير ربط حساب الدخول بملف الموظف حتى يظهر سجلك."
                }
                action={
                  admin && (
                    <button
                      className="btn btn-primary"
                      onClick={() => setEditing("new")}
                    >
                      <Plus size={16} />
                      إضافة موظف
                    </button>
                  )
                }
              />
            )}
          </Panel>
        </>
      )}
      {editing && (
        <Modal
          open
          title={editing === "new" ? "ملف موظف جديد" : "تعديل ملف الموظف"}
          onClose={() => {
            if (!ops.busy) setEditing(null);
          }}
        >
          <EmployeeForm
            key={editing === "new" ? "new" : editing.id}
            record={editing === "new" ? undefined : editing}
            onClose={() => {
              if (!ops.busy) setEditing(null);
            }}
          />
        </Modal>
      )}
      {accountEdit && (
        <Modal
          open
          title="ربط الحساب وإدارة الصلاحية"
          onClose={() => {
            if (!ops.busy) setAccountEdit(null);
          }}
        >
          <UserAccountForm
            account={accountEdit}
            onClose={() => {
              if (!ops.busy) setAccountEdit(null);
            }}
          />
        </Modal>
      )}
      {creatingAccount && (
        <CreateLoginAccount onClose={() => setCreatingAccount(false)} />
      )}
      {resetting && (
        <ResetLoginPassword
          account={resetting}
          onClose={() => setResetting(null)}
        />
      )}
      {detail && (
        <Modal
          open
          wide
          title={detail.name}
          onClose={() => {
            if (!ops.busy) setDetailId("");
          }}
        >
          <div className="detail-grid">
            <div>
              <small>المسمى</small>
              <b>{detail.data.title || "—"}</b>
            </div>
            <div>
              <small>الجوال</small>
              <b dir="ltr">{detail.data.phone || "—"}</b>
            </div>
            <div>
              <small>البريد</small>
              <b dir="ltr">{detail.data.email || "—"}</b>
            </div>
            <div>
              <small>الحالة</small>
              <StatusBadge
                status={detail.data.active === false ? "غير نشط" : "نشط"}
              />
            </div>
          </div>
          <RecordDetails record={detail} />
          <Link
            className="btn btn-secondary"
            href={`/archive?employee=${encodeURIComponent(detail.id)}`}
          >
            فتح أرشيف الموظف <ArrowUpLeft size={16} />
          </Link>
        </Modal>
      )}
      {archiving && (
        <ArchiveConfirm record={archiving} onClose={() => setArchiving(null)} />
      )}
    </div>
  );
}
