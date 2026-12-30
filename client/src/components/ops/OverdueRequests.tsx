import { useState, type FormEvent } from "react";
import { Link } from "wouter";
import { CheckCircle2, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { useOps } from "@/contexts/OpsContext";
import { api } from "@/lib/ops-api";
import { Field, Modal, Panel, StatusBadge, num } from "@/components/ops/ui";
import { maintenanceStatusLabel } from "@shared/ops";
import {
  LIMITED_STAGES,
  MAX_STAGE_DAYS,
  STAGE_LIMITS_KEY,
  overdueStages,
  stageLimits,
  workDaysLabel,
} from "@shared/stage-limits";

const SHOWN = 5;

/** Admin dashboard: requests past the time allowed for their status (owner request 2026-12-30). */
export function OverdueRequests() {
  const { records, snapshot } = useOps();
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const saved = snapshot?.settings?.[STAGE_LIMITS_KEY];
  const list = overdueStages(records, saved);
  const mosque = (id: string | null) => records.find(m => m.id === id)?.name;
  return (
    <Panel
      className={"overdue-panel" + (list.length ? " has-items" : "")}
      title={list.length ? `طلبات تجاوزت مدتها (${num(list.length)})` : "طلبات تجاوزت مدتها"}
      action={
        <button type="button" className="btn btn-secondary small" onClick={() => setEditing(true)}>
          <Settings2 size={16} />
          مدة كل حالة
        </button>
      }
    >
      {list.length ? (
        <>
          <ul className="overdue-list">
            {(all ? list : list.slice(0, SHOWN)).map(({ record, status, over }) => (
              <li key={record.id}>
                <Link href={"/maintenance?id=" + record.id}>
                  <div>
                    <strong>{record.name}</strong>
                    {mosque(record.mosqueId) && <p>{mosque(record.mosqueId)}</p>}
                  </div>
                  <StatusBadge status={status} />
                  <b>{over > 0 ? `تجاوز بـ ${workDaysLabel(over)}` : "حلّ موعده"}</b>
                </Link>
              </li>
            ))}
          </ul>
          {list.length > SHOWN && (
            <button type="button" className="overdue-more" onClick={() => setAll(!all)}>
              {all ? "عرض أقل" : "عرض كل الطلبات المتجاوزة"}
            </button>
          )}
        </>
      ) : (
        <p className="overdue-none">
          <CheckCircle2 size={18} />
          كل الطلبات ضمن مدتها.
        </p>
      )}
      <Modal open={editing} onClose={() => setEditing(false)} title="مدة كل حالة">
        <LimitsForm saved={saved} onDone={() => setEditing(false)} />
      </Modal>
    </Panel>
  );
}

function LimitsForm({ saved, onDone }: { saved: unknown; onDone: () => void }) {
  const { refresh } = useOps();
  const [days, setDays] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(stageLimits(saved)).map(([k, v]) => [k, String(v)]))
  );
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.settings({
        [STAGE_LIMITS_KEY]: Object.fromEntries(LIMITED_STAGES.map(s => [s, Number(days[s])])),
      });
      await refresh();
      toast.success("حُفظت المدد");
      onDone();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ المدد");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="limits-form">
      <p>أقصى عدد أيام عمل يبقى فيها الطلب في كل حالة، دون الجمعة والسبت. بعدها يظهر لك التنبيه.</p>
      <div className="limits-grid">
        {LIMITED_STAGES.map(s => (
          <Field key={s} label={maintenanceStatusLabel(s)}>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_STAGE_DAYS}
              step={1}
              required
              value={days[s]}
              onChange={e => setDays({ ...days, [s]: e.target.value })}
            />
          </Field>
        ))}
      </div>
      <div className="form-actions">
        <button className="btn btn-primary" disabled={busy}>
          حفظ المدد
        </button>
        <button type="button" className="btn btn-ghost" onClick={onDone}>
          إلغاء
        </button>
      </div>
    </form>
  );
}
