import { describe, expect, it } from "vitest";
import type { OpsRecord } from "../shared/ops";
import { DEFAULT_STAGE_LIMITS, isStageLimits, overdueStages, stageLimits, stageSince, workDaysBetween } from "../shared/stage-limits";

const request = (status: string, createdAt: string, data: Record<string, any> = {}, extra: Partial<OpsRecord> = {}): OpsRecord => ({
  id: "r", kind: "maintenance", name: "طلب", status, priority: "متوسط", institutionId: null, mosqueId: null,
  assigneeId: null, date: null, dueDate: null, completedAt: null, data, createdBy: 0, createdAt,
  updatedAt: createdAt, archivedAt: null, ...extra,
});
const at = (status: string, day: string, more = {}) => ({ status, at: day + "T09:00:00.000Z", ...more });

describe("time allowed in each request status", () => {
  it("counts work days only", () => {
    // Thursday 2026-12-24 to Sunday 2026-12-27.
    expect(workDaysBetween("2026-12-24", "2026-12-27")).toBe(1);
    expect(workDaysBetween("2026-12-27", "2026-12-27")).toBe(0);
  });
  it("alerts only after the limit has passed", () => {
    const r = request("جديد", "2026-12-27T09:00:00.000Z");
    expect(overdueStages([r], undefined, "2026-12-29")).toEqual([]);
    expect(overdueStages([r], undefined, "2026-12-30")).toMatchObject([{ status: "جديد", over: 1 }]);
    expect(overdueStages([r], { جديد: 10 }, "2026-12-30")).toEqual([]);
  });
  it("starts again when the request moves, not when an older status was only renamed", () => {
    const moved = request("قيد التسعير", "2026-11-01T09:00:00.000Z", {
      history: [at("جديد", "2026-11-01"), at("قيد التسعير", "2026-12-28"), at("قيد التسعير", "2026-12-29")],
    });
    expect(stageSince(moved)).toBe("2026-12-28");
    const renamed = request("جديد", "2026-11-24T09:00:00.000Z", {
      history: [at("قيد الانتظار", "2026-12-07"), at("جديد", "2026-12-28", { renamed: true })],
    });
    expect(stageSince(renamed)).toBe("2026-11-24");
  });
  it("leaves out closed, archived and not yet due periodic requests", () => {
    const old = "2026-10-01T09:00:00.000Z";
    expect(
      overdueStages(
        [
          request("مكتمل", old),
          request("ملغي", old),
          request("جديد", old, {}, { archivedAt: old }),
          request("جديد", old, { planId: "p" }, { dueDate: "2099-01-01" }),
        ],
        undefined,
        "2026-12-30"
      )
    ).toEqual([]);
  });
  it("includes requests past their due date, longest first", () => {
    const list = overdueStages(
      [
        request("جديد", "2026-12-24T09:00:00.000Z", {}, { id: "a" }),
        request("متأخر", "2026-12-01T09:00:00.000Z", {}, { id: "b", dueDate: "2026-12-20" }),
      ],
      undefined,
      "2026-12-30"
    );
    expect(list.map(x => [x.record.id, x.status, x.over])).toEqual([["b", "متأخر", 8], ["a", "جديد", 2]]);
  });
  it("accepts only a full set of valid limits when saving", () => {
    expect(isStageLimits(DEFAULT_STAGE_LIMITS)).toBe(true);
    expect(isStageLimits({ ...DEFAULT_STAGE_LIMITS, جديد: 0 })).toBe(false);
    expect(isStageLimits({ ...DEFAULT_STAGE_LIMITS, جديد: 1.5 })).toBe(false);
    expect(isStageLimits({ ...DEFAULT_STAGE_LIMITS, مكتمل: 3 })).toBe(false);
    expect(isStageLimits({ جديد: 2 })).toBe(false);
    expect(isStageLimits(null)).toBe(false);
  });
  it("ignores invalid saved limits", () => {
    expect(stageLimits({ جديد: 0, "قيد التنفيذ": "x", "قيد المعاينة": 4 })).toEqual({ ...DEFAULT_STAGE_LIMITS, "قيد المعاينة": 4 });
  });
});
