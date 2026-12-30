import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Building2,
  CalendarCheck,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Clock3,
  Download,
  Files,
  Home,
  Lightbulb,
  LogOut,
  MapPin,
  Package,
  ReceiptText,
  RefreshCw,
  Wallet,
} from "lucide-react";
import { maintenanceStatusLabel, type OpsRecord } from "@shared/ops";
import { STAGE_COLOR } from "@/lib/stage-colors";
import {
  stockAvailability,
  type DonorDashboard,
  type DonorMosque,
  type DonorReport,
  type DonorRequest,
} from "@shared/ops-indicators";
import { requestTitle, shortAddress } from "@shared/donor-view";
import { useOps } from "@/contexts/OpsContext";
import { trpc } from "@/lib/trpc";
import { api, downloadFile, fileObjectUrl } from "@/lib/ops-api";
import {
  InfoNotice,
  Panel,
  SearchBox,
  Spinner,
  StatusBadge,
  num,
} from "@/components/ops/ui";
import { Meter } from "@/components/ops/Indicators";
import { InstitutionReportPanel } from "@/components/ops/InstitutionReports";
import { InstitutionDevelopment } from "@/pages/ops/Development";
import { ContractView, STATE_TONE } from "@/pages/ops/Contracts";
import { CONTRACT_STATE_LABEL, contractStatus, type InstitutionContract } from "@shared/contract";

/**
 * The page of an institution's account (scope "donor"): its own mosques only, in the
 * association's identity with the institution's logo. Every figure is computed on the server.
 */
export function isDonorAccount(
  records: OpsRecord[],
  user: { role: string; employeeId: string | null } | null
) {
  if (!user || user.role === "admin" || !user.employeeId) return false;
  const profile = records.find(r => r.kind === "employee" && r.id === user.employeeId);
  return profile?.data.scope === "donor";
}

const errorText = (e: unknown) =>
  e instanceof Error && e.message ? e.message : "تعذر تحميل بيانات المتابعة";

/** Dates in the same digits as every other figure on this page. */
const day = (value: string | null) =>
  value
    ? new Date(value).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Asia/Riyadh",
      })
    : "";

type Section = "home" | "requests" | "stock" | "reports" | "development";
const SECTIONS: { id: Section; label: string; icon: typeof Building2 }[] = [
  { id: "home", label: "الرئيسية", icon: Home },
  { id: "requests", label: "المساجد", icon: Building2 },
  { id: "stock", label: "المخزون", icon: Package },
  { id: "reports", label: "التقارير والعقد", icon: Files },
  { id: "development", label: "طلب تطويري", icon: Lightbulb },
];
type Go = (section: Section, mosqueId?: string) => void;
type Row = DonorRequest & { mosqueId: string; mosqueName: string };
const rowsOf = (mosques: DonorMosque[], pick: (m: DonorMosque) => DonorRequest[]): Row[] =>
  mosques.flatMap(m => pick(m).map(r => ({ ...r, mosqueId: m.id, mosqueName: m.name })));
const newest = (a: string | null, b: string | null) => String(b ?? "").localeCompare(String(a ?? ""));

export function DonorApp() {
  const [section, setSection] = useState<Section>("home");
  const [mosqueId, setMosqueId] = useState("");
  const { user, preview, previewDonor, stopPreview } = useOps();
  const [own, setOwn] = useState<DonorDashboard | null>(null);
  const [error, setError] = useState("");
  const logout = trpc.auth.logout.useMutation({
    onSuccess: () => window.location.reload(),
  });
  const load = useCallback(async () => {
    if (preview) return;
    try {
      setOwn(await api.donorDashboard());
      setError("");
    } catch (e) {
      setError(errorText(e));
    }
  }, [preview]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60000);
    return () => clearInterval(timer);
  }, [load]);
  const data = preview ? previewDonor : own;
  const go: Go = (next, mosque = "") => {
    setSection(next);
    setMosqueId(mosque);
    window.scrollTo({ top: 0 });
  };
  const exitLabel = preview ? "إنهاء المعاينة" : "تسجيل الخروج";
  return (
    <div className="inst-shell">
      <header className="inst-header">
        <div className="inst-bar">
          <img src="/brand/yaamur-logo-light.png" alt="جمعية يعمر للعناية بالمساجد" />
          <nav className="inst-nav" aria-label="أقسام الصفحة">
            {SECTIONS.map(s => (
              <button
                key={s.id}
                type="button"
                className={section === s.id ? "active" : ""}
                aria-current={section === s.id ? "page" : undefined}
                onClick={() => go(s.id)}
              >
                <s.icon size={19} aria-hidden />
                <span>{s.label}</span>
              </button>
            ))}
          </nav>
          <button
            type="button"
            className="inst-exit"
            aria-label={exitLabel}
            title={exitLabel}
            disabled={logout.isPending}
            onClick={() => (preview ? void stopPreview() : logout.mutate())}
          >
            <LogOut size={17} aria-hidden /> <span>{preview ? "إنهاء المعاينة" : "خروج"}</span>
          </button>
        </div>
        <div className={"inst-hero" + (section === "home" ? "" : " small")}>
          <InstitutionLogo key={data?.institution.logoFileId ?? "none"} id={data?.institution.logoFileId} />
          <div>
            <h1>{data?.institution.name || user?.name || "حساب المؤسسة"}</h1>
            {section === "home" && <p>صيانة مساجدكم وتقاريرها في مكان واحد</p>}
          </div>
        </div>
      </header>
      <main className="inst-main donor-main">
        {error && (
          <InfoNotice tone="amber">
            {error}{" "}
            <button type="button" className="btn btn-ghost small" onClick={() => void load()}>
              <RefreshCw size={14} /> إعادة المحاولة
            </button>
          </InfoNotice>
        )}
        {!data ? (
          preview ? (
            <InfoNotice tone="amber">حساب المؤسسة غير مكتمل: تأكد أن الملف نشط ومرتبط بمؤسسة.</InfoNotice>
          ) : error ? null : (
            <Spinner label="تحميل بيانات المساجد..." />
          )
        ) : section === "development" ? (
          <InstitutionDevelopment mosques={data.mosques.map(m => ({ id: m.id, name: m.name }))} />
        ) : section === "reports" ? (
          <>
            <InstitutionReportPanel />
            <VisitReports mosques={data.mosques} />
            {data.contract && <Contract contract={data.contract} today={data.today} />}
          </>
        ) : section === "stock" ? (
          <Stock mosques={data.mosques} mosqueId={mosqueId} setMosqueId={setMosqueId} />
        ) : section === "requests" ? (
          <Requests data={data} mosqueId={mosqueId} setMosqueId={setMosqueId} />
        ) : (
          <Overview data={data} go={go} />
        )}
      </main>
      <footer className="inst-foot">جمعية يعمر للعناية بالمساجد</footer>
    </div>
  );
}

/** The institution's logo on a light plate; an icon when none was uploaded. */
export function InstitutionLogo({ id }: { id?: string | null }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!id) return;
    let alive = true;
    let made = "";
    fileObjectUrl(id)
      .then(u => {
        made = u;
        if (alive) setUrl(u);
        else URL.revokeObjectURL(u);
      })
      .catch(() => {}); // the icon stays
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id]);
  return (
    <div className={"inst-logo" + (url ? "" : " empty")}>
      {url ? <img src={url} alt="شعار المؤسسة" /> : <Building2 size={34} aria-hidden />}
    </div>
  );
}

function Overview({ data, go }: { data: DonorDashboard; go: Go }) {
  const { mosques } = data;
  const sum = (key: "total" | "open" | "done") =>
    mosques.reduce((t, m) => t + m.indicators.maintenance[key], 0);
  const total = sum("total");
  const done = sum("done");
  const { wallet } = data;
  const riyals = (n: number) => "\u200e" + num(Math.round(n));
  const latest = rowsOf(mosques, m => m.recentDone)
    .sort((a, b) => newest(a.completedAt ?? a.date, b.completedAt ?? b.date))
    .slice(0, 5);
  if (!mosques.length) return <InfoNotice>لا توجد مساجد مسجلة لهذه المؤسسة بعد.</InfoNotice>;
  return (
    <>
      <div className="inst-kpis">
        <Kpi
          icon={<Wallet size={20} />}
          label="المتبقي في المحفظة (ريال)"
          value={wallet ? riyals(wallet.remaining) : "—"}
        />
        <Kpi
          icon={<ReceiptText size={20} />}
          label={`المصروفات الشاملة لسنة ${wallet?.year ?? data.today.slice(0, 4)} (ريال)`}
          value={wallet ? riyals(wallet.yearSpent) : "—"}
        />
        <Kpi icon={<Clock3 size={20} />} label="طلبات قيد المتابعة" value={num(sum("open"))} />
        <Kpi
          icon={<CalendarCheck size={20} />}
          label="نسبة الإنجاز"
          value={total ? `${Math.round((done / total) * 100)}%` : "—"}
        />
      </div>
      <Panel title="مراحل طلبات الصيانة">
        <ul className="inst-stages">
          {data.stages.map(s => (
            <li key={s.status} className={s.count ? "" : "none"}>
              <i style={{ background: STAGE_COLOR[s.status] }} aria-hidden />
              <b>{num(s.count)}</b>
              <span>{maintenanceStatusLabel(s.status)}</span>
            </li>
          ))}
        </ul>
      </Panel>
      <section className="inst-dials" aria-labelledby="inst-dials-title">
        <h2 id="inst-dials-title">مخزون المساجد</h2>
        <p>نسبة المنتجات المتوفرة في كل مسجد. اضغط على المسجد لعرض منتجاته وكمياتها.</p>
        <div>
          {mosques.map(m => (
            <StockDial key={m.id} mosque={m} onOpen={() => go("stock", m.id)} />
          ))}
        </div>
      </section>
      <Panel title="مساجدكم" subtitle="اختر مسجدًا لعرض طلباته ومحاضر زياراته.">
        <div className="inst-mosques">
          {mosques.map(m => (
            <MosqueRow key={m.id} mosque={m} onOpen={() => go("requests", m.id)} />
          ))}
        </div>
      </Panel>
      <div className="inst-columns">
        <Panel title="آخر الأعمال المنجزة">
          <RequestRows rows={latest} compact empty="لا توجد أعمال منجزة بعد." />
        </Panel>
        <VisitReports mosques={mosques} limit={5} onAll={() => go("reports")} />
      </div>
      <div className="inst-actions">
        <button type="button" onClick={() => go("reports")}>
          <Files size={22} aria-hidden />
          <span>
            <b>تنزيل تقرير</b>
            <small>شهري أو نصف سنوي بصيغة PDF</small>
          </span>
          <ChevronLeft size={18} aria-hidden />
        </button>
        <button type="button" onClick={() => go("development")}>
          <Lightbulb size={22} aria-hidden />
          <span>
            <b>رفع طلب تطويري</b>
            <small>فكرة أو تحسين لأحد مساجدكم</small>
          </span>
          <ChevronLeft size={18} aria-hidden />
        </button>
      </div>
    </>
  );
}

export function Kpi({ icon, label, value, note }: { icon: ReactNode; label: string; value: string; note?: string }) {
  return (
    <div className="inst-kpi">
      <i aria-hidden>{icon}</i>
      <b>{value}</b>
      <span>{label}</span>
      {note && <small>{note}</small>}
    </div>
  );
}

/** The golden dial (owner choice 2026-12-30): a three-quarter arc filled by the available share. */
function StockDial({ mosque: m, onOpen }: { mosque: DonorMosque; onOpen: () => void }) {
  const { total, available, out, percent } = stockAvailability(m);
  const arc = (r: number, share: number) => {
    const c = 2 * Math.PI * r;
    return `${c * 0.75 * share} ${c}`;
  };
  const share = (percent ?? 0) / 100;
  const id = `dial-${m.id}`;
  return (
    <button type="button" className="inst-dial" onClick={onOpen}>
      <svg viewBox="0 0 140 136" aria-hidden>
        <defs>
          <linearGradient id={id}>
            <stop offset="0" stopColor="#1fc48c" />
            <stop offset=".55" stopColor="#f3d27a" />
            <stop offset="1" stopColor="#fff3c4" />
          </linearGradient>
          <radialGradient id={`${id}-core`} cx=".35" cy=".25">
            <stop offset="0" stopColor="#2f8a70" />
            <stop offset="1" stopColor="#05291f" />
          </radialGradient>
        </defs>
        <circle cx="70" cy="68" r="66" fill="none" stroke="#c9a24a" strokeWidth="1.5" />
        <circle cx="70" cy="68" r="38" fill={`url(#${id}-core)`} stroke="#e0ad3c" strokeWidth="1.5" />
        <g transform="rotate(135 70 68)" fill="none" strokeLinecap="round">
          <circle cx="70" cy="68" r="52" stroke="#fff" strokeOpacity=".16" strokeWidth="13" strokeDasharray={arc(52, 1)} />
          {share > 0 && (
            <>
              <circle cx="70" cy="68" r="52" stroke="#f3d27a" strokeOpacity=".25" strokeWidth="20" strokeDasharray={arc(52, share)} />
              <circle cx="70" cy="68" r="52" stroke={`url(#${id})`} strokeWidth="12" strokeDasharray={arc(52, share)} />
              <circle cx="70" cy="68" r="55" stroke="#fff" strokeOpacity=".55" strokeWidth="2" strokeDasharray={arc(55, share)} />
            </>
          )}
        </g>
        <text x="70" y="77" textAnchor="middle">
          {percent === null ? "—" : `${percent}%`}
        </text>
      </svg>
      <b>{m.name}</b>
      <span>{total ? `${num(available)} متوفر · ${num(out)} نفد` : "لا توجد منتجات مسجلة"}</span>
    </button>
  );
}

function MosqueRow({ mosque: m, onOpen }: { mosque: DonorMosque; onOpen: () => void }) {
  const { total, done, open, percent } = m.indicators.maintenance;
  const place = shortAddress(m.address);
  return (
    <button type="button" className="inst-mosque" onClick={onOpen}>
      <span className="inst-mosque-name">
        <b>{m.name}</b>
        {place && (
          <small>
            <MapPin size={13} aria-hidden /> {place}
          </small>
        )}
      </span>
      {total ? (
        <span className="inst-progress">
          <span>
            أُنجز {num(done)} من {num(total)} طلب
            <b>{percent}%</b>
          </span>
          <span className="inst-track" aria-hidden>
            <i style={{ width: `${percent}%` }} />
          </span>
        </span>
      ) : (
        <span className="inst-progress muted">لا توجد طلبات صيانة مسجلة</span>
      )}
      <span className={"inst-open" + (open ? "" : " none")}>
        {open ? `${num(open)} قيد المتابعة` : total ? "لا طلبات معلقة" : ""}
      </span>
      <ChevronLeft size={18} aria-hidden />
    </button>
  );
}

function Requests({
  data,
  mosqueId,
  setMosqueId,
}: {
  data: DonorDashboard;
  mosqueId: string;
  setMosqueId: (id: string) => void;
}) {
  const [state, setState] = useState<"open" | "done">("open");
  const [query, setQuery] = useState("");
  const mosque = data.mosques.find(m => m.id === mosqueId);
  const shown = useMemo(() => (mosque ? [mosque] : data.mosques), [mosque, data.mosques]);
  const lists = useMemo(() => {
    const words = query.trim().split(/\s+/).filter(Boolean);
    const match = (r: Row) => {
      const t = requestTitle(r.name);
      const text = `${r.name} ${t.title} ${t.category ?? ""} ${r.mosqueName}`;
      return words.every(w => text.includes(w));
    };
    return {
      open: rowsOf(shown, m => m.openRequests).filter(match).sort((a, b) => newest(a.date, b.date)),
      done: rowsOf(shown, m => m.recentDone)
        .filter(match)
        .sort((a, b) => newest(a.completedAt ?? a.date, b.completedAt ?? b.date)),
    };
  }, [shown, query]);
  const ind = mosque?.indicators;
  // Only what has something to measure: an empty gauge tells the institution nothing.
  const meters = ind
    ? [
        { label: "إنجاز مهام العامل", r: ind.tasks, note: `${num(ind.tasks.done)} من ${num(ind.tasks.total)} مهمة هذا الشهر` },
        { label: "أعمال النظافة", r: ind.cleaning, note: `${num(ind.cleaning.done)} من ${num(ind.cleaning.total)} مهمة هذا الشهر` },
      ].filter(x => x.r.percent !== null)
    : [];
  return (
    <>
      <MosqueChips
        mosques={[{ id: "", name: "كل المساجد" }, ...data.mosques]}
        value={mosque?.id ?? ""}
        onChange={setMosqueId}
      />
      {meters.length > 0 && (
        <div className="meter-grid">
          {meters.map(x => (
            <Meter key={x.label} label={x.label} percent={x.r.percent} note={x.note} empty="" />
          ))}
        </div>
      )}
      <Panel title="طلبات الصيانة">
        <div className="inst-filter">
          <div className="tabs" role="tablist" aria-label="حالة الطلبات">
            {(
              [
                ["open", `قيد المتابعة (${num(lists.open.length)})`],
                ["done", "آخر المكتملة"],
              ] as const
            ).map(([id, text]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={state === id}
                className={state === id ? "active" : ""}
                onClick={() => setState(id)}
              >
                {text}
              </button>
            ))}
          </div>
          <SearchBox value={query} onChange={setQuery} placeholder="ابحث في الطلبات" />
        </div>
        <RequestRows
          rows={lists[state]}
          hideMosque={!!mosque}
          empty={
            query.trim()
              ? "لا توجد طلبات مطابقة للبحث."
              : state === "open"
                ? "لا توجد طلبات قيد المتابعة."
                : "لا توجد طلبات مكتملة بعد."
          }
        />
      </Panel>
      {mosque && <VisitReports mosques={[mosque]} />}
    </>
  );
}

function MosqueChips({
  mosques,
  value,
  onChange,
}: {
  mosques: { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="inst-chips" role="group" aria-label="اختيار المسجد">
      {mosques.map(m => (
        <button
          key={m.id}
          type="button"
          aria-pressed={value === m.id}
          className={value === m.id ? "active" : ""}
          onClick={() => onChange(m.id)}
        >
          {m.name}
        </button>
      ))}
    </div>
  );
}

/** One mosque's stock at a time: product and quantity only. */
function Stock({
  mosques,
  mosqueId,
  setMosqueId,
}: {
  mosques: DonorMosque[];
  mosqueId: string;
  setMosqueId: (id: string) => void;
}) {
  const mosque = mosques.find(m => m.id === mosqueId) ?? mosques[0];
  if (!mosque) return <InfoNotice>لا توجد مساجد مسجلة لهذه المؤسسة بعد.</InfoNotice>;
  const items = mosque.stock ?? [];
  return (
    <>
      <MosqueChips mosques={mosques} value={mosque.id} onChange={setMosqueId} />
      <Panel title={`مخزون ${mosque.name}`}>
        {items.length ? (
          <table className="inst-table">
            <thead>
              <tr>
                <th scope="col">المنتج</th>
                <th scope="col">الكمية</th>
              </tr>
            </thead>
            <tbody>
              {items.map((x, i) => (
                <tr key={i}>
                  <td>{x.name}</td>
                  <td>
                    <b>{num(x.quantity)}</b> {x.unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">لا توجد كميات مسجلة في مخزون هذا المسجد حاليًا.</p>
        )}
      </Panel>
    </>
  );
}

function RequestRows({
  rows,
  empty,
  hideMosque,
  compact,
}: {
  rows: Row[];
  empty: string;
  hideMosque?: boolean;
  compact?: boolean;
}) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  return (
    <ul className="inst-rows">
      {rows.map(r => {
        const t = requestTitle(r.name);
        return (
          <li key={r.id}>
            <span>
              <b>{t.title}</b>
              <small>
                {[
                  t.category,
                  hideMosque ? null : r.mosqueName,
                  r.completedAt ? `أُنجز ${day(r.completedAt)}` : `رُفع ${day(r.date)}`,
                  t.number && !compact ? `رقم\u00a0${t.number}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </span>
            <StatusBadge status={r.status} />
          </li>
        );
      })}
    </ul>
  );
}

/** Visit reports the association approved and published, as PDF. */
function VisitReports({ mosques, limit, onAll }: { mosques: DonorMosque[]; limit?: number; onAll?: () => void }) {
  const [error, setError] = useState("");
  const all = mosques
    .flatMap(m => (m.reports ?? []).map(r => ({ ...r, mosqueName: m.name })))
    .sort((a, b) => newest(a.date, b.date));
  const facts = (r: DonorReport) =>
    [
      r.score === null ? "" : `البنود السليمة ${num(r.score)}%`,
      r.remarks ? `الملاحظات ${num(r.remarks)}` : "",
    ].filter(Boolean);
  return (
    <Panel
      title={limit ? "آخر محاضر الزيارات" : `محاضر الزيارات المعتمدة (${num(all.length)})`}
      action={
        limit && onAll && all.length > limit ? (
          <button type="button" className="btn btn-ghost small" onClick={onAll}>
            عرض الكل
          </button>
        ) : undefined
      }
    >
      {all.length ? (
        <ul className="inst-rows">
          {all.slice(0, limit).map(r => (
            <li key={r.visitId}>
              <span>
                <b>{r.mosqueName}</b>
                <small>{[day(r.date), ...facts(r)].join(" · ")}</small>
              </span>
              <button
                type="button"
                className="btn btn-secondary small"
                aria-label={`تنزيل محضر زيارة ${r.mosqueName} ${day(r.date)}`}
                onClick={() => {
                  setError("");
                  downloadFile(r.pdfFileId, `محضر زيارة - ${r.mosqueName} - ${r.date ?? ""}.pdf`).catch(e =>
                    setError(e.message)
                  );
                }}
              >
                <Download size={15} aria-hidden /> PDF
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">لا توجد محاضر زيارات معتمدة بعد.</p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </Panel>
  );
}

/** The institution's own contract with the association, read-only, with its PDF. */
function Contract({ contract, today }: { contract: InstitutionContract; today: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const st = contractStatus(contract, today);
  return (
    <Panel
      title="العقد مع الجمعية"
      subtitle={contract.title}
      action={
        contract.fileId ? (
          <button
            type="button"
            className="btn btn-secondary small"
            onClick={() => {
              setError("");
              downloadFile(contract.fileId!, contract.fileName || "العقد.pdf").catch(e => setError(e.message));
            }}
          >
            <Download size={15} aria-hidden /> ملف العقد
          </button>
        ) : undefined
      }
    >
      <span className={"status-badge " + STATE_TONE[st.state]}>
        <i />
        {CONTRACT_STATE_LABEL[st.state]}
        {st.daysLeft !== null &&
          (st.daysLeft >= 0 ? ` · متبقٍ ${num(st.daysLeft)} يوم` : ` · منذ ${num(-st.daysLeft)} يوم`)}
      </span>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {open && <ContractView contract={contract} today={today} hideNotes />}
      <div>
        <button
          type="button"
          className="btn btn-ghost small"
          style={{ marginTop: 12 }}
          aria-expanded={open}
          onClick={() => setOpen(v => !v)}
        >
          {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          {open ? "إخفاء تفاصيل العقد" : "عرض تفاصيل العقد"}
        </button>
      </div>
    </Panel>
  );
}
