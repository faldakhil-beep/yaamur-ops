import {
  EMPTY_FILTER,
  FilterResult,
  MaintenanceFilterBar,
  matchesRequest,
  type RequestFilter,
} from "@/components/ops/MaintenanceFilter";
import { useEffect, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  ClipboardList,
  History,
  ImagePlus,
  LogOut,
  MapPin,
  MessageSquarePlus,
  ThumbsUp,
  Trash2,
  XCircle,
} from "lucide-react";
import { MAINTENANCE_CLOSED_STATUSES, type OpsRecord } from "@shared/ops";
import { useOps } from "@/contexts/OpsContext";
import { trpc } from "@/lib/trpc";
import { api } from "@/lib/ops-api";
import { RequestPhotos } from "@/components/ops/Photos";
import { contractorWorkOf } from "@/lib/contractor";
import { LangProvider, LanguageBar, WriteHint, useLang } from "@/lib/i18n";
import {
  EmptyState,
  Field,
  InfoNotice,
  Panel,
  StatusBadge,
} from "@/components/ops/ui";
import { toJpegBase64 } from "./RequestMaintenance";

/**
 * Contractor page (scope "contractor", owner request 2026-12-07): only the maintenance
 * requests the admin assigned to them. They send progress updates with photos and report
 * the work done with completion photos; the admin then reviews it. The server enforces all
 * of this (scopeRecords + contractorUpdate); the page only presents it.
 */
export function isContractorAccount(
  records: OpsRecord[],
  user: { role: string; employeeId: string | null } | null
) {
  if (!user || user.role === "admin" || !user.employeeId) return false;
  const profile = records.find(r => r.kind === "employee" && r.id === user.employeeId);
  return profile?.data.scope === "contractor";
}

const CLOSED = MAINTENANCE_CLOSED_STATUSES;
const errorText = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;

type Tab = "open" | "done";

export function ContractorApp() {
  return (
    <LangProvider>
      <ContractorShell />
    </LangProvider>
  );
}

function ContractorShell() {
  const { records, user, preview, stopPreview } = useOps();
  const { t, dir, lang } = useLang();
  const exitLabel = preview ? t("إنهاء المعاينة") : t("تسجيل الخروج");
  const [tab, setTab] = useState<Tab>("open");
  const [rf, setRf] = useState<RequestFilter>(EMPTY_FILTER);
  const nameOf = (id: string | null) => (id && records.find(r => r.id === id)?.name) || "";
  const logout = trpc.auth.logout.useMutation({
    onSuccess: () => window.location.reload(),
  });
  const requests = records
    .filter(r => r.kind === "maintenance" && !r.archivedAt)
    .sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  const open = requests.filter(r => !CLOSED.includes(r.status));
  const done = requests.filter(r => CLOSED.includes(r.status));
  const inTab = tab === "open" ? open : done;
  const shown = inTab.filter(r => matchesRequest(r, rf, nameOf));
  return (
    <div className="worker-shell" dir={dir} lang={lang}>
      <header className="worker-top">
        <img src="/brand/yaamur-logo.png" alt="جمعية يُعمِر" />
        <div className="worker-who">
          <strong>{user?.name || t("المقاول")}</strong>
          <small>{t("مقاول · طلبات الصيانة المسندة")}</small>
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
      <nav className="worker-tabs contractor-tabs" aria-label={t("أقسام الصفحة")}>
        {(
          [
            { id: "open", label: "الطلبات الحالية", icon: ClipboardList, count: open.length },
            { id: "done", label: "المنجزة", icon: History, count: 0 },
          ] as const
        ).map(tb => (
          <button
            key={tb.id}
            className={"worker-tab " + (tab === tb.id ? "active" : "")}
            aria-current={tab === tb.id ? "page" : undefined}
            onClick={() => setTab(tb.id)}
          >
            <tb.icon size={20} />
            <span>{t(tb.label)}</span>
            {tb.count > 0 && <i className="worker-badge">{tb.count}</i>}
          </button>
        ))}
      </nav>
      <main className="worker-main">
        {inTab.length > 1 && (
          <>
            <MaintenanceFilterBar
              requests={inTab}
              value={rf}
              onChange={setRf}
              nameOf={nameOf}
              t={t}
              hide={["institutionId"]}
              placeholder="ابحث برقم الطلب أو المسجد أو نوع الخلل…"
            />
            <FilterResult shown={shown.length} total={inTab.length} t={t} />
          </>
        )}
        {shown.length ? (
          shown.map(r => <RequestCard key={r.id} request={r} closed={tab === "done"} />)
        ) : (
          <EmptyState
            title={t(
              inTab.length
                ? "لا توجد طلبات مطابقة للبحث"
                : tab === "open"
                  ? "لا توجد طلبات مسندة إليك حاليًا"
                  : "لا توجد طلبات منجزة بعد"
            )}
            description={t(
              tab === "open"
                ? "ستظهر هنا طلبات الصيانة التي يسندها لك مسؤول التشغيل."
                : "تظهر هنا الطلبات التي أبلغت بإنجازها."
            )}
          />
        )}
      </main>
    </div>
  );
}

function RequestCard({ request, closed }: { request: OpsRecord; closed: boolean }) {
  const { records } = useOps();
  const { t, tName, fmtDate } = useLang();
  const [mode, setMode] = useState<"update" | "done" | null>(null);
  const mosque = records.find(r => r.kind === "mosque" && r.id === request.mosqueId);
  const d = request.data;
  const mapUrl = mosque
    ? [mosque.data.mapUrl, mosque.data.location].find(
        (v): v is string => typeof v === "string" && /^https?:\/\//.test(v)
      )
    : undefined;
  const address = mosque && typeof mosque.data.address === "string" ? mosque.data.address : "";
  const updates: any[] = Array.isArray(d.updates) ? d.updates : [];
  const work = contractorWorkOf(request);
  const canFinish = work.decision === "accepted" && work.progressUpdates > 0 && work.progressPhotos > 0;
  return (
    <Panel
      title={tName(request.name)}
      subtitle={[d.code ? t("رقم الطلب {code}", { code: d.code }) : "", fmtDate(request.date)].filter(Boolean).join(" · ")}
      action={<StatusBadge status={request.status} />}
    >
      <div className="contractor-card">
        {(request.priority === "عاجلة" || d.emergency === true) && (
          <InfoNotice tone="amber">{t("طلب عاجل")}</InfoNotice>
        )}
        <dl className="contractor-facts">
          <div>
            <dt>{t("المسجد")}</dt>
            <dd>
              {mosque?.name ?? "—"}
              {address && <small className="muted" style={{ display: "block" }}>{address}</small>}
              {mapUrl && (
                <a href={mapUrl} target="_blank" rel="noreferrer" className="btn btn-ghost small">
                  <MapPin size={14} /> {t("الموقع على الخريطة")}
                </a>
              )}
            </dd>
          </div>
          {(d.type || d.subType || d.category) && (
            <div>
              <dt>{t("نوع العمل")}</dt>
              <dd>
                {d.type || d.subType
                  ? [d.type, d.subType].filter(Boolean).map(x => t(String(x))).join(" — ")
                  : tName(String(d.category))}
              </dd>
            </div>
          )}
          {d.description && (
            <div>
              <dt>{t("وصف الخلل")}</dt>
              <dd style={{ whiteSpace: "pre-wrap" }}>{String(d.description)}</dd>
            </div>
          )}
        </dl>
        <RequestPhotos record={request} emptyText={t("لا توجد صور مرفقة بهذا الطلب.")} />
        {updates.length > 0 && (
          <div>
            <h4 className="donor-list-title">{t("التحديثات")}</h4>
            <ul className="worker-updates">
              {updates.slice(-5).map((u, i) => (
                <li key={i}>
                  {typeof u === "string" ? u : u?.note}
                  {u?.at && <small className="muted"> · {fmtDate(String(u.at).slice(0, 10))}</small>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {!closed &&
          (work.decision === "pending" ? (
            <DecisionPanel request={request} />
          ) : mode ? (
            <ContractorForm request={request} mode={mode} onClose={() => setMode(null)} />
          ) : (
            <>
              <div className="chip-grid">
                <button className="btn btn-secondary" onClick={() => setMode("update")}>
                  <MessageSquarePlus size={16} /> {t("إرسال تحديث")}
                </button>
                <button
                  className="btn btn-primary"
                  disabled={!canFinish}
                  aria-describedby={canFinish ? undefined : `finish-hint-${request.id}`}
                  onClick={() => setMode("done")}
                >
                  <CheckCircle2 size={16} /> {t("تم التنفيذ")}
                </button>
              </div>
              {!canFinish && (
                <p id={`finish-hint-${request.id}`} className="muted small" style={{ margin: 0 }}>
                  {t("يتاح «تم التنفيذ» بعد إرسال تحديث واحد على الأقل مع صور العمل.")}
                  {work.progressUpdates > 0 && " " + t("أرسلت تحديثًا بلا صور؛ أضف تحديثًا بالصور.")}
                </p>
              )}
            </>
          ))}
      </div>
    </Panel>
  );
}

function DecisionPanel({ request }: { request: OpsRecord }) {
  const { refresh } = useOps();
  const { t } = useLang();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function respond(decision: "accept" | "reject") {
    setError("");
    if (decision === "reject" && !reason.trim()) return setError("اكتب سبب الرفض.");
    setBusy(true);
    try {
      await api.contractorRespond({
        id: request.id,
        decision,
        ...(decision === "reject" ? { reason: reason.trim() } : {}),
      });
      await refresh();
    } catch (err) {
      setError(errorText(err, "تعذر حفظ ردك"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="contractor-decision">
      <InfoNotice>{t("راجع بيانات الطلب وصوره، ثم اختر قبول التنفيذ أو رفضه.")}</InfoNotice>
      {rejecting ? (
        <>
          <Field label={t("سبب الرفض")} required>
            <textarea rows={3} maxLength={1000} value={reason} disabled={busy} onChange={e => setReason(e.target.value)} />
          </Field>
          <WriteHint />
          <div className="chip-grid">
            <button className="btn btn-danger" disabled={busy} onClick={() => void respond("reject")}>
              <XCircle size={16} /> {busy ? t("جارٍ الإرسال…") : t("تأكيد الرفض")}
            </button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => setRejecting(false)}>
              {t("رجوع")}
            </button>
          </div>
        </>
      ) : (
        <div className="chip-grid">
          <button className="btn btn-primary" disabled={busy} onClick={() => void respond("accept")}>
            <ThumbsUp size={16} /> {busy ? t("جارٍ الإرسال…") : t("قبول")}
          </button>
          <button className="btn btn-secondary" disabled={busy} onClick={() => setRejecting(true)}>
            <XCircle size={16} /> {t("رفض")}
          </button>
        </div>
      )}
      {error && (
        <p className="error-text" role="alert">
          {t(error)}
        </p>
      )}
    </div>
  );
}

function ContractorForm({
  request,
  mode,
  onClose,
}: {
  request: OpsRecord;
  mode: "update" | "done";
  onClose: () => void;
}) {
  const { refresh } = useOps();
  const { t } = useLang();
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<{ file: File; preview: string }[]>([]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const done = mode === "done";
  useEffect(() => () => photos.forEach(p => URL.revokeObjectURL(p.preview)), []); // eslint-disable-line react-hooks/exhaustive-deps
  function addPhotos(list: FileList | null) {
    if (!list) return;
    const picked = Array.from(list).filter(f => f.type.startsWith("image/"));
    setPhotos(c =>
      [...c, ...picked.map(file => ({ file, preview: URL.createObjectURL(file) }))].slice(0, 10)
    );
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (lock.current) return;
    setError("");
    if (!note.trim()) return setError(done ? "اكتب وصفًا مختصرًا للعمل المنجز." : "اكتب نص التحديث.");
    if (done && !photos.length) return setError("أرفق صورة واحدة على الأقل للعمل بعد التنفيذ.");
    lock.current = true;
    setSending(true);
    try {
      const imageIds: string[] = [];
      for (const [i, p] of photos.entries()) {
        const f = await api.upload({
          recordId: request.id,
          fileName: `${done ? "إنجاز" : "تحديث"}-مقاول-${i + 1}.jpg`,
          mimeType: "image/jpeg",
          base64: await toJpegBase64(p.file),
        });
        imageIds.push(f.id);
      }
      await api.contractorUpdate({ id: request.id, action: mode, note: note.trim(), imageIds });
      await refresh();
      onClose();
    } catch (err) {
      setError(errorText(err, "تعذر إرسال التحديث"));
    } finally {
      lock.current = false;
      setSending(false);
    }
  }
  return (
    <form onSubmit={e => void submit(e)} className="worker-update">
      <fieldset disabled={sending} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        {done && (
          <InfoNotice>
            {t("بعد الإرسال يصبح الطلب «مكتمل» ويصل إلى مسؤول التشغيل.")}
          </InfoNotice>
        )}
        <Field label={t(done ? "وصف العمل المنجز" : "نص التحديث")} required>
          <textarea rows={3} value={note} maxLength={2000} onChange={e => setNote(e.target.value)} />
        </Field>
        <WriteHint />
        <Field label={t(done ? "صور العمل بعد التنفيذ" : "صور العمل (تلزم مرة واحدة على الأقل قبل «تم التنفيذ»)")} required={done}>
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
          <div className="contractor-photos" style={{ margin: "8px 0" }}>
            {photos.map((p, i) => (
              <div key={p.preview} className="contractor-photo" style={{ position: "relative" }}>
                <img src={p.preview} alt={t("صورة {n}", { n: i + 1 })} />
                <button
                  type="button"
                  aria-label={t("حذف الصورة")}
                  className="btn btn-ghost"
                  style={{ position: "absolute", top: 2, left: 2, padding: 4 }}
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
        {error && (
          <p className="error-text" role="alert">
            {t(error)}
          </p>
        )}
        <div style={{ display: "flex", gap: 8 }}>
          <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
            {sending ? t("جارٍ الإرسال…") : t(done ? "إرسال الإنجاز" : "إرسال التحديث")}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t("إلغاء")}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
