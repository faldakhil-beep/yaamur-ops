import {
  EMPTY_FILTER,
  FilterResult,
  MaintenanceFilterBar,
  matchesRequest,
  type RequestFilter,
} from "@/components/ops/MaintenanceFilter";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { Camera, CheckCircle2, ImagePlus, Send, Trash2 } from "lucide-react";
import { MAINTENANCE_CATEGORIES, todayRiyadh, type OpsRecord } from "@shared/ops";
import { useOps } from "@/contexts/OpsContext";
import { api } from "@/lib/ops-api";
import { WriteHint, useLang } from "@/lib/i18n";
import {
  EmptyState,
  Field,
  InfoNotice,
  PageHead,
  Panel,
  StatusBadge,
} from "@/components/ops/ui";

/** Simple, phone-first page for field staff to raise a maintenance request with photos. */
const MAX_PHOTOS = 5;
const MAX_EDGE = 1600; // px; photos are re-encoded as JPEG to keep uploads small (also converts HEIC)

type Photo = { file: File; preview: string };

export async function toJpegBase64(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("تعذر قراءة الصورة؛ جرّب صورة أخرى."));
      el.src = url;
    });
    const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("تعذر تجهيز الصورة.");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.82).split(",")[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

function errorMessage(e: unknown) {
  return e instanceof Error && e.message ? e.message : "تعذر رفع الطلب، حاول مرة أخرى.";
}

export function RequestMaintenancePage({ embedded = false }: { embedded?: boolean } = {}) {
  const { records, user, save, refresh, busy } = useOps();
  const { t, tName } = useLang();
  const mosques = useMemo(
    () => records.filter(r => r.kind === "mosque" && !r.archivedAt),
    [records]
  );
  const mine = useMemo(
    () =>
      records
        .filter(
          r =>
            r.kind === "maintenance" &&
            !r.archivedAt &&
            r.createdBy === user?.id
        )
        .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1)),
    [records, user]
  );
  const [mosqueId, setMosqueId] = useState("");
  const [category, setCategory] = useState("");
  const [subType, setSubType] = useState("");
  const [description, setDescription] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<OpsRecord | null>(null);
  const lock = useRef(false);
  const effectiveMosque = mosqueId || (mosques.length === 1 ? mosques[0].id : "");

  function addPhotos(list: FileList | null) {
    if (!list) return;
    const picked = Array.from(list).filter(f => f.type.startsWith("image/"));
    setPhotos(current =>
      [...current, ...picked.map(file => ({ file, preview: URL.createObjectURL(file) }))].slice(
        0,
        MAX_PHOTOS
      )
    );
  }
  function removePhoto(index: number) {
    setPhotos(current => {
      URL.revokeObjectURL(current[index].preview);
      return current.filter((_, i) => i !== index);
    });
  }
  function reset() {
    photos.forEach(p => URL.revokeObjectURL(p.preview));
    setPhotos([]);
    setCategory("");
    setSubType("");
    setDescription("");
    setUrgent(false);
    setError("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || busy) return;
    setError("");
    const mosque = mosques.find(m => m.id === effectiveMosque);
    if (!mosque) return setError("اختر المسجد.");
    if (!category) return setError("اختر نوع الطلب.");
    if (!subType) return setError("اختر نوع الخلل.");
    if (!description.trim()) return setError("اكتب ملاحظة توضح الخلل.");
    lock.current = true;
    setSending(true);
    try {
      const created = (await save({
        kind: "maintenance",
        name: `${category} — ${subType}`,
        status: "جديد",
        priority: urgent ? "عاجلة" : "عادية",
        institutionId: mosque.institutionId,
        mosqueId: mosque.id,
        date: todayRiyadh(),
        dueDate: null,
        data: {
          description: description.trim(),
          requester: user?.name ?? "",
          type: category,
          subType,
        },
      })) as OpsRecord;
      let failed = 0;
      for (const [i, photo] of photos.entries()) {
        try {
          await api.upload({
            recordId: created.id,
            fileName: `صورة-${i + 1}.jpg`,
            mimeType: "image/jpeg",
            base64: await toJpegBase64(photo.file),
          });
        } catch {
          failed++;
        }
      }
      await refresh();
      reset();
      setDone(created);
      if (failed)
        setError(
          t("رُفع الطلب، لكن تعذر رفع {n} من الصور. أضفها من صفحة إدارة الصيانة.", { n: failed })
        );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setSending(false);
    }
  }

  if (done)
    return (
      <div className="request-page">
        <Panel>
          <div style={{ textAlign: "center", padding: "24px 8px" }}>
            <CheckCircle2 size={48} color="var(--green, #2f7d55)" />
            <h2 style={{ margin: "12px 0 4px" }}>{t("تم رفع الطلب")}</h2>
            <p className="muted">
              {t("«{name}» وصل إلى مسؤول التشغيل، وستظهر حالته في قائمة طلباتك.", { name: tName(done.name) })}
            </p>
            {error && <InfoNotice tone="amber">{t(error)}</InfoNotice>}
            <button
              type="button"
              className="btn btn-primary"
              style={{ marginTop: 16 }}
              onClick={() => {
                setDone(null);
                setError("");
              }}
            >
              {t("رفع طلب آخر")}
            </button>
          </div>
        </Panel>
        <MyRequests list={mine} />
      </div>
    );

  return (
    <div className="request-page">
      {!embedded && (
        <PageHead
          eyebrow="الصيانة"
          title="رفع طلب صيانة"
          subtitle="اختر نوع الطلب، اكتب ملاحظة وأرفق صورة الخلل، ويصل الطلب مباشرة إلى مسؤول التشغيل."
        />
      )}
      {!mosques.length ? (
        <InfoNotice tone="amber">
          {t("لا يوجد مسجد مرتبط بحسابك بعد. تواصل مع مسؤول التشغيل لربط مسجدك بملفك.")}
        </InfoNotice>
      ) : (
        <Panel>
          <form onSubmit={e => void submit(e)}>
            <fieldset disabled={sending} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <div className="form-grid">
                {mosques.length > 1 ? (
                  <Field label={t("المسجد")} required>
                    <select value={mosqueId} required onChange={e => setMosqueId(e.target.value)}>
                      <option value="">{t("اختر المسجد")}</option>
                      {mosques.map(m => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : (
                  <Field label={t("المسجد")}>
                    <input value={mosques[0].name} readOnly />
                  </Field>
                )}
              </div>
              <Field label={t("نوع الطلب")} required>
                <div className="chip-grid">
                  {Object.keys(MAINTENANCE_CATEGORIES).map(c => (
                    <button
                      key={c}
                      type="button"
                      className={"btn " + (category === c ? "btn-primary" : "btn-secondary")}
                      aria-pressed={category === c}
                      onClick={() => {
                        setCategory(c);
                        const subs = MAINTENANCE_CATEGORIES[c];
                        setSubType(subs.length === 1 ? subs[0] : "");
                      }}
                    >
                      {t(c)}
                    </button>
                  ))}
                </div>
              </Field>
              {category && MAINTENANCE_CATEGORIES[category].length > 1 && (
                <Field label={t("نوع الخلل")} required>
                  <div className="chip-grid">
                    {MAINTENANCE_CATEGORIES[category].map(s => (
                      <button
                        key={s}
                        type="button"
                        className={"btn " + (subType === s ? "btn-primary" : "btn-secondary")}
                        aria-pressed={subType === s}
                        onClick={() => setSubType(s)}
                      >
                        {t(s)}
                      </button>
                    ))}
                  </div>
                </Field>
              )}
              <Field label={t("ملاحظات توضح الخلل")} required>
                <textarea
                  rows={4}
                  required
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder={t("ما الخلل؟ أين بالضبط؟ هل يؤثر على المصلين؟")}
                />
              </Field>
              <WriteHint />
              <Field label={t("صورة الخلل (حتى {n})", { n: MAX_PHOTOS })}>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <label className="btn btn-secondary" style={{ cursor: "pointer" }}>
                    <Camera size={18} /> {t("تصوير")}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      hidden
                      onChange={e => {
                        addPhotos(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <label className="btn btn-secondary" style={{ cursor: "pointer" }}>
                    <ImagePlus size={18} /> {t("من المعرض")}
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      hidden
                      onChange={e => {
                        addPhotos(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
              </Field>
              {photos.length > 0 && (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0 16px" }}>
                  {photos.map((p, i) => (
                    <div key={p.preview} style={{ position: "relative" }}>
                      <img
                        src={p.preview}
                        alt={t("صورة {n}", { n: i + 1 })}
                        style={{ width: 88, height: 88, objectFit: "cover", borderRadius: 10 }}
                      />
                      <button
                        type="button"
                        aria-label={t("حذف الصورة")}
                        className="btn btn-ghost"
                        style={{ position: "absolute", top: 2, left: 2, padding: 4 }}
                        onClick={() => removePhoto(i)}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <label style={{ display: "flex", gap: 8, alignItems: "center", margin: "8px 0 16px" }}>
                <input type="checkbox" checked={urgent} onChange={e => setUrgent(e.target.checked)} />
                {t("المشكلة عاجلة (تؤثر على الصلاة أو السلامة)")}
              </label>
              {error && (
                <p className="error-text" role="alert">
                  {t(error)}
                </p>
              )}
              <button type="submit" className="btn btn-primary" style={{ width: "100%" }}>
                <Send size={18} /> {sending ? t("جارٍ رفع الطلب…") : t("رفع الطلب")}
              </button>
            </fieldset>
          </form>
        </Panel>
      )}
      <MyRequests list={mine} />
    </div>
  );
}

function MyRequests({ list: all }: { list: OpsRecord[] }) {
  const { t, tName, fmtDate } = useLang();
  const { records } = useOps();
  const [rf, setRf] = useState<RequestFilter>(EMPTY_FILTER);
  const [limit, setLimit] = useState(20);
  const nameOf = (id: string | null) => (id && records.find(r => r.id === id)?.name) || "";
  const matched = all.filter(r => matchesRequest(r, rf, nameOf));
  const list = matched.slice(0, limit);
  return (
    <Panel title={t("طلباتي")} subtitle={t("الطلبات التي رفعتها وحالتها الحالية.")}>
      {all.length > 3 && (
        <>
          <MaintenanceFilterBar
            requests={all}
            value={rf}
            onChange={next => {
              setRf(next);
              setLimit(20);
            }}
            nameOf={nameOf}
            t={t}
            hide={["institutionId"]}
          />
          <FilterResult shown={matched.length} total={all.length} t={t} />
        </>
      )}
      {all.length > 0 && !matched.length && (
        <EmptyState title={t("لا توجد طلبات مطابقة للبحث")} description={t("غيّر عبارة البحث أو امسح الفلاتر.")} />
      )}
      {list.length ? (
        <div style={{ display: "grid", gap: 8 }}>
          {list.map(r => (
            <div
              key={r.id}
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: 8,
                alignItems: "center",
                borderBottom: "1px solid var(--border, #e5e5e5)",
                paddingBottom: 8,
              }}
            >
              <div>
                <b>{tName(r.name)}</b>
                <div className="muted">{fmtDate(r.date || r.createdAt)}</div>
              </div>
              <StatusBadge status={r.status} />
            </div>
          ))}
          {matched.length > limit && (
            <button type="button" className="btn btn-secondary" onClick={() => setLimit(l => l + 20)}>
              {t("عرض المزيد")} ({matched.length - limit})
            </button>
          )}
        </div>
      ) : (
        !all.length && (
          <EmptyState title={t("لا توجد طلبات بعد")} description={t("ستظهر هنا الطلبات التي ترفعها.")} />
        )
      )}
    </Panel>
  );
}
