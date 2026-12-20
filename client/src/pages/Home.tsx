import { seesAll } from "@/lib/access";
import { useState } from "react";
import { Link } from "wouter";
import {
  CalendarDays,
  ArrowUpLeft,
  Wrench,
  ClipboardCheck,
  MapPin,
  Package,
  Plus,
  CheckCircle2,
  ShieldCheck,
  Clock3,
  Building2,
  Leaf,
  ArrowRight,
  Layers3,
  Check,
} from "lucide-react";
import { useOps } from "@/contexts/OpsContext";
import {
  Panel,
  Stat,
  StatusBadge,
  EmptyState,
  DataTable,
  InfoNotice,
  formatDate,
  num,
} from "@/components/ops/ui";
import { deriveAlerts, deriveMetrics } from "@/lib/ops-metrics";
import { todayRiyadh, isDone, type OpsRecord } from "@shared/ops";

const ACTION_LABEL: Record<string, string> = {
  "/tasks": "متابعة",
  "/maintenance": "فتح الطلب",
  "/inventory": "طلب توريد",
  "/assets": "مراجعة",
  "/reports": "اعتماد",
  "/visits": "تحديث",
};
const isVisitDone = (v: OpsRecord) => ["منفذة", "مكتمل"].includes(v.status);
/** "جامع صالح العجيمي" -> "صالح العجيمي" so the week line stays short */
const shortMosque = (n: string) =>
  n.replace(/^(جامع|مسجد)\s+/, "").split(/\s+/).slice(0, 2).join(" ");

export default function Home() {
  const { records, user, snapshot } = useOps();
  const [period, setPeriod] = useState("month");
  const today = todayRiyadh();
  const metrics = deriveMetrics(records);
  const alerts = deriveAlerts(records, user?.role === "admin");
  // Visit tasks first so the day's visit is never cut off by the preview limit.
  const isVisitTask = (t: (typeof metrics.tasks)[number]) =>
    /زيارة/.test(String(t.data.type || "") + t.name);
  const dayTasks = metrics.tasks
    .filter(t => t.dueDate === today || t.date === today)
    .sort((a, b) => Number(isVisitTask(b)) - Number(isVisitTask(a)));
  const DAY_TASKS_SHOWN = 6;
  const tasksDone = dayTasks.filter(isDone).length;
  const todaysVisits = metrics.visits.filter(t => t.date === today);
  const name = user?.name?.split(" ")[0] || "مسؤول التشغيل";
  const nowHour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Riyadh",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(new Date())
  );
  const greeting = nowHour < 12 ? "صباح الخير" : "مساء الخير";
  const recent = metrics.maintenance
    .slice()
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 5);
  // Six-stage flow; older statuses are counted with the stage that replaced them.
  const NEW_LIKE = ["جديد", "بانتظار الاعتماد", "قيد الانتظار"];
  const ACCEPTED_LIKE = ["مقبول", "معتمد"];
  const INSPECTION_LIKE = ["قيد المعاينة", "قيد التسعير", "بانتظار التوريد"];
  const groups = [
    {
      label: "قيد المعاينة",
      color: "#08704C",
      count: metrics.maintenance.filter(r => INSPECTION_LIKE.includes(r.status))
        .length,
    },
    {
      label: "مقبول",
      color: "#A2B366",
      count: metrics.maintenance.filter(r => ACCEPTED_LIKE.includes(r.status))
        .length,
    },
    {
      label: "بانتظار التمويل",
      color: "#C98A2E",
      count: metrics.maintenance.filter(r => r.status === "بانتظار التمويل")
        .length,
    },
    {
      label: "قيد التنفيذ",
      color: "#00A186",
      count: metrics.maintenance.filter(r => r.status === "قيد التنفيذ").length,
    },
    {
      label: "مكتملة ومراجَعة",
      color: "#D2DED7",
      count: metrics.maintenance.filter(isDone).length,
    },
    {
      label: "جديدة",
      color: "#EFD664",
      count: metrics.maintenance.filter(r => NEW_LIKE.includes(r.status))
        .length,
    },
  ];
  let offset = 0;
  const gradient = metrics.maintenance.length
    ? groups
        .map(g => {
          const start = offset;
          offset += (g.count / metrics.maintenance.length) * 100;
          return `${g.color} ${start}% ${offset}%`;
        })
        .join(",")
    : "#edf2e8 0% 100%";
  const allLows = metrics.balances.filter(
    b =>
      Number(b.data.quantity) <=
      Number(
        b.data.alertAt ??
          records.find(p => p.id === b.data.productId)?.data.alertAt ??
          0
      )
  );
  const lows = allLows.slice(0, 3);
  const lastRecords = records
    .filter(r => !["institution", "product", "balance"].includes(r.kind))
    .slice()
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 4);
  function relevant(r: OpsRecord) {
    const days = period === "today" ? 0 : period === "week" ? 7 : 30;
    const d = new Date(today + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() - days);
    return r.date
      ? r.date >= d.toISOString().slice(0, 10)
      : r.createdAt.slice(0, 10) >= d.toISOString().slice(0, 10);
  }
  const visited = metrics.visits.filter(relevant);
  const isAdmin = seesAll(user);

  // Work week (Sunday to Thursday) and the visits planned on each day
  const dow = new Date(today + "T12:00:00Z").getUTCDay();
  const week = [0, 1, 2, 3, 4].map(i => {
    const d = new Date(today + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - dow + i);
    const date = d.toISOString().slice(0, 10);
    const visits = metrics.visits.filter(v => v.date === date);
    const names = visits.map(v =>
      shortMosque(records.find(m => m.id === v.mosqueId)?.name || v.name)
    );
    return {
      date,
      label: new Intl.DateTimeFormat("ar-SA", {
        weekday: "long",
        timeZone: "UTC",
      }).format(d),
      visits,
      done: visits.filter(isVisitDone).length,
      names:
        names.slice(0, 2).join(" · ") +
        (names.length > 2 ? ` +${num(names.length - 2)}` : ""),
      state: date < today ? "past" : date === today ? "now" : "next",
    };
  });
  const weekVisits = week.flatMap(d => d.visits);
  const weekDone = weekVisits.filter(isVisitDone).length;
  const headline =
    dow === 0
      ? "بداية أسبوع جديد"
      : dow <= 2
        ? "الأسبوع في منتصف الطريق"
        : dow === 3
          ? "الأسبوع يقترب من نهايته"
          : dow === 4
            ? "آخر أيام الأسبوع"
            : "عطلة نهاية الأسبوع";
  const newRequests = metrics.maintenance.filter(
    r => r.status === "جديد" || r.status === "بانتظار الاعتماد"
  ).length;
  const tiles = [
    {
      label: "قيد التنفيذ",
      tone: "green",
      count: metrics.maintenance.filter(r => r.status === "قيد التنفيذ").length,
    },
    {
      label: "قيد المعاينة",
      tone: "gold",
      count: metrics.maintenance.filter(r => INSPECTION_LIKE.includes(r.status))
        .length,
    },
    {
      label: "بانتظار التمويل",
      tone: "gold",
      count: metrics.maintenance.filter(r => r.status === "بانتظار التمويل")
        .length,
    },
    {
      label: "جديد ومقبول",
      tone: "ivory",
      count: metrics.maintenance.filter(r =>
        [...NEW_LIKE, ...ACCEPTED_LIKE].includes(r.status)
      ).length,
    },
  ];
  return (
    <>
      <section className="home-hero">
        <div className="home-hero-top">
          <div>
            <div className="home-hero-date">
              <CalendarDays size={14} />
              {new Intl.DateTimeFormat("ar-SA", {
                calendar: "gregory",
                timeZone: "Asia/Riyadh",
                weekday: "long",
                day: "numeric",
                month: "long",
              }).format(new Date())}
            </div>
            <h1>
              {greeting}، {name}
              <span>{headline}</span>
            </h1>
          </div>
          <div className="home-hero-numbers">
            <Link href="/visits">
              <strong>
                {num(weekDone)}/{num(weekVisits.length)}
              </strong>
              <small>زيارات الأسبوع</small>
            </Link>
            <Link href="/maintenance">
              <strong>{num(newRequests)}</strong>
              <small>طلبات جديدة</small>
            </Link>
          </div>
        </div>
        <ol className="week-line">
          {week.map(day => (
            <li
              key={day.date}
              className={
                day.state +
                (day.visits.length && day.done === day.visits.length
                  ? " complete"
                  : "")
              }
            >
              <i>
                {day.visits.length > 0 && day.done === day.visits.length && (
                  <Check size={13} strokeWidth={3} />
                )}
              </i>
              <strong>
                {day.label}
                {day.state === "now" && " · اليوم"}
              </strong>
              <small>{day.names || "لا زيارات"}</small>
            </li>
          ))}
        </ol>
      </section>
      <div className="home-overlap">
        <Panel
          title="يحتاج قرارك"
          action={
            <span className="home-count">{num(alerts.length)} عناصر</span>
          }
        >
          {alerts.length ? (
            <div className="decision-list">
              {alerts.slice(0, 3).map(alert => (
                <Link
                  className={"decision-item " + alert.tone}
                  href={alert.href}
                  key={alert.id}
                >
                  <span className="decision-icon">
                    {alert.tone === "red" ? (
                      <Clock3 />
                    ) : alert.tone === "olive" ? (
                      <ShieldCheck />
                    ) : (
                      <Package />
                    )}
                  </span>
                  <div>
                    <strong>{alert.title}</strong>
                    <p>{alert.description}</p>
                  </div>
                  <span
                    className={
                      "decision-btn" + (alert.tone === "red" ? " dark" : "")
                    }
                  >
                    {alert.action || ACTION_LABEL[alert.href] || "فتح"}
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <div className="attention-empty">
              <CheckCircle2 size={29} strokeWidth={1.3} />
              <h3>لا شيء ينتظر قرارك الآن</h3>
              <p>ستظهر هنا الأمور المتأخرة والتنبيهات أولًا بأول.</p>
            </div>
          )}
        </Panel>
        <div className="home-side">
          <Panel title="حالة الطلبات">
            <div className="status-tiles">
              {tiles.map(t => (
                <Link href="/maintenance" className={"status-tile " + t.tone} key={t.label}>
                  <strong>{num(t.count)}</strong>
                  <small>{t.label}</small>
                </Link>
              ))}
            </div>
          </Panel>
          <div className="today-card">
            <div>
              <small>خطة اليوم</small>
              <strong>
                {num(dayTasks.length)} مهام · {num(todaysVisits.length)} زيارات
              </strong>
            </div>
            <Link href="/tasks" className="today-btn">
              المهام
            </Link>
          </div>
        </div>
      </div>
      <div className="quick-actions">
        {isAdmin ? (
          <>
            <Link className="quick-action primary" href="/maintenance?new=1">
              <Plus size={16} /> طلب صيانة جديد
            </Link>
            <Link className="quick-action" href="/tasks?new=1">
              إضافة مهمة
            </Link>
            <Link className="quick-action" href="/visits">
              الزيارات
            </Link>
            <Link className="quick-action" href="/reports">
              التقارير
            </Link>
          </>
        ) : (
          <>
            <Link className="quick-action primary" href="/tasks">
              مهامي
            </Link>
            <Link className="quick-action" href="/visits">
              الزيارات
            </Link>
            <Link className="quick-action" href="/maintenance">
              طلبات الصيانة
            </Link>
          </>
        )}
      </div>
      {snapshot?.migration.status !== "مكتمل" && (
        <InfoNotice>
          <div
            style={{
              display: "flex",
              gap: 9,
              alignItems: "center",
              flexWrap: "wrap",
            }}
          >
            <span>
              الأرشيف التاريخي بانتظار بيانات النظام السابق. المؤشرات أدناه تخص
              السجلات المحفوظة في هذه المنصة فقط.
            </span>
            {seesAll(user) && (
              <Link href="/settings">
                إدارة الترحيل{" "}
                <ArrowUpLeft size={12} style={{ display: "inline" }} />
              </Link>
            )}
          </div>
        </InfoNotice>
      )}
      <div className="stats-grid">
        <Link href="/maintenance">
          <Stat
            label="طلبات الصيانة"
            value={num(metrics.maintenance.length)}
            icon={<Wrench />}
            note={
              <>
                <span className="positive">
                  {num(metrics.maintenance.filter(isDone).length)} مكتملة
                </span>
                <span>من إجمالي الطلبات</span>
              </>
            }
          />
        </Link>
        <Link href="/tasks">
          <Stat
            label="إنجاز المهام"
            value={
              <>
                {metrics.rate}
                <span style={{ fontSize: 19, marginRight: 3 }}>%</span>
              </>
            }
            icon={<ClipboardCheck />}
            tone="olive"
            note={
              <>
                <span className="positive">
                  {num(metrics.done)} من {num(metrics.tasks.length)}
                </span>
                <span>مهمة مكتملة</span>
              </>
            }
          />
        </Link>
        <Link href="/visits">
          <Stat
            label="الزيارات الميدانية"
            value={num(visited.length)}
            icon={<MapPin />}
            tone="teal"
            note={
              <>
                {num(
                  visited.filter(v => ["منفذة", "مكتمل"].includes(v.status))
                    .length
                )}{" "}
                منفذة ·{" "}
                {period === "today"
                  ? "اليوم"
                  : period === "week"
                    ? "آخر أسبوع"
                    : "آخر 30 يومًا"}
              </>
            }
          />
        </Link>
        {seesAll(user) ? (
          <Link href="/inventory">
            <Stat
              label="منتجات المخزون"
              value={num(metrics.products.length)}
              icon={<Package />}
              tone="amber"
              note={<>{num(allLows.length)} أرصدة عند حد التنبيه</>}
            />
          </Link>
        ) : (
          <Link href="/tasks">
            <Stat
              label="مهام اليوم"
              value={num(dayTasks.length)}
              icon={<Clock3 />}
              tone="amber"
              note={
                <>
                  {num(tasksDone)} مكتملة · {num(dayTasks.length - tasksDone)}{" "}
                  متبقية
                </>
              }
            />
          </Link>
        )}
      </div>
      <div className="dashboard-layout">
        <Panel
          title="حالة طلبات الصيانة"
          subtitle="من رفع الطلب إلى اكتمال المراجعة"
          action={
            <Link className="btn-link" href="/maintenance">
              عرض التفاصيل <ArrowUpLeft />
            </Link>
          }
        >
          <div className="maintenance-distribution">
            <div
              className="donut"
              style={{ background: `conic-gradient(${gradient})` }}
            >
              <div className="donut-center">
                <strong>{num(metrics.maintenance.length)}</strong>
                <small>إجمالي الطلبات</small>
              </div>
            </div>
            <div className="distribution-legend">
              {groups.map(g => (
                <div className="legend-row" key={g.label}>
                  <i style={{ background: g.color }} />
                  <span>{g.label}</span>
                  <strong>{num(g.count)}</strong>
                </div>
              ))}
            </div>
          </div>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              gap: 15,
              borderTop: "1px solid #f0f3e8",
              paddingTop: 15,
              fontSize: 10,
              color: "#94a48c",
            }}
          >
            <span>تتحدث الحالات تلقائيًا مع كل إجراء</span>
            <span className="text-green">
              {num(
                metrics.maintenance.filter(r => r.status === "تمت المراجعة")
                  .length
              )}{" "}
              تمت مراجعتها
            </span>
          </div>
        </Panel>
        <Panel
          title="مهام اليوم"
          subtitle="خطة الفريق لهذا اليوم"
          action={
            <Link className="btn-link" href="/tasks">
              جميع المهام <ArrowUpLeft />
            </Link>
          }
        >
          {dayTasks.length ? (
            <>
              {dayTasks.slice(0, DAY_TASKS_SHOWN).map(task => (
                <Link className="task-preview" key={task.id} href="/tasks">
                  <i>{isDone(task) && <CheckCircle2 size={12} />}</i>
                  <div>
                    <strong>{task.name}</strong>
                    <p>
                      {records.find(e => e.id === task.assigneeId)?.name ||
                        "غير معيّن"}{" "}
                      · {task.data.type || "مهمة تشغيلية"}
                    </p>
                  </div>
                  <StatusBadge status={task.status} />
                </Link>
              ))}
              {dayTasks.length > DAY_TASKS_SHOWN && (
                <Link className="btn-link" href="/tasks">
                  و{num(dayTasks.length - DAY_TASKS_SHOWN)} مهام أخرى اليوم{" "}
                  <ArrowUpLeft />
                </Link>
              )}
              <div className="task-footer">
                <span>إنجاز خطة اليوم</span>
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{ width: (tasksDone / dayTasks.length) * 100 + "%" }}
                  />
                </div>
                <strong>
                  {Math.round((tasksDone / dayTasks.length) * 100)}%
                </strong>
              </div>
            </>
          ) : (
            <EmptyState
              title="خطة اليوم بانتظار المهام"
              description={
                seesAll(user)
                  ? "أنشئ المهام وحدد الموظفين ومواعيد التنفيذ."
                  : "لم تُسنَد إليك مهام لهذا اليوم."
              }
              icon={<ClipboardCheck size={26} />}
              action={
                seesAll(user) ? (
                  <Link className="btn btn-ghost small" href="/tasks?new=1">
                    <Plus size={13} /> إضافة مهمة
                  </Link>
                ) : undefined
              }
            />
          )}
        </Panel>
      </div>
      <Panel
        title="آخر طلبات الصيانة"
        subtitle="متابعة الطلبات والإجراء التالي"
        className="flush"
        action={
          seesAll(user) ? (
            <Link className="btn btn-secondary small" href="/maintenance?new=1">
              <Plus size={14} /> طلب صيانة
            </Link>
          ) : (
            <Link className="btn-link" href="/maintenance">
              عرض الطلبات <ArrowUpLeft />
            </Link>
          )
        }
      >
        <DataTable
          rows={recent}
          onRow={() => (window.location.href = "/maintenance")}
          emptyTitle="لم تُضَف طلبات صيانة بعد"
          emptyDescription="أضف أول طلب ليبدأ توثيق المعاينة والتسعير والتنفيذ والمراجعة."
          columns={[
            {
              key: "name",
              label: "المسجد / الطلب",
              render: r => (
                <div className="table-primary">
                  <div className="item-icon">
                    <Building2 />
                  </div>
                  <div>
                    <b>
                      {records.find(m => m.id === r.mosqueId)?.name || r.name}
                    </b>
                    <small>{r.name}</small>
                  </div>
                </div>
              ),
            },
            {
              key: "code",
              label: "رقم الطلب",
              render: r => (
                <span dir="ltr">{r.data.code || r.id.slice(0, 8)}</span>
              ),
            },
            {
              key: "institution",
              label: "المؤسسة",
              render: r =>
                records.find(i => i.id === r.institutionId)?.name || "—",
            },
            {
              key: "status",
              label: "الحالة",
              render: r => <StatusBadge status={r.status} />,
            },
            {
              key: "next",
              label: "الإجراء التالي",
              render: r => r.data.nextResponsible || "غير محدد",
            },
            {
              key: "date",
              label: "آخر تحديث",
              render: r => formatDate(r.updatedAt),
            },
            { key: "link", label: "", render: () => <ArrowUpLeft size={14} /> },
          ]}
        />
      </Panel>
      <Panel
          title={seesAll(user) ? "متابعة المخزون" : "آخر التحديثات"}
          subtitle={
            seesAll(user)
              ? "الأرصدة الأقل من حدود التنبيه"
              : "سجلات محفوظة لا تختفي بعد الإنجاز"
          }
          action={
            <Link
              className="btn-link"
              href={seesAll(user) ? "/inventory" : "/archive"}
            >
              عرض الكل <ArrowUpLeft />
            </Link>
          }
        >
          {seesAll(user) ? (
            lows.length ? (
              lows.map(balance => {
                const product = records.find(
                  p => p.id === balance.data.productId
                );
                const max =
                  Number(balance.data.maxStock ?? product?.data.maxStock) || 1;
                return (
                  <Link
                    href="/inventory"
                    className="stock-preview"
                    key={balance.id}
                  >
                    <div>
                      <strong>{product?.name || balance.name}</strong>
                      <small>
                        {records.find(m => m.id === balance.mosqueId)?.name ||
                          "المسجد المرتبط"}
                      </small>
                    </div>
                    <div className="progress-track">
                      <div
                        className="progress-fill"
                        style={{
                          width:
                            Math.min(
                              100,
                              (Number(balance.data.quantity) / max) * 100
                            ) + "%",
                          background: "#c4b56b",
                        }}
                      />
                    </div>
                    <span className="stock-quantity">
                      {num(balance.data.quantity)} {product?.data.unit || ""}
                    </span>
                  </Link>
                );
              })
            ) : (
              <EmptyState
                title="أرصدة المخزون في مكان واحد"
                description="أضف توريدًا لمسجد، وسيُحدّث الرصيد وتُحفظ الحركة تلقائيًا."
                icon={<Package size={26} />}
                action={
                  <Link className="btn btn-ghost small" href="/inventory">
                    إدارة المخزون <ArrowUpLeft size={13} />
                  </Link>
                }
              />
            )
          ) : (
            lastRecords.map(record => (
              <Link href="/archive" className="recent-activity" key={record.id}>
                <div className="activity-icon">
                  <Layers3 />
                </div>
                <div>
                  <strong>{record.name}</strong>
                  <p>{record.status}</p>
                </div>
                <time>{formatDate(record.updatedAt)}</time>
              </Link>
            ))
          )}
        </Panel>
      <div className="page-footer">
        <span>جمعية يُعمِر للعناية بالمساجد · قسم التشغيل</span>
        <span>
          <i className="system-dot" /> متصل بقاعدة البيانات · السجلات محفوظة
          دائمًا
        </span>
      </div>
    </>
  );
}
