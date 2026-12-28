import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CalendarCheck,
  CheckCircle2,
  ChevronLeft,
  Clock3,
  Eye,
  Files,
  LayoutDashboard,
  LogOut,
  UsersRound,
  Wallet,
} from "lucide-react";
import { todayRiyadh } from "@shared/ops";
import { CONTRACT_STATE_LABEL } from "@shared/contract";
import { WALLET_LEVEL_LABEL } from "@shared/finance";
import { MONTHS_AR } from "@shared/institution-report";
import {
  OLD_REQUEST_DAYS,
  executiveOverview,
  type ExecInstitution,
  type ExecOverview,
} from "@shared/executive-view";
import { useOps } from "@/contexts/OpsContext";
import { trpc } from "@/lib/trpc";
import { InfoNotice, Panel, SearchBox, money, num } from "@/components/ops/ui";
import { InstitutionReportPanel } from "@/components/ops/InstitutionReports";
import { InstitutionLogo, Kpi } from "@/pages/ops/Donor";
import { STATE_TONE } from "@/pages/ops/Contracts";

/**
 * The executive director's own page: a dashboard, not the operations workspace. Opens the
 * institutions' and mosque workers' accounts view-only; the server refuses any other account
 * and every write.
 */
type Section = "home" | "institutions" | "workers" | "reports";
const SECTIONS: { id: Section; label: string; icon: typeof Building2 }[] = [
  { id: "home", label: "لوحة المتابعة", icon: LayoutDashboard },
  { id: "institutions", label: "المؤسسات", icon: Building2 },
  { id: "workers", label: "العمال", icon: UsersRound },
  { id: "reports", label: "التقارير", icon: Files },
];
// Coming back from a viewed account returns to the section it was opened from.
let lastSection: Section = "home";

const mosquesText = (n: number) =>
  n === 1 ? "مسجد واحد" : n === 2 ? "مسجدان" : `${num(n)} ${n >= 3 && n <= 10 ? "مساجد" : "مسجدًا"}`;
const monthName = (month: string) => MONTHS_AR[Number(month.slice(5)) - 1];

export function ExecutiveApp() {
  const { records, user, preview, stopPreview, startPreview, busy } = useOps();
  const [section, setSection] = useState<Section>(lastSection);
  const data = useMemo(() => executiveOverview(records, todayRiyadh()), [records]);
  const logout = trpc.auth.logout.useMutation({ onSuccess: () => window.location.reload() });
  const go = (next: Section) => {
    lastSection = next;
    setSection(next);
    window.scrollTo({ top: 0 });
  };
  const open = (id: string) => {
    window.scrollTo({ top: 0 });
    void startPreview(id);
  };
  const exitLabel = preview ? "إنهاء المعاينة" : "تسجيل الخروج";
  return (
    <div className="inst-shell exec">
      <header className="inst-header">
        <div className="inst-bar">
          <img src="/brand/yaamur-logo-light.png" alt="جمعية يعمر للعناية بالمساجد" />
          <nav className="inst-nav" aria-label="أقسام اللوحة">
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
        {section === "home" && (
          <div className="inst-hero">
            <div>
              <h1>{user?.name || "المدير التنفيذي"}</h1>
              <p>
                {new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", {
                  timeZone: "Asia/Riyadh",
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                }).format(new Date())}
              </p>
            </div>
          </div>
        )}
      </header>
      <main className="inst-main">
        {section === "home" ? (
          <Overview data={data} go={go} />
        ) : section === "institutions" ? (
          <Institutions list={data.institutions} open={open} busy={busy} />
        ) : section === "workers" ? (
          <Workers data={data} open={open} busy={busy} />
        ) : (
          <InstitutionReportPanel
            institutions={records.filter(r => r.kind === "institution" && !r.archivedAt)}
          />
        )}
      </main>
      <footer className="inst-foot">جمعية يعمر للعناية بالمساجد</footer>
    </div>
  );
}

function Overview({ data, go }: { data: ExecOverview; go: (s: Section) => void }) {
  const { requests: r, visits, wallets } = data;
  return (
    <>
      <div className="inst-kpis">
        <Kpi
          icon={<CheckCircle2 size={20} />}
          label="إنجاز طلبات الصيانة"
          value={r.percent === null ? "—" : `${r.percent}%`}
          note={`${num(r.done)} من ${num(r.total)} طلب`}
        />
        <Kpi
          icon={<Clock3 size={20} />}
          label="طلبات قيد المتابعة"
          value={num(r.open)}
          note={r.late ? `منها ${num(r.late)} متأخرة` : `المساجد: ${num(data.mosques)}`}
        />
        <Kpi
          icon={<CalendarCheck size={20} />}
          label="زيارات هذا الشهر"
          value={num(visits.done)}
          note={`من ${num(visits.total)} مجدولة حتى اليوم`}
        />
        <Kpi
          icon={<Wallet size={20} />}
          label="المتبقي في المحافظ (ر.س)"
          value={num(Math.round(wallets.remaining))}
          note={
            wallets.lastMonth
              ? `المصروفات مسجلة حتى ${monthName(wallets.lastMonth)} ${wallets.lastMonth.slice(0, 4)}`
              : "لا مصروفات مسجلة"
          }
        />
      </div>
      <div className="inst-columns">
        <Panel title="طلبات الصيانة حسب شهر رفعها" subtitle="كم أُنجز من طلبات كل شهر حتى اليوم.">
          <MonthsChart months={data.months} />
        </Panel>
        <Attention data={data} />
      </div>
      <Panel
        title="أداء المؤسسات"
        action={
          <button type="button" className="btn btn-ghost small" onClick={() => go("institutions")}>
            عرض الحسابات
          </button>
        }
      >
        <div className="exec-table" role="table" aria-label="أداء المؤسسات">
          <div className="exec-row head" role="row">
            {["المؤسسة", "إنجاز الطلبات", "قيد المتابعة", "المصروف من المحفظة"].map(h => (
              <span key={h} role="columnheader">
                {h}
              </span>
            ))}
          </div>
          {data.institutions.map(i => (
            <div key={i.id} className="exec-row" role="row">
              <span role="cell">
                <b>{i.name}</b>
                <small>{mosquesText(i.mosques)}</small>
              </span>
              <span role="cell">
                <Progress percent={i.percent} text={`أُنجز ${num(i.done)} من ${num(i.total)}`} />
              </span>
              <span role="cell" className="exec-open">
                <b>{num(i.open)}</b>
              </span>
              <span role="cell">
                {i.funded > 0 ? (
                  <Progress percent={i.usedPercent} text={`المتبقي ${money(i.remaining)}`} gold />
                ) : (
                  <small>لا إيداعات مسجلة</small>
                )}
              </span>
            </div>
          ))}
        </div>
      </Panel>
    </>
  );
}

function Progress({ percent, text, gold }: { percent: number | null; text: string; gold?: boolean }) {
  if (percent === null) return <small>لا توجد طلبات</small>;
  return (
    <span className="inst-progress">
      <span>
        {text}
        <b>{gold ? `صُرف ${percent}%` : `${percent}%`}</b>
      </span>
      <span className={"inst-track" + (gold ? " gold" : "")} aria-hidden>
        <i style={{ width: `${Math.min(100, percent)}%` }} />
      </span>
    </span>
  );
}

/** Stacked columns: requests raised in the month, completed below and still open above. */
function MonthsChart({ months }: { months: ExecOverview["months"] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...months.map(m => m.done + m.open));
  const height = (n: number) => `${(n / max) * 100}%`;
  return (
    <div className="exec-chart">
      <div className="exec-legend">
        <span>
          <i className="done" /> أُنجز
        </span>
        <span>
          <i className="open" /> قيد المتابعة
        </span>
      </div>
      <div className="exec-bars">
        {months.map((m, i) => (
          <button
            key={m.month}
            type="button"
            className="exec-bar"
            aria-label={`${monthName(m.month)} ${m.month.slice(0, 4)}: أُنجز ${m.done}، قيد المتابعة ${m.open}`}
            onMouseEnter={() => setActive(i)}
            onMouseLeave={() => setActive(null)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
          >
            {active === i && (
              <span className="exec-tip" role="tooltip">
                <b>
                  {monthName(m.month)} {m.month.slice(0, 4)}
                </b>
                <span>أُنجز {num(m.done)}</span>
                <span>قيد المتابعة {num(m.open)}</span>
              </span>
            )}
            <span className="exec-stack">
              <em>{num(m.done + m.open)}</em>
              {m.open > 0 && <i className="open" style={{ height: height(m.open) }} />}
              {m.done > 0 && <i className="done" style={{ height: height(m.done) }} />}
            </span>
            <small>{monthName(m.month)}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

function Attention({ data }: { data: ExecOverview }) {
  const items: { key: string; title: string; text: string }[] = [];
  if (data.requests.old)
    items.push({
      key: "old",
      title: `طلبات مفتوحة منذ أكثر من ${OLD_REQUEST_DAYS} يومًا: ${num(data.requests.old)}`,
      text: data.institutions
        .filter(i => i.old)
        .map(i => `${i.name}: ${num(i.old)}`)
        .join(" · "),
    });
  for (const i of data.institutions) {
    if (WALLET_LEVEL_LABEL[i.walletLevel])
      items.push({
        key: "w" + i.id,
        title: `محفظة ${i.name}`,
        text: `صُرف ${num(i.usedPercent)}% · المتبقي ${money(i.remaining)}`,
      });
    if (i.contractState === "ending" || i.contractState === "expired")
      items.push({
        key: "c" + i.id,
        title: `عقد ${i.name} ${CONTRACT_STATE_LABEL[i.contractState]}`,
        text:
          i.contractDaysLeft === null
            ? ""
            : i.contractDaysLeft >= 0
              ? `متبقٍ ${num(i.contractDaysLeft)} يوم`
              : `منذ ${num(-i.contractDaysLeft)} يوم`,
      });
  }
  if (data.pendingReports)
    items.push({ key: "p", title: "محاضر بانتظار الاعتماد النهائي", text: `العدد ${num(data.pendingReports)}` });
  if (data.newDevelopment)
    items.push({ key: "d", title: "طلبات تطويرية جديدة من المؤسسات", text: `العدد ${num(data.newDevelopment)}` });
  return (
    <Panel title="يستحق المتابعة">
      {items.length ? (
        <ul className="inst-rows exec-attention">
          {items.map(i => (
            <li key={i.key}>
              <AlertTriangle size={18} aria-hidden />
              <span>
                <b>{i.title}</b>
                {i.text && <small>{i.text}</small>}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">لا شيء يستدعي المتابعة الآن.</p>
      )}
    </Panel>
  );
}

function Institutions({
  list,
  open,
  busy,
}: {
  list: ExecInstitution[];
  open: (id: string) => void;
  busy: boolean;
}) {
  if (!list.length) return <InfoNotice>لا توجد مؤسسات مسجلة بعد.</InfoNotice>;
  return (
    <div className="exec-cards">
      {list.map(i => (
        <section key={i.id} className="exec-card">
          <InstitutionLogo key={i.logoFileId ?? "none"} id={i.logoFileId} />
          <h2>{i.name}</h2>
          <dl>
            <div>
              <dt>المساجد</dt>
              <dd>{num(i.mosques)}</dd>
            </div>
            <div>
              <dt>نسبة الإنجاز</dt>
              <dd>{i.percent === null ? "—" : `${i.percent}%`}</dd>
            </div>
            <div>
              <dt>قيد المتابعة</dt>
              <dd>{num(i.open)}</dd>
            </div>
          </dl>
          <p>
            العقد{" "}
            <span className={"status-badge " + STATE_TONE[i.contractState]}>
              <i />
              {CONTRACT_STATE_LABEL[i.contractState]}
            </span>
          </p>
          {i.accountId ? (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => open(i.accountId!)}
            >
              <Eye size={17} aria-hidden /> عرض حساب المؤسسة
            </button>
          ) : (
            <p className="muted">لا يوجد حساب متابعة لهذه المؤسسة.</p>
          )}
        </section>
      ))}
    </div>
  );
}

function Workers({ data, open, busy }: { data: ExecOverview; open: (id: string) => void; busy: boolean }) {
  const [query, setQuery] = useState("");
  const words = query.trim().split(/\s+/).filter(Boolean);
  const list = data.workers.filter(w => words.every(q => `${w.name} ${w.mosqueName ?? ""}`.includes(q)));
  return (
    <Panel
      title={`عمال المساجد (${num(data.workers.length)})`}
      subtitle="اختر عاملًا لعرض حسابه كما يراه."
      action={<SearchBox value={query} onChange={setQuery} placeholder="ابحث باسم العامل أو المسجد" />}
    >
      <div className="inst-mosques">
        {list.map(w => (
          <button key={w.id} type="button" className="inst-mosque" disabled={busy} onClick={() => open(w.id)}>
            <span className="inst-mosque-name">
              <b>{w.name}</b>
              <small>
                <Building2 size={13} aria-hidden /> {w.mosqueName ?? "غير مرتبط بمسجد"}
              </small>
            </span>
            {w.percent === null ? (
              <span className="inst-progress">لا مهام مسجلة هذا الشهر</span>
            ) : (
              <Progress percent={w.percent} text={`أنجز ${num(w.done)} من ${num(w.total)} مهمة هذا الشهر`} />
            )}
            <span className="exec-view">
              <Eye size={15} aria-hidden /> عرض الحساب
            </span>
            <ChevronLeft size={18} aria-hidden />
          </button>
        ))}
        {!list.length && <p className="muted">لا يوجد عامل مطابق.</p>}
      </div>
    </Panel>
  );
}
