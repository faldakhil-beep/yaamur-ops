import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearch } from "wouter";
import { CheckCircle2, ImagePlus, Lightbulb, Send, Trash2 } from "lucide-react";
import { DEVELOPMENT_STATUSES, maintenanceStatusLabel, type OpsRecord } from "@shared/ops";
import { useOps } from "@/contexts/OpsContext";
import { isReadOnlyAccount, seesAll } from "@/lib/access";
import { api } from "@/lib/ops-api";
import {
  AttachmentBox,
  DataTable,
  EmptyState,
  Field,
  InfoNotice,
  Modal,
  PageHead,
  Panel,
  SearchBox,
  Spinner,
  StatusBadge,
  formatDate,
} from "@/components/ops/ui";
import { toJpegBase64 } from "./RequestMaintenance";

/** Development requests: ideas and improvements, not maintenance (owner request 2026-12-28). */
const MAX_PHOTOS = 5;
const failure = (e: unknown, text: string) => (e instanceof Error && e.message ? e.message : text);
const history = (r: OpsRecord): { status: string; note: string; at: string }[] =>
  Array.isArray(r.data.history) ? r.data.history : [];
/** The association's answers, newest first (the first entry is the submission itself). */
const answers = (r: OpsRecord) => history(r).slice(1).reverse();

/** The institution account's tab: a form with optional photos, and its earlier requests. */
export function InstitutionDevelopment({ mosques }: { mosques: { id: string; name: string }[] }) {
  const { records, refresh } = useOps();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [mosqueId, setMosqueId] = useState("");
  const [photos, setPhotos] = useState<{ file: File; preview: string }[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const list = records
    .filter(r => r.kind === "development")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (lock.current) return;
    setError("");
    setMessage("");
    if (!title.trim() || !description.trim()) return setError("اكتب عنوان الطلب وتفاصيله.");
    lock.current = true;
    setSending(true);
    try {
      const created = await api.submitDevelopment({
        title: title.trim(),
        description: description.trim(),
        mosqueId: mosqueId || null,
      });
      let failed = 0;
      for (const [i, p] of photos.entries())
        try {
          await api.upload({
            recordId: created.id,
            fileName: `صورة-${i + 1}.jpg`,
            mimeType: "image/jpeg",
            base64: await toJpegBase64(p.file),
          });
        } catch {
          failed++;
        }
      photos.forEach(p => URL.revokeObjectURL(p.preview));
      setTitle("");
      setDescription("");
      setMosqueId("");
      setPhotos([]);
      setMessage("وصل طلبك إلى الجمعية، وستظهر حالته والرد عليه أدناه.");
      if (failed) setError(`رُفع الطلب، لكن تعذر رفع ${failed} من الصور. يمكنك إضافتها من تفاصيل الطلب أدناه.`);
      await refresh();
    } catch (e2) {
      setError(failure(e2, "تعذر رفع الطلب، حاول مرة أخرى."));
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  return (
    <>
      <Panel
        title="رفع طلب تطويري"
        subtitle="لأفكار التطوير والتحسين في مساجدكم. أعطال الصيانة تُتابَع في قسم المساجد."
      >
        <form onSubmit={e => void submit(e)}>
          <fieldset disabled={sending} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <Field label="عنوان الطلب" required>
              <input
                value={title}
                required
                maxLength={200}
                placeholder="مثال: إضافة مظلات في الساحة الخارجية"
                onChange={e => setTitle(e.target.value)}
              />
            </Field>
            <Field label="تفاصيل الطلب" required>
              <textarea
                rows={5}
                value={description}
                required
                maxLength={5000}
                placeholder="ما المطلوب؟ وما الفائدة المتوقعة منه؟"
                onChange={e => setDescription(e.target.value)}
              />
            </Field>
            {mosques.length > 0 && (
              <Field label="المسجد (اختياري)">
                <select value={mosqueId} onChange={e => setMosqueId(e.target.value)}>
                  <option value="">عام لكل المساجد</option>
                  {mosques.map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <div className="field">
              <span>صور (اختياري، حتى {MAX_PHOTOS})</span>
              <div>
                <label className="btn btn-secondary" style={{ cursor: "pointer" }}>
                  <ImagePlus size={17} /> إضافة صور
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={e => {
                      const picked = Array.from(e.target.files ?? []).filter(f => f.type.startsWith("image/"));
                      setPhotos(c =>
                        [...c, ...picked.map(file => ({ file, preview: URL.createObjectURL(file) }))].slice(
                          0,
                          MAX_PHOTOS
                        )
                      );
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
            </div>
            {photos.length > 0 && (
              <div className="dev-photos">
                {photos.map((p, i) => (
                  <div key={p.preview}>
                    <img src={p.preview} alt={`صورة ${i + 1}`} />
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`حذف الصورة ${i + 1}`}
                      onClick={() =>
                        setPhotos(c => {
                          URL.revokeObjectURL(c[i].preview);
                          return c.filter((_, j) => j !== i);
                        })
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
            {message && <InfoNotice tone="green">{message}</InfoNotice>}
            <button className="btn btn-primary" style={{ width: "100%", marginTop: 8 }}>
              <Send size={17} /> {sending ? "جارٍ رفع الطلب…" : "رفع الطلب"}
            </button>
          </fieldset>
        </form>
      </Panel>
      <Panel title="طلباتنا التطويرية">
        {list.length ? (
          <div className="dev-list">
            {list.map(r => (
              <details key={r.id}>
                <summary>
                  <span>
                    <b>{r.name}</b>
                    <small className="muted">
                      {formatDate(r.date)}
                      {r.mosqueId ? ` · ${mosques.find(m => m.id === r.mosqueId)?.name ?? ""}` : ""}
                    </small>
                  </span>
                  <StatusBadge status={r.status} />
                </summary>
                <p style={{ whiteSpace: "pre-wrap" }}>{r.data.description}</p>
                <Answers record={r} />
                <AttachmentBox recordId={r.id} readOnly={r.status !== "جديد"} label="إضافة صور للطلب" />
              </details>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Lightbulb size={26} />}
            title="لا توجد طلبات تطويرية بعد"
            description="ستظهر هنا الطلبات التي ترفعونها وحالتها ورد الجمعية عليها."
          />
        )}
      </Panel>
    </>
  );
}

function Answers({ record }: { record: OpsRecord }) {
  const list = answers(record);
  if (!list.length) return null;
  return (
    <ul className="dev-answers">
      {list.map((h, i) => (
        <li key={i}>
          <StatusBadge status={h.status} /> <span>{h.note}</span>
          <small className="muted">{formatDate(h.at)}</small>
        </li>
      ))}
    </ul>
  );
}

/** Admin (and the executive, viewing): every institution's development requests. */
export function DevelopmentPage() {
  const { records, user, loading } = useOps();
  const search = useSearch();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [institutionId, setInstitutionId] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(search).get("record");
    if (id) setOpenId(id);
  }, [search]);
  if (loading) return <Spinner />;
  if (!seesAll(user))
    return <EmptyState title="هذه الصفحة لمسؤول التشغيل" description="الطلبات التطويرية تُرفع من حسابات المؤسسات." />;
  const nameOf = (id: string | null) => records.find(r => r.id === id)?.name || "—";
  const all = records.filter(r => r.kind === "development" && !r.archivedAt);
  const rows = all
    .filter(
      r =>
        (!status || r.status === status) &&
        (!institutionId || r.institutionId === institutionId) &&
        `${r.name} ${r.data.description} ${nameOf(r.institutionId)} ${nameOf(r.mosqueId)}`.includes(query.trim())
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const open = all.find(r => r.id === openId);
  return (
    <div className="page-grid">
      <PageHead
        eyebrow="المؤسسات"
        title="الطلبات التطويرية"
        subtitle="أفكار التطوير التي ترفعها المؤسسات من حساباتها، منفصلة عن طلبات الصيانة."
      />
      <Panel title={`الطلبات (${rows.length})`}>
        <div className="filter-bar">
          <SearchBox value={query} onChange={setQuery} placeholder="العنوان أو المؤسسة أو المسجد" />
          <select aria-label="المؤسسة" value={institutionId} onChange={e => setInstitutionId(e.target.value)}>
            <option value="">كل المؤسسات</option>
            {records
              .filter(r => r.kind === "institution" && !r.archivedAt)
              .map(i => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
          </select>
          <select aria-label="الحالة" value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">كل الحالات</option>
            {DEVELOPMENT_STATUSES.map(s => (
              <option key={s} value={s}>
                {maintenanceStatusLabel(s)}
              </option>
            ))}
          </select>
        </div>
        <DataTable
          rows={rows}
          pageSize={25}
          onRow={r => setOpenId(r.id)}
          emptyTitle="لا توجد طلبات تطويرية"
          emptyDescription="تظهر هنا فور رفعها من حساب المؤسسة."
          columns={[
            { key: "name", label: "الطلب", render: r => <b>{r.name}</b> },
            { key: "institution", label: "المؤسسة", render: r => nameOf(r.institutionId) },
            { key: "mosque", label: "المسجد", render: r => (r.mosqueId ? nameOf(r.mosqueId) : "عام") },
            { key: "date", label: "التاريخ", render: r => formatDate(r.date) },
            { key: "status", label: "الحالة", render: r => <StatusBadge status={r.status} /> },
          ]}
        />
      </Panel>
      <Modal open={!!open} wide title={open?.name ?? ""} onClose={() => setOpenId(null)}>
        {open && (
          <>
            <div className="record-summary">
              <StatusBadge status={open.status} />
              <span>
                {nameOf(open.institutionId)} · {open.mosqueId ? nameOf(open.mosqueId) : "عام لكل المساجد"} ·{" "}
                {formatDate(open.date)}
              </span>
            </div>
            <p style={{ whiteSpace: "pre-wrap" }}>{open.data.description}</p>
            {!isReadOnlyAccount(user) && <AnswerForm key={open.id + open.status} record={open} />}
            <Answers record={open} />
            <AttachmentBox recordId={open.id} readOnly={isReadOnlyAccount(user)} />
          </>
        )}
      </Modal>
    </div>
  );
}

function AnswerForm({ record }: { record: OpsRecord }) {
  const { transition, busy } = useOps();
  const options = DEVELOPMENT_STATUSES.filter(s => s !== record.status && s !== "جديد");
  const [status, setStatus] = useState(options[0]);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  return (
    <form
      className="status-changer"
      onSubmit={e => {
        e.preventDefault();
        if (!note.trim()) return setError("اكتب الرد الذي يظهر للمؤسسة.");
        setError("");
        transition({ id: record.id, status, note: note.trim() }).catch(e2 =>
          setError(failure(e2, "تعذر حفظ الرد"))
        );
      }}
    >
      <p className="section-label">تحديث الحالة والرد</p>
      <div className="status-options" role="radiogroup" aria-label="الحالة الجديدة">
        {options.map(s => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={status === s}
            className={"status-option" + (status === s ? " active" : "") + (s === "معتذر عنه" ? " reject" : "")}
            onClick={() => setStatus(s)}
          >
            {s}
          </button>
        ))}
      </div>
      <Field label="الرد (يظهر للمؤسسة)" required>
        <textarea rows={2} required maxLength={5000} value={note} onChange={e => setNote(e.target.value)} />
      </Field>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <button className="btn btn-primary" disabled={busy}>
        <CheckCircle2 size={16} /> حفظ الرد
      </button>
    </form>
  );
}
