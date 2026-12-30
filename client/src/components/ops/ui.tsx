import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  X,
  Search,
  Inbox,
  Loader2,
  Paperclip,
  Download,
  Clock3,
  ArrowUpLeft,
  FileText,
  Upload,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { api, fileBase64, downloadFile } from "@/lib/ops-api";
import { useOps } from "@/contexts/OpsContext";
import { useLang } from "@/lib/i18n";
import { TranslatedNote } from "./Translated";
import { SecureImage } from "./Photos";
import {
  maintenanceStatusLabel,
  type OpsRecord,
  type OpsFile,
  type AuditEntry,
} from "@shared/ops";
import { toast } from "sonner";
export function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("ar-SA", {
        calendar: "gregory",
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(date);
}
export function num(value: any) {
  return new Intl.NumberFormat("en-US").format(Number(value) || 0);
}
export function money(value: any) {
  return num(value) + " ر.س";
}
export function PageHead({
  title,
  subtitle,
  action,
  eyebrow,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="page-head">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action && <div className="head-actions">{action}</div>}
    </div>
  );
}
export function Panel({
  title,
  subtitle,
  action,
  children,
  className = "",
}: {
  title?: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={"panel " + className}>
      {(title || action) && (
        <div className="panel-head">
          <div>
            <h3>{title}</h3>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      <div className="panel-body">{children}</div>
    </section>
  );
}
export function Stat({
  label,
  value,
  note,
  icon,
  tone = "green",
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  icon?: ReactNode;
  tone?: string;
}) {
  return (
    <div className={"stat-card " + tone}>
      <div className="stat-top">
        <span>{label}</span>
        <div className="stat-icon">{icon}</div>
      </div>
      <div className="stat-value">{value}</div>
      {note && <div className="stat-note">{note}</div>}
    </div>
  );
}
/** Distinct colour per maintenance stage (owner request 2026-12-15). */
const STAGE_TONE: Record<string, string> = {
  جديد: "st-new",
  "قيد الانتظار": "st-waiting",
  مقبول: "st-accepted",
  "قيد المعاينة": "st-inspect",
  "بانتظار التمويل": "st-funding",
  "قيد التسعير": "st-funding",
  "انتظار رد المؤسسة": "st-accepted",
  "قيد التنفيذ": "st-progress",
  "قيد العمل": "st-progress",
  مكتمل: "st-done",
  "تمت المراجعة": "st-reviewed",
  مرفوض: "st-rejected",
  متأخر: "st-late",
  ملغي: "st-cancelled",
  "قيد الدراسة": "st-inspect",
  "معتذر عنه": "st-cancelled",
};
/** `plain`: a record that is not a request, whose «جديد» is not «طلب جديد». */
export function StatusBadge({ status, plain = false }: { status: string; plain?: boolean }) {
  const { t } = useLang(); // Arabic everywhere except the field pages' chosen language
  const tone = STAGE_TONE[status] ?? (["مكتمل", "تمت المراجعة", "منفذة", "معتمد", "نشط", "مدونة", "مسجل"].includes(
    status
  )
    ? "green"
    : ["متأخر", "طارئ", "متعثر", "منخفض", "عاجلة", "ملغى", "مرفوض"].includes(status)
      ? "red"
      : [
            "مقبول",
            "قيد التنفيذ",
            "قيد المعاينة",
            "بانتظار التمويل",
            "قيد التسعير",
            "بانتظار التوريد",
            "قيد العمل",
            "بانتظار الفاتورة",
          ].includes(status)
        ? "amber"
        : "neutral");
  return (
    <span className={"status-badge " + tone}>
      <i />
      {t(plain ? status : maintenanceStatusLabel(status))}
    </span>
  );
}
export function EmptyState({
  title = "لا توجد سجلات بعد",
  description = "ستظهر البيانات هنا عند إضافة أول سجل.",
  action,
  icon,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon || <Inbox size={28} />}</div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
export function Field({
  label,
  children,
  hint,
  required,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  required?: boolean;
}) {
  return (
    <label className="field">
      <span>
        {label}
        {required && <b className="required"> *</b>}
      </span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Modal({
  open,
  onClose,
  title,
  children,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", fn);
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", fn);
      document.body.style.overflow = old;
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className={"ops-modal " + (wide ? "wide" : "")}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={e => e.stopPropagation()}
      >
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="إغلاق">
            <X size={19} />
          </button>
        </header>
        <div className="modal-content">{children}</div>
      </div>
    </div>
  );
}
export function SearchBox({
  value,
  onChange,
  placeholder = "ابحث في السجلات...",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="search-box">
      <Search size={18} />
      <input
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}
export function DataTable<T>({
  columns,
  rows,
  onRow,
  emptyTitle,
  emptyDescription,
  pageSize,
}: {
  columns: { key: string; label: string; render?: (row: T) => ReactNode }[];
  rows: T[];
  onRow?: (row: T) => void;
  emptyTitle?: string;
  emptyDescription?: string;
  /** Rows per page; pages with navigation at the bottom (owner request 2026-12-20). */
  pageSize?: number;
}) {
  const [page, setPage] = useState(1);
  const pages = pageSize ? Math.max(1, Math.ceil(rows.length / pageSize)) : 1;
  // A new filter or search goes back to the first page.
  useEffect(() => setPage(1), [rows.length, pageSize]);
  const current = Math.min(page, pages);
  const shown = pageSize ? rows.slice((current - 1) * pageSize, current * pageSize) : rows;
  const wrapRef = useRef<HTMLDivElement>(null);
  const go = (p: number) => {
    setPage(Math.min(Math.max(1, p), pages));
    wrapRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  if (!rows.length)
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  // Page numbers: first, last, and two around the current page.
  const numbers = Array.from({ length: pages }, (_, i) => i + 1).filter(
    p => p === 1 || p === pages || Math.abs(p - current) <= 2
  );
  return (
    <>
    <div className="table-wrap" ref={wrapRef}>
      <table className="ops-table">
        <thead>
          <tr>
            {columns.map(c => (
              <th key={c.key}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row: any, index) => (
            <tr
              key={row.id || index}
              className={onRow ? "clickable-row" : ""}
              onClick={() => onRow?.(row)}
              tabIndex={onRow ? 0 : undefined}
              onKeyDown={e => {
                if (onRow && e.key === "Enter") onRow(row);
              }}
            >
              {columns.map(c => (
                <td key={c.key}>
                  {c.render ? c.render(row) : (row[c.key] ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {pageSize && rows.length > pageSize ? (
      <nav className="pager" aria-label="التنقل بين الصفحات">
        <span className="pager-info">
          عرض {num((current - 1) * pageSize + 1)}–{num(Math.min(current * pageSize, rows.length))} من{" "}
          {num(rows.length)}
        </span>
        <div className="pager-buttons">
          <button type="button" disabled={current === 1} onClick={() => go(current - 1)}>
            السابق
          </button>
          {numbers.map((p, i) => (
            <span key={p} className="pager-group">
              {i > 0 && p - numbers[i - 1] > 1 && <span className="pager-gap">…</span>}
              <button
                type="button"
                className={p === current ? "on" : ""}
                aria-current={p === current ? "page" : undefined}
                onClick={() => go(p)}
              >
                {num(p)}
              </button>
            </span>
          ))}
          <button type="button" disabled={current === pages} onClick={() => go(current + 1)}>
            التالي
          </button>
        </div>
      </nav>
    ) : null}
    </>
  );
}
export function Spinner({
  label = "جاري تحميل البيانات...",
}: {
  label?: string;
}) {
  return (
    <div className="loading-state">
      <Loader2 className="spin" size={24} />
      <p>{label}</p>
    </div>
  );
}
const isImageFile = (f: OpsFile) =>
  f.mimeType.startsWith("image/") || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.fileName);
export function AttachmentBox({
  recordId,
  onFiles,
  label = "إرفاق صور أو مستندات",
  readOnly = false,
}: {
  recordId: string;
  onFiles?: (files: OpsFile[]) => void;
  label?: string;
  readOnly?: boolean;
}) {
  const [files, setFiles] = useState<OpsFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = () =>
    api
      .files(recordId)
      .then(list => {
        setFiles(list);
        onFiles?.(list);
      })
      .catch(e => setError(e.message));
  useEffect(() => {
    void load();
  }, [recordId]);
  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    try {
      for (const file of Array.from(list)) {
        if (file.size > 15 * 1024 * 1024)
          throw new Error("الحد الأعلى للمرفق 15 ميجابايت");
        await api.upload({
          recordId,
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          base64: await fileBase64(file),
        });
      }
      await load();
      toast.success("تم حفظ المرفقات");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="attachment-box">
      {!readOnly && (
        <label className="upload-area">
          <Upload size={22} />
          <span>{busy ? "جاري رفع المرفقات..." : label}</span>
          <small>تُحفظ مع السجل في تخزين دائم · حتى 15 MB</small>
          <input
            type="file"
            multiple
            disabled={busy}
            onChange={e => void upload(e.target.files)}
          />
        </label>
      )}
      {error && <p className="error-text">{error}</p>}
      {files.some(isImageFile) && (
        <div className="contractor-photos attachment-photos">
          {files.filter(isImageFile).map(file => (
            <SecureImage key={file.id} id={file.id} />
          ))}
        </div>
      )}
      <div className="file-list">
        {files.map(file => (
          <button
            key={file.id}
            className="file-item"
            onClick={() =>
              downloadFile(file.id, file.fileName).catch(e =>
                toast.error(e.message)
              )
            }
          >
            <FileText size={18} />
            <span>
              {file.fileName}
              <small>{num(Math.ceil(file.size / 1024))} KB</small>
            </span>
            <Download size={16} />
          </button>
        ))}
      </div>
    </div>
  );
}
/** Arabic names for the audit log's internal action codes; unknown codes are shown as-is. */
const AUDIT_ACTION_LABEL: Record<string, string> = {
  create: "إنشاء السجل",
  update: "تحديث البيانات",
  archive: "أرشفة",
  "file:upload": "رفع ملف",
  "import:source": "استيراد من المصدر",
  "import:link-photos": "ربط صور منصة أجر",
  "import:files-verified": "التحقق من ملفات الاستيراد",
  "stock:adjust": "تسوية المخزون",
  "contractor:assign": "إسناد لمقاول",
  "contractor:accept": "قبول المقاول للطلب",
  "contractor:reject": "اعتذار المقاول عن الطلب",
  "contractor:update": "تحديث من المقاول",
  "contractor:done": "إبلاغ المقاول بالإنجاز",
  "task:complete": "إنجاز المهمة",
  "task:no-updates": "لا توجد مستجدات",
  "visit:complete": "إتمام الزيارة",
  "visit:report": "اعتماد محضر الزيارة",
  "daily:generate": "توليد مهمة يومية",
  "schedule:generate": "توليد من الجدول",
  "stock:balance": "تعديل رصيد المخزون",
  "stock:unit-conversion": "تحويل وحدات المخزون",
  "balance:configuration": "ضبط الأرصدة",
  "report:pdf-analysis": "تحليل ملف PDF",
  "report:draft-export": "تصدير مسودة التقرير",
  "report:final-export": "تصدير التقرير النهائي",
  "preview:view-as": "معاينة كحساب موظف",
  "local-account-created": "إنشاء حساب دخول",
  "local-password-reset": "إعادة تعيين كلمة المرور",
  "finance:record": "تدوين الفاتورة",
  "finance:void": "إلغاء القيد المالي",
  "plan:generate": "طلب من خطة الصيانة الدورية",
  "maintenance:late": "تجاوز تاريخ الاستحقاق",
  "finance:actual-cost": "تحديث التكلفة الفعلية من الفواتير",
};
export function auditActionLabel(action: string) {
  return AUDIT_ACTION_LABEL[action] ?? action;
}
export function RecordHistory({ record }: { record: OpsRecord }) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    api
      .audit(record.id)
      .then(setEntries)
      .catch(e => setError(e.message));
  }, [record.id, record.updatedAt]);
  return (
    <div className="record-history">
      <h4>
        <Clock3 size={16} /> سجل التحديثات
      </h4>
      {error && <p className="error-text">{error}</p>}
      {entries.length ? (
        entries.map(entry => (
          <div className="history-item" key={entry.id}>
            <i />
            <div>
              <b>{auditActionLabel(entry.action)}</b>
              <p>{entry.note ? <TranslatedNote text={entry.note} /> : "تم توثيق العملية في سجل القسم"}</p>
              <small>
                {entry.actorName} · {formatDate(entry.createdAt)} ·{" "}
                {new Date(entry.createdAt).toLocaleTimeString("ar-SA", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </small>
            </div>
          </div>
        ))
      ) : (
        <p className="muted">لا توجد تحديثات إضافية.</p>
      )}
    </div>
  );
}
export function RecordDetails({ record }: { record: OpsRecord }) {
  const { records } = useOps();
  const mosque = records.find(r => r.id === record.mosqueId);
  const employee = records.find(r => r.id === record.assigneeId);
  return (
    <>
      <div className="record-summary">
        <StatusBadge status={record.status} />
        <span className="record-code" dir="ltr">
          {record.data.code || record.id.slice(0, 8)}
        </span>
      </div>
      <div className="detail-grid">
        <div>
          <small>المسجد</small>
          <b>{mosque?.name || "غير مرتبط بمسجد"}</b>
        </div>
        <div>
          <small>المسؤول</small>
          <b>{employee?.name || "غير معيّن"}</b>
        </div>
        <div>
          <small>تاريخ الإنشاء</small>
          <b>{formatDate(record.createdAt)}</b>
        </div>
        <div>
          <small>تاريخ التنفيذ</small>
          <b>{formatDate(record.dueDate || record.date)}</b>
        </div>
      </div>
      {record.data.description && (
        <p className="detail-description">
          <TranslatedNote text={String(record.data.description)} />
        </p>
      )}
      <AttachmentBox recordId={record.id} />
      <RecordHistory record={record} />
    </>
  );
}
export function InfoNotice({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return (
    <div className={"info-notice " + tone}>
      <AlertCircle size={18} />
      <div>{children}</div>
    </div>
  );
}
export function ExportButton({
  format = "xlsx",
  ids,
  kind,
  reportId,
  label,
}: {
  format?: "xlsx" | "pdf" | "pptx";
  ids?: string[];
  kind?: string;
  reportId?: string;
  label?: string;
}) {
  const { run, busy } = useOps();
  return (
    <button
      className="btn btn-secondary"
      disabled={busy}
      onClick={() =>
        void run(async () => {
          const { downloadResult } = await import("@/lib/ops-api");
          downloadResult(await api.export({ format, ids, kind, reportId }));
        }, "تم تجهيز ملف التصدير").catch(() => {})
      }
    >
      <Download size={16} />
      {label || "تصدير " + format.toUpperCase()}
    </button>
  );
}
