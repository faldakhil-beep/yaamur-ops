import type { MosqueIndicators } from "@shared/ops-indicators";
import { num } from "@/components/ops/ui";

export function Meter({
  label,
  percent,
  note,
  empty,
}: {
  label: string;
  percent: number | null;
  note: string;
  empty: string;
}) {
  return (
    <div className="meter-tile">
      <span className="meter-label">{label}</span>
      {percent == null ? (
        <>
          <strong className="meter-value muted">—</strong>
          <div className="meter-track" aria-hidden />
          <small className="muted">{empty}</small>
        </>
      ) : (
        <>
          <strong className="meter-value">{percent}%</strong>
          <div
            className="meter-track"
            role="meter"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <i style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
          </div>
          <small className="muted">{note}</small>
        </>
      )}
    </div>
  );
}

/** The per-mosque indicator block (mosque page and donor performance page). */
export function MosqueIndicatorsView({
  ind,
  stockEmpty,
}: {
  ind: MosqueIndicators;
  stockEmpty: string;
}) {
  const workerNames = ind.tasks.workers.map(w => w.name).join("، ");
  return (
    <section className="mosque-indicators" aria-label="مؤشرات المسجد">
      <div className="meter-grid">
        <Meter
          label="نسبة المخزون"
          percent={ind.stock.percent}
          note={`الكمية ÷ الحد الأعلى · أصناف محسوبة: ${num(ind.stock.measured)}${
            ind.stock.withoutMax ? ` · بلا حد أعلى: ${num(ind.stock.withoutMax)}` : ""
          }`}
          empty={stockEmpty}
        />
        <Meter
          label="إنجاز مهام العامل"
          percent={ind.tasks.percent}
          note={`${num(ind.tasks.done)} من ${num(ind.tasks.total)} مهمة هذا الشهر${
            workerNames ? ` · ${workerNames}` : ""
          }`}
          empty={
            ind.tasks.workers.length
              ? "لا توجد مهام مسندة للعامل هذا الشهر"
              : "لا يوجد عامل مرتبط بالمسجد"
          }
        />
        <Meter
          label="نسبة النظافة"
          percent={ind.cleaning.percent}
          note={`${num(ind.cleaning.done)} من ${num(ind.cleaning.total)} مهمة نظافة هذا الشهر`}
          empty="لا توجد مهام نظافة مسندة هذا الشهر"
        />
      </div>
      <div className="maint-strip">
        <div>
          <span>إجمالي طلبات الصيانة</span>
          <b>{num(ind.maintenance.total)}</b>
        </div>
        <div>
          <span>الطلبات المعلقة</span>
          <b>{num(ind.maintenance.open)}</b>
        </div>
        <div>
          <span>الطلبات المكتملة</span>
          <b>{num(ind.maintenance.done)}</b>
        </div>
        <div>
          <span>نسبة الإنجاز</span>
          <b>{ind.maintenance.percent == null ? "—" : `${ind.maintenance.percent}%`}</b>
        </div>
      </div>
    </section>
  );
}
