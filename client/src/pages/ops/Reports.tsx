import { seesAll } from "@/lib/access";
import { useMemo, useRef, useState, type FormEvent } from "react";
import {
  Plus,
  FileText,
  FolderOpen,
  CalendarRange,
  CheckCircle2,
  Download,
  Upload,
  Layers3,
  Pencil,
  Archive,
  Image,
  ShieldCheck,
  ListChecks,
  Banknote,
  X,
  Loader2,
} from "lucide-react";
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
  AttachmentBox,
  RecordHistory,
  InfoNotice,
  formatDate,
  money,
  num,
  Spinner,
} from "@/components/ops/ui";
import { InstitutionLogos, InstitutionReportPanel } from "@/components/ops/InstitutionReports";
import { REPORT_TYPES, todayRiyadh, isDone, type OpsRecord } from "@shared/ops";

type FinancialLine = { label: string; amount: string };
type Achievement = { label: string; value: string; unit: string };
type Review = {
  fileId: string;
  fileName: string;
  model: string;
  warnings: string[];
  reviewed: boolean;
  reviewedAt?: string;
};
type Draft = {
  id?: string;
  name: string;
  reportType: string;
  scope: "institution" | "all" | "university";
  institutionId: string;
  from: string;
  to: string;
  dueDate: string;
  summary: string;
  challenges: string;
  recommendations: string;
  notes: string;
  lines: FinancialLine[];
  achievements: Achievement[];
  sourceReportIds: string[];
  review?: Review;
  excelSource?: string;
};
type Suggestion = {
  name: string;
  reportType: string;
  from: string;
  to: string;
  summary: string;
  lines: FinancialLine[];
  institutionName: string;
  review: Review;
  confirmed: boolean;
};
function monthRange(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  const [y, m] = month.split("-").map(Number);
  if (m < 1 || m > 12) return null;
  return {
    from: `${month}-01`,
    to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10),
  };
}
function emptyDraft(): Draft {
  const range = monthRange(todayRiyadh().slice(0, 7))!;
  return {
    name: "",
    reportType: "شهري",
    scope: "institution",
    institutionId: "",
    from: range.from,
    to: range.to,
    dueDate: "",
    summary: "",
    challenges: "",
    recommendations: "",
    notes: "",
    lines: [],
    achievements: [],
    sourceReportIds: [],
  };
}
function toDraft(r: OpsRecord): Draft {
  return {
    id: r.id,
    name: r.name,
    reportType: r.data.reportType || "شهري",
    scope: r.data.scope || (r.institutionId ? "institution" : "all"),
    institutionId: r.institutionId || "",
    from: r.data.periodFrom || "",
    to: r.data.periodTo || "",
    dueDate: r.dueDate || "",
    summary: r.data.achievementSummary || "",
    challenges: r.data.challenges || "",
    recommendations: r.data.recommendations || "",
    notes: r.data.notes || "",
    lines: (Array.isArray(r.data.financialLines)
      ? r.data.financialLines
      : []
    ).map((l: any) => ({
      label: String(l.label || ""),
      amount: String(l.amount ?? ""),
    })),
    achievements: (Array.isArray(r.data.achievements)
      ? r.data.achievements
      : []
    ).map((a: any) => ({
      label: String(a.label || ""),
      value: String(a.value ?? ""),
      unit: String(a.unit || ""),
    })),
    sourceReportIds: Array.isArray(r.data.sourceReportIds)
      ? r.data.sourceReportIds
      : [],
    review: r.data.pdfReview,
    excelSource: r.data.excelSource,
  };
}
function scopedRecords(
  records: OpsRecord[],
  data: {
    scope: string;
    institutionId: string | null;
    from: string;
    to: string;
  }
) {
  const mosqueIds = new Set(
    records
      .filter(
        r => r.kind === "mosque" && r.institutionId === data.institutionId
      )
      .map(r => r.id)
  );
  return records.filter(
    r =>
      ["task", "visit", "maintenance", "supply"].includes(r.kind) &&
      (r.date || r.dueDate || "") >= data.from &&
      (r.date || r.dueDate || "") <= data.to &&
      !!(r.date || r.dueDate) &&
      (data.scope === "all" ||
        (data.scope === "university"
          ? r.data.scope === "university" ||
            (!!data.institutionId && r.institutionId === data.institutionId)
          : r.institutionId === data.institutionId ||
            (!!r.mosqueId && mosqueIds.has(r.mosqueId))))
  );
}
function metrics(
  records: OpsRecord[],
  data: {
    scope: string;
    institutionId: string | null;
    from: string;
    to: string;
  }
) {
  const rows = scopedRecords(records, data);
  const tasks = rows.filter(r => r.kind === "task"),
    maintenance = rows.filter(r => r.kind === "maintenance"),
    visits = rows.filter(r => r.kind === "visit");
  return {
    rows,
    tasks: tasks.length,
    tasksDone: tasks.filter(isDone).length,
    maintenance: maintenance.length,
    maintenanceDone: maintenance.filter(isDone).length,
    visits: visits.length,
    visitsDone: visits.filter(isDone).length,
    supplies: rows.filter(r => r.kind === "supply").length,
  };
}
function amountValue(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !value.trim()) return null;
  const normalized = value
    .trim()
    .replace(/[٠-٩]/g, x => String("٠١٢٣٤٥٦٧٨٩".indexOf(x)))
    .replace(/[۰-۹]/g, x => String("۰۱۲۳۴۵۶۷۸۹".indexOf(x)))
    .replace(/[,٬]/g, "")
    .replace(/٫/g, ".");
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return null;
  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : null;
}
function financialTotal(lines: any[]) {
  return lines.reduce((sum, l) => sum + (amountValue(l.amount) ?? 0), 0);
}
function reportFolder(r: OpsRecord) {
  return r.data.scope === "university"
    ? "university"
    : r.data.scope === "all"
      ? "all"
      : r.institutionId || "unassigned";
}
function scopeLabel(r: OpsRecord, records: OpsRecord[]) {
  return r.data.scope === "all"
    ? "التقارير الموحدة"
    : r.data.scope === "university"
      ? "تقارير الجامعة"
      : records.find(i => i.id === r.institutionId)?.name || "مؤسسة غير محددة";
}

export function ReportsPage() {
  const ops = useOps();
  const { records, user, loading } = ops;
  const admin = seesAll(user);
  const [search, setSearch] = useState(""),
    [folder, setFolder] = useState(""),
    [type, setType] = useState(""),
    [status, setStatus] = useState("");
  const [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const [detailId, setDetailId] = useState<string | null>(null),
    [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState(""),
    [pending, setPending] = useState(""),
    [approve, setApprove] = useState(false),
    [approvalNote, setApprovalNote] = useState("");
  const lock = useRef(false);
  const institutions = records.filter(
    r => r.kind === "institution" && !r.archivedAt
  );
  const reports = records.filter(r => r.kind === "report" && !r.archivedAt);
  const detail = records.find(r => r.id === detailId);
  const folders = [
    ...institutions.map(i => ({ id: i.id, label: i.name })),
    { id: "all", label: "التقارير الموحدة" },
    { id: "university", label: "تقارير الجامعة" },
  ];
  const filtered = useMemo(
    () =>
      reports
        .filter(
          r =>
            (!folder || reportFolder(r) === folder) &&
            (!type || r.data.reportType === type) &&
            (!status || r.status === status) &&
            (!from || (r.data.periodTo || "") >= from) &&
            (!to || (r.data.periodFrom || "") <= to) &&
            `${r.name} ${r.data.code || ""} ${scopeLabel(r, records)} ${r.data.reportType || ""}`
              .toLowerCase()
              .includes(search.toLowerCase())
        )
        .sort((a, b) =>
          String(b.data.periodFrom || b.updatedAt).localeCompare(
            String(a.data.periodFrom || a.updatedAt)
          )
        ),
    [reports, records, folder, type, status, search, from, to]
  );
  const monthlyGroups = useMemo(() => {
    const groups = new Map<string, OpsRecord[]>();
    filtered.forEach(r => {
      const key = r.data.periodFrom?.slice(0, 7) || "بدون فترة";
      groups.set(key, [...(groups.get(key) || []), r]);
    });
    return [...groups.entries()];
  }, [filtered]);
  async function action(key: string, fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setPending(key);
    setError("");
    try {
      await fn();
    } catch (e: any) {
      setError(e.message || "تعذر تنفيذ العملية.");
    } finally {
      lock.current = false;
      setPending("");
    }
  }
  async function exportOne(format: "pdf" | "pptx" | "xlsx") {
    if (!detail) return;
    await action(format, async () => {
      await ops.run(
        async () =>
          downloadResult(await api.export({ format, reportId: detail.id })),
        "تم تجهيز النسخة وحفظها مع التقرير"
      );
    });
  }
  async function approveReport(e: FormEvent) {
    e.preventDefault();
    if (!detail || !approvalNote.trim()) return;
    if (
      !detail.data.periodFrom ||
      !detail.data.periodTo ||
      detail.data.periodFrom > detail.data.periodTo ||
      !REPORT_TYPES.includes(detail.data.reportType)
    ) {
      setError("أكمل فترة التقرير ونوعه قبل الاعتماد.");
      return;
    }
    if (detail.data.pdfReview && !detail.data.pdfReview.reviewed) {
      setError("مراجعة مقترحات PDF مطلوبة قبل الاعتماد.");
      return;
    }
    await action("approve", async () => {
      await ops.transition({
        id: detail.id,
        status: "معتمد",
        note: approvalNote.trim(),
      });
      // Each final export persists its own immutable encrypted original and version metadata.
      await ops.run(async () => {
        await api.export({ format: "pdf", reportId: detail.id });
        await api.export({ format: "pptx", reportId: detail.id });
      }, "تم اعتماد التقرير وحفظ النسختين النهائيتين PDF وPowerPoint");
      setApprove(false);
      setApprovalNote("");
    });
  }
  if (loading) return <Spinner label="جاري تحميل التقارير..." />;
  if (!admin)
    return (
      <div className="page-grid">
        <PageHead
          title="التقارير الدورية"
          subtitle="البيانات المالية واعتماد التقارير متاحة لمسؤول التشغيل."
        />
        <InfoNotice>
          لا تملك صلاحية إدارة التقارير. يمكنك الوصول إلى سجلاتك التشغيلية
          وتصدير البيانات المسموح بها من الأرشيف.
        </InfoNotice>
      </div>
    );
  return (
    <div className="page-grid">
      <PageHead
        eyebrow="المعرفة والأثر"
        title="التقارير"
        subtitle="من أعمال الفترة إلى تقرير موثّق؛ راجع البيانات ثم احفظ النسخة المعتمدة مع أصولها."
        action={
          <button
            className="btn btn-primary"
            onClick={() => {
              setError("");
              setDraft(emptyDraft());
            }}
          >
            <Plus size={18} />
            تقرير جديد
          </button>
        }
      />
      <InstitutionReportPanel institutions={institutions} />
      <InstitutionLogos institutions={institutions} />
      <h2 className="section-heading">التقارير المحررة يدويًا</h2>
      <div className="stats-grid">
        <Stat
          label="التقارير النشطة"
          value={num(reports.length)}
          icon={<FileText size={21} />}
          note="الأصول المؤرشفة متاحة في الأرشيف"
        />
        <Stat
          label="تقارير معتمدة"
          value={num(reports.filter(r => r.status === "معتمد").length)}
          icon={<ShieldCheck size={21} />}
        />
        <Stat
          label="بانتظار الإكمال"
          value={num(reports.filter(r => r.status !== "معتمد").length)}
          icon={<Pencil size={21} />}
          tone="amber"
          note="مسودات قابلة للتحرير والمراجعة"
        />
        <Stat
          label="نسخ نهائية محفوظة"
          value={num(
            reports.reduce(
              (s, r) =>
                s +
                (Array.isArray(r.data.versions)
                  ? r.data.versions.filter((v: any) => v.final).length
                  : 0),
              0
            )
          )}
          icon={<Layers3 size={21} />}
          note="ملفات فعلية مرتبطة بالتقارير"
        />
      </div>
      <InfoNotice>
        مصدر «أجر» غير مرتبط آليًا. يمكن إدخال بياناته من ملفات التصدير أو
        Excel؛ الربط المباشر يحتاج واجهة وصول وصلاحيات فعلية. لا توجد بيانات
        تاريخية مفترضة.
      </InfoNotice>
      <Panel
        title="مكتبة التقارير"
        subtitle="ملفات المؤسسة، التقارير الموحدة وتقارير الجامعة، مع تصنيف الفترة والنوع."
        action={
          <button
            className="btn btn-secondary"
            disabled={!!pending || !filtered.length}
            onClick={() =>
              void action("list-export", async () => {
                await ops.run(
                  async () =>
                    downloadResult(
                      await api.export({
                        format: "xlsx",
                        kind: "report",
                        ids: filtered.map(r => r.id),
                      })
                    ),
                  "تم تصدير قائمة التقارير المصفاة"
                );
              })
            }
          >
            <Download size={16} />
            تصدير القائمة
          </button>
        }
      >
        <div className="tabs" role="tablist" aria-label="مجلدات التقارير">
          <button
            role="tab"
            aria-selected={!folder}
            className={!folder ? "active" : ""}
            onClick={() => setFolder("")}
          >
            <FolderOpen size={16} />
            جميع المجلدات <span className="small">{num(reports.length)}</span>
          </button>
          {folders.map(f => (
            <button
              key={f.id}
              role="tab"
              aria-selected={folder === f.id}
              className={folder === f.id ? "active" : ""}
              onClick={() => setFolder(f.id)}
            >
              {f.label}{" "}
              <span className="small">
                {num(reports.filter(r => reportFolder(r) === f.id).length)}
              </span>
            </button>
          ))}
        </div>
        <div className="filter-bar">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="اسم التقرير أو المؤسسة أو الرقم"
          />
          <select
            aria-label="نوع التقرير"
            value={type}
            onChange={e => setType(e.target.value)}
          >
            <option value="">جميع الأنواع</option>
            {REPORT_TYPES.map(t => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <select
            aria-label="حالة التقرير"
            value={status}
            onChange={e => setStatus(e.target.value)}
          >
            <option value="">جميع الحالات</option>
            <option value="مسودة">مسودة</option>
            <option value="قيد المراجعة">قيد المراجعة</option>
            <option value="معتمد">معتمد</option>
          </select>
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
              min={from || undefined}
              value={to}
              onChange={e => setTo(e.target.value)}
            />
          </Field>
        </div>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        {!filtered.length ? (
          <EmptyState
            icon={<FolderOpen size={28} />}
            title={
              reports.length
                ? "لا توجد تقارير مطابقة"
                : "أول تقرير يبدأ من أعمالكم الفعلية"
            }
            description={
              reports.length
                ? "غيّر المؤسسة أو الفترة أو نوع التقرير لإظهار النتائج."
                : "أضف تقريرًا للفترة، حرر الإنجازات والبنود المالية، ثم أرفق مصادر البيانات وصور الإنجاز."
            }
            action={
              !reports.length ? (
                <button
                  className="btn btn-primary"
                  onClick={() => setDraft(emptyDraft())}
                >
                  <Plus size={16} />
                  إنشاء تقرير
                </button>
              ) : undefined
            }
          />
        ) : (
          monthlyGroups.map(([month, rows]) => (
            <div key={month}>
              <h4 className="section-label">
                <CalendarRange size={16} />
                {month === "بدون فترة" ? month : formatDate(`${month}-01`)}{" "}
                <span className="muted small">· {num(rows.length)} تقرير</span>
              </h4>
              <DataTable
                rows={rows}
                onRow={r => {
                  setDetailId(r.id);
                  setError("");
                  setApprove(false);
                }}
                columns={[
                  {
                    key: "name",
                    label: "التقرير",
                    render: r => (
                      <div>
                        <b>{r.name}</b>
                        <div className="muted small">
                          {scopeLabel(r, records)}
                        </div>
                      </div>
                    ),
                  },
                  {
                    key: "type",
                    label: "التصنيف",
                    render: r => r.data.reportType || "غير محدد",
                  },
                  {
                    key: "period",
                    label: "الفترة",
                    render: r => (
                      <span>
                        {formatDate(r.data.periodFrom)} —{" "}
                        {formatDate(r.data.periodTo)}
                      </span>
                    ),
                  },
                  {
                    key: "status",
                    label: "الحالة",
                    render: r => <StatusBadge status={r.status} />,
                  },
                  {
                    key: "financial",
                    label: "المالي المحرر",
                    render: r =>
                      Array.isArray(r.data.financialLines) &&
                      r.data.financialLines.length ? (
                        money(financialTotal(r.data.financialLines))
                      ) : (
                        <span className="muted">لم يُدخل</span>
                      ),
                  },
                  {
                    key: "versions",
                    label: "النسخ المحفوظة",
                    render: r => (
                      <span>
                        {num(
                          Array.isArray(r.data.versions)
                            ? r.data.versions.length
                            : 0
                        )}
                      </span>
                    ),
                  },
                  {
                    key: "open",
                    label: "",
                    render: () => (
                      <span className="text-green small">عرض ومراجعة</span>
                    ),
                  },
                ]}
              />
            </div>
          ))
        )}
      </Panel>
      <Modal
        open={!!detail && !draft}
        onClose={() => {
          if (!pending) {
            setDetailId(null);
            setApprove(false);
          }
        }}
        title={detail?.name || "تفاصيل التقرير"}
        wide
      >
        {detail && (
          <div className="page-grid">
            <div className="row-actions">
              <StatusBadge status={detail.status} />
              <span className="muted">
                {scopeLabel(detail, records)} · {detail.data.reportType}
              </span>
            </div>
            <div className="detail-grid">
              <div>
                <small>بداية الفترة</small>
                <b>{formatDate(detail.data.periodFrom)}</b>
              </div>
              <div>
                <small>نهاية الفترة</small>
                <b>{formatDate(detail.data.periodTo)}</b>
              </div>
              <div>
                <small>موعد التسليم</small>
                <b>{formatDate(detail.dueDate)}</b>
              </div>
              <div>
                <small>آخر تحديث</small>
                <b>{formatDate(detail.updatedAt)}</b>
              </div>
            </div>
            <ReportIndicators
              records={records}
              scope={detail.data.scope || "institution"}
              institutionId={detail.institutionId}
              from={detail.data.periodFrom || ""}
              to={detail.data.periodTo || ""}
            />
            <Panel title="الإنجاز والأثر">
              <p>
                {detail.data.achievementSummary || "لم يُدخل ملخص الإنجاز بعد."}
              </p>
              {Array.isArray(detail.data.achievements) &&
                detail.data.achievements.length > 0 && (
                  <DataTable
                    rows={detail.data.achievements}
                    columns={[
                      { key: "label", label: "الإنجاز" },
                      { key: "value", label: "القيمة" },
                      { key: "unit", label: "الوحدة" },
                    ]}
                  />
                )}
            </Panel>
            <Panel
              title="الجدول المالي"
              subtitle="بنود محررة من مصادر معلومة، وليست أرقامًا مقدرة."
            >
              <DataTable
                rows={detail.data.financialLines || []}
                emptyTitle="لم تُدخل بيانات مالية"
                emptyDescription="يمكن إضافة البنود يدويًا أو استيرادها من Excel بعد مطابقة الأعمدة."
                columns={[
                  { key: "label", label: "البند" },
                  {
                    key: "amount",
                    label: "المبلغ (ر.س)",
                    render: (r: any) => money(r.amount),
                  },
                ]}
              />
              {detail.data.financialLines?.length > 0 && (
                <p className="text-green">
                  <b>
                    الإجمالي:{" "}
                    {money(financialTotal(detail.data.financialLines))}
                  </b>
                </p>
              )}
            </Panel>
            {(detail.data.challenges ||
              detail.data.recommendations ||
              detail.data.notes) && (
              <div className="detail-grid">
                {[
                  ["التحديات", detail.data.challenges],
                  ["التوصيات", detail.data.recommendations],
                  ["الملاحظات", detail.data.notes],
                ]
                  .filter(([, v]) => v)
                  .map(([label, value]) => (
                    <div key={label}>
                      <small>{label}</small>
                      <p style={{ whiteSpace: "pre-wrap" }}>{value}</p>
                    </div>
                  ))}
              </div>
            )}
            {detail.data.pdfReview && (
              <InfoNotice
                tone={detail.data.pdfReview.reviewed ? "green" : "amber"}
              >
                مصدر PDF: {detail.data.pdfReview.fileName} ·{" "}
                {detail.data.pdfReview.reviewed
                  ? "تمت مراجعة المقترحات يدويًا قبل الحفظ"
                  : "لم تُراجع المقترحات بعد"}{" "}
                · النموذج {detail.data.pdfReview.model}
              </InfoNotice>
            )}
            {detail.status === "معتمد" &&
              !(detail.data.versions || []).some(
                (v: any) => v.final && v.format === "pdf"
              ) && (
                <InfoNotice tone="amber">
                  التقرير معتمد، لكن لا توجد نسخة PDF نهائية محفوظة بعد. استخدم
                  التصدير لحفظ النسخة. إن فشلت إحدى الصادرات، يبقى الاعتماد
                  والنسخ الناجحة محفوظة دون إخفاء الخطأ.
                </InfoNotice>
              )}
            <div className="row-actions">
              <button
                className="btn btn-primary"
                disabled={!!pending}
                onClick={() => setDraft(toDraft(detail))}
              >
                <Pencil size={16} />
                تحرير البيانات
              </button>
              <button
                className="btn btn-secondary"
                disabled={!!pending}
                onClick={() => void exportOne("pdf")}
              >
                <Download size={16} />
                {pending === "pdf" ? "جاري التصدير..." : "PDF"}
              </button>
              <button
                className="btn btn-secondary"
                disabled={!!pending}
                onClick={() => void exportOne("pptx")}
              >
                <Download size={16} />
                PowerPoint قابل للتحرير
              </button>
              <button
                className="btn btn-secondary"
                disabled={!!pending}
                onClick={() => void exportOne("xlsx")}
              >
                <Download size={16} />
                Excel
              </button>
              {detail.status !== "معتمد" && (
                <button
                  className="btn btn-primary"
                  disabled={!!pending}
                  onClick={() => setApprove(true)}
                >
                  <CheckCircle2 size={16} />
                  اعتماد النسخة النهائية
                </button>
              )}
              <button
                className="btn btn-ghost"
                disabled={!!pending}
                onClick={() =>
                  void action("archive", async () => {
                    if (
                      !window.confirm(
                        "أرشفة التقرير مع حفظ جميع نسخه ومرفقاته الأصلية؟"
                      )
                    )
                      return;
                    await ops.remove(detail.id);
                    setDetailId(null);
                  })
                }
              >
                <Archive size={16} />
                أرشفة
              </button>
            </div>
            {error && (
              <p role="alert" className="error-text">
                {error}
              </p>
            )}
            {approve && (
              <form className="panel" onSubmit={e => void approveReport(e)}>
                <InfoNotice tone="amber">
                  سيتم اعتماد البيانات الحالية وحفظ PDF وPowerPoint كنسختين
                  نهائيتين مشفرتين. تأكد من الفترة والمبالغ ومراجعة مصادرها قبل
                  المتابعة.
                </InfoNotice>
                <Field label="ملاحظة الاعتماد" required>
                  <textarea
                    required
                    value={approvalNote}
                    onChange={e => setApprovalNote(e.target.value)}
                    rows={3}
                    placeholder="ماذا تمت مراجعته؟"
                  />
                </Field>
                <div className="form-actions">
                  <button
                    className="btn btn-primary"
                    disabled={!!pending || !approvalNote.trim()}
                  >
                    {pending === "approve"
                      ? "جاري حفظ النسخ النهائية..."
                      : "تأكيد الاعتماد وحفظ النسخ"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={!!pending}
                    onClick={() => setApprove(false)}
                  >
                    إلغاء
                  </button>
                </div>
              </form>
            )}
            <Panel
              title="المصادر وصور الإنجاز"
              subtitle="المرفقات الأصلية والنسخ المصدّرة محفوظة مع التقرير. صور JPG وPNG تدخل صادرات التقرير."
            >
              <AttachmentBox key={detail.updatedAt} recordId={detail.id} />
            </Panel>
            {Array.isArray(detail.data.versions) &&
              detail.data.versions.length > 0 && (
                <Panel title="النسخ المحفوظة">
                  <DataTable
                    rows={[...detail.data.versions].reverse()}
                    columns={[
                      { key: "number", label: "النسخة" },
                      {
                        key: "format",
                        label: "الصيغة",
                        render: (v: any) => String(v.format).toUpperCase(),
                      },
                      {
                        key: "final",
                        label: "التصنيف",
                        render: (v: any) => (v.final ? "نهائية" : "مسودة"),
                      },
                      {
                        key: "createdAt",
                        label: "وقت الحفظ",
                        render: (v: any) => formatDate(v.createdAt),
                      },
                      { key: "fileName", label: "الملف الأصلي" },
                    ]}
                  />
                </Panel>
              )}
            <RecordHistory record={detail} />
          </div>
        )}
      </Modal>
      {draft && (
        <ReportEditor
          draft={draft}
          setDraft={setDraft}
          onClose={() => setDraft(null)}
          onSaved={id => {
            setDraft(null);
            setDetailId(id);
          }}
        />
      )}
    </div>
  );
}
function ReportIndicators({
  records,
  scope,
  institutionId,
  from,
  to,
}: {
  records: OpsRecord[];
  scope: string;
  institutionId: string | null;
  from: string;
  to: string;
}) {
  const m = metrics(records, { scope, institutionId, from, to });
  return (
    <Panel
      title="مؤشرات الفترة"
      subtitle="مشتقة من السجلات الفعلية بتاريخ التشغيل أو التنفيذ المطلوب. لا تتغير النصوص والبنود التي حررتها."
    >
      <div className="stats-grid">
        <Stat
          label="المهام المكتملة"
          value={`${num(m.tasksDone)} / ${num(m.tasks)}`}
          icon={<ListChecks size={19} />}
        />
        <Stat
          label="الصيانة المكتملة"
          value={`${num(m.maintenanceDone)} / ${num(m.maintenance)}`}
          icon={<CheckCircle2 size={19} />}
        />
        <Stat
          label="الزيارات المنفذة"
          value={`${num(m.visitsDone)} / ${num(m.visits)}`}
          icon={<CalendarRange size={19} />}
        />
        <Stat
          label="التوريدات"
          value={num(m.supplies)}
          icon={<Banknote size={19} />}
        />
      </div>
      {!m.rows.length && (
        <p className="muted small">
          لا توجد أعمال تشغيلية مؤرخة في هذه الفترة والنطاق. يمكنك إعداد التقرير
          من مصادر خارجية موثّقة دون اختلاق سجلات.
        </p>
      )}
      {scope === "university" && !institutionId && (
        <p className="muted small">
          نطاق الجامعة يشمل السجلات الموسومة صراحة scope: university فقط؛ لا
          تُنسب إليها أعمال المؤسسات تلقائيًا.
        </p>
      )}
    </Panel>
  );
}
function ReportEditor({
  draft,
  setDraft,
  onClose,
  onSaved,
}: {
  draft: Draft;
  setDraft: (draft: Draft | null) => void;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const ops = useOps();
  const lock = useRef(false);
  const [pending, setPending] = useState(""),
    [error, setError] = useState("");
  const [excel, setExcel] = useState<{
    rows: Record<string, any>[];
    columns: string[];
    fileName: string;
  } | null>(null);
  const [labelCol, setLabelCol] = useState(""),
    [amountCol, setAmountCol] = useState("");
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [month, setMonth] = useState(
    draft.from.slice(0, 7) || todayRiyadh().slice(0, 7)
  );
  const [year, setYear] = useState(
    draft.from.slice(0, 4) || todayRiyadh().slice(0, 4)
  );
  const [segment, setSegment] = useState("1");
  const original = ops.records.find(r => r.id === draft.id);
  const institutions = ops.records.filter(
    r => r.kind === "institution" && !r.archivedAt
  );
  const patch = (values: Partial<Draft>) => setDraft({ ...draft, ...values });
  async function operation(key: string, fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setPending(key);
    setError("");
    try {
      await fn();
    } catch (e: any) {
      setError(e.message || "تعذر تنفيذ العملية.");
    } finally {
      lock.current = false;
      setPending("");
    }
  }
  const monthlySources = ops.records.filter(
    r =>
      r.kind === "report" &&
      !r.archivedAt &&
      r.id !== draft.id &&
      r.data.reportType === "شهري" &&
      r.status === "معتمد" &&
      r.data.periodFrom >= draft.from &&
      r.data.periodTo <= draft.to &&
      (r.data.scope || "institution") === draft.scope &&
      (draft.scope === "all" || (r.institutionId || "") === draft.institutionId)
  );
  function applyPeriod() {
    if (draft.reportType === "شهري") {
      const range = monthRange(month);
      if (range) patch(range);
    } else {
      const y = Number(year),
        count = draft.reportType === "ربع سنوي" ? 3 : 6,
        startMonth = (Number(segment) - 1) * count;
      if (!Number.isInteger(y) || y < 1900 || y > 2200) {
        setError("أدخل سنة صحيحة.");
        return;
      }
      patch({
        from: new Date(Date.UTC(y, startMonth, 1)).toISOString().slice(0, 10),
        to: new Date(Date.UTC(y, startMonth + count, 0))
          .toISOString()
          .slice(0, 10),
      });
    }
  }
  function aggregateMonthly() {
    const fresh = monthlySources.filter(
      r => !draft.sourceReportIds.includes(r.id)
    );
    if (!fresh.length) {
      setError(
        "لا توجد تقارير شهرية معتمدة جديدة في الفترة والنطاق؛ لن تُنشأ بيانات بديلة."
      );
      return;
    }
    const lines: FinancialLine[] = [],
      achievements: Achievement[] = [],
      summaries: string[] = [];
    for (const r of fresh) {
      const label = `${r.data.periodFrom?.slice(0, 7)} · ${r.name}`;
      for (const l of r.data.financialLines || [])
        if (
          typeof l.amount === "number" &&
          Number.isFinite(l.amount) &&
          l.label
        )
          lines.push({
            label: `${label} — ${l.label}`,
            amount: String(l.amount),
          });
      for (const a of r.data.achievements || [])
        achievements.push({
          label: `${label} — ${a.label}`,
          value: String(a.value ?? ""),
          unit: String(a.unit || ""),
        });
      if (r.data.achievementSummary)
        summaries.push(`${label}\n${r.data.achievementSummary}`);
    }
    patch({
      lines: [...draft.lines, ...lines],
      achievements: [...draft.achievements, ...achievements],
      summary: [draft.summary, ...summaries].filter(Boolean).join("\n\n"),
      sourceReportIds: [...draft.sourceReportIds, ...fresh.map(r => r.id)],
    });
    setError("");
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft.name.trim()) {
      setError("اسم التقرير مطلوب.");
      return;
    }
    if (!draft.from || !draft.to || draft.from > draft.to) {
      setError("حدد فترة صحيحة من تاريخ إلى تاريخ.");
      return;
    }
    if (draft.scope === "institution" && !draft.institutionId) {
      setError("اختر المؤسسة المرتبطة بالتقرير.");
      return;
    }
    if (draft.lines.length > 200) {
      setError("حد الجدول المالي 200 بند في التقرير.");
      return;
    }
    const lines = draft.lines.map(l => ({
      label: l.label.trim(),
      amount: amountValue(l.amount),
    }));
    if (lines.some(l => !l.label || l.amount === null)) {
      setError(
        "كل بند مالي يحتاج اسمًا ومبلغًا رقميًا صحيحًا؛ لا يُستبدل المبلغ الناقص بصفر."
      );
      return;
    }
    if (draft.achievements.some(a => !a.label.trim() || !a.value.trim())) {
      setError("أكمل وصف كل إنجاز وقيمته، أو احذف الصف الفارغ.");
      return;
    }
    if (suggestion || (draft.review && !draft.review.reviewed)) {
      setError("راجع مقترحات PDF وأكدها أو أغلق المراجعة دون تطبيق قبل الحفظ.");
      return;
    }
    await operation("save", async () => {
      const record = await ops.save({
        id: draft.id,
        kind: "report",
        name: draft.name.trim(),
        status:
          original?.status === "معتمد" ? "مسودة" : original?.status || "مسودة",
        institutionId:
          draft.scope === "all" ? null : draft.institutionId || null,
        date: draft.from,
        dueDate: draft.dueDate || null,
        data: {
          reportType: draft.reportType,
          scope: draft.scope,
          periodFrom: draft.from,
          periodTo: draft.to,
          achievementSummary: draft.summary,
          financialLines: lines,
          achievements: draft.achievements.map(a => ({
            label: a.label.trim(),
            value: a.value.trim(),
            unit: a.unit.trim(),
          })),
          challenges: draft.challenges,
          recommendations: draft.recommendations,
          notes: draft.notes,
          sourceReportIds: draft.sourceReportIds,
          ...(draft.review ? { pdfReview: draft.review } : {}),
          ...(draft.excelSource ? { excelSource: draft.excelSource } : {}),
        },
      });
      onSaved(record.id);
    });
  }
  async function importExcel(file: File | undefined) {
    if (!file) return;
    await operation("excel", async () => {
      if (file.size > 15 * 1024 * 1024)
        throw new Error("الحد الأعلى للملف 15 ميجابايت.");
      const parsed = await api.parseExcel({
        base64: await fileBase64(file),
        fileName: file.name,
      });
      setExcel({ ...parsed, fileName: file.name });
      setLabelCol("");
      setAmountCol("");
    });
  }
  function applyExcel() {
    if (!excel || !labelCol || !amountCol || labelCol === amountCol) {
      setError("اختر عمود اسم البند وعمود المبلغ؛ يجب أن يكونا مختلفين.");
      return;
    }
    const lines: FinancialLine[] = [];
    for (let i = 0; i < excel.rows.length; i++) {
      const row = excel.rows[i],
        label = String(row[labelCol] ?? "").trim(),
        amount = amountValue(row[amountCol]);
      if (!label && (row[amountCol] === null || row[amountCol] === ""))
        continue;
      if (!label || amount === null) {
        setError(
          `صف البيانات ${i + 1}: اسم بند أو مبلغ غير صالح. أصلح ملف المصدر؛ لم يُستورد أي صف.`
        );
        return;
      }
      lines.push({ label, amount: String(amount) });
    }
    if (!lines.length) {
      setError("لا توجد بنود قابلة للاستيراد في الأعمدة المختارة.");
      return;
    }
    if (draft.lines.length + lines.length > 200) {
      setError("حد الجدول المالي 200 بند. قلّل نطاق الاستيراد.");
      return;
    }
    patch({ lines: [...draft.lines, ...lines], excelSource: excel.fileName });
    setExcel(null);
    setError("");
  }
  async function importPdf(file: File | undefined) {
    if (!file) return;
    if (!draft.id) {
      setError(
        "احفظ مسودة التقرير أولًا حتى يُحفظ PDF الأصلي ويرتبط بها، ثم افتح التحرير للتحليل."
      );
      return;
    }
    await operation("pdf", async () => {
      if (file.size > 15 * 1024 * 1024)
        throw new Error("الحد الأعلى للملف 15 ميجابايت.");
      const uploaded = await api.upload({
        recordId: draft.id!,
        fileName: file.name,
        mimeType: file.type || "application/pdf",
        base64: await fileBase64(file),
      });
      const result = await api.analyzePdf(uploaded.id);
      setSuggestion({
        name: result.data.title || "",
        reportType: REPORT_TYPES.includes(result.data.reportType)
          ? result.data.reportType
          : "",
        from: result.data.periodFrom || "",
        to: result.data.periodTo || "",
        summary: result.data.achievementSummary || "",
        institutionName: result.data.institutionName || "",
        lines: (result.data.financialLines || []).map((l: any) => ({
          label: l.label,
          amount: String(l.amount),
        })),
        review: {
          fileId: uploaded.id,
          fileName: uploaded.fileName,
          model: result.model,
          warnings: result.warnings,
          reviewed: false,
        },
        confirmed: false,
      });
    });
  }
  function applySuggestion() {
    if (!suggestion?.confirmed) {
      setError("تأكيد المراجعة اليدوية مطلوب.");
      return;
    }
    if (
      suggestion.lines.some(
        l => !l.label.trim() || amountValue(l.amount) === null
      )
    ) {
      setError("راجع أسماء ومبالغ البنود المستخرجة.");
      return;
    }
    if (draft.lines.length + suggestion.lines.length > 200) {
      setError("حد الجدول المالي 200 بند.");
      return;
    }
    patch({
      name: suggestion.name || draft.name,
      reportType: suggestion.reportType || draft.reportType,
      from: suggestion.from || draft.from,
      to: suggestion.to || draft.to,
      summary: suggestion.summary
        ? [draft.summary, suggestion.summary].filter(Boolean).join("\n\n")
        : draft.summary,
      lines: [...draft.lines, ...suggestion.lines],
      review: {
        ...suggestion.review,
        reviewed: true,
        reviewedAt: new Date().toISOString(),
      },
    });
    setSuggestion(null);
    setError("");
  }
  return (
    <Modal
      open
      onClose={() => {
        if (!pending) onClose();
      }}
      title={draft.id ? "تحرير التقرير" : "تقرير جديد"}
      wide
    >
      <form
        className="page-grid"
        aria-busy={!!pending}
        onSubmit={e => void save(e)}
      >
        <fieldset
          className="page-grid"
          disabled={!!pending}
          style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
        >
          {original?.status === "معتمد" && (
            <InfoNotice tone="amber">
              حفظ أي تحرير يعيد التقرير إلى مسودة. النسخ النهائية السابقة لا
              تُستبدل ولا تُحذف؛ اعتمد البيانات الجديدة لإصدار نسخة جديدة.
            </InfoNotice>
          )}
          <div className="form-grid">
            <Field label="اسم التقرير" required>
              <input
                required
                maxLength={500}
                value={draft.name}
                onChange={e => patch({ name: e.target.value })}
                placeholder="عنوان يوضح الفترة والمؤسسة"
              />
            </Field>
            <Field label="نوع التقرير" required>
              <select
                value={draft.reportType}
                onChange={e => {
                  patch({ reportType: e.target.value });
                  setSegment("1");
                }}
              >
                {REPORT_TYPES.map(t => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </Field>
            <Field label="نطاق التقرير" required>
              <select
                value={draft.scope}
                onChange={e =>
                  patch({
                    scope: e.target.value as Draft["scope"],
                    institutionId:
                      e.target.value === "all" ? "" : draft.institutionId,
                  })
                }
              >
                <option value="institution">مؤسسة محددة</option>
                <option value="all">موحد لجميع المؤسسات</option>
                <option value="university">تقارير الجامعة</option>
              </select>
            </Field>
            {draft.scope !== "all" && (
              <Field
                label={
                  draft.scope === "university"
                    ? "المؤسسة المرتبطة بالجامعة (اختياري)"
                    : "المؤسسة"
                }
                required={draft.scope === "institution"}
              >
                <select
                  required={draft.scope === "institution"}
                  value={draft.institutionId}
                  onChange={e => patch({ institutionId: e.target.value })}
                >
                  <option value="">
                    {draft.scope === "university"
                      ? "السجلات الموسومة للجامعة فقط"
                      : "اختر المؤسسة"}
                  </option>
                  {institutions.map(i => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="من تاريخ" required>
              <input
                type="date"
                required
                value={draft.from}
                onChange={e => patch({ from: e.target.value })}
              />
            </Field>
            <Field label="إلى تاريخ" required>
              <input
                type="date"
                required
                min={draft.from || undefined}
                value={draft.to}
                onChange={e => patch({ to: e.target.value })}
              />
            </Field>
            <Field label="موعد التسليم">
              <input
                type="date"
                value={draft.dueDate}
                onChange={e => patch({ dueDate: e.target.value })}
              />
            </Field>
          </div>
          {["شهري", "ربع سنوي", "نصف سنوي"].includes(draft.reportType) && (
            <div className="filter-bar">
              {draft.reportType === "شهري" ? (
                <Field label="اختيار الشهر">
                  <input
                    type="month"
                    value={month}
                    onChange={e => setMonth(e.target.value)}
                  />
                </Field>
              ) : (
                <>
                  <Field label="السنة">
                    <input
                      type="number"
                      min={1900}
                      max={2200}
                      value={year}
                      onChange={e => setYear(e.target.value)}
                    />
                  </Field>
                  <Field
                    label={draft.reportType === "ربع سنوي" ? "الربع" : "النصف"}
                  >
                    <select
                      value={segment}
                      onChange={e => setSegment(e.target.value)}
                    >
                      {Array.from(
                        { length: draft.reportType === "ربع سنوي" ? 4 : 2 },
                        (_, i) => (
                          <option key={i} value={i + 1}>
                            {i + 1}
                          </option>
                        )
                      )}
                    </select>
                  </Field>
                </>
              )}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={applyPeriod}
              >
                <CalendarRange size={16} />
                تطبيق الفترة
              </button>
            </div>
          )}
          <ReportIndicators
            records={ops.records}
            scope={draft.scope}
            institutionId={draft.institutionId || null}
            from={draft.from}
            to={draft.to}
          />
          {["ربع سنوي", "نصف سنوي"].includes(draft.reportType) && (
            <Panel
              title="تجميع التقارير الشهرية"
              subtitle="إضافة بنود وملخصات التقارير الشهرية المعتمدة في الفترة نفسها، دون مسح ما حررته."
              action={
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={
                    !!pending ||
                    !monthlySources.some(
                      r => !draft.sourceReportIds.includes(r.id)
                    )
                  }
                  onClick={aggregateMonthly}
                >
                  <Layers3 size={16} />
                  إضافة الأشهر المعتمدة
                </button>
              }
            >
              {monthlySources.length ? (
                monthlySources.map(r => (
                  <p key={r.id}>
                    <CheckCircle2 size={14} /> {r.name} ·{" "}
                    {formatDate(r.data.periodFrom)}{" "}
                    <span className="muted small">
                      {draft.sourceReportIds.includes(r.id)
                        ? "مضاف سابقًا؛ لن يتكرر"
                        : "متاح للتجميع"}
                    </span>
                  </p>
                ))
              ) : (
                <p className="muted">
                  لا توجد تقارير شهرية معتمدة داخل الفترة والنطاق المحددين. يمكن
                  الإدخال اليدوي أو تحليل مصادر PDF الخارجية.
                </p>
              )}
            </Panel>
          )}
          <Panel
            title="الإنجاز والأثر"
            action={
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() =>
                  patch({
                    achievements: [
                      ...draft.achievements,
                      { label: "", value: "", unit: "" },
                    ],
                  })
                }
              >
                <Plus size={16} />
                مؤشر محرر
              </button>
            }
          >
            <Field label="ملخص الإنجاز">
              <textarea
                rows={5}
                value={draft.summary}
                onChange={e => patch({ summary: e.target.value })}
                placeholder="وصف الأعمال المنجزة وأثرها من مصادر الفترة"
              />
            </Field>
            {draft.achievements.map((a, i) => (
              <div className="form-grid" key={i}>
                <Field label="الإنجاز">
                  <input
                    value={a.label}
                    onChange={e =>
                      patch({
                        achievements: draft.achievements.map((item, j) =>
                          j === i ? { ...item, label: e.target.value } : item
                        ),
                      })
                    }
                  />
                </Field>
                <Field label="القيمة">
                  <input
                    value={a.value}
                    onChange={e =>
                      patch({
                        achievements: draft.achievements.map((item, j) =>
                          j === i ? { ...item, value: e.target.value } : item
                        ),
                      })
                    }
                  />
                </Field>
                <Field label="الوحدة">
                  <input
                    value={a.unit}
                    onChange={e =>
                      patch({
                        achievements: draft.achievements.map((item, j) =>
                          j === i ? { ...item, unit: e.target.value } : item
                        ),
                      })
                    }
                  />
                </Field>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="حذف المؤشر المحرر"
                  onClick={() =>
                    patch({
                      achievements: draft.achievements.filter(
                        (_, j) => j !== i
                      ),
                    })
                  }
                >
                  <X size={16} />
                </button>
              </div>
            ))}
          </Panel>
          <Panel
            title="البنود المالية"
            subtitle="الأرقام الناقصة تبقى ناقصة؛ لا تتحول تلقائيًا إلى صفر."
            action={
              <button
                type="button"
                className="btn btn-secondary"
                disabled={draft.lines.length >= 200}
                onClick={() =>
                  patch({ lines: [...draft.lines, { label: "", amount: "" }] })
                }
              >
                <Plus size={16} />
                إضافة بند
              </button>
            }
          >
            {!draft.lines.length && (
              <p className="muted">
                لم تُدخل بنود مالية. أضفها يدويًا أو طابق أعمدة Excel أدناه.
              </p>
            )}
            {draft.lines.map((line, index) => (
              <div className="form-grid" key={index}>
                <Field label={`البند ${index + 1}`} required>
                  <input
                    required
                    value={line.label}
                    onChange={e =>
                      patch({
                        lines: draft.lines.map((l, i) =>
                          i === index ? { ...l, label: e.target.value } : l
                        ),
                      })
                    }
                  />
                </Field>
                <Field label="المبلغ (ر.س)" required>
                  <input
                    required
                    inputMode="decimal"
                    dir="ltr"
                    value={line.amount}
                    onChange={e =>
                      patch({
                        lines: draft.lines.map((l, i) =>
                          i === index ? { ...l, amount: e.target.value } : l
                        ),
                      })
                    }
                  />
                </Field>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`حذف البند ${index + 1}`}
                  onClick={() =>
                    patch({ lines: draft.lines.filter((_, i) => i !== index) })
                  }
                >
                  <X size={16} />
                </button>
              </div>
            ))}
            {!!draft.lines.length && (
              <p className="text-green">
                <b>
                  إجمالي البنود المكتملة: {money(financialTotal(draft.lines))}
                </b>
              </p>
            )}
            <div className="row-actions">
              <label className="btn btn-secondary">
                <Upload size={16} />
                {pending === "excel"
                  ? "جاري قراءة Excel..."
                  : "استيراد جدول Excel"}
                <input
                  type="file"
                  accept=".xlsx"
                  disabled={!!pending}
                  hidden
                  onChange={e => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    void importExcel(file);
                  }}
                />
              </label>
              <span className="muted small">
                ورقة البيانات الأولى · اختيار الأعمدة صراحة · مراجعة قبل الحفظ
              </span>
            </div>
            {excel && (
              <div className="page-grid">
                <InfoNotice>
                  المصدر: {excel.fileName} · {num(excel.rows.length)} صف. سيتم
                  إلحاق البنود بالجدول الحالي دون استبداله. أزل صف الإجمالي من
                  المصدر إن كان يمثل مجموع البنود لتجنب ازدواج المبلغ.
                </InfoNotice>
                <div className="form-grid">
                  <Field label="عمود اسم البند">
                    <select
                      value={labelCol}
                      onChange={e => setLabelCol(e.target.value)}
                    >
                      <option value="">اختر العمود</option>
                      {excel.columns.map(c => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="عمود المبلغ">
                    <select
                      value={amountCol}
                      onChange={e => setAmountCol(e.target.value)}
                    >
                      <option value="">اختر العمود</option>
                      {excel.columns.map(c => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </Field>
                </div>
                <DataTable
                  rows={excel.rows.slice(0, 8)}
                  columns={excel.columns
                    .slice(0, 8)
                    .map(c => ({ key: c, label: c }))}
                />
                <p className="muted small">
                  معاينة أول 8 صفوف و8 أعمدة؛ يُتحقق من جميع الصفوف عند التطبيق.
                  صيغ Excel تُقرأ من قيمها المحفوظة ولا تُحسب على الخادم.
                </p>
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={applyExcel}
                  >
                    مراجعة الأعمدة وإضافة البنود
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setExcel(null)}
                  >
                    إلغاء الاستيراد
                  </button>
                </div>
              </div>
            )}
          </Panel>
          <Panel
            title="استخراج مقترحات من PDF"
            subtitle="الملف الأصلي يُحفظ أولًا. المقترحات لا تُحفظ في التقرير حتى مراجعتك الصريحة."
          >
            {!draft.id && (
              <InfoNotice>
                احفظ المسودة أولًا لربط الملف الأصلي بها. بعد الحفظ يمكنك رفع
                PDF للتحليل وإرفاق صور الإنجاز.
              </InfoNotice>
            )}
            <label className="btn btn-secondary">
              <FileText size={16} />
              {pending === "pdf"
                ? "جاري التحليل؛ يرجى الانتظار..."
                : "رفع PDF وتحليل النص"}
              <input
                type="file"
                accept=".pdf"
                hidden
                disabled={!!pending || !draft.id}
                onChange={e => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  void importPdf(file);
                }}
              />
            </label>
            <p className="muted small">
              تحليل النص فقط؛ الملفات الممسوحة التي لا تحمل نصًا تحتاج إدخالًا
              يدويًا أو نسخة نصية. لا يتم تخمين القيم المفقودة.
            </p>
            {draft.review?.reviewed && (
              <InfoNotice tone="green">
                تمت مراجعة مقترحات {draft.review.fileName} يدويًا. ستُحفظ بيانات
                المراجعة مع التقرير عند حفظ المسودة.
              </InfoNotice>
            )}
            {suggestion && (
              <div className="page-grid">
                <InfoNotice tone="amber">
                  <b>مراجعة إلزامية · {suggestion.review.model}</b>
                  {suggestion.review.warnings.map((w, i) => (
                    <p key={i}>{w}</p>
                  ))}
                  {suggestion.institutionName && (
                    <p>
                      المؤسسة المذكورة: {suggestion.institutionName}. اختر الربط
                      الصحيح بنفسك في نموذج التقرير.
                    </p>
                  )}
                </InfoNotice>
                <div className="form-grid">
                  <Field label="العنوان المستخرج">
                    <input
                      value={suggestion.name}
                      onChange={e =>
                        setSuggestion({
                          ...suggestion,
                          name: e.target.value,
                          confirmed: false,
                        })
                      }
                    />
                  </Field>
                  <Field label="نوع التقرير">
                    <select
                      value={suggestion.reportType}
                      onChange={e =>
                        setSuggestion({
                          ...suggestion,
                          reportType: e.target.value,
                          confirmed: false,
                        })
                      }
                    >
                      <option value="">غير معلوم؛ إبقاء الحالي</option>
                      {REPORT_TYPES.map(t => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="بداية الفترة">
                    <input
                      type="date"
                      value={suggestion.from}
                      onChange={e =>
                        setSuggestion({
                          ...suggestion,
                          from: e.target.value,
                          confirmed: false,
                        })
                      }
                    />
                  </Field>
                  <Field label="نهاية الفترة">
                    <input
                      type="date"
                      value={suggestion.to}
                      onChange={e =>
                        setSuggestion({
                          ...suggestion,
                          to: e.target.value,
                          confirmed: false,
                        })
                      }
                    />
                  </Field>
                </div>
                <Field label="الإنجاز المستخرج">
                  <textarea
                    rows={4}
                    value={suggestion.summary}
                    onChange={e =>
                      setSuggestion({
                        ...suggestion,
                        summary: e.target.value,
                        confirmed: false,
                      })
                    }
                  />
                </Field>
                {suggestion.lines.length ? (
                  suggestion.lines.map((l, i) => (
                    <div className="form-grid" key={i}>
                      <Field label="البند المستخرج">
                        <input
                          value={l.label}
                          onChange={e =>
                            setSuggestion({
                              ...suggestion,
                              confirmed: false,
                              lines: suggestion.lines.map((line, j) =>
                                j === i
                                  ? { ...line, label: e.target.value }
                                  : line
                              ),
                            })
                          }
                        />
                      </Field>
                      <Field label="المبلغ المستخرج">
                        <input
                          inputMode="decimal"
                          dir="ltr"
                          value={l.amount}
                          onChange={e =>
                            setSuggestion({
                              ...suggestion,
                              confirmed: false,
                              lines: suggestion.lines.map((line, j) =>
                                j === i
                                  ? { ...line, amount: e.target.value }
                                  : line
                              ),
                            })
                          }
                        />
                      </Field>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="استبعاد البند المستخرج"
                        onClick={() =>
                          setSuggestion({
                            ...suggestion,
                            confirmed: false,
                            lines: suggestion.lines.filter((_, j) => j !== i),
                          })
                        }
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ))
                ) : (
                  <p className="muted">لم تُستخرج بنود مالية مؤكدة من الملف.</p>
                )}
                <label className="field">
                  <span>
                    <input
                      type="checkbox"
                      checked={suggestion.confirmed}
                      onChange={e =>
                        setSuggestion({
                          ...suggestion,
                          confirmed: e.target.checked,
                        })
                      }
                    />{" "}
                    راجعت القيم والفترة مع الملف الأصلي، وصححت أو استبعدت غير
                    المؤكد.
                  </span>
                </label>
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!suggestion.confirmed}
                    onClick={applySuggestion}
                  >
                    تطبيق المقترحات التي راجعتها
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setSuggestion(null)}
                  >
                    إغلاق دون تطبيق
                  </button>
                </div>
              </div>
            )}
          </Panel>
          <div className="form-grid">
            <Field label="التحديات">
              <textarea
                rows={3}
                value={draft.challenges}
                onChange={e => patch({ challenges: e.target.value })}
              />
            </Field>
            <Field label="التوصيات">
              <textarea
                rows={3}
                value={draft.recommendations}
                onChange={e => patch({ recommendations: e.target.value })}
              />
            </Field>
            <Field label="ملاحظات ومصادر البيانات">
              <textarea
                rows={3}
                value={draft.notes}
                onChange={e => patch({ notes: e.target.value })}
                placeholder="أسماء الملفات أو مصدر البيانات وحدودها"
              />
            </Field>
          </div>
          {draft.id && (
            <Panel
              title="الصور والمستندات الأصلية"
              subtitle="ارفع JPG أو PNG لإدراجها في PDF وPowerPoint. جميع المرفقات تحفظ بصورة مشفرة."
            >
              <AttachmentBox recordId={draft.id} />
            </Panel>
          )}
          {error && (
            <p role="alert" className="error-text">
              {error}
            </p>
          )}
          <div className="form-actions">
            <button
              className="btn btn-primary"
              disabled={!!pending || !!suggestion}
            >
              {pending === "save" ? (
                <>
                  <Loader2 size={16} className="spin" />
                  جاري الحفظ...
                </>
              ) : (
                "حفظ بيانات التقرير"
              )}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!!pending}
              onClick={onClose}
            >
              إلغاء
            </button>
            <span className="muted small">
              الاعتماد وحفظ النسخ النهائية متاحان بعد حفظ البيانات.
            </span>
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
