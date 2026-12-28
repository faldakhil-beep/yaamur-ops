import { seesAll } from "@/lib/access";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Archive,
  ArchiveRestore,
  CalendarDays,
  CheckCircle2,
  Database,
  Download,
  FileJson,
  FileSpreadsheet,
  FolderArchive,
  HardDrive,
  Info,
  Link2,
  Search,
  Settings,
  ShieldCheck,
  Upload,
  Users,
} from "lucide-react";
import { Link } from "wouter";
import { useOps } from "@/contexts/OpsContext";
import { api, downloadResult, fileBase64 } from "@/lib/ops-api";
import {
  PageHead,
  Panel,
  Stat,
  Field,
  Modal,
  SearchBox,
  DataTable,
  StatusBadge,
  EmptyState,
  RecordDetails,
  ExportButton,
  InfoNotice,
  formatDate,
  num,
} from "@/components/ops/ui";
import {
  ENTITY_KINDS,
  KIND_LABELS,
  REPORT_TYPES,
  TASK_TYPES,
  todayRiyadh,
  isLate,
  type OpsRecord,
  type EntityKind,
} from "@shared/ops";

type ArchiveTab =
  | "task"
  | "employee"
  | "department"
  | "visit"
  | "maintenance"
  | "stock"
  | "report";
const archiveTabs: { id: ArchiveTab; label: string; kinds: EntityKind[] }[] = [
  { id: "task", label: "المهام", kinds: ["task"] },
  {
    id: "employee",
    label: "سجل الموظف",
    kinds: ["task", "visit", "maintenance", "report"],
  },
  { id: "department", label: "أرشيف القسم", kinds: [...ENTITY_KINDS] },
  { id: "visit", label: "الزيارات", kinds: ["visit"] },
  { id: "maintenance", label: "الصيانة", kinds: ["maintenance"] },
  {
    id: "stock",
    label: "المخزون والتوريد",
    kinds: ["product", "balance", "supply", "movement"],
  },
  { id: "report", label: "التقارير", kinds: ["report"] },
];
const complete = (r: OpsRecord) =>
  ["مكتمل", "تمت المراجعة", "منفذة", "مؤرشف"].includes(r.status);
function periodBounds(
  period: string,
  from: string,
  to: string
): [string, string] {
  const today = todayRiyadh();
  if (period === "all") return ["", ""];
  if (period === "custom") return [from, to];
  const date = new Date(today + "T12:00:00Z");
  const key = (d: Date) => d.toISOString().slice(0, 10);
  if (period === "today") return [today, today];
  if (period === "week") {
    const start = new Date(date);
    start.setUTCDate(start.getUTCDate() - start.getUTCDay());
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 6);
    return [key(start), key(end)];
  }
  const year = date.getUTCFullYear(),
    month = date.getUTCMonth();
  if (period === "month")
    return [
      key(new Date(Date.UTC(year, month, 1))),
      key(new Date(Date.UTC(year, month + 1, 0))),
    ];
  if (period === "quarter") {
    const first = Math.floor(month / 3) * 3;
    return [
      key(new Date(Date.UTC(year, first, 1))),
      key(new Date(Date.UTC(year, first + 3, 0))),
    ];
  }
  return [`${year}-01-01`, `${year}-12-31`];
}
function dayOf(value: unknown): string {
  if (!value) return "";
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const d = new Date(text);
  return Number.isNaN(d.getTime())
    ? ""
    : new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Riyadh",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(d);
}
function timeOf(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("ar-SA", {
        timeZone: "Asia/Riyadh",
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
}
const pageForKind: Record<EntityKind, string> = {
  institution: "/mosques",
  mosque: "/mosques",
  employee: "/employees",
  task: "/tasks",
  visit: "/visits",
  schedule: "/visits",
  maintenance: "/maintenance",
  product: "/inventory",
  balance: "/inventory",
  supply: "/inventory",
  movement: "/inventory",
  report: "/reports",
  asset: "/assets",
  expense: "/finance",
  funding: "/finance",
  plan: "/plans",
  development: "/development",
};
const dataLabels: Record<string, string> = {
  code: "رقم السجل",
  taskType: "نوع المهمة",
  type: "النوع",
  notes: "الملاحظات",
  description: "الوصف",
  quantity: "الكمية",
  before: "الرصيد قبل الحركة",
  after: "الرصيد بعد الحركة",
  unit: "الوحدة",
  supplier: "المورد",
  contractor: "المقاول",
  cost: "التكلفة",
  reportType: "نوع التقرير",
  scope: "نطاق التقرير",
  sourceId: "المعرّف الأصلي",
  sourceName: "مصدر البيانات",
  originalAttachments: "مرفقات المصدر",
  missingFiles: "ملفات لم تُنقل",
  mosqueIds: "المساجد المرتبطة",
  maintenanceIds: "طلبات الصيانة المرتبطة",
  productId: "المنتج",
  assetId: "الأصل",
  periodStart: "بداية الفترة",
  periodEnd: "نهاية الفترة",
  updates: "التحديثات",
  materials: "المواد",
  priority: "الأولوية",
  importedAt: "وقت الاستيراد",
  importedBy: "منفّذ الاستيراد",
  sourceCreatedBy: "منشئ السجل في المصدر",
};
function safeLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
function RealValue({
  value,
  records,
  onOpen,
}: {
  value: any;
  records: OpsRecord[];
  onOpen: (record: OpsRecord) => void;
}): ReactNode {
  if (value === null || value === undefined || value === "")
    return <span className="muted">—</span>;
  if (typeof value === "boolean") return value ? "نعم" : "لا";
  if (Array.isArray(value))
    return value.length ? (
      <ul>
        {value.map((item, index) => (
          <li key={index}>
            <RealValue value={item} records={records} onOpen={onOpen} />
          </li>
        ))}
      </ul>
    ) : (
      <span className="muted">لا توجد عناصر</span>
    );
  if (typeof value === "object")
    return (
      <dl>
        {Object.entries(value).map(([key, item]) => (
          <div key={key}>
            <dt className="muted small">{dataLabels[key] || key}</dt>
            <dd>
              <RealValue value={item} records={records} onOpen={onOpen} />
            </dd>
          </div>
        ))}
      </dl>
    );
  const linked = records.find(r => r.id === String(value));
  if (linked)
    return (
      <button className="btn btn-ghost" onClick={() => onOpen(linked)}>
        <Link2 size={14} />
        {linked.name}
      </button>
    );
  const url = safeLink(value);
  if (url)
    return (
      <a href={url} target="_blank" rel="noopener noreferrer">
        فتح رابط المصدر <Link2 size={14} />
      </a>
    );
  return (
    <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
      {String(value)}
    </span>
  );
}

export function ArchivePage() {
  const { records, user, snapshot, remove, busy } = useOps();
  const [tab, setTab] = useState<ArchiveTab>("department");
  const [search, setSearch] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [institutionId, setInstitutionId] = useState("");
  const [mosqueId, setMosqueId] = useState("");
  const [status, setStatus] = useState("");
  const [taskType, setTaskType] = useState("");
  const [taskGroup, setTaskGroup] = useState("all");
  const [period, setPeriod] = useState("all");
  const [dateField, setDateField] = useState("createdAt");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [archiveFilter, setArchiveFilter] = useState("all");
  const [reportScope, setReportScope] = useState("");
  const [reportType, setReportType] = useState("");
  const [selected, setSelected] = useState<OpsRecord | null>(null);
  const [archiveConfirm, setArchiveConfirm] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const admin = seesAll(user);
  const byId = useMemo(() => new Map(records.map(r => [r.id, r])), [records]);
  const employees = records.filter(r => r.kind === "employee");
  const institutions = records.filter(r => r.kind === "institution");
  const mosques = records.filter(r => r.kind === "mosque");
  const bounds = periodBounds(period, from, to);
  const periodError = period === "custom" && (!from || !to || from > to);
  const kindSet = archiveTabs.find(t => t.id === tab)!.kinds;
  const rows = useMemo(
    () =>
      records
        .filter(r => {
          if (!kindSet.includes(r.kind)) return false;
          const ownEmployee = admin ? employeeId : user?.employeeId || "";
          if (tab === "employee" && !ownEmployee) return false;
          if (
            ownEmployee &&
            r.assigneeId !== ownEmployee &&
            r.id !== ownEmployee &&
            r.data.employeeId !== ownEmployee &&
            !(user?.id === r.createdBy && !admin)
          )
            return false;
          if (
            institutionId &&
            r.institutionId !== institutionId &&
            r.id !== institutionId
          )
            return false;
          if (
            mosqueId &&
            r.mosqueId !== mosqueId &&
            r.id !== mosqueId &&
            !(Array.isArray(r.data.mosqueIds) ? r.data.mosqueIds : []).includes(
              mosqueId
            )
          )
            return false;
          if (status && r.status !== status) return false;
          if (taskType && (r.data.taskType || r.data.type) !== taskType)
            return false;
          if (taskGroup === "done" && !complete(r)) return false;
          if (taskGroup === "required" && complete(r)) return false;
          if (taskGroup === "late" && !isLate(r)) return false;
          if (archiveFilter === "archived" && !r.archivedAt) return false;
          if (archiveFilter === "active" && r.archivedAt) return false;
          if (reportType && (r.data.reportType || r.data.type) !== reportType)
            return false;
          if (reportScope === "institution" && !r.institutionId) return false;
          if (
            reportScope === "unified" &&
            !(
              r.data.scope === "all" ||
              r.data.scope === "unified" ||
              r.data.scope === "موحد" ||
              r.data.category === "موحد"
            )
          )
            return false;
          if (
            reportScope === "university" &&
            !(
              r.data.scope === "university" ||
              r.data.scope === "الجامعة" ||
              r.data.category === "الجامعة"
            )
          )
            return false;
          if (periodError) return false;
          if (period !== "all") {
            const day = dayOf((r as any)[dateField]);
            if (
              !day ||
              (bounds[0] && day < bounds[0]) ||
              (bounds[1] && day > bounds[1])
            )
              return false;
          }
          if (search.trim()) {
            const related = [
              r.institutionId,
              r.mosqueId,
              r.assigneeId,
              ...(Array.isArray(r.data.mosqueIds) ? r.data.mosqueIds : []),
            ].map(id => byId.get(id)?.name || "");
            const hay = [
              r.id,
              r.name,
              r.status,
              KIND_LABELS[r.kind],
              r.createdAt,
              r.completedAt,
              r.date,
              r.dueDate,
              dayOf(r.createdAt),
              dayOf(r.completedAt),
              formatDate(r.createdAt),
              formatDate(r.completedAt),
              ...related,
              JSON.stringify(r.data),
            ]
              .join(" ")
              .toLocaleLowerCase("ar");
            if (!hay.includes(search.trim().toLocaleLowerCase("ar")))
              return false;
          }
          return true;
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [
      records,
      kindSet,
      admin,
      employeeId,
      user?.employeeId,
      tab,
      institutionId,
      mosqueId,
      status,
      taskType,
      taskGroup,
      archiveFilter,
      reportType,
      reportScope,
      periodError,
      period,
      dateField,
      bounds[0],
      bounds[1],
      search,
      byId,
    ]
  );
  const activeSelected = selected ? byId.get(selected.id) || selected : null;
  function reset() {
    setSearch("");
    setEmployeeId("");
    setInstitutionId("");
    setMosqueId("");
    setStatus("");
    setTaskType("");
    setTaskGroup("all");
    setPeriod("all");
    setDateField("createdAt");
    setFrom("");
    setTo("");
    setArchiveFilter("all");
    setReportScope("");
    setReportType("");
  }
  async function archiveRecord() {
    if (!activeSelected || saving.current) return;
    saving.current = true;
    setError("");
    try {
      await remove(activeSelected.id);
      setArchiveConfirm(false);
    } catch (e: any) {
      setError(e.message || "تعذرت أرشفة السجل");
    } finally {
      saving.current = false;
    }
  }
  return (
    <div className="page-grid">
      <PageHead
        title="ذاكرة أعمال القسم"
        eyebrow="الأرشيف والسجلات"
        subtitle="سجل أصلي قابل للتتبع؛ يشمل المطلوب والمنجز والمتأخر، وتبقى السجلات المؤرشفة ومرفقاتها محفوظة."
        action={
          rows.length ? (
            <>
              <ExportButton
                ids={rows.map(r => r.id)}
                label="النتائج إلى Excel"
              />
              <ExportButton
                format="pdf"
                ids={rows.map(r => r.id)}
                label="النتائج إلى PDF"
              />
            </>
          ) : undefined
        }
      />
      <InfoNotice tone="amber">
        <strong>ترحيل المصدر السابق لم يُعتمد بعد.</strong>{" "}
        {snapshot?.migration.notes ||
          "الدخول إلى المنصة السابقة أو صادرات سجلاتها وملفاتها الأصلية ما زال مطلوبًا. الأرشيف يعرض البيانات المتاحة فعلًا فقط."}{" "}
        <Link href="/settings">متابعة الاستيراد والمطابقة</Link>
      </InfoNotice>
      <div className="stats-grid">
        <Stat
          label="نتائج الفترة والتصفية"
          value={num(rows.length)}
          icon={<Search size={20} />}
        />
        <Stat
          label="سجلات منجزة"
          value={num(rows.filter(complete).length)}
          icon={<CheckCircle2 size={20} />}
        />
        <Stat
          label="متأخرة ضمن النتائج"
          value={num(rows.filter(isLate).length)}
          tone="amber"
          icon={<CalendarDays size={20} />}
        />
        <Stat
          label="مؤرشفة دون حذف"
          value={num(rows.filter(r => r.archivedAt).length)}
          icon={<FolderArchive size={20} />}
        />
      </div>
      <div className="tabs" role="tablist" aria-label="تصنيفات الأرشيف">
        {archiveTabs.map(item => (
          <button
            role="tab"
            aria-selected={tab === item.id}
            key={item.id}
            className={tab === item.id ? "active" : ""}
            onClick={() => {
              setTab(item.id);
              setReportScope("");
              setReportType("");
              setTaskGroup("all");
              setTaskType("");
              setStatus("");
            }}
          >
            {item.label}
            <span className="small">
              {" "}
              {num(records.filter(r => item.kinds.includes(r.kind)).length)}
            </span>
          </button>
        ))}
      </div>
      <Panel
        title={archiveTabs.find(t => t.id === tab)?.label}
        subtitle={
          tab === "employee"
            ? "اختر الموظف لعرض سجله المستقل ضمن الفترة المحددة."
            : "جميع الحالات محفوظة؛ الأرشفة لا تعني حذف السجل أو إسقاط الأعمال غير المنجزة."
        }
      >
        <div className="filter-bar">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="الموظف، المسجد، المؤسسة، رقم السجل، الحالة أو التاريخ..."
          />
          <button className="btn btn-ghost" onClick={reset}>
            إعادة ضبط
          </button>
        </div>
        <div className="form-grid">
          {admin ? (
            <Field label="الموظف">
              <select
                value={employeeId}
                onChange={e => setEmployeeId(e.target.value)}
              >
                <option value="">
                  {tab === "employee" ? "اختر موظفًا" : "جميع الموظفين"}
                </option>
                {employees.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <Field label="نطاق الصلاحية">
              <input
                readOnly
                value={
                  byId.get(user?.employeeId || "")?.name || "أرشيفي المصرح به"
                }
              />
            </Field>
          )}
          <Field label="المؤسسة">
            <select
              value={institutionId}
              onChange={e => setInstitutionId(e.target.value)}
            >
              <option value="">جميع المؤسسات</option>
              {institutions.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="المسجد">
            <select
              value={mosqueId}
              onChange={e => setMosqueId(e.target.value)}
            >
              <option value="">جميع المساجد</option>
              {mosques
                .filter(
                  r => !institutionId || r.institutionId === institutionId
                )
                .map(r => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="الحالة الأصلية">
            <select value={status} onChange={e => setStatus(e.target.value)}>
              <option value="">جميع الحالات</option>
              {Array.from(
                new Set(
                  records
                    .filter(r => kindSet.includes(r.kind))
                    .map(r => r.status)
                )
              ).map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
          <Field label="الفترة">
            <select value={period} onChange={e => setPeriod(e.target.value)}>
              {[
                ["all", "جميع الفترات"],
                ["today", "اليوم"],
                ["week", "الأسبوع الحالي"],
                ["month", "الشهر الحالي"],
                ["quarter", "الربع الحالي"],
                ["year", "السنة الحالية"],
                ["custom", "فترة مخصصة"],
              ].map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="تطبيق الفترة على">
            <select
              value={dateField}
              onChange={e => setDateField(e.target.value)}
            >
              <option value="createdAt">تاريخ الإنشاء</option>
              <option value="date">تاريخ السجل / التنفيذ</option>
              <option value="dueDate">موعد التنفيذ المطلوب</option>
              <option value="completedAt">تاريخ الإنجاز</option>
              <option value="updatedAt">آخر تحديث</option>
            </select>
          </Field>
          {period === "custom" && (
            <>
              <Field label="من تاريخ" required>
                <input
                  type="date"
                  value={from}
                  onChange={e => setFrom(e.target.value)}
                />
              </Field>
              <Field label="إلى تاريخ" required>
                <input
                  type="date"
                  min={from}
                  value={to}
                  onChange={e => setTo(e.target.value)}
                />
              </Field>
            </>
          )}
          <Field label="الحفظ المنطقي">
            <select
              value={archiveFilter}
              onChange={e => setArchiveFilter(e.target.value)}
            >
              <option value="all">كل السجلات، بما فيها المؤرشفة</option>
              <option value="archived">المؤرشفة فقط</option>
              <option value="active">غير المؤرشفة</option>
            </select>
          </Field>
          {(tab === "task" || tab === "employee") && (
            <>
              <Field label="تصنيف الإنجاز">
                <select
                  value={taskGroup}
                  onChange={e => setTaskGroup(e.target.value)}
                >
                  <option value="all">جميع الأعمال</option>
                  <option value="required">المطلوبة وغير المنجزة</option>
                  <option value="done">المكتملة</option>
                  <option value="late">المتأخرة</option>
                </select>
              </Field>
              <Field label="نوع المهمة">
                <select
                  value={taskType}
                  onChange={e => setTaskType(e.target.value)}
                >
                  <option value="">جميع الأنواع</option>
                  {TASK_TYPES.map(t => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </Field>
            </>
          )}
          {tab === "report" && (
            <>
              <Field label="مجلد التقرير">
                <select
                  value={reportScope}
                  onChange={e => setReportScope(e.target.value)}
                >
                  <option value="">كل المجلدات</option>
                  <option value="institution">تقارير المؤسسات</option>
                  <option value="unified">التقارير الموحدة</option>
                  <option value="university">تقارير الجامعة</option>
                </select>
              </Field>
              <Field label="نوع التقرير">
                <select
                  value={reportType}
                  onChange={e => setReportType(e.target.value)}
                >
                  <option value="">كل الأنواع</option>
                  {REPORT_TYPES.map(t => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </Field>
            </>
          )}
        </div>
        {periodError && (
          <p className="error-text" role="alert">
            حدد بداية ونهاية صحيحتين للفترة المخصصة.
          </p>
        )}
        {tab === "report" && (
          <InfoNotice>
            افتح السجل للاطلاع على ملفات PDF وPPTX وExcel الأصلية المتاحة. رابط
            ملف قديم لا يعني أن بايتاته نُقلت إلى التخزين الجديد.
          </InfoNotice>
        )}
        <DataTable
          rows={rows}
          onRow={setSelected}
          emptyTitle={
            tab === "employee" && !employeeId && admin
              ? "اختر الموظف لفتح أرشيفه"
              : "لا توجد سجلات مطابقة"
          }
          emptyDescription="لا تُضاف سجلات تاريخية افتراضية. غيّر التصفية أو استورد صادرات المصدر الفعلية من الإعدادات."
          columns={[
            {
              key: "name",
              label: "السجل",
              render: r => (
                <>
                  <b>{r.name}</b>
                  <div className="small muted">
                    {r.data.code || r.id} · {KIND_LABELS[r.kind]}
                    {r.archivedAt ? " · مؤرشف" : ""}
                  </div>
                </>
              ),
            },
            {
              key: "assigneeId",
              label: "الموظف / المسجد",
              render: r => (
                <>
                  {byId.get(r.assigneeId || "")?.name || "غير معيّن"}
                  <div className="small muted">
                    {byId.get(r.mosqueId || "")?.name || "—"} ·{" "}
                    {byId.get(r.institutionId || "")?.name || "—"}
                  </div>
                </>
              ),
            },
            {
              key: "status",
              label: "الحالة",
              render: r => (
                <>
                  <StatusBadge status={r.status} plain={r.kind !== "maintenance" && r.kind !== "development"} />
                  {isLate(r) && (
                    <div className="error-text small">متأخر عن الموعد</div>
                  )}
                </>
              ),
            },
            {
              key: "createdAt",
              label: "الإنشاء / الموعد",
              render: r => (
                <>
                  {formatDate(r.createdAt)}
                  <div className="small muted">
                    المطلوب: {formatDate(r.dueDate || r.date)}
                  </div>
                </>
              ),
            },
            {
              key: "completedAt",
              label: "الإنجاز",
              render: r => (
                <>
                  {formatDate(r.completedAt)}
                  {r.completedAt && (
                    <div className="small muted">{timeOf(r.completedAt)}</div>
                  )}
                </>
              ),
            },
            {
              key: "open",
              label: "التفاصيل",
              render: r => (
                <button
                  className="btn btn-ghost"
                  onClick={e => {
                    e.stopPropagation();
                    setSelected(r);
                  }}
                >
                  فتح السجل
                </button>
              ),
            },
          ]}
        />
      </Panel>
      <Modal
        open={!!activeSelected}
        onClose={() => {
          setSelected(null);
          setArchiveConfirm(false);
          setError("");
        }}
        title={activeSelected?.name || "تفاصيل السجل"}
        wide
      >
        {activeSelected && (
          <>
            <div className="row-actions">
              <Link
                className="btn btn-secondary"
                href={
                  pageForKind[activeSelected.kind] +
                  "?record=" +
                  encodeURIComponent(activeSelected.id)
                }
              >
                <ArchiveRestore size={16} />
                فتح الوحدة الأصلية
              </Link>
              {admin &&
                activeSelected.kind !== "movement" &&
                !activeSelected.archivedAt && (
                  <button
                    className="btn btn-ghost"
                    disabled={busy}
                    onClick={() => setArchiveConfirm(true)}
                  >
                    <Archive size={16} />
                    أرشفة دون حذف
                  </button>
                )}
            </div>
            <div className="detail-grid">
              <div>
                <small>نوع السجل</small>
                <b>{KIND_LABELS[activeSelected.kind]}</b>
              </div>
              <div>
                <small>المسجد المرتبط</small>
                <RealValue
                  value={activeSelected.mosqueId}
                  records={records}
                  onOpen={setSelected}
                />
              </div>
              <div>
                <small>الموظف المرتبط</small>
                <RealValue
                  value={activeSelected.assigneeId}
                  records={records}
                  onOpen={setSelected}
                />
              </div>
              <div>
                <small>المؤسسة</small>
                {byId.get(activeSelected.institutionId || "") ? (
                  <button
                    className="btn btn-ghost"
                    onClick={() =>
                      setSelected(byId.get(activeSelected.institutionId!)!)
                    }
                  >
                    {byId.get(activeSelected.institutionId!)!.name}
                  </button>
                ) : (
                  <b>—</b>
                )}
              </div>
              <div>
                <small>تاريخ الإنجاز الفعلي</small>
                <b>
                  {formatDate(activeSelected.completedAt)} ·{" "}
                  {timeOf(activeSelected.completedAt)}
                </b>
              </div>
              <div>
                <small>آخر تحديث</small>
                <b>
                  {formatDate(activeSelected.updatedAt)} ·{" "}
                  {timeOf(activeSelected.updatedAt)}
                </b>
              </div>
              <div>
                <small>الأرشفة المنطقية</small>
                <b>{formatDate(activeSelected.archivedAt)}</b>
              </div>
              <div>
                <small>الأولوية</small>
                <b>{activeSelected.priority}</b>
              </div>
            </div>
            <RecordDetails record={activeSelected} />
            <Panel
              title="الحقول الأصلية والروابط"
              subtitle="تعرض القيم المحفوظة دون استبدال المعلومات الناقصة بتخمينات."
            >
              <div className="detail-grid">
                {Object.entries(activeSelected.data).map(([key, value]) => (
                  <div key={key}>
                    <small>{dataLabels[key] || key}</small>
                    <RealValue
                      value={value}
                      records={records}
                      onOpen={setSelected}
                    />
                  </div>
                ))}
              </div>
              {!Object.keys(activeSelected.data).length && (
                <p className="muted">لا توجد حقول إضافية في هذا السجل.</p>
              )}
            </Panel>
            {archiveConfirm && (
              <InfoNotice tone="amber">
                <p>
                  سيُخفى هذا السجل من قوائم التشغيل، مع بقاء حالته الأصلية
                  وتاريخه ومرفقاته هنا. هل تريد المتابعة؟
                </p>
                <div className="form-actions">
                  <button
                    className="btn btn-primary"
                    disabled={busy || saving.current}
                    onClick={() => void archiveRecord()}
                  >
                    تأكيد الأرشفة
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={() => setArchiveConfirm(false)}
                  >
                    إلغاء
                  </button>
                </div>
              </InfoNotice>
            )}
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </Modal>
    </div>
  );
}

type Preview = Awaited<ReturnType<typeof api.previewImport>>;
const mappingFields = [
  "kind",
  "name",
  "sourceId",
  "institutionId",
  "mosqueId",
  "assigneeId",
  "date",
  "dueDate",
  "status",
  "priority",
  "createdAt",
  "updatedAt",
  "completedAt",
  "archivedAt",
  "data",
  "attachments",
] as const;
const mappingLabels: Record<string, string> = {
  kind: "نوع السجل (kind)",
  name: "اسم السجل",
  sourceId: "المعرّف الأصلي",
  institutionId: "معرّف المؤسسة الأصلي",
  mosqueId: "معرّف المسجد الأصلي",
  assigneeId: "معرّف الموظف الأصلي",
  date: "تاريخ السجل",
  dueDate: "موعد التنفيذ",
  status: "الحالة الأصلية",
  priority: "الأولوية",
  createdAt: "وقت الإنشاء الأصلي",
  updatedAt: "وقت آخر تحديث أصلي",
  completedAt: "وقت الإنجاز الأصلي",
  archivedAt: "وقت الأرشفة الأصلي",
  data: "الحقول الإضافية (JSON)",
  attachments: "فهرس المرفقات الأصلي (JSON)",
};
function parseExpectedCounts(text: string): Record<string, number> | undefined {
  if (!text.trim()) return undefined;
  const value = JSON.parse(text);
  if (!value || Array.isArray(value) || typeof value !== "object")
    throw new Error("حصر المصدر يجب أن يكون كائن JSON بالأعداد الفعلية.");
  for (const [key, count] of Object.entries(value)) {
    if (
      ![...ENTITY_KINDS, "attachments", "records"].includes(key as any) ||
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count < 0
    )
      throw new Error(
        "الأعداد أعداد صحيحة غير سالبة؛ استخدم kind أو records أو attachments كمفتاح."
      );
  }
  return value;
}
function downloadSchema() {
  const schema = {
    sourceName: "",
    rows: [],
    expectedCounts: {},
    schema: {
      kind: ENTITY_KINDS,
      name: "string (required)",
      sourceId: "original ID (required)",
      status: "original state (required)",
      date: "YYYY-MM-DD | null",
      dueDate: "YYYY-MM-DD | null",
      institutionId: "original institution ID | null",
      mosqueId: "original mosque ID | null",
      assigneeId: "original employee record ID | null",
      createdAt: "original ISO timestamp (required)",
      updatedAt: "original ISO timestamp (required)",
      completedAt: "original ISO timestamp | null",
      data: "original business fields object",
      attachments:
        "original file metadata array: fileName, url, mimeType, size",
    },
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(schema, null, 2)], { type: "application/json" })
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "yaamur-import-schema.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function SettingsPage() {
  const { snapshot, user, records, users, run, busy } = useOps();
  // Settings, migration and backups stay with the real admin (not the executive view).
  const admin = user?.role === "admin";
  const [general, setGeneral] = useState({
    organizationName: "",
    departmentName: "",
    contactEmail: "",
  });
  const [generalDirty, setGeneralDirty] = useState(false);
  const [sourceName, setSourceName] = useState("");
  const [jsonText, setJsonText] = useState("");
  const [expectedText, setExpectedText] = useState("");
  const [excelRows, setExcelRows] = useState<any[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [defaultKind, setDefaultKind] = useState("");
  const [importMode, setImportMode] = useState("json");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [preparedRows, setPreparedRows] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState("");
  const lock = useRef(false);
  const importRevision = useRef(0);
  const [confirmImport, setConfirmImport] = useState(false);
  const [origin, setOrigin] = useState("");
  const [result, setResult] = useState<Awaited<
    ReturnType<typeof api.commitImport>
  > | null>(null);
  useEffect(() => {
    if (!generalDirty && snapshot) {
      const organization = snapshot.settings.organization;
      setGeneral({
        organizationName: String(
          organization?.organizationName || organization?.name || ""
        ),
        departmentName: String(organization?.departmentName || ""),
        contactEmail: String(organization?.contactEmail || ""),
      });
    }
  }, [snapshot, generalDirty]);
  useEffect(() => {
    let live = true;
    if (admin)
      api
        .importHistory()
        .then(rows => {
          if (live) {
            setHistory(rows);
            setHistoryLoaded(true);
          }
        })
        .catch(e => {
          if (live) {
            setHistoryError(e.message || "تعذر تحميل سجل الترحيل");
            setHistoryLoaded(true);
          }
        });
    return () => {
      live = false;
    };
  }, [admin]);
  async function action(key: string, fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setPending(key);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e: any) {
      setError(
        e.message || "تعذر تنفيذ العملية. لم تُعتمد أي نتيجة غير مؤكدة."
      );
    } finally {
      lock.current = false;
      setPending("");
    }
  }
  function invalidate() {
    importRevision.current++;
    setPreview(null);
    setPreparedRows([]);
    setConfirmImport(false);
    setResult(null);
  }
  function readRows(): any[] {
    if (importMode === "json") {
      const parsed = JSON.parse(jsonText);
      const rows = Array.isArray(parsed) ? parsed : parsed?.rows;
      if (!Array.isArray(rows) || !rows.length)
        throw new Error(
          "أدخل مصفوفة سجلات فعلية أو ملفًا يحتوي rows غير فارغ."
        );
      return rows;
    }
    if (!excelRows.length) throw new Error("ارفع ملف Excel أولًا.");
    if (
      !mapping.name ||
      !mapping.sourceId ||
      !mapping.status ||
      !mapping.createdAt ||
      !mapping.updatedAt ||
      (!mapping.kind && !defaultKind)
    )
      throw new Error(
        "اربط الاسم والمعرّف الأصلي والحالة والإنشاء والتحديث ونوع السجل قبل المعاينة."
      );
    return excelRows.map((row, index) => {
      const mapped: Record<string, any> = {};
      for (const field of mappingFields) {
        const col = mapping[field];
        if (!col) continue;
        const raw = row[col];
        if (raw === undefined || raw === null || raw === "") continue;
        if (field === "data" || field === "attachments") {
          try {
            mapped[field] = typeof raw === "string" ? JSON.parse(raw) : raw;
          } catch {
            throw new Error(
              `صف Excel ${index + 2}: ${mappingLabels[field]} ليس JSON صالحًا.`
            );
          }
        } else if (
          ["createdAt", "updatedAt", "completedAt", "archivedAt"].includes(
            field
          ) &&
          typeof raw === "number"
        )
          throw new Error(
            `صف Excel ${index + 2}: استخدم تاريخ ISO صريحًا بدل رقم Excel التسلسلي في ${mappingLabels[field]}.`
          );
        else {
          const text = String(raw).trim();
          mapped[field] =
            ["date", "dueDate"].includes(field) &&
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)
              ? text.slice(0, 10)
              : text;
        }
      }
      if (!mapped.kind) mapped.kind = defaultKind;
      if (
        mapped.data != null &&
        (typeof mapped.data !== "object" || Array.isArray(mapped.data))
      )
        throw new Error(`صف Excel ${index + 2}: data يجب أن يكون كائن JSON.`);
      const usedColumns = new Set(Object.values(mapping).filter(Boolean));
      const unmappedColumns = Object.fromEntries(
        Object.entries(row).filter(([column]) => !usedColumns.has(column))
      );
      mapped.data = {
        ...(mapped.data || {}),
        sourceFields: {
          ...(mapped.data?.sourceFields || {}),
          excelOriginalRow: row,
          excelUnmappedColumns: unmappedColumns,
        },
      };
      return mapped;
    });
  }
  async function loadFile(file: File | undefined) {
    if (!file) return;
    await action("file", async () => {
      invalidate();
      if (file.size > 15 * 1024 * 1024)
        throw new Error("الحد الأعلى لملف الاستيراد 15 ميجابايت.");
      if (/\.json$/i.test(file.name)) {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed) && !Array.isArray(parsed.rows))
          throw new Error("ملف JSON يجب أن يحتوي مصفوفة سجلات أو rows.");
        setImportMode("json");
        setJsonText(
          JSON.stringify(Array.isArray(parsed) ? parsed : parsed.rows, null, 2)
        );
        if (parsed.sourceName) setSourceName(String(parsed.sourceName));
        if (parsed.expectedCounts)
          setExpectedText(JSON.stringify(parsed.expectedCounts, null, 2));
        setMessage("تمت قراءة الملف، ولم تُحفظ سجلات بعد.");
      } else {
        const parsed = await api.parseExcel({
          fileName: file.name,
          base64: await fileBase64(file),
        });
        setExcelRows(parsed.rows);
        setColumns(parsed.columns);
        setImportMode("excel");
        setMapping(
          Object.fromEntries(
            mappingFields.map(field => [
              field,
              parsed.columns.includes(field)
                ? field
                : field === "sourceId" && parsed.columns.includes("id")
                  ? "id"
                  : "",
            ])
          )
        );
        setMessage(
          `تمت قراءة ${num(parsed.rows.length)} صف. راجع ربط الأعمدة ثم عاين التحقق.`
        );
      }
    });
  }
  async function doPreview() {
    await action("preview", async () => {
      invalidate();
      const revision = importRevision.current;
      if (!sourceName.trim())
        throw new Error("اسم مصدر ثابت مطلوب لمنع تكرار الاستيراد.");
      parseExpectedCounts(expectedText);
      const rows = readRows();
      const checked = await api.previewImport({
        sourceName: sourceName.trim(),
        rows,
      });
      if (importRevision.current !== revision)
        throw new Error(
          "تغيّرت مدخلات الاستيراد أثناء التحقق؛ أعد المعاينة قبل الحفظ."
        );
      setPreparedRows(rows);
      setPreview(checked);
      setMessage("اكتملت المعاينة دون إدخال بيانات. صحح الأخطاء قبل الحفظ.");
    });
  }
  async function doCommit() {
    await action("commit", async () => {
      if (!preview || preview.errors.length)
        throw new Error("يلزم إجراء معاينة خالية من الأخطاء.");
      const committed = await run(
        () =>
          api.commitImport({
            sourceName: sourceName.trim(),
            rows: preparedRows,
            expectedCounts: parseExpectedCounts(expectedText),
          }),
        "تم حفظ نتيجة فحص دفعة الاستيراد"
      );
      setResult(committed);
      setConfirmImport(false);
      try {
        setHistory(await api.importHistory());
        setHistoryLoaded(true);
        setHistoryError("");
      } catch (e: any) {
        setHistoryError(e.message || "تعذر تحديث سجل الدفعات");
      }
      setPreview(null);
      setMessage(
        `المدخل فعليًا: ${num(committed.imported)}، المكرر المتجاوز: ${num(committed.skipped)}، الأخطاء: ${num(committed.errors.length)}. الترحيل الكامل لم يُعتمد؛ راجع المطابقة والملفات المفقودة.`
      );
    });
  }
  const importCount = history.reduce(
    (sum, b) => sum + Number(b.importedRecords || 0),
    0
  );
  const importedFiles = history.reduce(
    (sum, b) => sum + Number(b.importedFiles || 0),
    0
  );
  if (!admin)
    return (
      <div className="page-grid">
        <PageHead
          title="إعدادات الحساب"
          subtitle="معلومات حسابك ونطاق الوصول الممنوح لك."
        />
        <Panel title="الملف المرتبط">
          <div className="detail-grid">
            <div>
              <small>الاسم</small>
              <b>{user?.name || "—"}</b>
            </div>
            <div>
              <small>البريد</small>
              <b>{user?.email || "—"}</b>
            </div>
            <div>
              <small>ملف الموظف</small>
              <b>
                {records.find(r => r.id === user?.employeeId)?.name ||
                  "غير مرتبط"}
              </b>
            </div>
          </div>
          <InfoNotice>
            إعدادات القسم والاستيراد والنسخ الاحتياطية متاحة للمدير فقط. تواصل
            مع مسؤول التشغيل لتعديل ربط الحساب.
          </InfoNotice>
        </Panel>
      </div>
    );
  return (
    <div className="page-grid">
      <PageHead
        title="الإعدادات وحماية البيانات"
        eyebrow="إدارة القسم"
        subtitle="التهيئة، صلاحيات الوصول، الاستيراد والنسخ الاحتياطية؛ مع الفصل بين الحفظ الفعلي واعتماد الترحيل."
      />
      <InfoNotice tone="amber">
        <strong>حالة ترحيل المنصة السابقة: بانتظار المصدر والمطابقة.</strong>
        <p>
          {snapshot?.migration.notes ||
            "لم يتوفر دخول مصرح به إلى النظام السابق أو صادرات كاملة لسجلاته ومرفقاته. يلزم حصر المصدر ثم مطابقة الأعداد والملفات الأصلية قبل اعتماد الترحيل."}
        </p>
        لا يوجد زر لاعتماد الاكتمال يدويًا؛ إدخال سجلات أو روابط لا يثبت اكتمال
        نقل الأرشيف.
      </InfoNotice>
      <div className="stats-grid">
        <Stat
          label="سجلات استوردتها الدفعات"
          value={
            !historyLoaded ? "—" : historyError ? "غير متاح" : num(importCount)
          }
          note="من سجل الاستيراد الحقيقي، لا من حصر المصدر"
          icon={<Database size={20} />}
        />
        <Stat
          label="ملفات نُقلت بايتاتها"
          value={
            !historyLoaded
              ? "—"
              : historyError
                ? "غير متاح"
                : num(importedFiles)
          }
          note="لا تشمل روابط الملفات القديمة وحدها"
          icon={<HardDrive size={20} />}
        />
        <Stat
          label="حسابات مفعلة"
          value={num(users.filter(u => u.active).length)}
          icon={<ShieldCheck size={20} />}
        />
      </div>
      {error && (
        <InfoNotice tone="red">
          <p className="error-text" role="alert">
            {error}
          </p>
        </InfoNotice>
      )}
      {message && (
        <InfoNotice>
          <p role="status">{message}</p>
        </InfoNotice>
      )}
      <Panel
        title="معلومات القسم"
        subtitle="القيم المحفوظة في إعدادات التطبيق."
      >
        <form
          onSubmit={e => {
            e.preventDefault();
            void action("general", async () => {
              await run(() =>
                api.settings({
                  organization: {
                    ...(typeof snapshot?.settings.organization === "object"
                      ? snapshot.settings.organization
                      : {}),
                    ...general,
                    name: general.organizationName,
                  },
                })
              );
              setGeneralDirty(false);
              setMessage("حُفظت معلومات القسم.");
            });
          }}
        >
          <div className="form-grid">
            {(
              ["organizationName", "departmentName", "contactEmail"] as const
            ).map((key, index) => (
              <Field
                key={key}
                label={["اسم الجمعية", "اسم القسم", "بريد التواصل"][index]}
              >
                <input
                  type={key === "contactEmail" ? "email" : "text"}
                  value={general[key]}
                  maxLength={500}
                  onChange={e => {
                    setGeneralDirty(true);
                    setGeneral({ ...general, [key]: e.target.value });
                  }}
                />
              </Field>
            ))}
            <Field label="المنطقة الزمنية">
              <input readOnly value="Asia/Riyadh" />
            </Field>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" disabled={!!pending || busy}>
              <Settings size={16} />
              حفظ الإعدادات
            </button>
          </div>
        </form>
      </Panel>
      <Panel
        title="وحدات المنتجات والتحويلات"
        subtitle="من تعريفات المنتجات المحفوظة. تعديل الوحدة لا يغيّر الحركات التاريخية."
        action={
          <Link className="btn btn-secondary" href="/inventory">
            إدارة المنتجات
          </Link>
        }
      >
        <DataTable
          rows={records.filter(r => r.kind === "product" && !r.archivedAt)}
          emptyTitle="لم تُحفظ تعريفات المنتجات بعد"
          emptyDescription="تظهر الوحدات ومعاملات الكرتون من إعداد كل منتج في المخزون."
          columns={[
            { key: "name", label: "المنتج" },
            {
              key: "unit",
              label: "الوحدة",
              render: r => r.data.unit || "غير محددة",
            },
            {
              key: "cartonFactor",
              label: "معامل الكرتون",
              render: r =>
                r.data.cartonFactor !== undefined
                  ? num(r.data.cartonFactor)
                  : "غير محدد",
            },
          ]}
        />
      </Panel>
      <Panel
        title="الحسابات والوصول"
        subtitle="ربط الحساب بملف موظف فعلي ومنح الوصول إجراء إداري منفصل عن تسجيل الدخول."
        action={
          <Link className="btn btn-secondary" href="/employees">
            <Users size={16} />
            إدارة الموظفين والصلاحيات
          </Link>
        }
      >
        <DataTable
          rows={users}
          emptyTitle="لا توجد حسابات متاحة"
          columns={[
            {
              key: "name",
              label: "الحساب",
              render: u => (
                <>
                  {u.name || "بدون اسم"}
                  <div className="muted small">{u.email || "—"}</div>
                </>
              ),
            },
            {
              key: "role",
              label: "الصلاحية",
              render: u => (u.role === "admin" ? "مدير" : "موظف"),
            },
            {
              key: "employeeId",
              label: "الموظف المرتبط",
              render: u =>
                records.find(r => r.id === u.employeeId)?.name || "غير مرتبط",
            },
            {
              key: "active",
              label: "الوصول",
              render: u => (
                <StatusBadge status={u.active ? "نشط" : "غير مفعل"} />
              ),
            },
          ]}
        />
      </Panel>
      <Panel
        title="استيراد بيانات المصدر"
        subtitle="JSON أو Excel لسجلات فعلية فقط، مع حفظ معرّفات المصدر وتواريخه وحالاته."
        action={
          <button className="btn btn-secondary" onClick={downloadSchema}>
            <FileJson size={16} />
            تنزيل مخطط فارغ
          </button>
        }
      >
        <InfoNotice>
          ابدأ بالمؤسسات والمساجد والموظفين أو أدرجها في الدفعة نفسها مع السجلات
          المرتبطة. معرّف الموظف هو معرّف سجل employee وليس معرّف حساب المستخدم.
          يُرفض المرجع الغريب أو النوع غير المطابق قبل الحفظ. تاريخ التشغيل
          YYYY-MM-DD؛ الأوقات الأصلية ISO مع منطقة زمنية.
        </InfoNotice>
        <div className="form-grid">
          <Field
            label="اسم مصدر ثابت"
            required
            hint="لا تغيّره عند إعادة نفس التصدير؛ منع التكرار يعتمد النوع + المصدر + المعرّف الأصلي."
          >
            <input
              value={sourceName}
              maxLength={500}
              onChange={e => {
                setSourceName(e.target.value);
                invalidate();
              }}
              placeholder="اسم النظام أو ملف التصدير الفعلي"
            />
          </Field>
          <Field label="ملف البيانات">
            <input
              type="file"
              accept=".json,.xlsx"
              disabled={!!pending || busy}
              onChange={e => {
                void loadFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </Field>
          <Field label="صيغة الإدخال">
            <select
              value={importMode}
              onChange={e => {
                setImportMode(e.target.value);
                invalidate();
              }}
            >
              <option value="json">JSON</option>
              <option value="excel">Excel XLSX مع ربط الأعمدة</option>
            </select>
          </Field>
        </div>
        {importMode === "json" ? (
          <Field
            label="السجلات الفعلية (rows)"
            hint="مصفوفة JSON. المخطط الفارغ ليس بيانات قابلة للترحيل."
          >
            <textarea
              rows={10}
              dir="ltr"
              value={jsonText}
              onChange={e => {
                setJsonText(e.target.value);
                invalidate();
              }}
              placeholder="[]"
              spellCheck={false}
            />
          </Field>
        ) : (
          <>
            <p className="section-label">
              ربط أعمدة المصدر · {num(excelRows.length)} صف مقروء
            </p>
            <div className="form-grid">
              <Field label="نوع موحد للورقة (إن لم يُربط عمود kind)">
                <select
                  value={defaultKind}
                  onChange={e => {
                    setDefaultKind(e.target.value);
                    invalidate();
                  }}
                >
                  <option value="">من عمود المصدر</option>
                  {ENTITY_KINDS.map(k => (
                    <option key={k} value={k}>
                      {KIND_LABELS[k]} · {k}
                    </option>
                  ))}
                </select>
              </Field>
              {mappingFields.map(field => (
                <Field key={field} label={mappingLabels[field]}>
                  <select
                    value={mapping[field] || ""}
                    onChange={e => {
                      setMapping({ ...mapping, [field]: e.target.value });
                      invalidate();
                    }}
                  >
                    <option value="">غير مربوط</option>
                    {columns.map(c => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </Field>
              ))}
            </div>
            <p className="muted">
              حقول العمل الإضافية تحفظ من عمود data بصيغة JSON. لا يُستنتج تاريخ
              أو حالة أو علاقة مفقودة من اسم العمود.
            </p>
          </>
        )}
        <Field
          label="حصر المصدر المتوقع (اختياري للدفعة، إلزامي للمطابقة النهائية)"
          hint="JSON بأعداد المصدر الفعلية؛ المفاتيح: records، attachments أو أنواع kind. عدم توفر الحصر يبقي الاعتماد معلقًا."
        >
          <textarea
            rows={4}
            dir="ltr"
            value={expectedText}
            onChange={e => {
              setExpectedText(e.target.value);
              invalidate();
            }}
            placeholder="{}"
            spellCheck={false}
          />
        </Field>
        <InfoNotice tone="amber">
          المرفقات المستوردة هنا فهرس بيانات وروابط مصدر فقط. لن يُسجل نقل
          بايتات ملف لم يُرفع فعليًا. كل ملف أصلي غير منقول يظهر ضمن
          missingFiles، وتبقى مطابقة المرفقات غير مكتملة.
        </InfoNotice>
        <div className="form-actions">
          <button
            className="btn btn-secondary"
            disabled={!!pending || busy}
            onClick={() => void doPreview()}
          >
            <Search size={16} />
            {pending === "preview" ? "جاري التحقق..." : "معاينة والتحقق"}
          </button>
          {preview && (
            <button
              className="btn btn-primary"
              disabled={
                !!pending ||
                busy ||
                preview.errors.length > 0 ||
                preview.validRows.length === 0
              }
              onClick={() => setConfirmImport(true)}
            >
              <Upload size={16} />
              مراجعة حفظ الدفعة
            </button>
          )}
        </div>
        {preview && (
          <>
            <div className="stats-grid">
              <Stat label="كل صفوف الملف" value={num(preview.total)} />
              <Stat
                label="صفوف صالحة جديدة"
                value={num(preview.validRows.length)}
              />
              <Stat label="مكرر سيُتجاوز" value={num(preview.duplicates)} />
              <Stat
                label="أخطاء يجب تصحيحها"
                value={num(preview.errors.length)}
                tone={preview.errors.length ? "amber" : "green"}
              />
            </div>
            {preview.errors.length > 0 && (
              <DataTable
                rows={preview.errors}
                columns={[
                  { key: "row", label: "صف المصدر" },
                  { key: "reason", label: "سبب الرفض" },
                ]}
              />
            )}
            <DataTable
              rows={preview.validRows.slice(0, 20)}
              emptyTitle="لا توجد سجلات جديدة صالحة"
              emptyDescription="قد تكون الدفعة مكررة بالكامل أو تحتاج تصحيح البيانات."
              columns={[
                {
                  key: "kind",
                  label: "النوع",
                  render: r => KIND_LABELS[r.kind as EntityKind] || r.kind,
                },
                { key: "name", label: "السجل" },
                { key: "status", label: "الحالة" },
                {
                  key: "sourceId",
                  label: "معرّف المصدر",
                  render: r => r.sourceId || r.data?.sourceId,
                },
                {
                  key: "createdAt",
                  label: "الإنشاء الأصلي",
                  render: r => formatDate(r.createdAt),
                },
              ]}
            />
            {preview.validRows.length > 20 && (
              <p className="muted">
                تُعرض أول 20 نتيجة فقط؛ الحفظ يشمل جميع الصفوف التي اجتازت
                التحقق.
              </p>
            )}
          </>
        )}
        {result && (
          <Panel title="نتيجة الدفعة المحفوظة">
            <p>
              الدفعة: <span dir="ltr">{result.batchId}</span>
            </p>
            <div className="detail-grid">
              {Object.entries(result.counts).map(([key, count]) => (
                <div key={key}>
                  <small>{KIND_LABELS[key as EntityKind] || key}</small>
                  <b>{num(count)}</b>
                </div>
              ))}
            </div>
            {result.errors.length > 0 && (
              <DataTable
                rows={result.errors.map((e: any, index) => ({
                  id: index,
                  row: e.row ?? "المطابقة",
                  reason: e.reason || e.message || JSON.stringify(e),
                }))}
                columns={[
                  { key: "row", label: "الموضع" },
                  { key: "reason", label: "الخطأ / عدم التطابق" },
                ]}
              />
            )}
          </Panel>
        )}
      </Panel>
      <Panel
        title="سجل دفعات الاستيراد"
        subtitle="يُحفظ المصدر والوقت والمنفّذ والأعداد والأخطاء، ولا يُحذف تاريخ المحاولات."
        action={
          <button
            className="btn btn-secondary"
            disabled={!!pending || busy}
            onClick={() =>
              void action("history", async () => {
                try {
                  setHistory(await api.importHistory());
                  setHistoryLoaded(true);
                  setHistoryError("");
                } catch (e: any) {
                  setHistoryError(e.message || "تعذر تحميل سجل الترحيل");
                  throw e;
                }
              })
            }
          >
            تحديث السجل
          </button>
        }
      >
        {historyError && (
          <p className="error-text" role="alert">
            {historyError}
          </p>
        )}
        <DataTable
          rows={history}
          emptyTitle={
            !historyLoaded
              ? "جاري تحميل الدفعات..."
              : historyError
                ? "سجل الدفعات غير متاح"
                : "لم تُنفذ دفعات استيراد بعد"
          }
          emptyDescription={
            historyError
              ? "تعذر التأكد من الدفعات؛ أعد تحميل سجل الترحيل."
              : "لا توجد أي سجلات ترحيل افتراضية."
          }
          columns={[
            {
              key: "source",
              label: "المصدر",
              render: b => (
                <>
                  {b.source || b.sourceName}
                  <div className="small muted">{b.id}</div>
                </>
              ),
            },
            {
              key: "createdAt",
              label: "الوقت",
              render: b => (
                <>
                  {formatDate(b.createdAt)} · {timeOf(b.createdAt)}
                </>
              ),
            },
            {
              key: "importedRecords",
              label: "سجلات فعلية",
              render: b => num(b.importedRecords),
            },
            {
              key: "status",
              label: "الحالة",
              render: b => (
                <StatusBadge status={b.status || "بانتظار المطابقة"} />
              ),
            },
            {
              key: "data",
              label: "نتائج المطابقة",
              render: b => (
                <>
                  <div>أخطاء: {num(b.data?.errors?.length || 0)}</div>
                  <div>
                    ملفات غير منقولة: {num(b.data?.missingFiles?.length || 0)}
                  </div>
                  {b.data?.countMismatches?.length > 0 && (
                    <div className="error-text">أعداد غير مطابقة</div>
                  )}
                  <details>
                    <summary>تفاصيل الدفعة</summary>
                    <RealValue value={b.data} records={[]} onOpen={() => {}} />
                  </details>
                </>
              ),
            },
          ]}
        />
      </Panel>
      <Panel
        title="النسخ الاحتياطية"
        subtitle="نسخة مشفرة تشمل السجلات وسجل التعديلات وفهرس المرفقات والملفات الأصلية المحفوظة في المنصة. روابط المصدر الخارجي غير المنقولة لا تتحول إلى ملفات ضمن النسخة."
        action={
          <button
            className="btn btn-primary"
            disabled={!!pending || busy}
            onClick={() =>
              void action("backup", async () => {
                const backup = await run(
                  () => api.backup(),
                  "تم حفظ نسخة البيانات والمرفقات الأصلية مشفرة"
                );
                setMessage(
                  `النسخة ${backup.fileName}: ${num(backup.records)} سجل و${num(backup.files)} ملف أصلي محفوظ. النسخة مشفرة في التخزين الدائم ويمكن تنزيلها من حساب المدير.`
                );
              })
            }
          >
            <Database size={16} />
            {pending === "backup" ? "جاري الحفظ..." : "أخذ نسخة الآن"}
          </button>
        }
      >
        <DataTable
          rows={snapshot?.backups || []}
          emptyTitle="لا توجد نسخ محفوظة بعد"
          emptyDescription="ستظهر النسخ الفعلية هنا بعد اكتمال الحفظ إلى التخزين الدائم."
          columns={[
            {
              key: "fileName",
              label: "النسخة",
              render: b => b.fileName || b.data?.fileName || b.id,
            },
            {
              key: "createdAt",
              label: "وقت الحفظ",
              render: b => formatDate(b.createdAt),
            },
            {
              key: "status",
              label: "الحالة",
              render: b => (
                <StatusBadge
                  status={
                    (
                      {
                        completed: "محفوظة",
                        failed: "فشل الحفظ",
                        running: "قيد الحفظ",
                        pending: "بانتظار الحفظ",
                      } as Record<string, string>
                    )[b.status] ||
                    b.status ||
                    "حالة غير محددة"
                  }
                />
              ),
            },
            {
              key: "download",
              label: "تنزيل",
              render: b => (
                <button
                  className="btn btn-secondary"
                  disabled={
                    !!pending ||
                    busy ||
                    !["completed", "محفوظة"].includes(b.status)
                  }
                  onClick={() =>
                    void action("download", async () => {
                      downloadResult(await api.downloadBackup(b.id));
                      setMessage("تم تجهيز ملف النسخة المحفوظة للتنزيل.");
                    })
                  }
                >
                  <Download size={16} />
                  تنزيل النسخة
                </button>
              ),
            },
          ]}
        />
        <h4 className="section-label">نسخ يومية مجدولة</h4>
        <InfoNotice tone="amber">
          يلزم نشر نسخة تحتوي نقاط الاستدعاء الآمنة على عنوان HTTPS ثابت أولًا،
          ثم إعداد جدولة تطبيقية دائمة والتحقق من أول تنفيذ. المعاينة ومتصفح
          المستخدم ليسا خدمة جدولة. لا تُعد الجدولة مفعلة حتى يؤكد الخادم
          إعدادها.
        </InfoNotice>
        <div className="form-grid">
          <Field
            label="عنوان النسخة المنشورة"
            hint="العنوان النهائي، وليس رابط Preview أو localhost."
          >
            <input
              dir="ltr"
              type="url"
              value={origin}
              onChange={e => setOrigin(e.target.value)}
              placeholder="https://"
            />
          </Field>
        </div>
        <div className="form-actions">
          <button
            className="btn btn-secondary"
            disabled={!!pending || busy || !origin.trim()}
            onClick={() =>
              void action("schedule", async () => {
                const url = new URL(origin);
                if (
                  url.protocol !== "https:" ||
                  url.hostname === "localhost" ||
                  url.hostname.endsWith(".manus.computer") ||
                  url.username ||
                  url.password ||
                  url.pathname !== "/" ||
                  url.search ||
                  url.hash
                )
                  throw new Error(
                    "أدخل أصل HTTPS للنسخة المنشورة الثابتة فقط، دون مسار أو بيانات دخول."
                  );
                const saved = await run(
                  () => api.scheduleBackup(url.origin),
                  "تم حفظ نتيجة طلب الجدولة"
                );
                setMessage(
                  typeof saved === "object" && saved && "message" in saved
                    ? String(saved.message)
                    : "حُفظ طلب الجدولة. راجع حالة الخادم وأول نسخة فعلية قبل اعتماد تشغيل النسخ اليومية."
                );
              })
            }
          >
            <CalendarDays size={16} />
            طلب إعداد النسخ اليومية
          </button>
        </div>
      </Panel>
      <Modal
        open={confirmImport}
        onClose={() => {
          if (!pending) setConfirmImport(false);
        }}
        title="تأكيد استيراد السجلات الفعلية"
      >
        <p>
          المصدر: <b>{sourceName}</b>
        </p>
        <p>
          سيُحفظ {num(preview?.validRows.length || 0)} سجل جديد، مع تجاوز{" "}
          {num(preview?.duplicates || 0)} صف مكرر. تُعاد جميع عمليات التحقق على
          الخادم داخل معاملة؛ لن يُعتمد ترحيل المصدر كاملًا بهذه الخطوة.
        </p>
        <InfoNotice tone="amber">
          ستُحفظ تواريخ المصدر وحالاته، ويُسجل منفّذ الاستيراد ووقته في تدقيق
          مستقل. المرفقات هنا فهرس فقط، وأي نقص في الحصر أو الملفات يبقي
          المطابقة معلقة.
        </InfoNotice>
        <div className="form-actions">
          <button
            className="btn btn-primary"
            disabled={!!pending || busy}
            onClick={() => void doCommit()}
          >
            {pending === "commit" ? "جاري حفظ الدفعة..." : "حفظ الدفعة"}
          </button>
          <button
            className="btn btn-secondary"
            disabled={!!pending}
            onClick={() => setConfirmImport(false)}
          >
            رجوع للمراجعة
          </button>
        </div>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </Modal>
    </div>
  );
}
