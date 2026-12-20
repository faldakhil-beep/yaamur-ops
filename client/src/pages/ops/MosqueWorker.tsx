import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  Camera,
  CheckCircle2,
  ClipboardList,
  ImagePlus,
  LogOut,
  MapPin,
  Package,
  Phone,
  RefreshCw,
  Trash2,
  Wrench,
} from "lucide-react";
import { todayRiyadh, type OpsRecord } from "@shared/ops";
import { isMosqueWorkerProfile } from "@shared/ops-indicators";
import { useOps } from "@/contexts/OpsContext";
import { trpc } from "@/lib/trpc";
import { api, type MyStock } from "@/lib/ops-api";
import { LangProvider, LanguageBar, WriteHint, useLang } from "@/lib/i18n";
import {
  EmptyState,
  Field,
  InfoNotice,
  Panel,
  Spinner,
  StatusBadge,
} from "@/components/ops/ui";
import { RequestMaintenancePage, toJpegBase64 } from "./RequestMaintenance";

/**
 * Dedicated page for mosque employees (scope "mosque"): only their mosque's basic data,
 * raising a maintenance request, withdrawing from the mosque's stock, and their tasks.
 * The server enforces every one of these limits; this page only hides everything else.
 * Shown in the language the worker picks (Arabic, English, Urdu, Hindi, Bengali); what is
 * saved stays Arabic for the operations admin.
 */
export function isMosqueWorker(
  records: OpsRecord[],
  user: { role: string; employeeId: string | null } | null
) {
  if (!user || user.role === "admin" || !user.employeeId) return false;
  const profile = records.find(r => r.kind === "employee" && r.id === user.employeeId);
  if (!profile) return false;
  return isMosqueWorkerProfile(profile);
}

type Tab = "mosque" | "request" | "stock" | "tasks";
const TABS: { id: Tab; label: string; icon: typeof Building2 }[] = [
  { id: "mosque", label: "مسجدي", icon: Building2 },
  { id: "request", label: "طلب صيانة", icon: Wrench },
  { id: "stock", label: "سحب من المخزون", icon: Package },
  { id: "tasks", label: "مهامي", icon: ClipboardList },
];

const errorText = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;

export function MosqueWorkerApp() {
  return (
    <LangProvider>
      <WorkerShell />
    </LangProvider>
  );
}

function WorkerShell() {
  const { records, user, preview, stopPreview } = useOps();
  const { t, dir, lang } = useLang();
  const [tab, setTab] = useState<Tab>("mosque");
  const logout = trpc.auth.logout.useMutation({
    onSuccess: () => window.location.reload(),
  });
  const openTasks = records.filter(
    r =>
      r.kind === "task" &&
      !r.archivedAt &&
      !r.completedAt &&
      r.assigneeId === user?.employeeId &&
      (r.dueDate ?? r.date) === todayRiyadh()
  ).length;
  const exitLabel = preview ? t("إنهاء المعاينة") : t("تسجيل الخروج");
  return (
    <div className="worker-shell" dir={dir} lang={lang}>
      <header className="worker-top">
        <img src="/brand/yaamur-logo.png" alt="جمعية يُعمِر" />
        <div className="worker-who">
          <strong>{user?.name || t("موظف المسجد")}</strong>
          <small>{t("موظف مسجد")}</small>
        </div>
        <button
          className="icon-btn"
          aria-label={exitLabel}
          title={exitLabel}
          disabled={logout.isPending}
          onClick={() => (preview ? void stopPreview() : logout.mutate())}
        >
          <LogOut size={16} />
        </button>
      </header>
      <LanguageBar />
      <nav className="worker-tabs" aria-label={t("أقسام الصفحة")}>
        {TABS.map(tb => (
          <button
            key={tb.id}
            className={"worker-tab " + (tab === tb.id ? "active" : "")}
            aria-current={tab === tb.id ? "page" : undefined}
            onClick={() => setTab(tb.id)}
          >
            <tb.icon size={20} />
            <span>{t(tb.label)}</span>
            {tb.id === "tasks" && openTasks > 0 && <i className="worker-badge">{openTasks}</i>}
          </button>
        ))}
      </nav>
      <main className="worker-main">
        {tab === "mosque" && <MyMosque onGo={setTab} />}
        {tab === "request" && <RequestMaintenancePage embedded />}
        {tab === "stock" && <StockWithdraw />}
        {tab === "tasks" && <MyTasks />}
      </main>
    </div>
  );
}

function MyMosque({ onGo }: { onGo: (t: Tab) => void }) {
  const { records } = useOps();
  const { t } = useLang();
  const mosque = records.find(r => r.kind === "mosque" && !r.archivedAt);
  const institution = mosque
    ? records.find(r => r.kind === "institution" && r.id === mosque.institutionId)
    : undefined;
  if (!mosque)
    return (
      <InfoNotice tone="amber">
        {t("لا يوجد مسجد مرتبط بحسابك بعد. تواصل مع مسؤول التشغيل لربط مسجدك بملفك.")}
      </InfoNotice>
    );
  const d = mosque.data;
  const mapUrl = [d.mapUrl, d.location].find(
    (v): v is string => typeof v === "string" && /^https?:\/\//.test(v)
  );
  const rows: [string, unknown][] = [
    ["رقم المسجد", d.code],
    ["الجهة", institution?.name],
    ["العنوان", d.address],
    [
      "الموقع",
      typeof d.location === "string" && d.location !== mapUrl && d.location !== d.address
        ? d.location
        : null,
    ],
    [
      "العمالة",
      Array.isArray(d.workers)
        ? d.workers
            .map((w: any) => (typeof w === "string" ? w : w?.name))
            .filter(Boolean)
            .join("، ")
        : typeof d.workers === "object"
          ? null
          : d.workers,
    ],
    ["ملاحظات", d.notes],
  ];
  return (
    <>
      <Panel title={mosque.name}>
        <dl className="worker-facts">
          {rows
            .filter(([, v]) => v != null && String(v).trim() !== "")
            .map(([k, v]) => (
              <div key={k}>
                <dt>{t(k)}</dt>
                <dd>{String(v)}</dd>
              </div>
            ))}
        </dl>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
          {mapUrl && (
            <a className="btn btn-secondary" href={mapUrl} target="_blank" rel="noreferrer">
              <MapPin size={16} /> {t("الموقع على الخريطة")}
            </a>
          )}
          {typeof d.phone === "string" && d.phone && (
            <a className="btn btn-secondary" href={`tel:${d.phone}`} dir="ltr">
              <Phone size={16} /> {d.phone}
            </a>
          )}
        </div>
      </Panel>
      <div className="worker-actions">
        <button className="btn btn-primary" onClick={() => onGo("request")}>
          <Wrench size={18} /> {t("رفع طلب صيانة")}
        </button>
        <button className="btn btn-secondary" onClick={() => onGo("stock")}>
          <Package size={18} /> {t("سحب من المخزون")}
        </button>
        <button className="btn btn-secondary" onClick={() => onGo("tasks")}>
          <ClipboardList size={18} /> {t("مهامي")}
        </button>
      </div>
    </>
  );
}

function StockWithdraw() {
  const { preview, previewStock } = useOps();
  const { t, fmtDate } = useLang();
  const [ownStock, setStock] = useState<MyStock | null>(null);
  // In "view as" preview the employee's stock comes with the preview snapshot.
  const stock = preview ? previewStock : ownStock;
  const [loadError, setLoadError] = useState("");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const load = useCallback(async () => {
    setLoadError("");
    if (preview) return;
    try {
      setStock(await api.myStock());
    } catch (e) {
      setLoadError(errorText(e, "تعذر تحميل المخزون"));
    }
  }, [preview]);
  useEffect(() => {
    void load();
  }, [load]);
  const item = stock?.items.find(i => i.productId === productId);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending) return;
    setError("");
    setMessage("");
    const qty = Number(quantity);
    if (!item) return setError(t("اختر الصنف."));
    if (!Number.isFinite(qty) || qty <= 0) return setError(t("اكتب كمية صحيحة أكبر من صفر."));
    if (qty > item.quantity)
      return setError(t("الكمية أكبر من الرصيد المتوفر ({qty} {unit}).", { qty: item.quantity, unit: item.unit }));
    setSending(true);
    try {
      const r = await api.issueMyStock({
        productId: item.productId,
        quantity: qty,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      setMessage(
        t("تم سحب {qty} {unit} من «{name}». الرصيد الآن {left} {unit}.", {
          qty,
          unit: item.unit,
          name: item.name,
          left: r.quantity,
        })
      );
      setQuantity("");
      setNotes("");
      await load();
    } catch (err) {
      setError(errorText(err, "تعذر تسجيل السحب"));
    } finally {
      setSending(false);
    }
  }
  if (loadError)
    return (
      <InfoNotice tone="amber">
        {t(loadError)}{" "}
        <button className="btn btn-ghost small" onClick={() => void load()}>
          <RefreshCw size={14} /> {t("إعادة المحاولة")}
        </button>
      </InfoNotice>
    );
  if (!stock)
    return preview ? (
      <InfoNotice tone="amber">{t("لا يوجد مسجد نشط مرتبط بملف هذا الموظف.")}</InfoNotice>
    ) : (
      <Spinner label={t("تحميل مخزون المسجد...")} />
    );
  const available = stock.items.filter(i => i.quantity > 0);
  return (
    <>
      <Panel title={t("سحب من المخزون")} subtitle={t("مخزون {name}", { name: stock.mosque.name })}>
        {!available.length ? (
          <InfoNotice tone="amber">
            {t("لا يوجد رصيد مسجل في مخزون المسجد حاليًا. يظهر الصنف هنا بعد إدخال رصيده من مسؤول التشغيل.")}
          </InfoNotice>
        ) : (
          <form onSubmit={e => void submit(e)}>
            <fieldset disabled={sending} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <Field label={t("الصنف")} required>
                <select value={productId} required onChange={e => setProductId(e.target.value)}>
                  <option value="">{t("اختر الصنف")}</option>
                  {available.map(i => (
                    <option key={i.productId} value={i.productId}>
                      {i.name} — {t("المتوفر")} {i.quantity} {i.unit}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={`${t("الكمية")}${item ? ` (${item.unit})` : ""}`} required>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  max={item?.quantity}
                  required
                  value={quantity}
                  onChange={e => setQuantity(e.target.value)}
                />
              </Field>
              <Field label={t("ملاحظة (اختياري)")}>
                <input
                  value={notes}
                  maxLength={500}
                  onChange={e => setNotes(e.target.value)}
                  placeholder={t("مثال: لدورات مياه الرجال")}
                />
              </Field>
              <WriteHint />
              {error && <p className="error-text" role="alert">{t(error)}</p>}
              {message && <InfoNotice tone="green">{message}</InfoNotice>}
              <button type="submit" className="btn btn-primary" style={{ width: "100%", marginTop: 8 }}>
                <Package size={18} /> {sending ? t("جارٍ التسجيل…") : t("تسجيل السحب")}
              </button>
            </fieldset>
          </form>
        )}
      </Panel>
      <Panel title={t("رصيد المسجد")}>
        {stock.items.length ? (
          <div className="worker-list">
            {stock.items.map(i => (
              <div key={i.productId} className="worker-row">
                <span>{i.name}</span>
                <b className={i.quantity > 0 ? "" : "muted"}>
                  {i.quantity} {i.unit}
                </b>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title={t("لا توجد أصناف")} description={t("لم تُضف أصناف للمخزون بعد.")} />
        )}
      </Panel>
      <Panel title={t("آخر السحوبات")}>
        {stock.recent.length ? (
          <div className="worker-list">
            {stock.recent.map(m => (
              <div key={m.id} className="worker-row">
                <span>
                  {m.productName}
                  <small className="muted" style={{ display: "block" }}>
                    {fmtDate(m.date)} · {m.actorName ?? ""}
                  </small>
                </span>
                <b>
                  {m.quantity} {m.unit}
                </b>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted small">{t("لا توجد سحوبات مسجلة.")}</p>
        )}
      </Panel>
    </>
  );
}

/** Labels stay Arabic in what is saved; they are translated only on screen. */
const OUTCOMES = [
  { id: "done", label: "تم التنفيذ" },
  { id: "progress", label: "جارٍ التنفيذ" },
  { id: "blocked", label: "تعذر التنفيذ" },
] as const;
type Outcome = (typeof OUTCOMES)[number]["id"];

function MyTasks() {
  const { records, user } = useOps();
  const { t, fmtDate } = useLang();
  const today = todayRiyadh();
  const mine = useMemo(
    () =>
      records
        .filter(r => r.kind === "task" && !r.archivedAt && r.assigneeId === user?.employeeId)
        .sort((a, b) => ((b.dueDate ?? b.date ?? "") > (a.dueDate ?? a.date ?? "") ? 1 : -1)),
    [records, user]
  );
  const todays = mine.filter(r => (r.dueDate ?? r.date) === today && !r.completedAt);
  const earlier = mine.filter(r => !todays.includes(r)).slice(0, 20);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <Panel title={t("مهام اليوم")} subtitle={fmtDate(today)}>
        {todays.length ? (
          <div style={{ display: "grid", gap: 10 }}>
            {todays.map(task => (
              <div key={task.id} className="worker-task">
                <div className="worker-row">
                  <span>
                    <b>{task.name}</b>
                    {task.data.description && (
                      <small className="muted" style={{ display: "block" }}>
                        {String(task.data.description)}
                      </small>
                    )}
                  </span>
                  <StatusBadge status={task.status} />
                </div>
                {Array.isArray(task.data.updates) && task.data.updates.length > 0 && (
                  <ul className="worker-updates">
                    {task.data.updates.slice(-3).map((u: any, i: number) => (
                      <li key={i}>{typeof u === "string" ? u : u?.note}</li>
                    ))}
                  </ul>
                )}
                {open === task.id ? (
                  <TaskUpdateForm task={task} onClose={() => setOpen(null)} />
                ) : (
                  <button className="btn btn-primary" style={{ width: "100%" }} onClick={() => setOpen(task.id)}>
                    {t("تحديث المهمة")}
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            title={t("لا توجد مهام مفتوحة اليوم")}
            description={t("ستظهر هنا المهام التي يسندها لك مسؤول التشغيل.")}
          />
        )}
      </Panel>
      {earlier.length > 0 && (
        <Panel title={t("المهام السابقة")}>
          <div className="worker-list">
            {earlier.map(task => (
              <div key={task.id} className="worker-row">
                <span>
                  {task.name}
                  <small className="muted" style={{ display: "block" }}>
                    {fmtDate(task.dueDate ?? task.date)}
                  </small>
                </span>
                <StatusBadge status={task.completedAt ? "مكتمل" : task.status} />
              </div>
            ))}
          </div>
          <p className="muted small">
            {t("المهام السابقة غير المكتملة لا تُحدَّث من هنا؛ تواصل مع مسؤول التشغيل بشأنها.")}
          </p>
        </Panel>
      )}
    </>
  );
}

function TaskUpdateForm({ task, onClose }: { task: OpsRecord; onClose: () => void }) {
  const { save, refresh } = useOps();
  const { t } = useLang();
  const [outcome, setOutcome] = useState<Outcome | "">("");
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<{ file: File; preview: string }[]>([]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  useEffect(() => () => photos.forEach(p => URL.revokeObjectURL(p.preview)), []); // eslint-disable-line react-hooks/exhaustive-deps
  function addPhotos(list: FileList | null) {
    if (!list) return;
    const picked = Array.from(list).filter(f => f.type.startsWith("image/"));
    setPhotos(c => [...c, ...picked.map(file => ({ file, preview: URL.createObjectURL(file) }))].slice(0, 5));
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (lock.current) return;
    setError("");
    if (!outcome) return setError("اختر حالة التنفيذ.");
    if (outcome === "blocked" && !note.trim()) return setError("اكتب سبب تعذر التنفيذ.");
    lock.current = true;
    setSending(true);
    try {
      const ids: string[] = [];
      for (const [i, p] of photos.entries()) {
        const f = await api.upload({
          recordId: task.id,
          fileName: `تنفيذ-${i + 1}.jpg`,
          mimeType: "image/jpeg",
          base64: await toJpegBase64(p.file),
        });
        ids.push(f.id);
      }
      const label = OUTCOMES.find(o => o.id === outcome)!.label;
      const text = note.trim() ? `${label}: ${note.trim()}` : label;
      const list = (k: string) => (Array.isArray(task.data[k]) ? task.data[k] : []);
      if (outcome === "done") {
        const visitTask = (task.data.type ?? task.data.taskType) === "زيارة مسجد";
        await save({
          id: task.id,
          kind: "task",
          name: task.name,
          status: "مكتمل",
          data: {
            notes: text,
            ...(ids.length ? { completionImages: [...list("completionImages"), ...ids] } : {}),
            ...(visitTask
              ? { visitedMosqueIds: [...new Set([task.mosqueId, ...list("mosqueIds")].filter(Boolean))] }
              : {}),
          },
        });
      } else {
        await save({
          id: task.id,
          kind: "task",
          name: task.name,
          status: outcome === "progress" ? "قيد التنفيذ" : task.status,
          data: {
            notes: text,
            updates: [...list("updates"), text],
            ...(ids.length ? { images: [...list("images"), ...ids] } : {}),
          },
        });
      }
      await refresh();
      onClose();
    } catch (err) {
      setError(errorText(err, "تعذر تحديث المهمة"));
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  return (
    <form onSubmit={e => void submit(e)} className="worker-update">
      <fieldset disabled={sending} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <Field label={t("حالة التنفيذ")} required>
          <div className="chip-grid">
            {OUTCOMES.map(o => (
              <button
                key={o.id}
                type="button"
                className={"btn " + (outcome === o.id ? "btn-primary" : "btn-secondary")}
                aria-pressed={outcome === o.id}
                onClick={() => setOutcome(o.id)}
              >
                {outcome === o.id && <CheckCircle2 size={16} />} {t(o.label)}
              </button>
            ))}
          </div>
        </Field>
        <Field
          label={outcome === "blocked" ? t("سبب تعذر التنفيذ") : t("ملاحظة (اختياري)")}
          required={outcome === "blocked"}
        >
          <textarea rows={3} value={note} maxLength={2000} onChange={e => setNote(e.target.value)} />
        </Field>
        <WriteHint />
        <Field label={t("صورة التنفيذ")}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <label className="btn btn-secondary" style={{ cursor: "pointer" }}>
              <Camera size={18} /> {t("تصوير")}
              <input type="file" accept="image/*" capture="environment" hidden onChange={e => { addPhotos(e.target.files); e.target.value = ""; }} />
            </label>
            <label className="btn btn-secondary" style={{ cursor: "pointer" }}>
              <ImagePlus size={18} /> {t("من المعرض")}
              <input type="file" accept="image/*" multiple hidden onChange={e => { addPhotos(e.target.files); e.target.value = ""; }} />
            </label>
          </div>
        </Field>
        {photos.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
            {photos.map((p, i) => (
              <div key={p.preview} style={{ position: "relative" }}>
                <img src={p.preview} alt={t("صورة {n}", { n: i + 1 })} style={{ width: 80, height: 80, objectFit: "cover", borderRadius: 10 }} />
                <button
                  type="button"
                  aria-label={t("حذف الصورة")}
                  className="btn btn-ghost"
                  style={{ position: "absolute", top: 2, insetInlineEnd: 2, padding: 4 }}
                  onClick={() =>
                    setPhotos(c => {
                      URL.revokeObjectURL(c[i].preview);
                      return c.filter((_, j) => j !== i);
                    })
                  }
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
          </div>
        )}
        {error && <p className="error-text" role="alert">{t(error)}</p>}
        <div style={{ display: "flex", gap: 8 }}>
          <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
            {sending ? t("جارٍ الحفظ…") : t("حفظ التحديث")}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t("إلغاء")}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
