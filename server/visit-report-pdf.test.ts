import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderVisitReportPdf } from "./visit-report-pdf";
import {
  REPORT_ITEM_KEYS,
  activeItemKeys,
  checkVisitReport,
  reportScore,
} from "../shared/visit-report";

describe("visit report PDF", () => {
  it("renders the approved form layout as an Arabic A4 PDF with every item", async () => {
    const bytes = await renderVisitReportPdf({
      report: {
        status: "معتمد",
        checks: Object.fromEntries(
          REPORT_ITEM_KEYS.map((k, i) => [
            k,
            i % 7 === 3
              ? { rating: "يوجد", note: "تسريب بسيط تحت المغسلة يحتاج صيانة عاجلة من المقاول" }
              : { rating: "لا يوجد" },
          ])
        ),
        summary: "المسجد بحالة جيدة عمومًا.\nيلزم متابعة دورات المياه.",
        recommendations: "رفع طلب صيانة للسباكة.",
      },
      mosque: "جامع صالح العجيمي",
      date: "2026-12-08",
      monitor: "مراقب",
      approvedBy: "مراقب",
      approvedAt: "2026-12-08T07:00:00.000Z",
      images: [],
      reference: "20261208ABC123",
    });
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(5000);
    if (process.env.VISIT_PDF_OUT)
      (await import("node:fs")).writeFileSync(process.env.VISIT_PDF_OUT, bytes);
  });

  it("adds an annex with each noted item's photos", async () => {
    const png = readFileSync(path.resolve("client/public/brand/yaamur-full.png"));
    const photo = { fileName: "p.png", mimeType: "image/png", bytes: png };
    const checks: Record<string, any> = Object.fromEntries(
      REPORT_ITEM_KEYS.map(k => [k, { rating: "لا يوجد" }])
    );
    checks.mw1 = { rating: "يوجد", note: "تسريب في الخلاط", images: ["a", "b"] };
    const base = {
      mosque: "مسجد",
      date: "2026-12-08",
      monitor: "مراقب",
      approvedBy: "مراقب",
      approvedAt: "2026-12-08T07:00:00.000Z",
      images: [],
    };
    const report = { status: "معتمد" as const, checks };
    const without = await renderVisitReportPdf({ ...base, report });
    const withPhotos = await renderVisitReportPdf({
      ...base,
      report,
      itemImages: { mw1: [photo, photo] },
    });
    expect(withPhotos.subarray(0, 5).toString()).toBe("%PDF-");
    expect(withPhotos.length).toBeGreaterThan(without.length + png.length / 2);
  });

  it("prints a section marked «لا يوجد» as one row and skips its items", async () => {
    const absent = ["wh", "ww"];
    const report = {
      status: "معتمد" as const,
      absentSections: absent,
      checks: Object.fromEntries(
        activeItemKeys({ absentSections: absent }).map(k => [k, { rating: "لا يوجد" as const }])
      ),
    };
    expect(checkVisitReport(report)).toBeNull();
    expect(reportScore(report)).toMatchObject({ total: 57, answered: 57, score: 100 });
    const bytes = await renderVisitReportPdf({
      report,
      mosque: "مسجد بلا مصلى نساء",
      date: "2026-12-08",
      monitor: "مراقب",
      approvedBy: "مراقب",
      approvedAt: "2026-12-08T07:00:00.000Z",
      images: [],
    });
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
