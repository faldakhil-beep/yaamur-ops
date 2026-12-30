import { describe, expect, it } from "vitest";
import type { OpsRecord } from "../../../shared/ops";
import { mosqueIndicators, stockAvailability } from "../../../shared/ops-indicators";

const TODAY = "2026-12-07";
const r = (id: string, kind: OpsRecord["kind"], extra: Partial<OpsRecord> = {}): OpsRecord => ({
  id, kind, name: id, status: "مطلوب", priority: "عادي", institutionId: null, mosqueId: null,
  assigneeId: null, date: null, dueDate: null, completedAt: null, data: {}, createdBy: 1,
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", archivedAt: null,
  ...extra,
});

describe("mosque indicators", () => {
  const base = [
    r("m1", "mosque"),
    r("p1", "product", { data: { unit: "شدة", maxStock: 20 } }),
    r("p2", "product", { data: { unit: "جالون" } }),
    r("p-old", "product", { archivedAt: "2026-12-01T00:00:00Z" }),
    r("w1", "employee", { data: { active: true, scope: "mosque", mosqueIds: ["m1"] } }),
    r("w2", "employee", { data: { active: true, scope: "mosque", mosqueIds: ["m2"] } }),
    r("monitor", "employee", { data: { active: true, scope: "all", supervisesAllMosques: true } }),
  ];
  it("averages stock fill against the maximum, capped, ignoring items without a maximum", () => {
    const rows = [
      ...base,
      r("b1", "balance", { mosqueId: "m1", data: { productId: "p1", quantity: 10 } }), // 50%
      r("b2", "balance", { mosqueId: "m1", data: { productId: "p2", quantity: 50, maxStock: 25 } }), // capped 100%
      r("b3", "balance", { mosqueId: "m1", data: { productId: "p2", quantity: 3, max: 0 } }), // no max -> skipped
      r("b-old", "balance", { mosqueId: "m1", data: { productId: "p-old", quantity: 1, maxStock: 1 } }),
      r("b-other", "balance", { mosqueId: "m2", data: { productId: "p1", quantity: 0 } }),
    ];
    expect(mosqueIndicators(rows, "m1", TODAY).stock).toEqual({ percent: 75, measured: 2, withoutMax: 1, total: 3 });
    expect(mosqueIndicators(base, "m1", TODAY).stock.percent).toBeNull();
  });
  it("counts this month's tasks of the mosque worker only, and cleaning tasks separately", () => {
    const t = (id: string, extra: Partial<OpsRecord>) => r(id, "task", { assigneeId: "w1", date: TODAY, dueDate: TODAY, ...extra });
    const rows = [
      ...base,
      t("clean-done", { name: "تنظيف المصلى", status: "مكتمل" }),
      t("clean-open", { name: "مهمة", data: { type: "نظافة المسجد" } }),
      t("other-done", { name: "تفقد", status: "مكتمل", date: "2026-12-01", dueDate: "2026-12-01" }),
      t("last-month", { status: "مكتمل", date: "2026-11-30", dueDate: "2026-11-30" }),
      t("future", { date: "2026-12-08", dueDate: "2026-12-08" }),
      t("archived", { archivedAt: TODAY }),
      t("monitor-task", { assigneeId: "monitor", mosqueId: "m1" }),
      t("other-worker", { assigneeId: "w2" }),
    ];
    const res = mosqueIndicators(rows, "m1", TODAY);
    expect(res.tasks).toMatchObject({ done: 2, total: 3, percent: 67, workers: [{ id: "w1", name: "w1" }] });
    expect(res.cleaning).toEqual({ done: 1, total: 2, percent: 50 });
    expect(res.period).toEqual({ from: "2026-12-01", to: TODAY });
  });
  it("gives maintenance totals, open, completed and completion rate", () => {
    const m = (id: string, status: string, extra: Partial<OpsRecord> = {}) => r(id, "maintenance", { mosqueId: "m1", status, ...extra });
    const rows = [
      ...base,
      m("a", "جديد"), m("b", "قيد التنفيذ"), m("c", "مكتمل"), m("d", "تمت المراجعة"),
      m("e", "معتمد", { archivedAt: TODAY }), m("f", "مكتمل", { mosqueId: "m2" }),
    ];
    expect(mosqueIndicators(rows, "m1", TODAY).maintenance).toEqual({ total: 4, open: 2, done: 2, percent: 50 });
    expect(mosqueIndicators(base, "m1", TODAY).maintenance.percent).toBeNull();
  });
});

describe("stockAvailability", () => {
  const mosque = (available: number, total: number) =>
    ({
      stock: Array.from({ length: available }, () => ({ name: "x", quantity: 1, unit: "" })),
      indicators: { stock: { percent: null, measured: 0, withoutMax: total, total } },
    }) as unknown as Parameters<typeof stockAvailability>[0];
  it("is the share of listed products that have a quantity", () => {
    expect(stockAvailability(mosque(25, 33))).toEqual({ total: 33, available: 25, out: 8, percent: 76 });
    expect(stockAvailability(mosque(0, 18)).percent).toBe(0);
    expect(stockAvailability(mosque(0, 0)).percent).toBeNull();
  });
  it("never rounds to everything or nothing", () => {
    expect(stockAvailability(mosque(299, 300)).percent).toBe(99);
    expect(stockAvailability(mosque(1, 300)).percent).toBe(1);
    expect(stockAvailability(mosque(4, 4)).percent).toBe(100);
  });
});
