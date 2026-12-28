import { useCallback, useEffect, useMemo, useState } from "react";
import {
  EMPTY_FILTER,
  MaintenanceFilterBar,
  activeFilterCount,
  matchesRequest,
  type RequestFilter,
} from "@/components/ops/MaintenanceFilter";
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Download,
  Files,
  Lightbulb,
  LogOut,
  RefreshCw,
} from "lucide-react";
import type { OpsRecord } from "@shared/ops";
import type { DonorDashboard, DonorRequest } from "@shared/ops-indicators";
import { useOps } from "@/contexts/OpsContext";
import { trpc } from "@/lib/trpc";
import { api, downloadFile } from "@/lib/ops-api";
import {
  InfoNotice,
  Panel,
  Spinner,
  StatusBadge,
  formatDate,
  num,
} from "@/components/ops/ui";
import { MosqueIndicatorsView } from "@/components/ops/Indicators";
import { InstitutionReportPanel } from "@/components/ops/InstitutionReports";
import { InstitutionDevelopment } from "@/pages/ops/Development";
import { ContractView, STATE_TONE } from "@/pages/ops/Contracts";
import { CONTRACT_STATE_LABEL, contractStatus, type InstitutionContract } from "@shared/contract";

/**
 * Read-only performance page for a donor institution's account (scope "donor"): the
 * indicators of its own mosques only. Every figure is computed on the server.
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

type Section = "mosques" | "development" | "reports";
const SECTIONS: { id: Section; label: string; icon: typeof Building2 }[] = [
  { id: "mosques", label: "مساجدنا", icon: Building2 },
  { id: "development", label: "طلب تطويري", icon: Lightbulb },
  { id: "reports", label: "التقارير", icon: Files },
];

export function DonorApp() {
  const [section, setSection] = useState<Section>("mosques");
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
  const [rf, setRf] = useState<RequestFilter>(EMPTY_FILTER);
  // The donor's requests across all its mosques, shaped for the shared filter.
  const all = useMemo(
    () =>
      (data?.mosques ?? []).flatMap(m =>
        [...m.openRequests, ...m.recentDone].map(
          r =>
            ({
              ...r,
              kind: "maintenance",
              mosqueId: m.id,
              institutionId: null,
              assigneeId: null,
              dueDate: null,
              data: {},
              createdAt: r.date ?? "",
              mosqueName: m.name,
            }) as unknown as OpsRecord & { mosqueName: string }
        )
      ),
    [data]
  );
  const mosqueName = (id: string | null) => data?.mosques.find(m => m.id === id)?.name ?? "";
  const filtering = activeFilterCount(rf) > 0;
  const results = filtering ? all.filter(r => matchesRequest(r, rf, mosqueName)) : [];
  const totals = data?.mosques.reduce(
    (t, m) => ({
      total: t.total + m.indicators.maintenance.total,
      open: t.open + m.indicators.maintenance.open,
      done: t.done + m.indicators.maintenance.done,
    }),
    { total: 0, open: 0, done: 0 }
  );
  return (
    <div className="worker-shell">
      <header className="worker-top">
        <img src="/brand/yaamur-logo.png" alt="جمعية يُعمِر" />
        <div className="worker-who">
          <strong>{data?.institution.name || user?.name || "متابعة الأداء"}</strong>
          <small>حساب المؤسسة · متابعة الأداء والتقارير</small>
        </div>
        <button
          className="icon-btn"
          aria-label={preview ? "إنهاء المعاينة" : "تسجيل الخروج"}
          title={preview ? "إنهاء المعاينة" : "تسجيل الخروج"}
          disabled={logout.isPending}
          onClick={() => (preview ? void stopPreview() : logout.mutate())}
        >
          <LogOut size={16} />
        </button>
      </header>
      <nav className="worker-tabs three" aria-label="أقسام الصفحة">
        {SECTIONS.map(s => (
          <button
            key={s.id}
            className={"worker-tab " + (section === s.id ? "active" : "")}
            aria-current={section === s.id ? "page" : undefined}
            onClick={() => setSection(s.id)}
          >
            <s.icon size={20} />
            <span>{s.label}</span>
          </button>
        ))}
      </nav>
      <main className="worker-main donor-main">
        {error ? (
          <InfoNotice tone="amber">
            {error}{" "}
            <button className="btn btn-ghost small" onClick={() => void load()}>
              <RefreshCw size={14} /> إعادة المحاولة
            </button>
          </InfoNotice>
        ) : !data ? (
          preview ? (
            <InfoNotice tone="amber">
              حساب المتابعة غير مكتمل: تأكد أن الملف نشط ومرتبط بمؤسسة.
            </InfoNotice>
          ) : (
            <Spinner label="تحميل مؤشرات المساجد..." />
          )
        ) : section === "development" ? (
          <InstitutionDevelopment mosques={data.mosques.map(m => ({ id: m.id, name: m.name }))} />
        ) : section === "reports" ? (
          <InstitutionReportPanel />
        ) : (
          <>
            <div className="maint-strip">
              <div>
                <span>عدد المساجد</span>
                <b>{num(data.mosques.length)}</b>
              </div>
              <div>
                <span>طلبات الصيانة</span>
                <b>{num(totals!.total)}</b>
              </div>
              <div>
                <span>المعلقة</span>
                <b>{num(totals!.open)}</b>
              </div>
              <div>
                <span>نسبة الإنجاز</span>
                <b>{totals!.total ? `${Math.round((totals!.done / totals!.total) * 100)}%` : "—"}</b>
              </div>
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              مهام العمال والنظافة عن شهر {formatDate(data.today).replace(/^\S+\s/, "")} حتى اليوم ·
              تُحدَّث البيانات تلقائيًا كل دقيقة.
            </p>
            {all.length > 0 && (
              <MaintenanceFilterBar
                requests={all}
                value={rf}
                onChange={setRf}
                nameOf={mosqueName}
                hide={["institutionId", "overdue"]}
                placeholder="ابحث عن طلب بالاسم أو المسجد…"
              />
            )}
            {filtering && (
              <Panel title={`نتائج البحث في طلبات الصيانة (${num(results.length)})`}>
                {results.length ? (
                  <div className="worker-list">
                    {results.map(r => (
                      <div key={r.id} className="worker-row">
                        <span>
                          {r.name}
                          <small className="muted" style={{ display: "block" }}>
                            {r.mosqueName} · {formatDate(r.completedAt ?? r.date)}
                            {r.priority === "عاجلة" ? " · عاجلة" : ""}
                          </small>
                        </span>
                        <StatusBadge status={r.status} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted small">لا توجد طلبات مطابقة.</p>
                )}
              </Panel>
            )}
            {data.contract && <DonorContract contract={data.contract} today={data.today} />}
            {data.mosques.length ? (
              data.mosques.map(m => <DonorMosqueCard key={m.id} mosque={m} />)
            ) : (
              <InfoNotice>لا توجد مساجد مسجلة لهذه المؤسسة بعد.</InfoNotice>
            )}
          </>
        )}
      </main>
    </div>
  );
}

/** The institution's own contract with the association, read-only, with its PDF. */
function DonorContract({ contract, today }: { contract: InstitutionContract; today: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const st = contractStatus(contract, today);
  return (
    <Panel
      title="عقد التشغيل والصيانة مع الجمعية"
      subtitle={contract.title}
      action={
        contract.fileId ? (
          <button
            className="btn btn-secondary small"
            onClick={() => {
              setError("");
              downloadFile(contract.fileId!, contract.fileName || "العقد.pdf").catch(e => setError(e.message));
            }}
          >
            <Download size={14} /> ملف العقد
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
      {error && <p className="error-text">{error}</p>}
      {open ? (
        <ContractView contract={contract} today={today} hideNotes />
      ) : null}
      <button className="btn btn-ghost small" style={{ marginTop: 10 }} onClick={() => setOpen(v => !v)}>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        {open ? "إخفاء تفاصيل العقد" : "عرض تفاصيل العقد"}
      </button>
    </Panel>
  );
}

function DonorMosqueCard({ mosque }: { mosque: DonorDashboard["mosques"][number] }) {
  const [open, setOpen] = useState(false);
  return (
    <Panel title={mosque.name} subtitle={mosque.address ?? undefined}>
      <MosqueIndicatorsView
        ind={mosque.indicators}
        stockEmpty={
          mosque.indicators.stock.total
            ? "لم تُحدَّد الحدود العليا للأصناف بعد"
            : "لا توجد أصناف في مخزون المسجد"
        }
      />
      <button
        className="btn btn-ghost small"
        style={{ marginTop: 10 }}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        {open ? "إخفاء طلبات الصيانة" : "عرض طلبات الصيانة"}
      </button>
      {open && (
        <div className="donor-requests">
          <RequestList
            title={`الطلبات المعلقة (${num(mosque.openRequests.length)})`}
            rows={mosque.openRequests}
            empty="لا توجد طلبات معلقة."
          />
          <RequestList
            title="آخر الطلبات المكتملة"
            rows={mosque.recentDone}
            empty="لا توجد طلبات مكتملة."
          />
        </div>
      )}
      <ReportList mosque={mosque} />
    </Panel>
  );
}

/** Visit reports the association approved and published for this mosque, as PDF. */
function ReportList({ mosque }: { mosque: DonorDashboard["mosques"][number] }) {
  const [error, setError] = useState("");
  const reports = mosque.reports ?? [];
  if (!reports.length) return null;
  return (
    <div className="donor-requests">
      <h4 className="donor-list-title">محاضر الزيارات المعتمدة ({num(reports.length)})</h4>
      <div className="worker-list">
        {reports.map(r => (
          <div key={r.visitId} className="worker-row">
            <span>
              محضر زيارة {formatDate(r.date)}
              <small className="muted" style={{ display: "block" }}>
                {r.score === null ? "" : `البنود السليمة ${num(r.score)}%`}
                {r.remarks ? ` · ملاحظات ${num(r.remarks)}` : ""}
              </small>
            </span>
            <button
              className="btn btn-secondary small"
              onClick={() => {
                setError("");
                downloadFile(r.pdfFileId, `محضر زيارة - ${mosque.name} - ${r.date ?? ""}.pdf`).catch(
                  e => setError(e.message)
                );
              }}
            >
              <Download size={14} /> PDF
            </button>
          </div>
        ))}
      </div>
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

function RequestList({ title, rows, empty }: { title: string; rows: DonorRequest[]; empty: string }) {
  return (
    <div>
      <h4 className="donor-list-title">{title}</h4>
      {rows.length ? (
        <div className="worker-list">
          {rows.map(r => (
            <div key={r.id} className="worker-row">
              <span>
                {r.name}
                <small className="muted" style={{ display: "block" }}>
                  {formatDate(r.completedAt ?? r.date)}
                  {r.priority === "عاجلة" ? " · عاجلة" : ""}
                </small>
              </span>
              <StatusBadge status={r.status} />
            </div>
          ))}
        </div>
      ) : (
        <p className="muted small">{empty}</p>
      )}
    </div>
  );
}
