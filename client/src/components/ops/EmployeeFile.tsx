import { useRef, useState } from "react";
import { Link } from "wouter";
import {
  Archive,
  Building2,
  FolderOpen,
  KeyRound,
  Mail,
  Pencil,
  Phone,
  ShieldCheck,
  Trash2,
  UserPlus,
} from "lucide-react";
import { MAINTENANCE_CLOSED_STATUSES, WEEKDAY_LABELS, hasMaintenanceDeletePermission, hasMaintenanceStatusPermission, type DailyTaskTemplate, type OpsRecord, type OpsUser } from "@shared/ops";
import { hasVisitReportPermission } from "@shared/visit-report";
import { roleLabel, useOps } from "@/contexts/OpsContext";
import { api } from "@/lib/ops-api";
import {
  AttachmentBox,
  InfoNotice,
  Modal,
  RecordHistory,
  StatusBadge,
  num,
} from "@/components/ops/ui";

/**
 * The employee file (owner request 2026-12-24): the login account lives inside the file,
 * with clear add / edit / delete actions. "Delete" archives the file and stops its login;
 * the server never erases tasks, visits, requests or stock movements.
 */
export interface EmployeePerformance {
  total: number;
  complete: number;
  late: number;
  rate: number;
}
export interface EmployeeActions {
  open: () => void;
  edit: () => void;
  remove: () => void;
  createLogin: () => void;
  resetPassword: (account: OpsUser) => void;
  manageLogin: (account: OpsUser) => void;
}

/** Where the employee works: their mosque, their institution, or the reach of their role. */
export function workplaceOf(record: OpsRecord, records: OpsRecord[]): string {
  const { scope } = record.data;
  if (scope === "contractor") return "طلبات الصيانة المسندة إليه";
  if (scope === "executive") return "اطلاع على جميع الأقسام";
  if (scope === "all" || (!scope && record.data.supervisesAllMosques === true))
    return "جميع المساجد";
  const id =
    scope === "institution" || scope === "donor"
      ? record.institutionId
      : (Array.isArray(record.data.mosqueIds) && record.data.mosqueIds[0]) || record.mosqueId;
  return records.find(r => r.id === id)?.name ?? "لم يُحدد";
}

function Identity({ record, large = false }: { record: OpsRecord; large?: boolean }) {
  return (
    <div className={"emp-identity" + (large ? " large" : "")}>
      <span className="emp-avatar" aria-hidden="true">
        {record.name.trim().replace(/^م\/\s*/, "").charAt(0) || "؟"}
      </span>
      <div>
        <h3>{record.name}</h3>
        <p>{record.data.title || roleLabel(record.data)}</p>
      </div>
      <StatusBadge status={record.data.active === false ? "غير نشط" : "نشط"} />
    </div>
  );
}

const daysLabel = (days: number[]) => {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 7) return "كل يوم";
  return sorted.join() === "0,1,2,3,4"
    ? "من الأحد إلى الخميس"
    : sorted.map(d => WEEKDAY_LABELS[d]).join("، ");
};
/** The duties assigned to the employee: scheduled visits count as one duty, then the daily tasks. */
export function dutiesOf(record: OpsRecord, records: OpsRecord[]) {
  const schedules = records.filter(
    r =>
      r.kind === "schedule" &&
      !r.archivedAt &&
      r.assigneeId === record.id &&
      ["نشط", "معتمد"].includes(r.status)
  );
  const daysOf = (s: OpsRecord): number[] =>
    s.data.frequency === "daily"
      ? [0, 1, 2, 3, 4, 5, 6]
      : Array.isArray(s.data.weekdays)
        ? s.data.weekdays.map(Number)
        : [];
  // The mosques to visit on each day, as the visit schedule says.
  const visits = WEEKDAY_LABELS.map((day, d) => ({
    day,
    mosques: [
      ...new Set(
        schedules
          .filter(s => daysOf(s).includes(d))
          .flatMap(s => (Array.isArray(s.data.mosqueIds) ? s.data.mosqueIds : []))
      ),
    ].map(id => records.find(r => r.id === id)?.name ?? "مسجد غير معروف"),
  })).filter(v => v.mosques.length);
  const daily: DailyTaskTemplate[] = Array.isArray(record.data.dailyTasks)
    ? record.data.dailyTasks
    : [];
  return [
    ...(schedules.length
      ? [
          {
            id: "visits",
            name: "زيارة ميدانية وتعبئة المحضر",
            note: "",
            days: "",
            visits,
          },
        ]
      : []),
    ...daily.map(t => ({
      id: t.id,
      name: t.name,
      note: t.description ?? "",
      days: daysLabel(t.weekdays ?? []),
      visits: [],
    })),
  ];
}

function Performance({ value }: { value: EmployeePerformance }) {
  if (!value.total) return <p className="emp-empty">لا توجد مهام مسندة في هذه الفترة.</p>;
  return (
    <>
      <dl className="emp-stats">
        <div>
          <dt>المهام</dt>
          <dd>{num(value.total)}</dd>
        </div>
        <div>
          <dt>المكتملة</dt>
          <dd>{num(value.complete)}</dd>
        </div>
        <div className={value.late ? "late" : ""}>
          <dt>المتأخرة</dt>
          <dd>{num(value.late)}</dd>
        </div>
        <div>
          <dt>الإنجاز</dt>
          <dd>{value.rate}%</dd>
        </div>
      </dl>
      <div
        className="progress-track"
        role="progressbar"
        aria-label="نسبة الإنجاز"
        aria-valuenow={value.rate}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="progress-fill" style={{ width: `${value.rate}%` }} />
      </div>
    </>
  );
}

export function EmployeeCard({
  record,
  account,
  performance,
  canManage,
  actions,
}: {
  record: OpsRecord;
  account?: OpsUser;
  performance: EmployeePerformance;
  canManage: boolean;
  actions: EmployeeActions;
}) {
  const { records } = useOps();
  return (
    <article className="emp-card">
      <Identity record={record} />
      <ul className="emp-lines">
        <li>
          <Building2 size={17} /> <span>{workplaceOf(record, records)}</span>
        </li>
        {record.data.phone && (
          <li>
            <Phone size={17} /> <span dir="ltr">{record.data.phone}</span>
          </li>
        )}
      </ul>
      {canManage &&
        (account ? (
          <div className={"emp-login " + (account.active ? "on" : "off")}>
            <KeyRound size={18} />
            <div>
              <b>{account.active ? "له حساب دخول" : "حساب الدخول موقوف"}</b>
              <span dir="ltr">{account.email || "—"}</span>
            </div>
          </div>
        ) : (
          <div className="emp-login none">
            <KeyRound size={18} />
            <div>
              <b>ليس له حساب دخول</b>
            </div>
            {record.data.active === true && (
              <button type="button" className="btn btn-primary" onClick={actions.createLogin}>
                <UserPlus size={16} /> إنشاء حساب
              </button>
            )}
          </div>
        ))}
      <Performance value={performance} />
      <div className="emp-actions">
        <button type="button" className="btn btn-secondary" onClick={actions.open}>
          <FolderOpen size={16} /> فتح الملف
        </button>
        {canManage && (
          <>
            <button type="button" className="btn btn-ghost" onClick={actions.edit}>
              <Pencil size={16} /> تعديل
            </button>
            <button type="button" className="btn btn-danger" onClick={actions.remove}>
              <Trash2 size={16} /> حذف
            </button>
          </>
        )}
      </div>
    </article>
  );
}

export function EmployeeFileModal({
  record,
  account,
  performance,
  canManage,
  actions,
  onClose,
}: {
  record: OpsRecord;
  account?: OpsUser;
  performance: EmployeePerformance;
  canManage: boolean;
  actions: EmployeeActions;
  onClose: () => void;
}) {
  const ops = useOps();
  const manage = canManage && !record.archivedAt;
  const duties = dutiesOf(record, ops.records);
  const permissions = [
    hasVisitReportPermission(record) && "محضر الزيارة الميدانية",
    hasMaintenanceStatusPermission(record) && "تحديث حالة طلبات الصيانة",
    hasMaintenanceDeletePermission(record) && "حذف طلبات الصيانة",
    record.data.finance === true && "المالية والفواتير",
  ].filter(Boolean);
  return (
    <Modal
      open
      wide
      title="ملف الموظف"
      onClose={() => {
        if (!ops.busy) onClose();
      }}
    >
      <div className="emp-file">
        <Identity record={record} large />
        {record.archivedAt && (
          <InfoNotice tone="amber">هذا الملف محذوف من قائمة الموظفين ومحفوظ في الأرشيف.</InfoNotice>
        )}

        <section>
          <h4>البيانات الأساسية</h4>
          <dl className="emp-facts">
            <div>
              <dt>نوع الحساب</dt>
              <dd>{roleLabel(record.data)}</dd>
            </div>
            <div>
              <dt>مكان العمل</dt>
              <dd>{workplaceOf(record, ops.records)}</dd>
            </div>
            <div>
              <dt>الجوال</dt>
              <dd dir="ltr">{record.data.phone || "—"}</dd>
            </div>
            <div>
              <dt>البريد</dt>
              <dd dir="ltr">{record.data.email || "—"}</dd>
            </div>
            {permissions.length > 0 && (
              <div className="wide">
                <dt>صلاحيات إضافية</dt>
                <dd>{permissions.join("، ")}</dd>
              </div>
            )}
          </dl>
        </section>

        {canManage && (
          <section>
            <h4>حساب الدخول</h4>
            {account ? (
              <>
                <dl className="emp-facts">
                  <div>
                    <dt>
                      <Mail size={14} /> بريد الدخول
                    </dt>
                    <dd dir="ltr">{account.email || "—"}</dd>
                  </div>
                  <div>
                    <dt>
                      <ShieldCheck size={14} /> حالة الدخول
                    </dt>
                    <dd>{account.active ? "مفعّل" : "موقوف"}</dd>
                  </div>
                </dl>
                {manage && (
                  <div className="emp-actions">
                    {account.role !== "admin" && account.active && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => actions.resetPassword(account)}
                      >
                        <KeyRound size={16} /> كلمة مرور جديدة
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => actions.manageLogin(account)}
                    >
                      <ShieldCheck size={16} /> إيقاف الدخول أو تعديل الصلاحية
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="emp-login none">
                <KeyRound size={18} />
                <div>
                  <b>ليس له حساب دخول</b>
                  <span>
                    {record.data.active === true
                      ? "تظهر لك كلمة مرور مؤقتة مرة واحدة، ويغيّرها الموظف عند أول دخول."
                      : "فعّل ملف الموظف أولًا من «تعديل»، ثم أنشئ الحساب."}
                  </span>
                </div>
                {manage && record.data.active === true && (
                  <button type="button" className="btn btn-primary" onClick={actions.createLogin}>
                    <UserPlus size={16} /> إنشاء حساب
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {duties.length > 0 && (
          <section>
            <h4>المهام المسندة</h4>
            <ol className="emp-duties">
              {duties.map((d, i) => (
                <li key={d.id}>
                  <span className="emp-duty-no">{num(i + 1)}</span>
                  <div>
                    <b>{d.name}</b>
                    {d.note && <p>{d.note}</p>}
                    {d.visits.length > 0 && (
                      <dl className="emp-duty-visits">
                        {d.visits.map(v => (
                          <div key={v.day}>
                            <dt>{v.day}</dt>
                            <dd>{v.mosques.join("، ")}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </div>
                  {d.days && <span className="emp-duty-days">{d.days}</span>}
                </li>
              ))}
            </ol>
          </section>
        )}

        <section>
          <h4>الأداء</h4>
          <Performance value={performance} />
        </section>

        <section>
          <h4>المرفقات والسجل</h4>
          <AttachmentBox recordId={record.id} readOnly={!manage} />
          <RecordHistory record={record} />
        </section>

        <div className="form-actions">
          <Link
            className="btn btn-secondary"
            href={`/archive?employee=${encodeURIComponent(record.id)}`}
          >
            <Archive size={16} /> أرشيف الموظف
          </Link>
          {manage && (
            <>
              <button type="button" className="btn btn-ghost" onClick={actions.edit}>
                <Pencil size={16} /> تعديل الملف
              </button>
              <button type="button" className="btn btn-danger" onClick={actions.remove}>
                <Trash2 size={16} /> حذف الملف
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** What stays assigned to an employee whose file is about to be deleted. */
export function openWorkOf(record: OpsRecord, records: OpsRecord[]) {
  const live = records.filter(r => !r.archivedAt);
  return {
    tasks: live.filter(
      r =>
        r.kind === "task" &&
        r.assigneeId === record.id &&
        !r.completedAt &&
        !["مكتمل", "تمت المراجعة"].includes(r.status)
    ).length,
    visits: live.filter(
      r => r.kind === "visit" && r.assigneeId === record.id && r.status === "مجدولة"
    ).length,
    requests: live.filter(
      r =>
        r.kind === "maintenance" &&
        (r.assigneeId === record.id || r.data.contractorId === record.id) &&
        !MAINTENANCE_CLOSED_STATUSES.includes(r.status)
    ).length,
  };
}

export function DeleteEmployee({
  record,
  account,
  onClose,
  onDeleted,
}: {
  record: OpsRecord;
  account?: OpsUser;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const ops = useOps();
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const work = openWorkOf(record, ops.records);
  const remaining = [
    work.tasks && `${num(work.tasks)} مهمة`,
    work.visits && `${num(work.visits)} زيارة مجدولة`,
    work.requests && `${num(work.requests)} طلب صيانة`,
  ].filter(Boolean);
  const isAdminAccount = account?.role === "admin";

  async function confirm() {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      await ops.run(async () => {
        // Stop the login first: the server refuses to change an account whose file is archived.
        if (account?.active)
          await api.setUser({
            id: account.id,
            role: account.role,
            active: false,
            employeeId: record.id,
          });
        await api.remove(record.id);
      }, "تم حذف ملف الموظف من القائمة");
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر حذف الملف");
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  return (
    <Modal open title="حذف ملف الموظف" onClose={() => !pending && onClose()}>
      <p className="emp-delete-question">
        هل تريد حذف ملف <b>{record.name}</b>؟
      </p>
      <ul className="emp-delete-list">
        <li>يختفي الملف من قائمة الموظفين.</li>
        {account && !isAdminAccount && <li>يتوقف حساب دخوله فورًا.</li>}
        <li>تبقى مهامه وزياراته وحركاته السابقة محفوظة في الأرشيف.</li>
        <li>لا يمكن استرجاع الملف من المنصة بعد حذفه.</li>
      </ul>
      {remaining.length > 0 && (
        <InfoNotice tone="amber">
          ما زال مسندًا إليه: <b>{remaining.join("، ")}</b>. أسندها إلى موظف آخر قبل الحذف.
        </InfoNotice>
      )}
      {isAdminAccount && (
        <InfoNotice tone="amber">
          هذا الملف مرتبط بحساب مدير. افصل الحساب عن الملف أولًا من «تعديل الصلاحية».
        </InfoNotice>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button
          type="button"
          className="btn btn-danger"
          disabled={pending || ops.busy || isAdminAccount}
          onClick={() => void confirm()}
        >
          <Trash2 size={16} /> {pending ? "جارٍ الحذف…" : "نعم، احذف الملف"}
        </button>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={onClose}>
          إلغاء
        </button>
      </div>
    </Modal>
  );
}
