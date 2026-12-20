import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import type { OpsRecord } from "../shared/ops";
import {
  maintenanceActualCost,
  maintenanceEstimatedCost,
  recordedAmount,
  stockLimit,
} from "../shared/ops-values";
import { reportMetrics, renderExport } from "./ops-export";

// Synthetic fixtures remain in memory; never saved to any operational DB/storage.
function fixture(
  kind: OpsRecord["kind"],
  data: Record<string, any> = {}
): OpsRecord {
  return {
    id: `unit-test-${kind}`,
    kind,
    name: "اختبار داخلي غير محفوظ",
    status: "مكتمل",
    priority: "عادي",
    institutionId: null,
    mosqueId: null,
    assigneeId: null,
    date: "2024-01-12",
    dueDate: null,
    completedAt: "2024-01-12T14:55:03.100Z",
    data,
    createdBy: 0,
    createdAt: "2024-01-11T08:32:59.120Z",
    updatedAt: "2024-01-12T14:55:03.100Z",
    archivedAt: null,
  };
}
describe("canonical financial and historical report values", () => {
  it("distinguishes absent costs from explicit zero and legacy values", () => {
    expect(
      maintenanceActualCost(fixture("maintenance", { actualCost: 0, cost: 15 }))
    ).toBe(0);
    expect(maintenanceActualCost(fixture("maintenance", { cost: 42 }))).toBe(
      42
    );
    expect(
      maintenanceActualCost(fixture("maintenance", { estimatedCost: 99 }))
    ).toBeNull();
    expect(
      maintenanceEstimatedCost(fixture("maintenance", { estimatedCost: 99 }))
    ).toBe(99);
    for (const value of [null, undefined, "", "  ", false])
      expect(recordedAmount(value)).toBeNull();
  });
  it("prefers current stock keys including zero over old aliases", () => {
    const balance = fixture("balance", {
      maxStock: 50,
      max: 0,
      alertAt: 0,
      alert: 20,
    });
    expect(stockLimit(balance, "max")).toBe(50);
    expect(stockLimit(balance, "alert")).toBe(0);
  });
  it("keeps archived work in its historical reporting period", () => {
    const completed = fixture("maintenance", { actualCost: 42 });
    completed.archivedAt = "2024-02-01T12:00:00Z";
    const unknown = fixture("maintenance", { estimatedCost: 99 });
    unknown.id += "-unknown";
    const report = fixture("report", {
      scope: "all",
      reportType: "شهري",
      periodFrom: "2024-01-01",
      periodTo: "2024-01-31",
    });
    const metrics = reportMetrics([completed, unknown], report);
    expect(metrics.maintenance).toBe(2);
    expect(metrics.maintenanceCost).toBe(42);
    expect(metrics.maintenanceWithoutActualCost).toBe(1);
  });
  it("exports complete original timestamps and canonical financial columns", async () => {
    const record = fixture("maintenance", {
      actualCost: 42,
      estimatedCost: 99,
    });
    const result = await renderExport("xlsx", {
      records: [record],
      selected: [record],
      audit: [],
      admin: true,
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(result.bytes as any);
    const sheet = workbook.getWorksheet("السجلات")!;
    const headers = sheet.getRow(1).values as any[];
    const value = (header: string) =>
      sheet.getRow(2).getCell(headers.indexOf(header)).value;
    expect(value("الإنشاء")).toBe(record.createdAt);
    expect(value("الإنجاز")).toBe(record.completedAt);
    expect(value("التكلفة المسجلة (ر.س)")).toBe(42);
    expect(value("التكلفة التقديرية — ليست مصروفًا فعليًا (ر.س)")).toBe(99);
  });
});
