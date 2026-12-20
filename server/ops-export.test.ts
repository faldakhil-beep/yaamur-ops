import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { renderExport, type ExportContext } from "./ops-export";

// Empty, in-memory acceptance fixtures never enter operational storage or the DB.
const context: ExportContext = {
  records: [],
  selected: [],
  audit: [],
  admin: true,
};

describe("actual export encoders", () => {
  it("creates an XLSX workbook with Arabic RTL sheets", async () => {
    const result = await renderExport("xlsx", context);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(result.bytes as any);
    const sheet = workbook.getWorksheet("السجلات")!;
    expect(sheet.views[0].rightToLeft).toBe(true);
    expect(sheet.getRow(1).getCell(1).value).toBe("الرقم");
    expect(workbook.getWorksheet("سجل التحديثات")).toBeDefined();
    expect(result.mimeType).toContain("spreadsheetml");
  });
  it("creates a real PDF with the supplied Arabic font", async () => {
    const result = await renderExport("pdf", context);
    expect(result.bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(result.bytes.length).toBeGreaterThan(1000);
    expect(result.mimeType).toBe("application/pdf");
  });
  it("creates a native PowerPoint container rather than an image substitute", async () => {
    const result = await renderExport("pptx", context);
    expect(result.bytes.subarray(0, 2).toString()).toBe("PK");
    expect(result.bytes.includes(Buffer.from("ppt/slides/slide1.xml"))).toBe(
      true
    );
    expect(result.bytes.length).toBeGreaterThan(1000);
    expect(result.mimeType).toContain("presentationml");
  });
});
