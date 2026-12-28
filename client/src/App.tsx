import { isReadOnlyAccount, seesAll } from "@/lib/access";
import { lazy, Suspense, useState, type ReactNode } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import {
  LayoutDashboard,
  Wrench,
  Package,
  Building2,
  ClipboardList,
  UsersRound,
  MapPin,
  Files,
  ShieldCheck,
  Archive,
  Settings,
  ChevronLeft,
  Search,
  Bell,
  ChevronDown,
  Menu,
  X,
  Leaf,
  LogOut,
  LockKeyhole,
  ArrowUpLeft,
  RefreshCw,
  Loader2,
  Camera,
  HardHat,
  FolderOpen,
  Wallet,
  Eye,
  FileSignature,
  CalendarClock,
  Lightbulb,
} from "lucide-react";
import { hasFinancePermission } from "@shared/finance";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import ErrorBoundary from "@/components/ErrorBoundary";
import NotFound from "@/pages/NotFound";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { OpsProvider, useOps } from "@/contexts/OpsContext";
import { trpc } from "@/lib/trpc";
import { api } from "@/lib/ops-api";
import { EmployeeLogin } from "@/components/ops/EmployeeLogin";
import {
  Modal,
  Spinner,
  InfoNotice,
  StatusBadge,
  Field,
} from "@/components/ops/ui";
import { deriveAlerts } from "@/lib/ops-metrics";
import { hasNewContractorActivity } from "@/lib/contractor";
import { KIND_LABELS, type EntityKind } from "@shared/ops";
import Home from "@/pages/Home";
import { isMosqueWorker, MosqueWorkerApp } from "@/pages/ops/MosqueWorker";
import { AccountSwitcher, PreviewBar } from "@/components/ops/AccountSwitcher";
import { DonorApp, isDonorAccount } from "@/pages/ops/Donor";
import { ContractorApp, isContractorAccount } from "@/pages/ops/Contractor";
const MaintenancePage = lazy(() =>
  import("@/pages/ops/Maintenance").then(m => ({ default: m.MaintenancePage }))
);
const RequestMaintenancePage = lazy(() =>
  import("@/pages/ops/RequestMaintenance").then(m => ({
    default: m.RequestMaintenancePage,
  }))
);
const InventoryPage = lazy(() =>
  import("@/pages/ops/Inventory").then(m => ({ default: m.InventoryPage }))
);
const TasksPage = lazy(() =>
  import("@/pages/ops/Tasks").then(m => ({ default: m.TasksPage }))
);
const VisitsPage = lazy(() =>
  import("@/pages/ops/Tasks").then(m => ({ default: m.VisitsPage }))
);
const VisitReportPage = lazy(() =>
  import("@/pages/ops/VisitReport").then(m => ({ default: m.VisitReportPage }))
);
const VisitReportsFolder = lazy(() =>
  import("@/pages/ops/VisitReport").then(m => ({ default: m.VisitReportsFolder }))
);
const EmployeesPage = lazy(() =>
  import("@/pages/ops/Tasks").then(m => ({ default: m.EmployeesPage }))
);
const MosquesPage = lazy(() =>
  import("@/pages/ops/Registry").then(m => ({ default: m.MosquesPage }))
);
const AssetsPage = lazy(() =>
  import("@/pages/ops/Registry").then(m => ({ default: m.AssetsPage }))
);
const ReportsPage = lazy(() =>
  import("@/pages/ops/Reports").then(m => ({ default: m.ReportsPage }))
);
const FinancePage = lazy(() =>
  import("@/pages/ops/Finance").then(m => ({ default: m.FinancePage }))
);
const PlansPage = lazy(() =>
  import("@/pages/ops/Plans").then(m => ({ default: m.PlansPage }))
);
const DevelopmentPage = lazy(() =>
  import("@/pages/ops/Development").then(m => ({ default: m.DevelopmentPage }))
);
const ArchivePage = lazy(() =>
  import("@/pages/ops/Archive").then(m => ({ default: m.ArchivePage }))
);
const ContractsPage = lazy(() =>
  import("@/pages/ops/Contracts").then(m => ({ default: m.ContractsPage }))
);
const SettingsPage = lazy(() =>
  import("@/pages/ops/Archive").then(m => ({ default: m.SettingsPage }))
);
const navigation = [
  {
    path: "/",
    label: "لوحة التشغيل",
    icon: LayoutDashboard,
    section: "الرئيسية",
  },
  {
    path: "/request",
    label: "رفع طلب صيانة",
    icon: Camera,
    section: "الرئيسية",
  },
  {
    path: "/maintenance",
    label: "إدارة الصيانة",
    icon: Wrench,
    section: "إدارة الأعمال",
    kind: "maintenance",
  },
  {
    path: "/plans",
    label: "خطة الصيانة الدورية",
    icon: CalendarClock,
    section: "إدارة الأعمال",
    kind: "plan",
    admin: true,
  },
  {
    path: "/development",
    label: "الطلبات التطويرية",
    icon: Lightbulb,
    section: "إدارة الأعمال",
    kind: "development",
    admin: true,
  },
  {
    path: "/inventory",
    label: "المخزون والتوريد",
    icon: Package,
    section: "إدارة الأعمال",
    kind: "balance",
    admin: true,
  },
  {
    path: "/mosques",
    label: "دليل المساجد",
    icon: Building2,
    section: "إدارة الأعمال",
    kind: "mosque",
  },
  {
    path: "/tasks",
    label: "المهام اليومية",
    icon: ClipboardList,
    section: "إدارة الأعمال",
    kind: "task",
  },
  {
    path: "/visits",
    label: "الزيارات الميدانية",
    icon: MapPin,
    section: "إدارة الأعمال",
    kind: "visit",
  },
  {
    path: "/visit-reports",
    label: "مجلد المحاضر",
    icon: FolderOpen,
    section: "إدارة الأعمال",
  },
  {
    path: "/employees",
    label: "فريق التشغيل",
    icon: UsersRound,
    section: "إدارة الأعمال",
    kind: "employee",
    admin: true,
  },
  {
    path: "/reports",
    label: "التقارير",
    icon: Files,
    section: "السجلات والمتابعة",
    kind: "report",
    admin: true,
  },
  {
    path: "/assets",
    label: "الأصول والضمانات",
    icon: ShieldCheck,
    section: "السجلات والمتابعة",
    kind: "asset",
    admin: true,
  },
  {
    path: "/contracts",
    label: "عقود المؤسسات",
    icon: FileSignature,
    section: "السجلات والمتابعة",
    admin: true,
  },
  {
    path: "/finance",
    label: "المالية والمحافظ",
    icon: Wallet,
    section: "السجلات والمتابعة",
    finance: true,
  },
  {
    path: "/archive",
    label: "الأرشيف الموحد",
    icon: Archive,
    section: "السجلات والمتابعة",
  },
  {
    path: "/settings",
    label: "الإعدادات والترحيل",
    icon: Settings,
    section: "النظام",
    admin: true,
    // Settings, migration and backups: the real admin only, never the executive view.
    adminOnly: true,
  },
];
const kindRoute: Partial<Record<EntityKind, string>> = {
  institution: "/mosques",
  mosque: "/mosques",
  employee: "/employees",
  task: "/tasks",
  visit: "/visits",
  schedule: "/visits",
  maintenance: "/maintenance",
  product: "/inventory",
  balance: "/inventory",
  supply: "/inventory",
  movement: "/inventory",
  report: "/reports",
  asset: "/assets",
  expense: "/finance",
  funding: "/finance",
  plan: "/plans",
  development: "/development",
};
function BrandAuth({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page">
      <section className="auth-brand">
        <div className="auth-logo">
          <img src="/brand/yaamur-logo.png" alt="شعار جمعية يُعمِر" />
        </div>
        <div>
          <h1>
            عناية مستدامة
            <br />
            ببيوت الله.
          </h1>
          <p>
            منصة واحدة تجمع فريق التشغيل، وتوثّق أعمال العناية بالمساجد من أول
            طلب إلى آخر إنجاز.
          </p>
        </div>
        <small>جمعية يُعمِر للعناية بالمساجد · قسم التشغيل</small>
      </section>
      <section className="auth-content">
        <div className="auth-card">
          {children}
          <div className="auth-security">
            <LockKeyhole size={13} /> دخول موثّق · صلاحيات محددة · سجلات محفوظة
          </div>
        </div>
      </section>
    </div>
  );
}
function LoginGate() {
  const query = trpc.auth.me.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const logout = trpc.auth.logout.useMutation({
    onSuccess: () => {
      try {
        sessionStorage.removeItem("manus-cookie");
      } catch {
        // Cookie-based logout still works when sessionStorage is unavailable.
      }
      window.location.assign("/");
    },
  });
  if (query.isLoading)
    return (
      <BrandAuth>
        <Spinner label="التحقق من جلسة الدخول..." />
      </BrandAuth>
    );
  if (!query.data)
    return (
      <BrandAuth>
        <EmployeeLogin key="login" mode="login" />
        {query.error && (
          <p className="error-text">
            تعذر التحقق من الجلسة. يمكنك إعادة المحاولة أو تسجيل الدخول.
          </p>
        )}
        <button
          className="btn btn-secondary"
          onClick={() => void query.refetch()}
        >
          <RefreshCw size={14} /> إعادة التحقق
        </button>
      </BrandAuth>
    );
  if (
    (query.data as { passwordChangeRequired?: boolean })
      .passwordChangeRequired === true
  )
    return (
      <BrandAuth>
        <EmployeeLogin
          key="change"
          mode="change"
          onLogout={async () => {
            await logout.mutateAsync();
          }}
          logoutBusy={logout.isPending}
        />
      </BrandAuth>
    );
  return (
    <OpsProvider>
      <AdmissionGate />
    </OpsProvider>
  );
}
function AdmissionGate() {
  const { loading, error, snapshot, user, refresh, run, busy, records } =
    useOps();
  const [code, setCode] = useState("");
  const [claimError, setClaimError] = useState("");
  if (loading)
    return (
      <BrandAuth>
        <Spinner label="تحميل بيانات القسم..." />
      </BrandAuth>
    );
  if (error && !snapshot)
    return (
      <BrandAuth>
        <h2>تعذر الاتصال ببيانات التشغيل</h2>
        <p>{error}</p>
        <button className="btn btn-primary" onClick={() => void refresh()}>
          <RefreshCw size={15} /> إعادة المحاولة
        </button>
      </BrandAuth>
    );
  if (!user?.active)
    return (
      <BrandAuth>
        <div className="eyebrow">أهلًا، {user?.name || "بك"}</div>
        <h2>
          {snapshot?.settings.bootstrapAvailable
            ? "تفعيل مسؤول التشغيل"
            : "بانتظار اعتماد صلاحيتك"}
        </h2>
        {snapshot?.settings.bootstrapAvailable ? (
          <>
            <p>
              المنصة جاهزة لإعداد قسم التشغيل. استخدم رمز التفعيل الخاص الذي
              سُلّم لصاحب المشروع لإسناد الإدارة إلى حسابك الموثّق.
            </p>
            <form
              onSubmit={async e => {
                e.preventDefault();
                setClaimError("");
                try {
                  await run(
                    () => api.claimAdmin(code),
                    "تم تفعيل صلاحية مسؤول التشغيل"
                  );
                } catch (err: any) {
                  setClaimError(err.message);
                }
              }}
            >
              <Field label="رمز تفعيل المدير" required>
                <input
                  type="password"
                  dir="ltr"
                  value={code}
                  onChange={e => setCode(e.target.value)}
                  placeholder="أدخل الرمز الخاص لمرة واحدة"
                  autoComplete="off"
                  required
                  minLength={16}
                />
              </Field>
              {claimError && <p className="error-text">{claimError}</p>}
              <button
                className="btn btn-primary"
                type="submit"
                disabled={busy || !code}
              >
                {busy ? (
                  <Loader2 className="spin" size={16} />
                ) : (
                  <ShieldCheck size={17} />
                )}{" "}
                تفعيل حساب المدير
              </button>
            </form>
            <InfoNotice>
              هذا الرمز للمدير فقط. حسابات الموظفين تُعتمد وتُربط بملفاتهم من
              إدارة فريق التشغيل.
            </InfoNotice>
          </>
        ) : (
          <>
            <p>
              تم التحقق من حسابك، لكن لم يمنحك مسؤول التشغيل صلاحية بعد. اطلب
              منه اعتماد الحساب وربطه بملف الموظف.
            </p>
            <InfoNotice>
              لا تُعرض بيانات القسم قبل اعتماد صلاحية الحساب.
            </InfoNotice>
            <button className="btn btn-primary" onClick={() => void refresh()}>
              <RefreshCw size={15} /> التحقق من اعتماد الحساب
            </button>
          </>
        )}
      </BrandAuth>
    );
  // Mosque employees get their own restricted page instead of the operations workspace.
  return (
    <>
      <PreviewBar />
      {isDonorAccount(records, user) ? (
        <DonorApp />
      ) : isContractorAccount(records, user) ? (
        <ContractorApp />
      ) : isMosqueWorker(records, user) ? (
        <MosqueWorkerApp />
      ) : (
        <Workspace />
      )}
    </>
  );
}
function Workspace() {
  const [location, setLocation] = useLocation();
  const { records, user, snapshot, refresh, preview, stopPreview } = useOps();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [notifications, setNotifications] = useState(false);
  const logout = trpc.auth.logout.useMutation({
    onSuccess: () => window.location.reload(),
  });
  const alerts = deriveAlerts(records, user?.role === "admin");
  // Incoming maintenance requests = not yet handled ("جديد"); refreshed every minute by OpsContext.
  const incoming = records.filter(
    r => r.kind === "maintenance" && !r.archivedAt && r.status === "جديد"
  ).length;
  // Requests where a contractor acted since the admin last opened them.
  const contractorNews =
    seesAll(user) ? records.filter(hasNewContractorActivity).length : 0;
  const current = navigation.find(n => n.path === location);
  const financeAccess =
    seesAll(user) ||
    hasFinancePermission(
      records.find(r => r.kind === "employee" && r.id === user?.employeeId)
    );
  const available = navigation.filter(
    n =>
      (!n.admin || seesAll(user)) &&
      (!n.adminOnly || user?.role === "admin") &&
      (!n.finance || financeAccess)
  );
  const results = search.trim()
    ? records
        .filter(
          r =>
            !r.archivedAt &&
            (
              r.name +
              " " +
              (r.data.code || "") +
              " " +
              (r.data.description || "")
            )
              .toLowerCase()
              .includes(search.toLowerCase())
        )
        .slice(0, 20)
    : [];
  return (
    <div className="ops-shell">
      {mobileOpen && (
        <div className="sidebar-overlay" onClick={() => setMobileOpen(false)} />
      )}
      <aside className={"sidebar " + (mobileOpen ? "open" : "")}>
        <div className="sidebar-brand">
          <img src="/brand/yaamur-logo-light.png" alt="جمعية يُعمِر" />
          <h2>قسم التشغيل</h2>
          <p>جمعية يُعمِر للعناية بالمساجد</p>
        </div>
        <div className="sidebar-scroll">
          {available.map((n, index) => (
            <div key={n.path}>
              {(index === 0 || available[index - 1].section !== n.section) && (
                <div className="nav-section">{n.section}</div>
              )}
              <Link
                href={n.path}
                className={"nav-link " + (location === n.path ? "active" : "")}
                onClick={() => {
                  setMobileOpen(false);
                  setNotifications(false);
                }}
              >
                <n.icon />
                <span>{n.label}</span>
                {n.kind &&
                  records.filter(r => r.kind === n.kind && !r.archivedAt)
                    .length > 0 && (
                    <span className="nav-count">
                      {
                        records.filter(r => r.kind === n.kind && !r.archivedAt)
                          .length
                      }
                    </span>
                  )}
              </Link>
            </div>
          ))}
        </div>
        <div className="sidebar-foot">
          <div className="sidebar-purpose">
            <Leaf size={17} />
            <div>
              <strong>مساجدنا عامرة</strong>
              <p>بالعناية، نصنع أثرًا يبقى.</p>
            </div>
          </div>
          <div className="sidebar-version">منصة التشغيل · يُعمِر</div>
        </div>
      </aside>
      <div className="work-area">
        <header className="topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <button
              className="icon-btn mobile-menu"
              aria-label="فتح قائمة التنقل"
              onClick={() => setMobileOpen(!mobileOpen)}
            >
              <Menu size={20} />
            </button>
            <div className="breadcrumb">
              <span>قسم التشغيل</span>
              <ChevronLeft />
              <strong>{current?.label || "سجلات القسم"}</strong>
            </div>
          </div>
          <div className="topbar-left">
            {!preview && <AccountSwitcher />}
            <Link
              href={"/maintenance?status=" + encodeURIComponent("جديد")}
              className={"incoming-chip " + (incoming ? "has" : "")}
              title="طلبات الصيانة الواردة التي لم تُعالج بعد"
              aria-label={`طلبات الصيانة الواردة: ${incoming}`}
            >
              <Wrench size={16} />
              <span>طلبات واردة</span>
              <b>{incoming}</b>
            </Link>
            {contractorNews > 0 && (
              <Link
                href="/maintenance?contractor=new"
                className="incoming-chip has contractor-chip"
                title="طلبات أرسل فيها المقاول ردًا أو تحديثًا لم تطّلع عليه"
                aria-label={`تحديثات المقاولين الجديدة: ${contractorNews}`}
              >
                <HardHat size={16} />
                <span>تحديثات المقاولين</span>
                <b>{contractorNews}</b>
              </Link>
            )}
            <button
              className="global-search"
              onClick={() => setSearchOpen(true)}
            >
              <Search />
              <span>ابحث في سجلات القسم...</span>
              <kbd>/</kbd>
            </button>
            <button
              className="icon-btn"
              aria-label="عرض التنبيهات"
              onClick={() => setNotifications(!notifications)}
            >
              <Bell size={18} />
              {alerts.length > 0 && <i className="notification-dot" />}
            </button>
            <div className="topbar-separator" />
            <div className="user-chip">
              <div className="user-avatar">{user?.name?.[0] || "ي"}</div>
              <div>
                <strong>{user?.name || "مستخدم التشغيل"}</strong>
                <small>
                  {user?.executive ? "المدير التنفيذي" : user?.role === "admin" ? "مسؤول التشغيل" : "مراقب ميداني"}
                </small>
              </div>
            </div>
            <button
              className="icon-btn"
              aria-label={preview ? "إنهاء المعاينة" : "تسجيل الخروج"}
              title={preview ? "إنهاء المعاينة" : "تسجيل الخروج"}
              disabled={logout.isPending}
              onClick={() => (preview ? void stopPreview() : logout.mutate())}
            >
              <LogOut size={15} />
            </button>
          </div>
        </header>
        {notifications && (
          <div className="notification-panel">
            <h3>التنبيهات والمتابعة</h3>
            {alerts.length ? (
              alerts.slice(0, 8).map(a => (
                <Link
                  className="attention-item"
                  href={a.href}
                  key={a.id}
                  onClick={() => setNotifications(false)}
                >
                  <div>
                    <strong>{a.title}</strong>
                    <p>{a.description}</p>
                  </div>
                  <span className="icon-btn">
                    <ArrowUpLeft size={13} />
                  </span>
                </Link>
              ))
            ) : (
              <p className="muted small">لا توجد تنبيهات من السجلات الحالية.</p>
            )}
          </div>
        )}
        <main className="page-content">
          {isReadOnlyAccount(user) && (
            <div className="exec-banner" role="status">
              <Eye size={16} aria-hidden="true" />
              حساب المدير التنفيذي — اطلاع كامل على المنصة دون تعديل. يمكنك التصفح
              والتصدير فقط.
            </div>
          )}
          <Suspense fallback={<Spinner label="تحميل مساحة العمل..." />}>
            <Switch>
              <Route path="/" component={Home} />
              <Route path="/request">
                <RequestMaintenancePage />
              </Route>
              <Route path="/maintenance" component={MaintenancePage} />
              <Route path="/plans" component={PlansPage} />
              <Route path="/development" component={DevelopmentPage} />
              <Route path="/inventory" component={InventoryPage} />
              <Route path="/mosques" component={MosquesPage} />
              <Route path="/tasks" component={TasksPage} />
              <Route path="/visits" component={VisitsPage} />
              <Route path="/visit-report/:id" component={VisitReportPage} />
              <Route path="/visit-reports" component={VisitReportsFolder} />
              <Route path="/employees" component={EmployeesPage} />
              <Route path="/reports" component={ReportsPage} />
              <Route path="/assets" component={AssetsPage} />
              <Route path="/finance" component={FinancePage} />
              <Route path="/contracts" component={ContractsPage} />
              <Route path="/archive" component={ArchivePage} />
              <Route path="/settings" component={SettingsPage} />
              <Route path="/404" component={NotFound} />
              <Route component={NotFound} />
            </Switch>
          </Suspense>
        </main>
      </div>
      <Modal
        title="البحث الموحد في القسم"
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
      >
        <div className="search-box" style={{ width: "100%" }}>
          <Search size={18} />
          <input
            autoFocus
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="اسم المسجد، المهمة، رقم الطلب..."
          />
        </div>
        <div style={{ marginTop: 16 }}>
          {results.map(r => (
            <button
              key={r.id}
              className="file-item"
              style={{ width: "100%", marginBottom: 7 }}
              onClick={() => {
                setSearchOpen(false);
                setLocation(
                  (kindRoute[r.kind] || "/archive") + "?record=" + r.id
                );
              }}
            >
              <span>
                <b>{r.name}</b>
                <small>
                  {KIND_LABELS[r.kind]} · {r.data.code || r.id.slice(0, 8)}
                </small>
              </span>
              <StatusBadge status={r.status} />
              <ArrowUpLeft size={15} />
            </button>
          ))}
          {search && !results.length && (
            <p
              className="muted small"
              style={{ textAlign: "center", padding: 22 }}
            >
              لا توجد نتائج مطابقة في السجلات المصرّح لك بعرضها.
            </p>
          )}
          {!search && (
            <p
              className="muted small"
              style={{ textAlign: "center", padding: 22 }}
            >
              ابحث في بيانات المساجد والمهام والصيانة والزيارات.
            </p>
          )}
        </div>
        <Link
          href="/archive"
          className="btn btn-ghost small"
          onClick={() => setSearchOpen(false)}
        >
          البحث المتقدم في الأرشيف <ArrowUpLeft size={14} />
        </Link>
      </Modal>
    </div>
  );
}
export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <TooltipProvider>
          <Toaster position="bottom-left" dir="rtl" richColors />
          <LoginGate />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
