import type { OpsRecord } from "@shared/ops";
import { todayRiyadh, isDone, isLate } from "@shared/ops";
import { contractStatus } from "@shared/contract";
import { walletSummary, walletUsage } from "@shared/finance";
import { overdueStages } from "@shared/stage-limits";

/** The admin's single alert for requests past their time; the dashboard lists them itself. */
export const OVERDUE_ALERT_ID = "overdue-requests";
export interface OpsAlert {
  id: string;
  title: string;
  description: string;
  href: string;
  tone: string;
  /** Button text; defaults to the page's usual action. */
  action?: string;
  /** Shown before everything else (decisions only the admin can take). */
  first?: boolean;
}
/**
 * `approver`: the real admin, who gives the final approval of submitted visit reports.
 * `stageDays`: the admin's saved time limits for each request status.
 */
export function deriveAlerts(
  records: OpsRecord[],
  approver = false,
  stageDays?: unknown
): OpsAlert[] {
  const result: OpsAlert[] = [];
  const overdue = approver ? overdueStages(records, stageDays).length : 0;
  if (overdue)
    result.push({
      id: OVERDUE_ALERT_ID,
      title: "طلبات صيانة تجاوزت مدتها",
      description: `العدد ${overdue} · القائمة في الصفحة الرئيسية`,
      href: "/",
      tone: "red",
      first: true,
    });
  const today = todayRiyadh();
  const later = new Date(today + "T00:00:00Z");
  later.setUTCDate(later.getUTCDate() + 30);
  const soon = later.toISOString().slice(0, 10);
  const alive = records.filter(r => !r.archivedAt);
  for (const r of alive) {
    if (r.kind === "task" && isLate(r))
      result.push({
        id: r.id,
        title: "مهمة تجاوزت موعد التنفيذ",
        description: r.name,
        href: "/tasks",
        tone: "red",
      });
    if (!approver && r.kind === "maintenance" && isLate(r))
      result.push({
        id: r.id,
        title: "طلب صيانة يحتاج متابعة",
        description: r.name,
        href: "/maintenance",
        tone: "red",
      });
    if (approver && r.kind === "development" && r.status === "جديد")
      result.push({
        id: r.id,
        title: "طلب تطويري جديد من مؤسسة",
        description: `${r.name} · ${records.find(i => i.id === r.institutionId)?.name || "مؤسسة"}`,
        href: "/development?record=" + r.id,
        tone: "olive",
        action: "مراجعة الطلب",
        first: true,
      });
    if (r.kind === "balance") {
      const qty = Number(r.data.quantity) || 0;
      const product = records.find(p => p.id === r.data.productId);
      const limit = Number(r.data.alertAt ?? product?.data.alertAt ?? 0);
      if (qty <= limit)
        result.push({
          id: r.id,
          title: "مخزون عند حد التنبيه",
          description: `${product?.name || r.name} · ${records.find(m => m.id === r.mosqueId)?.name || "المسجد المرتبط"}`,
          href: "/inventory",
          tone: "amber",
        });
    }
    if (r.kind === "asset" && r.data.warrantyEnd && r.data.warrantyEnd <= soon)
      result.push({
        id: r.id,
        title:
          r.data.warrantyEnd < today
            ? "انتهى ضمان أحد الأصول"
            : "ضمان يقترب من الانتهاء",
        description: r.name,
        href: "/assets",
        tone: "olive",
      });
    if (r.kind === "report" && r.dueDate && r.dueDate <= soon && !isDone(r))
      result.push({
        id: r.id,
        title: "تقرير بانتظار الاعتماد",
        description: r.name,
        href: "/reports",
        tone: "amber",
      });
    if (approver && r.kind === "institution") {
      const w = walletSummary(records, r.id);
      const u = walletUsage(w);
      if (u.level === "warn" || u.level === "recharge" || u.level === "empty")
        result.push({
          id: r.id + ":wallet",
          title:
            u.level === "empty"
              ? "نفد رصيد محفظة مؤسسة"
              : u.level === "recharge"
                ? "محفظة تجاوزت 80% · ارفع مطالبة إعادة الشحن"
                : "محفظة تقترب من النفاد (تجاوزت 70%)",
          description: `${r.name} · استُهلك ${u.percent}% · المتبقي ${Math.round(w.remaining).toLocaleString("en-US")} ر.س`,
          href: "/finance",
          tone: u.level === "warn" ? "amber" : "red",
          action: "فتح المحفظة",
          first: u.level !== "warn",
        });
    }
    if (approver && r.kind === "institution" && r.data.contract?.title) {
      const st = contractStatus(r.data.contract, today);
      if (st.state === "ending" || st.state === "expired")
        result.push({
          id: r.id + ":contract",
          title: st.state === "expired" ? "عقد مؤسسة منتهٍ" : "عقد مؤسسة يقترب من نهايته",
          description:
            `${r.name} · ` +
            (st.daysLeft! >= 0 ? `متبقٍ ${st.daysLeft} يوم` : `انتهى منذ ${-st.daysLeft!} يوم`),
          href: "/contracts",
          tone: st.state === "expired" ? "red" : "amber",
          action: "مراجعة العقد",
          first: st.state === "expired",
        });
    }
    if (approver && r.kind === "visit" && r.data.report?.status === "بانتظار الاعتماد النهائي")
      result.push({
        id: r.id + ":report",
        title: "محضر زيارة بانتظار اعتمادك النهائي",
        description: `${records.find(m => m.id === r.mosqueId)?.name || r.name} · رفعه ${r.data.report.submittedBy || "المراقب"}`,
        href: "/visit-report/" + r.id,
        tone: "olive",
        action: "مراجعة واعتماد",
        first: true,
      });
    if (
      r.kind === "visit" &&
      r.date &&
      r.date < today &&
      !["منفذة", "مكتمل"].includes(r.status)
    )
      result.push({
        id: r.id,
        title: "زيارة لم يتم تحديثها",
        description: r.name,
        href: "/visits",
        tone: "amber",
      });
  }
  const rank = (a: OpsAlert) => (a.first ? 0 : a.tone === "red" ? 1 : 2);
  return result.sort((a, b) => rank(a) - rank(b));
}
export function deriveMetrics(records: OpsRecord[]) {
  const alive = records.filter(r => !r.archivedAt);
  const tasks = alive.filter(r => r.kind === "task");
  const maintenance = alive.filter(r => r.kind === "maintenance");
  const visits = alive.filter(r => r.kind === "visit");
  const done = tasks.filter(isDone).length;
  return {
    tasks,
    maintenance,
    visits,
    mosques: alive.filter(r => r.kind === "mosque"),
    products: alive.filter(r => r.kind === "product"),
    balances: alive.filter(r => r.kind === "balance"),
    employees: alive.filter(r => r.kind === "employee"),
    done,
    rate: tasks.length ? Math.round((done / tasks.length) * 100) : 0,
    late: tasks.filter(isLate).length,
  };
}
