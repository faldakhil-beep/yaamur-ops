import { useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { CalendarClock, ChevronLeft, ChevronRight, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { MAINTENANCE_CATEGORIES, todayRiyadh, type OpsRecord } from "@shared/ops";
import {
  PLAN_ACTIVE,
  PLAN_FREQUENCIES,
  PLAN_PAUSED,
  PLAN_TEMPLATES,
  addMonths,
  checkPlan,
  planDueDates,
  planPeriodLabel,
  type PlanData,
} from "@shared/plans";
import { useOps } from "@/contexts/OpsContext";
import { seesAll } from "@/lib/access";
import {
  EmptyState,
  Field,
  InfoNotice,
  Modal,
  PageHead,
  Panel,
  Spinner,
  StatusBadge,
  formatDate,
  num,
} from "@/components/ops/ui";

type Draft = { id?: string; name: string; status: string } & PlanData;

/** First day of the next quarter: a tidy default for a new plan's first due date. */
function nextQuarter(today = todayRiyadh()) {
  const month = Number(today.slice(5, 7)) - 1;
  return addMonths(`${today.slice(0, 7)}-01`, 3 - (month % 3));
}

export function PlansPage() {
  const { records, user, loading, busy, save, remove } = useOps();
  const [, setLocation] = useLocation();
  const today = todayRiyadh();
  const [year, setYear] = useState(() => Number(nextQuarter(today).slice(0, 4)));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<OpsRecord | null>(null);
  if (loading) return <Spinner />;
  if (!seesAll(user))
    return <EmptyState title="هذه الصفحة لمسؤول التشغيل" description="تظهر لك طلبات الخطة ضمن طلبات الصيانة عند حلول موعدها." />;
  const mosques = records
    .filter(r => r.kind === "mosque" && !r.archivedAt)
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
  const plans = records
    .filter(r => r.kind === "plan" && !r.archivedAt)
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
  // Requests already raised by a plan, by plan + mosque + due date.
  const raised = new Map(
    records
      .filter(r => r.kind === "maintenance" && r.data.planId)
      .map(r => [`${r.data.planId}|${r.mosqueId}|${r.data.planDue}`, r])
  );
  const blank = (t?: (typeof PLAN_TEMPLATES)[number]): Draft => ({
    name: t?.name ?? "",
    status: PLAN_ACTIVE,
    frequency: t?.frequency ?? "ربعي",
    category: t?.category ?? "",
    subType: t?.subType ?? "",
    description: t?.description ?? "",
    mosqueIds: mosques.map(m => m.id),
    startDate: nextQuarter(today),
    leadDays: 14,
  });
  const toDraft = (r: OpsRecord): Draft => ({
    id: r.id,
    name: r.name,
    status: r.status,
    frequency: r.data.frequency,
    category: r.data.category,
    subType: r.data.subType,
    description: r.data.description,
    mosqueIds: r.data.mosqueIds,
    startDate: r.data.startDate,
    leadDays: r.data.leadDays,
  });
  const missing = PLAN_TEMPLATES.filter(t => !plans.some(p => p.name === t.name));
  return (
    <div className="page-grid">
      <PageHead
        eyebrow="الصيانة الوقائية"
        title="خطة الصيانة الدورية"
        subtitle="أعمال ربعية وسنوية بمواعيد ثابتة لكل مسجد. يُرفع طلب الصيانة تلقائيًا قبل الموعد."
        action={
          <button className="btn btn-primary" disabled={busy} onClick={() => setDraft(blank())}>
            <Plus size={17} /> خطة جديدة
          </button>
        }
      />
      {missing.length > 0 && (
        <Panel title="خطط جاهزة للإضافة" subtitle="اختر الخطة ثم راجع المساجد وموعد أول تنفيذ قبل الحفظ.">
          <div className="row-actions">
            {missing.map(t => (
              <button
                key={t.name}
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => setDraft(blank(t))}
              >
                <Plus size={15} /> {t.name} ({t.frequency})
              </button>
            ))}
          </div>
        </Panel>
      )}
      {plans.length > 0 && (
        <div className="plan-year" role="group" aria-label="سنة الخطة">
          <button className="icon-btn" aria-label="السنة السابقة" onClick={() => setYear(y => y - 1)}>
            <ChevronRight size={17} />
          </button>
          <strong>خطة سنة {year}</strong>
          <button className="icon-btn" aria-label="السنة التالية" onClick={() => setYear(y => y + 1)}>
            <ChevronLeft size={17} />
          </button>
        </div>
      )}
      {!plans.length && (
        <Panel>
          <EmptyState
            icon={<CalendarClock size={28} />}
            title="لم تُضف خطط دورية بعد"
            description="ابدأ بالخطط الجاهزة: صيانة التكييف كل ربع، وغسيل السجاد ورش المبيدات كل سنة."
          />
        </Panel>
      )}
      {plans.map(plan => {
        const dues = planDueDates(plan.data, `${year}-01-01`, `${year}-12-31`);
        const rows = mosques.filter(m => (plan.data.mosqueIds ?? []).includes(m.id));
        const paused = plan.status === PLAN_PAUSED;
        return (
          <Panel
            key={plan.id}
            title={plan.name}
            subtitle={`${plan.data.frequency === "ربعي" ? "كل ثلاثة أشهر" : "مرة كل سنة"} · ${num(rows.length)} مسجد · يُرفع الطلب قبل الموعد بـ ${num(plan.data.leadDays)} يومًا`}
            action={
              <div className="row-actions">
                <StatusBadge status={plan.status} />
                <button className="btn btn-secondary small" disabled={busy} onClick={() => setDraft(toDraft(plan))}>
                  <Pencil size={14} /> تعديل
                </button>
                <button
                  className="btn btn-ghost small"
                  disabled={busy}
                  onClick={() =>
                    void save({
                      id: plan.id,
                      kind: "plan",
                      name: plan.name,
                      status: paused ? PLAN_ACTIVE : PLAN_PAUSED,
                    }).catch(() => {})
                  }
                >
                  {paused ? <Play size={14} /> : <Pause size={14} />} {paused ? "تشغيل" : "إيقاف مؤقت"}
                </button>
                <button className="btn btn-ghost small" disabled={busy} onClick={() => setRemoving(plan)}>
                  <Trash2 size={14} /> حذف
                </button>
              </div>
            }
          >
            <p className="muted">{plan.data.description}</p>
            {dues.length ? (
              <div className="table-wrap">
                <table className="ops-table plan-table">
                  <thead>
                    <tr>
                      <th>المسجد</th>
                      {dues.map(due => (
                        <th key={due}>
                          {planPeriodLabel(plan.data.frequency, due)}
                          <small>{formatDate(due)}</small>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(m => (
                      <tr key={m.id}>
                        <td>{m.name}</td>
                        {dues.map(due => {
                          const request = raised.get(`${plan.id}|${m.id}|${due}`);
                          return (
                            <td key={due}>
                              {request ? (
                                <button
                                  className="plan-cell"
                                  title="فتح طلب الصيانة"
                                  onClick={() => setLocation("/maintenance?id=" + request.id)}
                                >
                                  <StatusBadge status={request.status} />
                                </button>
                              ) : (
                                <span className="muted small">
                                  {paused ? "موقوفة" : due < today ? "لم يُرفع" : "مجدولة"}
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <InfoNotice>لا توجد مواعيد لهذه الخطة في سنة {year}. يبدأ أول موعد في {formatDate(plan.data.startDate)}.</InfoNotice>
            )}
          </Panel>
        );
      })}
      {draft && <PlanForm initial={draft} mosques={mosques} onClose={() => setDraft(null)} />}
      <Modal open={!!removing} title="حذف الخطة" onClose={() => setRemoving(null)}>
        <p>
          ستتوقف خطة «{removing?.name}» عن رفع طلبات جديدة. تبقى الطلبات التي رُفعت سابقًا محفوظة في سجل الصيانة.
        </p>
        <div className="form-actions">
          <button
            className="btn btn-danger"
            disabled={busy}
            onClick={() =>
              void remove(removing!.id)
                .then(() => setRemoving(null))
                .catch(() => {})
            }
          >
            حذف الخطة
          </button>
          <button className="btn btn-ghost" onClick={() => setRemoving(null)}>
            تراجع
          </button>
        </div>
      </Modal>
    </div>
  );
}

function PlanForm({
  initial,
  mosques,
  onClose,
}: {
  initial: Draft;
  mosques: OpsRecord[];
  onClose: () => void;
}) {
  const { save, busy } = useOps();
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }));
  const all = mosques.length > 0 && mosques.every(m => draft.mosqueIds.includes(m.id));
  async function submit(e: FormEvent) {
    e.preventDefault();
    const { id, name, status, ...data } = draft;
    const clean = {
      ...data,
      description: data.description.trim(),
      mosqueIds: data.mosqueIds.filter(m => mosques.some(x => x.id === m)),
    };
    const problem = !name.trim() ? "اكتب اسم الخطة" : checkPlan(clean);
    if (problem) return setError(problem);
    setError("");
    try {
      await save({ ...(id ? { id } : {}), kind: "plan", name: name.trim(), status, data: clean });
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "تعذر حفظ الخطة");
    }
  }
  const upcoming = planDueDates(draft, draft.startDate || todayRiyadh(), "2100-01-01").slice(0, 4);
  return (
    <Modal open wide title={draft.id ? "تعديل الخطة" : "خطة دورية جديدة"} onClose={onClose}>
      <form onSubmit={e => void submit(e)}>
        <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <div className="form-grid">
            <Field label="اسم الخطة" required>
              <input value={draft.name} maxLength={200} required onChange={e => set({ name: e.target.value })} />
            </Field>
            <Field label="التكرار" required>
              <select
                value={draft.frequency}
                onChange={e => set({ frequency: e.target.value as Draft["frequency"] })}
              >
                {PLAN_FREQUENCIES.map(f => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </Field>
            <Field label="نوع الأعمال" required>
              <select
                value={draft.category}
                required
                onChange={e =>
                  set({
                    category: e.target.value,
                    subType: MAINTENANCE_CATEGORIES[e.target.value]?.[0] ?? "",
                  })
                }
              >
                <option value="">اختر النوع</option>
                {Object.keys(MAINTENANCE_CATEGORIES).map(c => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </Field>
            <Field label="التفصيل" required>
              <select value={draft.subType} required onChange={e => set({ subType: e.target.value })}>
                {(MAINTENANCE_CATEGORIES[draft.category] ?? []).map(s => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field label="موعد أول تنفيذ" required>
              <input
                type="date"
                required
                value={draft.startDate}
                onChange={e => set({ startDate: e.target.value })}
              />
            </Field>
            <Field label="رفع الطلب قبل الموعد (أيام)" required>
              <input
                type="number"
                min={0}
                max={60}
                required
                value={draft.leadDays}
                onChange={e => set({ leadDays: Math.trunc(Number(e.target.value)) })}
              />
            </Field>
          </div>
          <Field label="وصف الأعمال المطلوبة" required>
            <textarea
              rows={3}
              required
              maxLength={5000}
              value={draft.description}
              onChange={e => set({ description: e.target.value })}
            />
          </Field>
          <div className="field">
            <span>
              المساجد <b className="required">*</b>
            </span>
            <div className="plan-mosques">
              <label>
                <input
                  type="checkbox"
                  checked={all}
                  onChange={e => set({ mosqueIds: e.target.checked ? mosques.map(m => m.id) : [] })}
                />{" "}
                <b>كل المساجد</b>
              </label>
              {mosques.map(m => (
                <label key={m.id}>
                  <input
                    type="checkbox"
                    checked={draft.mosqueIds.includes(m.id)}
                    onChange={e =>
                      set({
                        mosqueIds: e.target.checked
                          ? [...draft.mosqueIds, m.id]
                          : draft.mosqueIds.filter(x => x !== m.id),
                      })
                    }
                  />{" "}
                  {m.name}
                </label>
              ))}
            </div>
          </div>
          {upcoming.length > 0 && (
            <InfoNotice>المواعيد القادمة: {upcoming.map(d => formatDate(d)).join("، ")}</InfoNotice>
          )}
        </fieldset>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button className="btn btn-primary" disabled={busy}>
            {busy ? "جارٍ الحفظ…" : "حفظ الخطة"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            إلغاء
          </button>
        </div>
      </form>
    </Modal>
  );
}
