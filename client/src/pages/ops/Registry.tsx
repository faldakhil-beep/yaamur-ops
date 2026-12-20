import { seesAll } from "@/lib/access";
import { mosqueIndicators } from "@shared/ops-indicators";
import { MosqueIndicatorsView } from "@/components/ops/Indicators";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Building2,
  Landmark,
  MapPin,
  Phone,
  Users,
  Plus,
  Pencil,
  Archive,
  LayoutGrid,
  List,
  ArrowLeft,
  ExternalLink,
  Package,
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  Wrench,
  Paperclip,
  Download,
  FileText,
  ChevronLeft,
  Hash,
  X,
} from "lucide-react";
import {
  AREAS,
  ASSET_TYPES,
  todayRiyadh,
  type OpsRecord,
  type OpsFile,
} from "@shared/ops";
import { useOps } from "@/contexts/OpsContext";
import { api, downloadFile } from "@/lib/ops-api";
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
  ExportButton,
  InfoNotice,
  Spinner,
  formatDate,
  num,
  money,
} from "@/components/ops/ui";

const cardGrid = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 290px), 1fr))",
  gap: "18px",
};
const line = {
  display: "flex",
  alignItems: "center",
  gap: "10px",
  flexWrap: "wrap" as const,
};
const between = { ...line, justifyContent: "space-between" };
const dayMs = 86400000;
const text = (value: unknown): string => (value == null ? "" : String(value));
const normalize = (value: string) => value.trim().toLocaleLowerCase("ar");
const active = (record: OpsRecord) => !record.archivedAt;
const labelFor = (
  records: OpsRecord[],
  id: string | null | undefined,
  fallback = "غير محدد"
) => records.find(r => r.id === id)?.name || fallback;
const errorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message
    : "تعذر حفظ التحديث. يرجى المحاولة مرة أخرى.";

function validMapUrl(value: unknown): string | null {
  if (!value || typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    return ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function dateValue(value: unknown): string {
  const raw = text(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return "";
  const parsed = new Date(raw + "T00:00:00Z");
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === raw
    ? raw
    : "";
}

function warrantyEndDate(installDate: string, months: string | number): string {
  if (!dateValue(installDate) || text(months).trim() === "") return "";
  const count = Number(months);
  if (!Number.isInteger(count) || count <= 0 || count > 1200) return "";
  const start = new Date(installDate + "T00:00:00Z");
  const end = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + count, 1)
  );
  const lastDay = new Date(
    Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)
  ).getUTCDate();
  end.setUTCDate(Math.min(start.getUTCDate(), lastDay));
  return end.toISOString().slice(0, 10);
}

type WarrantyState = "expired" | "soon" | "valid" | "none";
function warranty(record: OpsRecord): {
  state: WarrantyState;
  label: string;
  days: number | null;
} {
  const end = dateValue(record.data.warrantyEnd);
  if (!end)
    return {
      state: "none",
      label: record.data.warrantyMonths === 0 ? "دون ضمان" : "الضمان غير مسجل",
      days: null,
    };
  const days = Math.round(
    (Date.parse(end + "T00:00:00Z") -
      Date.parse(todayRiyadh() + "T00:00:00Z")) /
      dayMs
  );
  if (days < 0) return { state: "expired", label: "انتهى الضمان", days };
  if (days <= 30)
    return {
      state: "soon",
      label: days === 0 ? "ينتهي اليوم" : `ينتهي خلال ${num(days)} يوم`,
      days,
    };
  return { state: "valid", label: "ضمان ساري", days };
}

function WarrantyBadge({ record }: { record: OpsRecord }) {
  const item = warranty(record);
  const Icon =
    item.state === "expired"
      ? ShieldX
      : item.state === "soon"
        ? ShieldAlert
        : ShieldCheck;
  return (
    <span
      style={line}
      className={item.state === "valid" ? "text-green small" : "small"}
    >
      <Icon size={16} aria-hidden="true" />
      {item.label}
    </span>
  );
}

function useRegistryAction() {
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function execute<T>(
    operation: () => Promise<T>
  ): Promise<{ ok: true; value: T } | { ok: false }> {
    if (lock.current) return { ok: false };
    lock.current = true;
    setPending(true);
    setError("");
    try {
      return { ok: true, value: await operation() };
    } catch (e) {
      setError(errorMessage(e));
      return { ok: false };
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  return { pending, error, execute };
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <small>{label}</small>
      <b>{children || "—"}</b>
    </div>
  );
}

function ReadOnlyFiles({ recordId }: { recordId: string }) {
  const [files, setFiles] = useState<OpsFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState("");
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setFiles([]);
    api
      .files(recordId)
      .then(result => {
        if (!cancelled) setFiles(result);
      })
      .catch(e => {
        if (!cancelled) setError(errorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [recordId]);
  async function download(file: OpsFile) {
    if (downloading) return;
    setDownloading(file.id);
    setError("");
    try {
      await downloadFile(file.id, file.fileName);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setDownloading("");
    }
  }
  return (
    <div>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {loading ? (
        <p className="muted">جاري تحميل المرفقات…</p>
      ) : files.length ? (
        <div style={cardGrid}>
          {files.map(file => (
            <button
              key={file.id}
              className="btn btn-secondary"
              disabled={!!downloading}
              onClick={() => void download(file)}
            >
              <FileText size={17} />
              {file.fileName}
              <Download size={16} />
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">لا توجد مرفقات محفوظة لهذا السجل.</p>
      )}
    </div>
  );
}

function ArchiveDialog({
  record,
  onClose,
  onArchived,
}: {
  record: OpsRecord;
  onClose: () => void;
  onArchived: () => void;
}) {
  const { remove, records, busy } = useOps();
  const action = useRegistryAction();
  const dependents =
    record.kind === "institution"
      ? records.filter(
          r =>
            active(r) &&
            r.institutionId === record.id &&
            ["mosque", "asset"].includes(r.kind)
        )
      : record.kind === "mosque"
        ? records.filter(
            r =>
              active(r) &&
              r.mosqueId === record.id &&
              ["asset", "balance", "schedule"].includes(r.kind)
          )
        : [];
  async function archive() {
    if (busy || dependents.length) return;
    const result = await action.execute(() => remove(record.id));
    if (result.ok) onArchived();
  }
  return (
    <Modal
      open
      title={`أرشفة ${record.name}`}
      onClose={() => {
        if (!action.pending) onClose();
      }}
    >
      <InfoNotice>
        تُزال من القوائم التشغيلية، وتبقى البيانات والمرفقات وسجل التحديثات
        محفوظة في الأرشيف.
      </InfoNotice>
      {!!dependents.length && (
        <p className="error-text" role="alert">
          يوجد {num(dependents.length)} سجل تشغيلي مرتبط. انقل السجلات أو أرشفها
          أولًا حتى لا تُترك روابط نشطة دون مرجع.
        </p>
      )}
      {action.error && (
        <p className="error-text" role="alert">
          {action.error}
        </p>
      )}
      <div className="form-actions">
        <button
          className="btn btn-danger"
          disabled={busy || action.pending || !!dependents.length}
          onClick={() => void archive()}
        >
          <Archive size={16} />
          {action.pending ? "جاري الأرشفة…" : "تأكيد الأرشفة"}
        </button>
        <button
          className="btn btn-secondary"
          disabled={action.pending}
          onClick={onClose}
        >
          إلغاء
        </button>
      </div>
    </Modal>
  );
}

function InstitutionForm({
  record,
  onClose,
  onSaved,
}: {
  record?: OpsRecord;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { save, records, busy } = useOps();
  const action = useRegistryAction();
  const [name, setName] = useState(record?.name || "");
  const [contact, setContact] = useState(text(record?.data.contact));
  const [phone, setPhone] = useState(text(record?.data.phone));
  const [description, setDescription] = useState(
    text(record?.data.description)
  );
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const result = await action.execute(async () => {
      if (!name.trim()) throw new Error("يرجى إدخال اسم المؤسسة.");
      if (
        records.some(
          r =>
            r.kind === "institution" &&
            active(r) &&
            r.id !== record?.id &&
            normalize(r.name) === normalize(name)
        )
      )
        throw new Error("توجد مؤسسة بالاسم نفسه. اختر اسمًا مميزًا.");
      return save({
        kind: "institution",
        id: record?.id,
        name: name.trim(),
        status: record?.status || "نشط",
        data: {
          ...record?.data,
          contact: contact.trim(),
          phone: phone.trim(),
          description: description.trim(),
        },
      });
    });
    if (result.ok) onSaved();
  }
  return (
    <Modal
      open
      title={record ? "تعديل المؤسسة" : "إضافة مؤسسة"}
      onClose={() => {
        if (!action.pending) onClose();
      }}
    >
      <form onSubmit={submit}>
        <div className="form-grid">
          <Field label="اسم المؤسسة" required>
            <input
              required
              maxLength={180}
              value={name}
              onChange={e => setName(e.target.value)}
            />
          </Field>
          <Field label="مسؤول التواصل">
            <input value={contact} onChange={e => setContact(e.target.value)} />
          </Field>
          <Field label="رقم التواصل">
            <input
              type="tel"
              dir="ltr"
              value={phone}
              onChange={e => setPhone(e.target.value)}
            />
          </Field>
          <Field label="ملاحظات المؤسسة">
            <textarea
              rows={3}
              value={description}
              onChange={e => setDescription(e.target.value)}
            />
          </Field>
        </div>
        {action.error && (
          <p role="alert" className="error-text">
            {action.error}
          </p>
        )}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy || action.pending}>
            {action.pending ? "جاري الحفظ…" : "حفظ المؤسسة"}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={action.pending}
            onClick={onClose}
          >
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}

function InstitutionsManager({ onClose }: { onClose: () => void }) {
  const { records, busy } = useOps();
  const institutions = records.filter(
    r => r.kind === "institution" && active(r)
  );
  const [editing, setEditing] = useState<OpsRecord | "new" | null>(null);
  const [archiving, setArchiving] = useState<OpsRecord | null>(null);
  if (editing)
    return (
      <InstitutionForm
        record={editing === "new" ? undefined : editing}
        onClose={() => setEditing(null)}
        onSaved={() => setEditing(null)}
      />
    );
  if (archiving)
    return (
      <ArchiveDialog
        record={archiving}
        onClose={() => setArchiving(null)}
        onArchived={() => setArchiving(null)}
      />
    );
  return (
    <Modal open wide title="المؤسسات الشريكة" onClose={onClose}>
      <div style={between}>
        <p className="muted">
          دليل مفتوح للتوسع. الأعداد أدناه من السجلات النشطة فقط.
        </p>
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={() => setEditing("new")}
        >
          <Plus size={16} />
          إضافة مؤسسة
        </button>
      </div>
      {institutions.length ? (
        institutions.map(institution => {
          const mosques = records.filter(
            r =>
              r.kind === "mosque" &&
              active(r) &&
              r.institutionId === institution.id
          );
          const assets = records.filter(
            r =>
              r.kind === "asset" &&
              active(r) &&
              r.institutionId === institution.id
          );
          return (
            <details
              className="panel"
              style={{ marginTop: 14, padding: 18 }}
              key={institution.id}
            >
              <summary style={{ cursor: "pointer" }}>
                <b>{institution.name}</b>
                <span className="muted" style={{ marginInlineStart: 16 }}>
                  {num(mosques.length)} مسجد · {num(assets.length)} سجل أصل
                </span>
              </summary>
              <div className="detail-grid" style={{ marginTop: 18 }}>
                <Detail label="مسؤول التواصل">
                  {text(institution.data.contact)}
                </Detail>
                <Detail label="الهاتف">{text(institution.data.phone)}</Detail>
                <Detail label="آخر تحديث">
                  {formatDate(institution.updatedAt)}
                </Detail>
              </div>
              {institution.data.description && (
                <p>{text(institution.data.description)}</p>
              )}
              <div className="row-actions">
                <button
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => setEditing(institution)}
                >
                  <Pencil size={15} />
                  تعديل
                </button>
                <button
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => setArchiving(institution)}
                >
                  <Archive size={15} />
                  أرشفة
                </button>
              </div>
              <RecordHistory record={institution} />
            </details>
          );
        })
      ) : (
        <EmptyState
          title="لا توجد مؤسسات مسجلة"
          description="أضف المؤسسة أولًا، ثم اربط المساجد التابعة لها."
        />
      )}
    </Modal>
  );
}

type Worker = { name: string; role: string; contact: string };
function readWorkers(value: unknown): Worker[] {
  return Array.isArray(value)
    ? value
        .filter(item => item && typeof item === "object")
        .map(item => ({
          name: text(item.name),
          role: text(item.role),
          contact: text(item.contact),
        }))
    : [];
}

function MosqueForm({
  record,
  onClose,
  onSaved,
}: {
  record?: OpsRecord;
  onClose: () => void;
  onSaved: (record: OpsRecord) => void;
}) {
  const { records, save, busy } = useOps();
  const action = useRegistryAction();
  const institutions = records.filter(
    r => r.kind === "institution" && active(r)
  );
  const [name, setName] = useState(record?.name || "");
  const [institutionId, setInstitutionId] = useState(
    record?.institutionId || ""
  );
  const [status, setStatus] = useState(record?.status || "نشط");
  const [location, setLocation] = useState(text(record?.data.location));
  const [contact, setContact] = useState(text(record?.data.contact));
  const [phone, setPhone] = useState(text(record?.data.phone));
  const [mapUrl, setMapUrl] = useState(text(record?.data.mapUrl));
  const [latitude, setLatitude] = useState(text(record?.data.coordinates?.lat));
  const [longitude, setLongitude] = useState(
    text(record?.data.coordinates?.lng)
  );
  const [notes, setNotes] = useState(text(record?.data.notes));
  const [workers, setWorkers] = useState<Worker[]>(
    readWorkers(record?.data.workers)
  );
  function changeWorker(index: number, key: keyof Worker, value: string) {
    setWorkers(items =>
      items.map((worker, i) =>
        i === index ? { ...worker, [key]: value } : worker
      )
    );
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const result = await action.execute(async () => {
      if (!name.trim()) throw new Error("يرجى إدخال اسم المسجد.");
      if (!institutions.some(r => r.id === institutionId))
        throw new Error("اختر مؤسسة نشطة للمسجد.");
      if (
        records.some(
          r =>
            r.kind === "mosque" &&
            active(r) &&
            r.id !== record?.id &&
            r.institutionId === institutionId &&
            normalize(r.name) === normalize(name)
        )
      )
        throw new Error("يوجد مسجد بهذا الاسم ضمن المؤسسة المختارة.");
      if (mapUrl.trim() && !validMapUrl(mapUrl))
        throw new Error(
          "رابط الخريطة غير صالح؛ استخدم رابطًا كاملًا يبدأ بـ https:// أو http:// دون بيانات دخول."
        );
      const hasCoordinates = !!latitude.trim() || !!longitude.trim();
      if (
        hasCoordinates &&
        (!latitude.trim() ||
          !longitude.trim() ||
          !Number.isFinite(Number(latitude)) ||
          !Number.isFinite(Number(longitude)) ||
          Math.abs(Number(latitude)) > 90 ||
          Math.abs(Number(longitude)) > 180)
      )
        throw new Error(
          "أدخل خط العرض بين ‎-90 و90 وخط الطول بين ‎-180 و180، أو اتركهما فارغين."
        );
      if (workers.some(worker => !worker.name.trim()))
        throw new Error("أدخل اسم كل عامل، أو احذف السطر الفارغ.");
      return save({
        kind: "mosque",
        id: record?.id,
        name: name.trim(),
        institutionId,
        status,
        data: {
          ...record?.data,
          location: location.trim(),
          contact: contact.trim(),
          phone: phone.trim(),
          mapUrl: mapUrl.trim(),
          coordinates: hasCoordinates
            ? { lat: Number(latitude), lng: Number(longitude) }
            : null,
          notes: notes.trim(),
          workers: workers.map(worker => ({
            name: worker.name.trim(),
            role: worker.role.trim(),
            contact: worker.contact.trim(),
          })),
        },
      });
    });
    if (result.ok) onSaved(result.value as OpsRecord);
  }
  return (
    <Modal
      open
      wide
      title={record ? "تعديل بيانات المسجد" : "إضافة مسجد إلى الدليل"}
      onClose={() => {
        if (!action.pending) onClose();
      }}
    >
      <form onSubmit={submit}>
        {!institutions.length && (
          <InfoNotice>
            يلزم إضافة مؤسسة من «إدارة المؤسسات» قبل تسجيل المسجد.
          </InfoNotice>
        )}
        <div className="form-grid">
          <Field label="اسم المسجد" required>
            <input
              required
              maxLength={180}
              value={name}
              onChange={e => setName(e.target.value)}
            />
          </Field>
          <Field label="المؤسسة" required>
            <select
              required
              value={institutionId}
              onChange={e => setInstitutionId(e.target.value)}
            >
              <option value="">اختر المؤسسة</option>
              {institutions.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="حالة المسجد">
            <select value={status} onChange={e => setStatus(e.target.value)}>
              {Array.from(
                new Set([
                  "نشط",
                  "تحت التجهيز",
                  "متوقف",
                  ...(record?.status ? [record.status] : []),
                ])
              ).map(value => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </Field>
          <Field label="الموقع / العنوان">
            <input
              value={location}
              onChange={e => setLocation(e.target.value)}
            />
          </Field>
          <Field label="جهة التواصل">
            <input value={contact} onChange={e => setContact(e.target.value)} />
          </Field>
          <Field label="رقم الهاتف">
            <input
              type="tel"
              dir="ltr"
              value={phone}
              onChange={e => setPhone(e.target.value)}
            />
          </Field>
          <Field
            label="رابط الخريطة"
            hint="اختياري؛ لا تُنشأ خرائط أو روابط تلقائية."
          >
            <input
              type="url"
              dir="ltr"
              placeholder="https://…"
              value={mapUrl}
              onChange={e => setMapUrl(e.target.value)}
            />
          </Field>
          <Field label="خط العرض (اختياري)">
            <input
              type="number"
              step="any"
              min={-90}
              max={90}
              dir="ltr"
              value={latitude}
              onChange={e => setLatitude(e.target.value)}
            />
          </Field>
          <Field label="خط الطول (اختياري)">
            <input
              type="number"
              step="any"
              min={-180}
              max={180}
              dir="ltr"
              value={longitude}
              onChange={e => setLongitude(e.target.value)}
            />
          </Field>
          <Field label="ملاحظات المسجد">
            <textarea
              rows={3}
              value={notes}
              onChange={e => setNotes(e.target.value)}
            />
          </Field>
        </div>
        <Panel
          title="العاملون في المسجد"
          subtitle="بيانات تواصل فعلية عند توفرها؛ لا يلزم إنشاء حساب مستخدم لكل عامل."
          action={
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                setWorkers(items => [
                  ...items,
                  { name: "", role: "", contact: "" },
                ])
              }
            >
              <Plus size={15} />
              إضافة عامل
            </button>
          }
        >
          {workers.length ? (
            workers.map((worker, index) => (
              <div
                key={index}
                className="form-grid"
                style={{ marginBottom: 12 }}
              >
                <Field label={`اسم العامل ${num(index + 1)}`} required>
                  <input
                    required
                    value={worker.name}
                    onChange={e => changeWorker(index, "name", e.target.value)}
                  />
                </Field>
                <Field label="الدور / الوظيفة">
                  <input
                    value={worker.role}
                    onChange={e => changeWorker(index, "role", e.target.value)}
                  />
                </Field>
                <Field label="وسيلة التواصل">
                  <input
                    value={worker.contact}
                    onChange={e =>
                      changeWorker(index, "contact", e.target.value)
                    }
                  />
                </Field>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() =>
                    setWorkers(items => items.filter((_, i) => i !== index))
                  }
                >
                  <X size={15} />
                  إزالة السطر
                </button>
              </div>
            ))
          ) : (
            <p className="muted">لم تُضف بيانات عاملين بعد.</p>
          )}
        </Panel>
        {record && (
          <Panel title="مرفقات ملف المسجد">
            <AttachmentBox recordId={record.id} />
          </Panel>
        )}
        {!record && (
          <p className="muted small">
            <Paperclip size={14} style={{ display: "inline" }} /> يمكنك إضافة
            المرفقات إلى ملف المسجد بعد حفظه.
          </p>
        )}
        {action.error && (
          <p className="error-text" role="alert">
            {action.error}
          </p>
        )}
        <div className="form-actions">
          <button
            className="btn btn-primary"
            disabled={busy || action.pending || !institutions.length}
          >
            {action.pending ? "جاري الحفظ…" : "حفظ ملف المسجد"}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={action.pending}
            onClick={onClose}
          >
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}

function LinkedRecords({
  title,
  rows,
  onSelect,
  inventory = false,
  asset = false,
}: {
  title: string;
  rows: OpsRecord[];
  onSelect: (record: OpsRecord) => void;
  inventory?: boolean;
  asset?: boolean;
}) {
  return (
    <Panel title={title} subtitle={`${num(rows.length)} سجل محفوظ`}>
      <DataTable
        rows={rows}
        onRow={onSelect}
        emptyTitle={`لا توجد ${title} مرتبطة`}
        emptyDescription="تظهر هنا السجلات المحفوظة المرتبطة بهذا المسجد فقط."
        columns={[
          {
            key: "name",
            label: asset ? "الأصل" : "السجل",
            render: r => (
              <>
                <b>{r.name}</b>
                {r.archivedAt && (
                  <small className="muted" style={{ display: "block" }}>
                    مؤرشف
                  </small>
                )}
              </>
            ),
          },
          ...(asset
            ? [
                {
                  key: "area",
                  label: "المنطقة",
                  render: (r: OpsRecord) => text(r.data.area) || "—",
                },
                {
                  key: "warranty",
                  label: "الضمان",
                  render: (r: OpsRecord) => <WarrantyBadge record={r} />,
                },
              ]
            : []),
          ...(inventory
            ? [
                {
                  key: "quantity",
                  label: "الكمية",
                  render: (r: OpsRecord) => (
                    <>
                      {r.data.quantity == null ? "—" : num(r.data.quantity)}{" "}
                      {text(r.data.unit)}
                    </>
                  ),
                },
              ]
            : []),
          {
            key: "status",
            label: "الحالة",
            render: r => <StatusBadge status={r.status} />,
          },
          {
            key: "date",
            label: "التاريخ",
            render: r => formatDate(r.date || r.createdAt),
          },
          {
            key: "open",
            label: "التفاصيل",
            render: r => (
              <button
                className="btn btn-ghost"
                onClick={event => {
                  event.stopPropagation();
                  onSelect(r);
                }}
              >
                فتح
                <ChevronLeft size={15} />
              </button>
            ),
          },
        ]}
      />
    </Panel>
  );
}

function LinkedRecordDetails({
  record,
  onBack,
}: {
  record: OpsRecord;
  onBack: () => void;
}) {
  const { user, records } = useOps();
  const admin = seesAll(user);
  if (record.kind === "asset")
    return (
      <>
        <button className="btn btn-ghost" onClick={onBack}>
          <ArrowLeft size={16} />
          العودة إلى ملف المسجد
        </button>
        <AssetDetails record={record} />
      </>
    );
  const data = record.data;
  const product = records.find(
    r => r.id === data.productId && r.kind === "product"
  );
  const maxStock =
    data.maxStock ?? product?.data.maxStock ?? data.maxQuantity ?? data.max;
  const alertAt =
    data.alertAt ?? product?.data.alertAt ?? data.alertQuantity ?? data.alert;
  const items =
    record.kind === "supply"
      ? data.lines
      : record.kind === "maintenance"
        ? data.materials
        : data.items;
  const fields: { label: string; value: ReactNode }[] = [
    { label: "رقم السجل", value: text(data.code || record.id) },
    { label: "المؤسسة", value: labelFor(records, record.institutionId) },
    { label: "المسجد", value: labelFor(records, record.mosqueId) },
    {
      label: "المسؤول",
      value: labelFor(records, record.assigneeId, "غير معيّن"),
    },
    {
      label: "تاريخ السجل",
      value: formatDate(record.date || record.createdAt),
    },
    { label: "الموعد المطلوب", value: formatDate(record.dueDate) },
    { label: "تاريخ الإنجاز", value: formatDate(record.completedAt) },
    { label: "آخر تحديث", value: formatDate(record.updatedAt) },
  ];
  if (record.kind === "maintenance")
    fields.push(
      { label: "المقاول", value: text(data.contractor) },
      { label: "المورد", value: text(data.supplier) },
      { label: "المسؤول عن الإجراء التالي", value: text(data.nextResponsible) }
    );
  if (["balance", "movement"].includes(record.kind))
    fields.push(
      {
        label: "المنتج",
        value: labelFor(
          records,
          data.productId,
          record.kind === "balance" ? record.name : "غير محدد"
        ),
      },
      {
        label: "الكمية",
        value: data.quantity == null ? "—" : num(data.quantity),
      },
      { label: "الوحدة", value: text(data.unit || product?.data.unit) }
    );
  if (record.kind === "supply")
    fields.push({ label: "المورد", value: text(data.supplier) });
  if (record.kind === "balance")
    fields.push(
      { label: "حد التنبيه", value: alertAt == null ? "—" : num(alertAt) },
      { label: "الحد الأعلى", value: maxStock == null ? "—" : num(maxStock) },
      { label: "آخر توريد", value: formatDate(data.lastSupply) },
      { label: "آخر صرف", value: formatDate(data.lastIssue) }
    );
  if (record.kind === "movement")
    fields.push(
      { label: "نوع الحركة", value: text(data.type) },
      {
        label: "الرصيد قبل الحركة",
        value: data.before == null ? "—" : num(data.before),
      },
      {
        label: "الرصيد بعد الحركة",
        value: data.after == null ? "—" : num(data.after),
      }
    );
  if (admin && data.cost != null)
    fields.push({ label: "التكلفة", value: money(data.cost) });
  if (admin && data.estimatedCost != null)
    fields.push({
      label: "التكلفة التقديرية",
      value: money(data.estimatedCost),
    });
  if (admin && data.actualCost != null)
    fields.push({ label: "التكلفة الفعلية", value: money(data.actualCost) });
  return (
    <div>
      <button className="btn btn-ghost" onClick={onBack}>
        <ArrowLeft size={16} />
        العودة إلى ملف المسجد
      </button>
      <Panel
        title={record.name}
        action={<StatusBadge status={record.status} />}
      >
        {record.archivedAt && (
          <InfoNotice>
            هذا سجل مؤرشف؛ يُعرض ضمن التاريخ الفعلي للمسجد.
          </InfoNotice>
        )}
        <div className="detail-grid">
          {fields.map(field => (
            <Detail key={field.label} label={field.label}>
              {field.value}
            </Detail>
          ))}
        </div>
        {data.description && <p>{text(data.description)}</p>}
        {data.notes && (
          <Panel title="الملاحظات">
            <p style={{ whiteSpace: "pre-wrap" }}>{text(data.notes)}</p>
          </Panel>
        )}
        {Array.isArray(items) && (
          <Panel title="البنود المسجلة">
            <DataTable
              rows={items}
              columns={[
                {
                  key: "name",
                  label: "البند",
                  render: item =>
                    text(
                      item.name ||
                        item.product ||
                        labelFor(records, item.productId)
                    ),
                },
                {
                  key: "quantity",
                  label: "الكمية",
                  render: item =>
                    item.quantity == null ? "—" : num(item.quantity),
                },
                {
                  key: "unit",
                  label: "الوحدة",
                  render: item =>
                    text(
                      item.unit ||
                        records.find(r => r.id === item.productId)?.data.unit
                    ) || "—",
                },
                ...(admin
                  ? [
                      {
                        key: "cost",
                        label: "التكلفة",
                        render: (item: any) =>
                          item.cost == null ? "—" : money(item.cost),
                      },
                    ]
                  : []),
              ]}
            />
          </Panel>
        )}
        {admin ? (
          <AttachmentBox recordId={record.id} />
        ) : !["supply", "movement"].includes(record.kind) ? (
          <ReadOnlyFiles recordId={record.id} />
        ) : (
          <p className="muted small">
            المرفقات الإدارية والمالية متاحة للمدير فقط.
          </p>
        )}
        <RecordHistory record={record} />
      </Panel>
    </div>
  );
}

function MosqueIndicatorsPanel({ mosqueId }: { mosqueId: string }) {
  const { records, user } = useOps();
  const admin = seesAll(user);
  const ind = useMemo(
    () => mosqueIndicators(records, mosqueId, todayRiyadh()),
    [records, mosqueId]
  );
  return (
    <MosqueIndicatorsView
      ind={ind}
      stockEmpty={
        !admin
          ? "بيانات المخزون للمدير فقط"
          : ind.stock.total
            ? "حدّد «الحد الأعلى» للأصناف من صفحة المخزون"
            : "لا توجد أصناف في مخزون المسجد"
      }
    />
  );
}
function MosqueProfile({
  record,
  onClose,
  onEdit,
  onArchive,
}: {
  record: OpsRecord;
  onClose: () => void;
  onEdit: () => void;
  onArchive: () => void;
}) {
  const { records, user, busy } = useOps();
  const admin = seesAll(user);
  const [tab, setTab] = useState("overview");
  const [selected, setSelected] = useState<OpsRecord | null>(null);
  const linked = records.filter(
    r =>
      r.mosqueId === record.id ||
      (Array.isArray(r.data.mosqueIds) && r.data.mosqueIds.includes(record.id))
  );
  const rows = (kind: string) => linked.filter(r => r.kind === kind);
  const assets = rows("asset");
  const liveAssets = assets.filter(active);
  const warrantyAssets = assets.filter(r => !!dateValue(r.data.warrantyEnd));
  const expiring = liveAssets.filter(r => warranty(r).state === "soon");
  const map = validMapUrl(record.data.mapUrl);
  const workers = readWorkers(record.data.workers);
  const currentRelated = selected
    ? records.find(r => r.id === selected.id) || selected
    : null;
  const tabs = [
    { id: "overview", label: "نظرة عامة" },
    {
      id: "maintenance",
      label: `الصيانة (${num(rows("maintenance").length)})`,
    },
    { id: "inventory", label: "المخزون والتوريد" },
    { id: "visits", label: `الزيارات (${num(rows("visit").length)})` },
    { id: "assets", label: `الأصول (${num(assets.length)})` },
    { id: "warranties", label: "الضمانات" },
  ];
  return (
    <Modal open wide title={record.name} onClose={onClose}>
      {currentRelated ? (
        <LinkedRecordDetails
          record={currentRelated}
          onBack={() => setSelected(null)}
        />
      ) : (
        <>
          <div style={between}>
            <div style={line}>
              <Building2 size={18} className="text-green" />
              <span>
                {labelFor(records, record.institutionId, "المؤسسة غير متاحة")}
              </span>
              <StatusBadge status={record.status} />
            </div>
            {admin && (
              <div className="row-actions">
                <button
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={onEdit}
                >
                  <Pencil size={16} />
                  تعديل الملف
                </button>
                <button
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={onArchive}
                >
                  <Archive size={16} />
                  أرشفة
                </button>
              </div>
            )}
          </div>
          <MosqueIndicatorsPanel mosqueId={record.id} />
          <div
            className="tabs"
            style={{ overflowX: "auto", marginTop: 20 }}
            role="tablist"
            aria-label="أقسام ملف المسجد"
          >
            {tabs.map(item => (
              <button
                key={item.id}
                className={tab === item.id ? "active" : ""}
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div role="tabpanel">
            {tab === "overview" && (
              <>
                <div className="detail-grid" style={{ marginTop: 20 }}>
                  <Detail label="الموقع">{text(record.data.location)}</Detail>
                  <Detail label="جهة التواصل">
                    {text(record.data.contact)}
                  </Detail>
                  <Detail label="الهاتف">{text(record.data.phone)}</Detail>
                  <Detail label="آخر تحديث">
                    {formatDate(record.updatedAt)}
                  </Detail>
                  {record.data.coordinates && (
                    <Detail label="الإحداثيات">
                      <span dir="ltr">
                        {text(record.data.coordinates.lat)},{" "}
                        {text(record.data.coordinates.lng)}
                      </span>
                    </Detail>
                  )}
                </div>
                {map && (
                  <a
                    className="btn btn-secondary"
                    style={{ marginTop: 16 }}
                    href={map}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <MapPin size={16} />
                    عرض الموقع على الخريطة
                    <ExternalLink size={14} />
                  </a>
                )}
                <div style={{ ...cardGrid, marginTop: 20 }}>
                  <Stat
                    label="الأصول المسجلة"
                    value={num(liveAssets.length)}
                    note="السجلات النشطة"
                    icon={<Package size={20} />}
                  />
                  <Stat
                    label="ضمانات تحتاج متابعة"
                    value={num(expiring.length)}
                    note="تنتهي خلال 30 يومًا"
                    icon={<ShieldAlert size={20} />}
                  />
                </div>
                {record.data.notes && (
                  <Panel title="ملاحظات المسجد">
                    <p style={{ whiteSpace: "pre-wrap" }}>
                      {text(record.data.notes)}
                    </p>
                  </Panel>
                )}
                <Panel
                  title="العاملون والتواصل"
                  subtitle="المعلومات المحفوظة في ملف المسجد"
                >
                  <DataTable
                    rows={workers}
                    columns={[
                      { key: "name", label: "الاسم" },
                      { key: "role", label: "الدور" },
                      { key: "contact", label: "التواصل" },
                    ]}
                    emptyTitle="بيانات العاملين غير مسجلة"
                    emptyDescription="لن تُعرض أسماء أو أرقام تواصل حتى تُضاف إلى الملف."
                  />
                </Panel>
                <Panel title="مرفقات ملف المسجد">
                  {admin ? (
                    <AttachmentBox recordId={record.id} />
                  ) : (
                    <ReadOnlyFiles recordId={record.id} />
                  )}
                </Panel>
                <RecordHistory record={record} />
              </>
            )}
            {tab === "maintenance" && (
              <LinkedRecords
                title="طلبات الصيانة"
                rows={rows("maintenance")}
                onSelect={setSelected}
              />
            )}
            {tab === "inventory" && (
              <>
                <LinkedRecords
                  title="أرصدة المخزون الحالية"
                  rows={rows("balance").filter(active)}
                  onSelect={setSelected}
                  inventory
                />
                <LinkedRecords
                  title="التوريدات"
                  rows={rows("supply")}
                  onSelect={setSelected}
                />
                <LinkedRecords
                  title="حركات المخزون"
                  rows={rows("movement")}
                  onSelect={setSelected}
                  inventory
                />
              </>
            )}
            {tab === "visits" && (
              <LinkedRecords
                title="الزيارات الميدانية"
                rows={rows("visit")}
                onSelect={setSelected}
              />
            )}
            {tab === "assets" && (
              <LinkedRecords
                title="الأصول والتجهيزات"
                rows={assets}
                onSelect={setSelected}
                asset
              />
            )}
            {tab === "warranties" && (
              <>
                <InfoNotice>
                  تُحسب حالة الضمان من تاريخ الانتهاء المحفوظ. السجلات المؤرشفة
                  للمرجع فقط ولا تدخل في التنبيهات.
                </InfoNotice>
                <LinkedRecords
                  title="الضمانات المسجلة"
                  rows={warrantyAssets}
                  onSelect={setSelected}
                  asset
                />
              </>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

export function MosquesPage() {
  const { records, user, loading, error, busy, refresh } = useOps();
  const admin = seesAll(user);
  const [search, setSearch] = useState("");
  const [institutionId, setInstitutionId] = useState("");
  const [view, setView] = useState<"cards" | "list">("cards");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<OpsRecord | "new" | null>(null);
  const [manage, setManage] = useState(false);
  const [archiving, setArchiving] = useState<OpsRecord | null>(null);
  const institutions = records.filter(
    r => r.kind === "institution" && active(r)
  );
  const mosques = records.filter(r => r.kind === "mosque" && active(r));
  const selected = records.find(r => r.id === selectedId && active(r));
  const filtered = mosques.filter(
    r =>
      (!institutionId || r.institutionId === institutionId) &&
      (!search.trim() ||
        normalize(
          [
            r.name,
            r.data.location,
            r.data.contact,
            labelFor(records, r.institutionId),
          ].join(" ")
        ).includes(normalize(search)))
  );
  const assetCount = (id: string) =>
    records.filter(r => r.kind === "asset" && active(r) && r.mosqueId === id)
      .length;
  const maintenanceCount = (id: string) =>
    records.filter(
      r =>
        r.kind === "maintenance" &&
        active(r) &&
        r.mosqueId === id &&
        !["مكتمل", "تمت المراجعة"].includes(r.status)
    ).length;
  if (loading) return <Spinner label="جاري تحميل دليل المساجد…" />;
  return (
    <div>
      <PageHead
        eyebrow="دليل التشغيل"
        title="المساجد"
        subtitle="ملف واحد لكل مسجد؛ الموقع والعاملون وكل ما يرتبط بالعناية به."
        action={
          admin && (
            <>
              <button
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => setManage(true)}
              >
                <Building2 size={17} />
                إدارة المؤسسات
              </button>
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={() => setForm("new")}
              >
                <Plus size={17} />
                إضافة مسجد
              </button>
            </>
          )
        }
      />
      {error && (
        <InfoNotice tone="red">
          <span role="alert">{error}</span>
          <button className="btn btn-ghost" onClick={() => void refresh()}>
            إعادة التحميل
          </button>
        </InfoNotice>
      )}
      {!admin && (
        <InfoNotice>
          يعرض الدليل المساجد والسجلات المصرّح لك بالاطلاع عليها فقط.
        </InfoNotice>
      )}
      <div className="stats-grid">
        <Stat
          label="المساجد"
          value={num(mosques.length)}
          note="في نطاق صلاحيتك"
          icon={<Landmark size={22} />}
        />
        <Stat
          label="المؤسسات"
          value={num(institutions.length)}
          note="قابل للتوسع دون حد ثابت"
          icon={<Building2 size={22} />}
        />
        <Stat
          label="المساجد النشطة"
          value={num(mosques.filter(r => r.status === "نشط").length)}
          icon={<MapPin size={22} />}
        />
        <Stat
          label="العاملون المسجلون"
          value={num(
            mosques.reduce(
              (count, r) => count + readWorkers(r.data.workers).length,
              0
            )
          )}
          icon={<Users size={22} />}
        />
      </div>
      <Panel
        title="دليل المساجد"
        subtitle={`عرض ${num(filtered.length)} من ${num(mosques.length)} مسجد`}
        action={
          <div className="tabs" role="group" aria-label="طريقة العرض">
            <button
              className={view === "cards" ? "active" : ""}
              aria-pressed={view === "cards"}
              onClick={() => setView("cards")}
            >
              <LayoutGrid size={16} />
              بطاقات
            </button>
            <button
              className={view === "list" ? "active" : ""}
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
            >
              <List size={16} />
              قائمة
            </button>
          </div>
        }
      >
        <div className="filter-bar">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="اسم المسجد، الموقع أو جهة التواصل…"
          />
          <Field label="المؤسسة">
            <select
              value={institutionId}
              onChange={e => setInstitutionId(e.target.value)}
            >
              <option value="">كل المؤسسات</option>
              {institutions.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
          {(search || institutionId) && (
            <button
              className="btn btn-ghost"
              onClick={() => {
                setSearch("");
                setInstitutionId("");
              }}
            >
              مسح الفلاتر
            </button>
          )}
          {admin && (
            <ExportButton kind="mosque" ids={filtered.map(r => r.id)} />
          )}
        </div>
        {!filtered.length ? (
          <EmptyState
            icon={<Landmark size={28} />}
            title={
              mosques.length
                ? "لا توجد مساجد مطابقة"
                : "دليل المساجد ينتظر أول ملف"
            }
            description={
              mosques.length
                ? "غيّر البحث أو المؤسسة لعرض نتائج أخرى."
                : admin
                  ? "ابدأ بتسجيل المؤسسة والمسجد. ستظهر الصيانة والمخزون والزيارات هنا بعد ربطها بالسجلات الفعلية."
                  : "لا توجد مساجد متاحة ضمن صلاحيتك حاليًا. تواصل مع مسؤول التشغيل للتحقق من التكليف."
            }
            action={
              admin &&
              !mosques.length && (
                <button
                  className="btn btn-primary"
                  onClick={() => setForm("new")}
                >
                  <Plus size={16} />
                  إضافة أول مسجد
                </button>
              )
            }
          />
        ) : view === "cards" ? (
          <div style={cardGrid}>
            {filtered.map(mosque => (
              <Panel
                key={mosque.id}
                title={mosque.name}
                subtitle={labelFor(
                  records,
                  mosque.institutionId,
                  "المؤسسة غير متاحة"
                )}
                action={<StatusBadge status={mosque.status} />}
              >
                <p style={line} className="muted">
                  <MapPin size={17} />
                  {text(mosque.data.location) || "الموقع غير مسجل"}
                </p>
                <p style={line}>
                  <Phone size={16} className="text-green" />
                  {text(mosque.data.contact) ||
                    text(mosque.data.phone) ||
                    "التواصل غير مسجل"}
                </p>
                <div
                  style={{
                    ...between,
                    borderTop: "1px solid var(--border, #e8e9e2)",
                    paddingTop: 14,
                    marginTop: 16,
                  }}
                >
                  <span className="small">
                    {num(assetCount(mosque.id))} أصل ·{" "}
                    {num(maintenanceCount(mosque.id))} طلب صيانة نشط
                  </span>
                  <button
                    className="btn btn-ghost"
                    onClick={() => setSelectedId(mosque.id)}
                  >
                    ملف المسجد
                    <ChevronLeft size={16} />
                  </button>
                </div>
              </Panel>
            ))}
          </div>
        ) : (
          <DataTable
            rows={filtered}
            onRow={r => setSelectedId(r.id)}
            columns={[
              { key: "name", label: "المسجد", render: r => <b>{r.name}</b> },
              {
                key: "institution",
                label: "المؤسسة",
                render: r => labelFor(records, r.institutionId, "غير متاحة"),
              },
              {
                key: "location",
                label: "الموقع",
                render: r => text(r.data.location) || "—",
              },
              {
                key: "contact",
                label: "التواصل",
                render: r => text(r.data.phone || r.data.contact) || "—",
              },
              {
                key: "status",
                label: "الحالة",
                render: r => <StatusBadge status={r.status} />,
              },
              {
                key: "assets",
                label: "الأصول",
                render: r => num(assetCount(r.id)),
              },
              {
                key: "open",
                label: "الملف",
                render: r => (
                  <button
                    className="btn btn-ghost"
                    onClick={e => {
                      e.stopPropagation();
                      setSelectedId(r.id);
                    }}
                  >
                    فتح
                    <ChevronLeft size={15} />
                  </button>
                ),
              },
            ]}
          />
        )}
      </Panel>
      {manage && admin && (
        <InstitutionsManager onClose={() => setManage(false)} />
      )}
      {form && admin && (
        <MosqueForm
          record={form === "new" ? undefined : form}
          onClose={() => setForm(null)}
          onSaved={r => {
            setForm(null);
            setSelectedId(r.id);
          }}
        />
      )}
      {selected && !form && !archiving && (
        <MosqueProfile
          key={selected.id}
          record={selected}
          onClose={() => setSelectedId(null)}
          onEdit={() => setForm(selected)}
          onArchive={() => setArchiving(selected)}
        />
      )}
      {archiving && admin && (
        <ArchiveDialog
          record={archiving}
          onClose={() => setArchiving(null)}
          onArchived={() => {
            setArchiving(null);
            setSelectedId(null);
          }}
        />
      )}
    </div>
  );
}

function AssetForm({
  record,
  onClose,
  onSaved,
}: {
  record?: OpsRecord;
  onClose: () => void;
  onSaved: (record: OpsRecord) => void;
}) {
  const { records, save, busy } = useOps();
  const action = useRegistryAction();
  const institutions = records.filter(
    r => r.kind === "institution" && active(r)
  );
  const mosques = records.filter(r => r.kind === "mosque" && active(r));
  const [institutionId, setInstitutionId] = useState(
    record?.institutionId || ""
  );
  const [mosqueId, setMosqueId] = useState(record?.mosqueId || "");
  const [name, setName] = useState(record?.name || "");
  const [area, setArea] = useState(text(record?.data.area));
  const [type, setType] = useState(text(record?.data.type));
  const [quantity, setQuantity] = useState(text(record?.data.quantity ?? 1));
  const [assetCode, setAssetCode] = useState(text(record?.data.assetCode));
  const [installDate, setInstallDate] = useState(
    dateValue(record?.data.installDate)
  );
  const [contractor, setContractor] = useState(text(record?.data.contractor));
  const [invoice, setInvoice] = useState(text(record?.data.invoice));
  const [months, setMonths] = useState(text(record?.data.warrantyMonths));
  const [serial, setSerial] = useState(text(record?.data.serial));
  const [location, setLocation] = useState(text(record?.data.location));
  const [notes, setNotes] = useState(text(record?.data.notes));
  const calculated = warrantyEndDate(installDate, months);
  const [datesTouched, setDatesTouched] = useState(false);
  const endDate = datesTouched
    ? calculated
    : calculated ||
      (Number(months) === 0 && months !== ""
        ? ""
        : dateValue(record?.data.warrantyEnd));
  const availableMosques = mosques.filter(
    r => r.institutionId === institutionId
  );
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const result = await action.execute(async () => {
      if (!name.trim()) throw new Error("أدخل اسم الأصل.");
      if (
        !institutions.some(r => r.id === institutionId) ||
        !availableMosques.some(r => r.id === mosqueId)
      )
        throw new Error("اختر مؤسسة ومسجدًا تابعًا لها.");
      if (!AREAS.includes(area) || !ASSET_TYPES.includes(type))
        throw new Error("اختر المنطقة والنوع من التصنيفات المعتمدة.");
      if (!Number.isInteger(Number(quantity)) || Number(quantity) <= 0)
        throw new Error("عدد الأصل يجب أن يكون عددًا صحيحًا أكبر من صفر.");
      if (!assetCode.trim())
        throw new Error("أدخل الرقم التعريفي الفريد للأصل.");
      if (
        records.some(
          r =>
            r.kind === "asset" &&
            r.id !== record?.id &&
            normalize(text(r.data.assetCode)) === normalize(assetCode)
        )
      )
        throw new Error(
          "الرقم التعريفي مستخدم في سجل أصل آخر، بما في ذلك الأرشيف. اختر رقمًا فريدًا."
        );
      if (installDate && !dateValue(installDate))
        throw new Error("تاريخ التركيب غير صالح.");
      if (
        months !== "" &&
        (!Number.isInteger(Number(months)) ||
          Number(months) < 0 ||
          Number(months) > 1200)
      )
        throw new Error("مدة الضمان عدد صحيح من 0 إلى 1200 شهر.");
      if (months !== "" && Number(months) > 0 && !installDate)
        throw new Error("أدخل تاريخ التركيب لحساب تاريخ انتهاء الضمان.");
      return save({
        kind: "asset",
        id: record?.id,
        name: name.trim(),
        institutionId,
        mosqueId,
        status: record?.status || "نشط",
        date: installDate || null,
        data: {
          ...record?.data,
          area,
          type,
          quantity: Number(quantity),
          assetCode: assetCode.trim(),
          installDate: installDate || null,
          contractor: contractor.trim(),
          invoice: invoice.trim(),
          warrantyMonths: months === "" ? null : Number(months),
          warrantyEnd: endDate || null,
          serial: serial.trim(),
          location: location.trim(),
          notes: notes.trim(),
        },
      });
    });
    if (result.ok) onSaved(result.value as OpsRecord);
  }
  return (
    <Modal
      open
      wide
      title={record ? "تعديل الأصل والضمان" : "تسجيل أصل جديد"}
      onClose={() => {
        if (!action.pending) onClose();
      }}
    >
      <form onSubmit={submit}>
        <div className="section-label">01 / مكان الأصل</div>
        <div className="form-grid">
          <Field label="المؤسسة" required>
            <select
              required
              value={institutionId}
              onChange={e => {
                setInstitutionId(e.target.value);
                setMosqueId("");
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
          <Field label="المسجد" required>
            <select
              required
              disabled={!institutionId}
              value={mosqueId}
              onChange={e => setMosqueId(e.target.value)}
            >
              <option value="">اختر المسجد</option>
              {availableMosques.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="المنطقة" required>
            <select
              required
              value={area}
              onChange={e => setArea(e.target.value)}
            >
              <option value="">اختر المنطقة</option>
              {AREAS.map(value => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </Field>
          <Field label="موضع الأصل بالتحديد">
            <input
              value={location}
              onChange={e => setLocation(e.target.value)}
              placeholder="وصف الموقع داخل المنطقة، عند توفره"
            />
          </Field>
        </div>
        <div className="section-label">02 / بيانات الأصل</div>
        <div className="form-grid">
          <Field label="اسم الأصل" required>
            <input
              required
              maxLength={180}
              value={name}
              onChange={e => setName(e.target.value)}
            />
          </Field>
          <Field label="النوع" required>
            <select
              required
              value={type}
              onChange={e => setType(e.target.value)}
            >
              <option value="">اختر النوع</option>
              {ASSET_TYPES.map(value => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </Field>
          <Field label="العدد" required>
            <input
              type="number"
              required
              min={1}
              step={1}
              value={quantity}
              onChange={e => setQuantity(e.target.value)}
            />
          </Field>
          <Field
            label="الرقم التعريفي للأصل"
            required
            hint="فريد على مستوى السجلات؛ لا يتكرر عند الأرشفة."
          >
            <input
              required
              dir="ltr"
              maxLength={100}
              value={assetCode}
              onChange={e => setAssetCode(e.target.value)}
            />
          </Field>
          <Field label="الرقم التسلسلي">
            <input
              dir="ltr"
              value={serial}
              onChange={e => setSerial(e.target.value)}
            />
          </Field>
          <Field label="المقاول">
            <input
              value={contractor}
              onChange={e => setContractor(e.target.value)}
            />
          </Field>
          <Field label="رقم / مرجع الفاتورة">
            <input value={invoice} onChange={e => setInvoice(e.target.value)} />
          </Field>
        </div>
        <div className="section-label">03 / التركيب والضمان</div>
        <div className="form-grid">
          <Field label="تاريخ التركيب">
            <input
              type="date"
              value={installDate}
              onChange={e => {
                setDatesTouched(true);
                setInstallDate(e.target.value);
              }}
            />
          </Field>
          <Field
            label="مدة الضمان بالأشهر"
            hint="اتركها فارغة إذا لم تتوفر الوثيقة؛ 0 يعني دون ضمان."
          >
            <input
              type="number"
              min={0}
              max={1200}
              step={1}
              value={months}
              onChange={e => {
                setDatesTouched(true);
                setMonths(e.target.value);
              }}
            />
          </Field>
          <Field
            label="تاريخ انتهاء الضمان"
            hint="يُحسب من التركيب والمدة، مع مراعاة آخر يوم في الشهر."
          >
            <input type="date" readOnly value={endDate} aria-readonly="true" />
          </Field>
          <Field label="ملاحظات الأصل">
            <textarea
              rows={3}
              value={notes}
              onChange={e => setNotes(e.target.value)}
            />
          </Field>
        </div>
        {record ? (
          <Panel
            title="الفاتورة والمستندات الأصلية"
            subtitle="المرفقات محفوظة مع الأصل ولا تُستبدل عند التعديل."
          >
            <AttachmentBox recordId={record.id} />
          </Panel>
        ) : (
          <InfoNotice>
            بعد حفظ الأصل، يفتح ملفه لإرفاق الفاتورة والوثائق الأصلية في التخزين
            الدائم.
          </InfoNotice>
        )}
        {action.error && (
          <p className="error-text" role="alert">
            {action.error}
          </p>
        )}
        <div className="form-actions">
          <button
            className="btn btn-primary"
            disabled={
              busy || action.pending || !institutions.length || !mosques.length
            }
          >
            {action.pending ? "جاري الحفظ…" : "حفظ الأصل والضمان"}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={action.pending}
            onClick={onClose}
          >
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AssetDetails({ record }: { record: OpsRecord }) {
  const { records, user } = useOps();
  const admin = seesAll(user);
  const [selectedMaintenanceId, setSelectedMaintenanceId] = useState<
    string | null
  >(null);
  const maintenance = records.filter(
    r =>
      r.kind === "maintenance" &&
      (r.data.assetId === record.id ||
        (Array.isArray(r.data.assetIds) && r.data.assetIds.includes(record.id)))
  );
  const selectedMaintenance = maintenance.find(
    r => r.id === selectedMaintenanceId
  );
  if (selectedMaintenance)
    return (
      <LinkedRecordDetails
        record={selectedMaintenance}
        onBack={() => setSelectedMaintenanceId(null)}
      />
    );
  return (
    <>
      <Panel
        title={record.name}
        subtitle={`${labelFor(records, record.institutionId)} ← ${labelFor(records, record.mosqueId)} ← ${text(record.data.area) || "المنطقة غير مسجلة"}`}
        action={<WarrantyBadge record={record} />}
      >
        {record.archivedAt && (
          <InfoNotice>
            هذا أصل مؤرشف. تبقى بياناته ومرفقاته وسجل صيانته محفوظة للمرجع.
          </InfoNotice>
        )}
        <div className="detail-grid">
          <Detail label="الرقم التعريفي">
            <span dir="ltr">{text(record.data.assetCode)}</span>
          </Detail>
          <Detail label="النوع">{text(record.data.type)}</Detail>
          <Detail label="العدد">
            {record.data.quantity == null ? "—" : num(record.data.quantity)}
          </Detail>
          <Detail label="الموضع">{text(record.data.location)}</Detail>
          <Detail label="الرقم التسلسلي">
            <span dir="ltr">{text(record.data.serial)}</span>
          </Detail>
          <Detail label="تاريخ التركيب">
            {formatDate(record.data.installDate)}
          </Detail>
          <Detail label="مدة الضمان">
            {record.data.warrantyMonths == null
              ? "غير مسجلة"
              : `${num(record.data.warrantyMonths)} شهر`}
          </Detail>
          <Detail label="انتهاء الضمان">
            {formatDate(record.data.warrantyEnd)}
          </Detail>
          <Detail label="المقاول">{text(record.data.contractor)}</Detail>
          {admin && (
            <Detail label="مرجع الفاتورة">{text(record.data.invoice)}</Detail>
          )}
          <Detail label="آخر تحديث">{formatDate(record.updatedAt)}</Detail>
          <Detail label="الحالة">
            <StatusBadge status={record.status} />
          </Detail>
        </div>
        {record.data.notes && (
          <Panel title="ملاحظات الأصل">
            <p style={{ whiteSpace: "pre-wrap" }}>{text(record.data.notes)}</p>
          </Panel>
        )}
        {warranty(record).state === "soon" && !record.archivedAt && (
          <InfoNotice tone="amber">
            هذا الضمان يستحق المتابعة خلال 30 يومًا. يُشتق التنبيه من سجل الأصل
            نفسه دون إنشاء أحداث أو تواريخ افتراضية.
          </InfoNotice>
        )}
        {warranty(record).state === "expired" && (
          <InfoNotice>
            انتهى الضمان بتاريخ {formatDate(record.data.warrantyEnd)}. راجع
            وثيقة الضمان قبل تكليف أعمال جديدة.
          </InfoNotice>
        )}
      </Panel>
      <Panel
        title="الصيانة المرتبطة بالأصل"
        subtitle="الطلبات المرتبطة بمعرف هذا الأصل فقط"
      >
        <DataTable
          rows={maintenance}
          onRow={r => setSelectedMaintenanceId(r.id)}
          emptyTitle="لا توجد صيانة مرتبطة بهذا الأصل"
          emptyDescription="عند ربط طلب صيانة بهذا الأصل، يظهر الطلب الفعلي هنا."
          columns={[
            { key: "name", label: "الطلب" },
            {
              key: "status",
              label: "الحالة",
              render: r => <StatusBadge status={r.status} />,
            },
            {
              key: "date",
              label: "تاريخ الطلب",
              render: r => formatDate(r.date || r.createdAt),
            },
            {
              key: "description",
              label: "الوصف",
              render: r => text(r.data.description) || "—",
            },
            {
              key: "open",
              label: "التفاصيل",
              render: r => (
                <button
                  className="btn btn-ghost"
                  onClick={e => {
                    e.stopPropagation();
                    setSelectedMaintenanceId(r.id);
                  }}
                >
                  فتح
                  <ChevronLeft size={15} />
                </button>
              ),
            },
          ]}
        />
      </Panel>
      {admin && (
        <Panel
          title="الفاتورة والمرفقات"
          subtitle="ارفع أصل الفاتورة ووثائق التركيب والضمان."
        >
          <AttachmentBox recordId={record.id} />
        </Panel>
      )}
      {!admin && (
        <p className="muted small">
          الفواتير والمرفقات المالية وإجراءات الإدارة متاحة للمدير فقط.
        </p>
      )}
      <RecordHistory record={record} />
    </>
  );
}

export function AssetsPage() {
  const { records, user, loading, error, busy, refresh } = useOps();
  const admin = seesAll(user);
  const [search, setSearch] = useState("");
  const [institutionId, setInstitutionId] = useState("");
  const [mosqueId, setMosqueId] = useState("");
  const [area, setArea] = useState("");
  const [warrantyFilter, setWarrantyFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<OpsRecord | "new" | null>(null);
  const [archiving, setArchiving] = useState<OpsRecord | null>(null);
  const institutions = records.filter(
    r => r.kind === "institution" && active(r)
  );
  const mosques = records.filter(
    r =>
      r.kind === "mosque" &&
      active(r) &&
      (!institutionId || r.institutionId === institutionId)
  );
  const assets = records.filter(r => r.kind === "asset" && active(r));
  const filtered = assets.filter(
    r =>
      (!institutionId || r.institutionId === institutionId) &&
      (!mosqueId || r.mosqueId === mosqueId) &&
      (!area || r.data.area === area) &&
      (!warrantyFilter || warranty(r).state === warrantyFilter) &&
      (!search.trim() ||
        normalize(
          [
            r.data.assetCode,
            r.name,
            r.data.serial,
            r.data.type,
            labelFor(records, r.mosqueId),
          ].join(" ")
        ).includes(normalize(search)))
  );
  const selected = records.find(r => r.id === selectedId && active(r));
  const institutionGroups = Array.from(
    new Set(filtered.map(r => r.institutionId))
  );
  const hasFilters = !!(
    search ||
    institutionId ||
    mosqueId ||
    area ||
    warrantyFilter
  );
  function reset() {
    setSearch("");
    setInstitutionId("");
    setMosqueId("");
    setArea("");
    setWarrantyFilter("");
  }
  if (loading) return <Spinner label="جاري تحميل الأصول والضمانات…" />;
  return (
    <div>
      <PageHead
        eyebrow="حصر التجهيزات"
        title="الأصول والضمانات"
        subtitle="المؤسسة ← المسجد ← المنطقة ← الأصل. معرفة واضحة بالمكان والحالة وموعد الضمان."
        action={
          admin && (
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() => setForm("new")}
            >
              <Plus size={17} />
              تسجيل أصل
            </button>
          )
        }
      />
      {error && (
        <InfoNotice tone="red">
          <span role="alert">{error}</span>
          <button className="btn btn-ghost" onClick={() => void refresh()}>
            إعادة التحميل
          </button>
        </InfoNotice>
      )}
      <div className="stats-grid">
        <Stat
          label="سجلات الأصول"
          value={num(assets.length)}
          note={`${num(assets.reduce((count, r) => count + (Number(r.data.quantity) || 0), 0))} وحدة مسجلة`}
          icon={<Package size={22} />}
        />
        <Stat
          label="ضمانات سارية"
          value={num(
            assets.filter(r => ["valid", "soon"].includes(warranty(r).state))
              .length
          )}
          icon={<ShieldCheck size={22} />}
        />
        <Stat
          label="تنتهي خلال 30 يومًا"
          value={num(assets.filter(r => warranty(r).state === "soon").length)}
          icon={<ShieldAlert size={22} />}
          tone="amber"
        />
        <Stat
          label="ضمانات منتهية"
          value={num(
            assets.filter(r => warranty(r).state === "expired").length
          )}
          icon={<ShieldX size={22} />}
          tone="red"
        />
      </div>
      <Panel
        title="سجل الأصول"
        subtitle={`${num(filtered.length)} سجل ضمن النتائج الحالية`}
        action={
          admin && <ExportButton kind="asset" ids={filtered.map(r => r.id)} />
        }
      >
        <div className="filter-bar">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder="الرقم التعريفي، اسم الأصل أو الرقم التسلسلي…"
          />
          <Field label="المؤسسة">
            <select
              value={institutionId}
              onChange={e => {
                setInstitutionId(e.target.value);
                setMosqueId("");
              }}
            >
              <option value="">كل المؤسسات</option>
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
              <option value="">كل المساجد</option>
              {mosques.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="المنطقة">
            <select value={area} onChange={e => setArea(e.target.value)}>
              <option value="">كل المناطق</option>
              {AREAS.map(value => (
                <option key={value}>{value}</option>
              ))}
            </select>
          </Field>
          <Field label="حالة الضمان">
            <select
              value={warrantyFilter}
              onChange={e => setWarrantyFilter(e.target.value)}
            >
              <option value="">جميع الضمانات</option>
              <option value="soon">ينتهي خلال 30 يومًا</option>
              <option value="expired">منتهي</option>
              <option value="valid">ساري لأكثر من 30 يومًا</option>
              <option value="none">غير مسجل</option>
            </select>
          </Field>
          {hasFilters && (
            <button className="btn btn-ghost" onClick={reset}>
              مسح الفلاتر
            </button>
          )}
        </div>
        {!filtered.length ? (
          <EmptyState
            icon={<Package size={28} />}
            title={assets.length ? "لا توجد أصول مطابقة" : "لم تُسجل أصول بعد"}
            description={
              assets.length
                ? "جرّب رقمًا آخر أو وسّع نطاق التصفية."
                : admin
                  ? "سجّل التجهيزات المتوفرة فعليًا واربطها بموقعها. لا تُضاف أصول أو ضمانات افتراضية."
                  : "لا توجد أصول مسجلة ضمن المساجد المتاحة لك."
            }
            action={
              admin &&
              !assets.length && (
                <button
                  className="btn btn-primary"
                  onClick={() => setForm("new")}
                >
                  <Plus size={16} />
                  تسجيل أول أصل
                </button>
              )
            }
          />
        ) : (
          institutionGroups.map(groupId => {
            const institutionAssets = filtered.filter(
              r => r.institutionId === groupId
            );
            const mosqueGroups = Array.from(
              new Set(institutionAssets.map(r => r.mosqueId))
            );
            return (
              <details
                className="panel"
                key={groupId || "unlinked"}
                open
                style={{ padding: 18, marginTop: 18 }}
              >
                <summary style={{ cursor: "pointer" }}>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    <Building2 className="text-green" size={19} />
                    <b>{labelFor(records, groupId, "المؤسسة غير متاحة")}</b>
                    <span className="muted small">
                      {num(institutionAssets.length)} سجل أصل
                    </span>
                  </span>
                </summary>
                {mosqueGroups.map(groupMosqueId => {
                  const mosqueAssets = institutionAssets.filter(
                    r => r.mosqueId === groupMosqueId
                  );
                  const areaGroups = Array.from(
                    new Set(mosqueAssets.map(r => text(r.data.area)))
                  );
                  return (
                    <details
                      key={groupMosqueId || "unlinked"}
                      open
                      style={{
                        paddingInlineStart: 12,
                        marginTop: 18,
                        borderInlineStart: "2px solid var(--border, #e8e9e2)",
                      }}
                    >
                      <summary style={{ cursor: "pointer" }}>
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 8,
                          }}
                        >
                          <Landmark size={17} />
                          <b>
                            {labelFor(
                              records,
                              groupMosqueId,
                              "المسجد غير متاح"
                            )}
                          </b>
                          <span className="muted small">
                            {num(mosqueAssets.length)} سجل
                          </span>
                        </span>
                      </summary>
                      {areaGroups.map(groupArea => (
                        <section
                          key={groupArea || "unassigned"}
                          style={{ marginTop: 18 }}
                          aria-label={groupArea || "المنطقة غير مسجلة"}
                        >
                          <div className="section-label" style={line}>
                            <MapPin size={14} />
                            {groupArea || "المنطقة غير مسجلة"}
                          </div>
                          <DataTable
                            rows={mosqueAssets.filter(
                              r => text(r.data.area) === groupArea
                            )}
                            onRow={r => setSelectedId(r.id)}
                            columns={[
                              {
                                key: "name",
                                label: "الأصل",
                                render: r => (
                                  <>
                                    <b>{r.name}</b>
                                    <small
                                      className="muted"
                                      style={{ display: "block" }}
                                    >
                                      {text(r.data.type)}
                                    </small>
                                  </>
                                ),
                              },
                              {
                                key: "assetCode",
                                label: "الرقم التعريفي",
                                render: r => (
                                  <span
                                    dir="ltr"
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: 5,
                                    }}
                                  >
                                    <Hash size={13} />
                                    {text(r.data.assetCode) || "غير مسجل"}
                                  </span>
                                ),
                              },
                              {
                                key: "quantity",
                                label: "العدد",
                                render: r =>
                                  r.data.quantity == null
                                    ? "—"
                                    : num(r.data.quantity),
                              },
                              {
                                key: "installDate",
                                label: "التركيب",
                                render: r => formatDate(r.data.installDate),
                              },
                              {
                                key: "warranty",
                                label: "الضمان",
                                render: r => (
                                  <>
                                    <WarrantyBadge record={r} />
                                    <small
                                      className="muted"
                                      style={{ display: "block", marginTop: 4 }}
                                    >
                                      {formatDate(r.data.warrantyEnd)}
                                    </small>
                                  </>
                                ),
                              },
                              {
                                key: "open",
                                label: "الإجراء",
                                render: r => (
                                  <button
                                    className="btn btn-ghost"
                                    onClick={event => {
                                      event.stopPropagation();
                                      setSelectedId(r.id);
                                    }}
                                  >
                                    ملف الأصل
                                    <ChevronLeft size={15} />
                                  </button>
                                ),
                              },
                            ]}
                          />
                        </section>
                      ))}
                    </details>
                  );
                })}
              </details>
            );
          })
        )}
      </Panel>
      <InfoNotice>
        تُستمد متابعة انتهاء الضمان من تاريخ الأصل المحفوظ؛ السجلات المؤرشفة لا
        تدخل في المؤشرات. الضمان غير المسجل لا يُعتبر ساريًا.
      </InfoNotice>
      {form && admin && (
        <AssetForm
          record={form === "new" ? undefined : form}
          onClose={() => setForm(null)}
          onSaved={r => {
            setForm(null);
            setSelectedId(r.id);
          }}
        />
      )}
      {selected && !form && !archiving && (
        <Modal open wide title="ملف الأصل" onClose={() => setSelectedId(null)}>
          {admin && (
            <div className="row-actions" style={{ marginBottom: 18 }}>
              <button
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => setForm(selected)}
              >
                <Pencil size={16} />
                تعديل الأصل
              </button>
              <button
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => setArchiving(selected)}
              >
                <Archive size={16} />
                أرشفة
              </button>
            </div>
          )}
          <AssetDetails record={selected} />
        </Modal>
      )}
      {archiving && admin && (
        <ArchiveDialog
          record={archiving}
          onClose={() => setArchiving(null)}
          onArchived={() => {
            setArchiving(null);
            setSelectedId(null);
          }}
        />
      )}
    </div>
  );
}
