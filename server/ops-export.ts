import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import PptxGenJS from "pptxgenjs";
import reshaper from "arabic-persian-reshaper";
import bidiFactory from "bidi-js";
import { existsSync } from "node:fs";
import path from "node:path";
import type { OpsRecord, AuditEntry } from "../shared/ops";
import { KIND_LABELS, isDone } from "../shared/ops";
import {
  maintenanceActualCost,
  maintenanceEstimatedCost,
  stockLimit,
} from "../shared/ops-values";

const FONT = "DG Shamael";
const palette = {
  green: "08704C",
  olive: "778244",
  cream: "F8F4ED",
  ink: "19372C",
  muted: "61746B",
};
const bidi = bidiFactory();
const { ArabicShaper } = reshaper;
export type ExportImage = { fileName: string; mimeType: string; bytes: Buffer };
export type ExportContext = {
  records: OpsRecord[];
  selected: OpsRecord[];
  report?: OpsRecord;
  audit: AuditEntry[];
  admin: boolean;
  images?: ExportImage[];
};
const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const cash = (v: unknown) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n(v)) +
  " ر.س";
const date = (v: string | null | undefined) => (v ? v.slice(0, 10) : "—");
const str = (v: unknown) =>
  v === null || v === undefined || v === "" ? "—" : String(v);
export function reportRecords(records: OpsRecord[], report: OpsRecord) {
  const from = String(report.data.periodFrom || "");
  const to = String(report.data.periodTo || "");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(to) ||
    from > to
  )
    throw new Error("يجب تحديد فترة التقرير بصورة صحيحة قبل التصدير.");
  const ids = new Set(
    records
      .filter(
        r => r.kind === "mosque" && r.institutionId === report.institutionId
      )
      .map(r => r.id)
  );
  return records.filter(
    r =>
      ["task", "visit", "maintenance", "supply", "movement"].includes(r.kind) &&
      !!(r.date || r.dueDate) &&
      (r.date || r.dueDate)! >= from &&
      (r.date || r.dueDate)! <= to &&
      (report.data.scope === "all" ||
        (report.data.scope === "university"
          ? r.data.scope === "university" ||
            (r.institutionId === report.institutionId && !!report.institutionId)
          : r.institutionId === report.institutionId ||
            (!!r.mosqueId && ids.has(r.mosqueId))))
  );
}
export function reportMetrics(records: OpsRecord[], report: OpsRecord) {
  const scoped = reportRecords(records, report);
  const tasks = scoped.filter(r => r.kind === "task");
  const maintenance = scoped.filter(r => r.kind === "maintenance");
  const visits = scoped.filter(r => r.kind === "visit");
  const supplies = scoped.filter(r => r.kind === "supply");
  return {
    scoped,
    tasks: tasks.length,
    completedTasks: tasks.filter(isDone).length,
    maintenance: maintenance.length,
    completedMaintenance: maintenance.filter(isDone).length,
    visits: visits.length,
    completedVisits: visits.filter(isDone).length,
    supplies: supplies.length,
    maintenanceCost: maintenance.reduce(
      (s, r) => s + (maintenanceActualCost(r) ?? 0),
      0
    ),
    maintenanceWithoutActualCost: maintenance.filter(
      r => maintenanceActualCost(r) === null
    ).length,
    supplyCost: supplies.reduce((s, r) => s + supplyCost(r), 0),
  };
}
function supplyCost(r: OpsRecord): number {
  if (r.data.totalCost !== undefined) return n(r.data.totalCost);
  if (r.data.cost !== undefined) return n(r.data.cost);
  const lines = r.data.lines ?? r.data.items;
  return Array.isArray(lines)
    ? lines.reduce(
        (s: number, line: any) =>
          s +
          n(line.quantity) * n(line.rate ?? line.unitCost ?? line.unitPrice),
        0
      )
    : 0;
}
function financialLines(report: OpsRecord) {
  const lines = Array.isArray(report.data.financialLines)
    ? report.data.financialLines
    : [];
  return lines.map((l: any) => {
    if (
      !l ||
      typeof l.label !== "string" ||
      !l.label.trim() ||
      typeof l.amount !== "number" ||
      !Number.isFinite(l.amount)
    )
      throw new Error(
        "يوجد بند مالي غير صالح؛ راجع اسم البند والمبلغ قبل التصدير."
      );
    return { label: l.label, amount: l.amount };
  });
}
function institution(ctx: ExportContext) {
  if (!ctx.report) return "قسم التشغيل";
  return ctx.report.data.scope === "all"
    ? "جميع المؤسسات"
    : ctx.report.data.scope === "university"
      ? "تقارير الجامعة"
      : ctx.records.find(r => r.id === ctx.report!.institutionId)?.name ||
        "مؤسسة غير محددة";
}
function linked(ctx: ExportContext, id: string | null) {
  return ctx.records.find(r => r.id === id)?.name || "—";
}
function commonColumns(ctx: ExportContext) {
  return [
    {
      key: "code",
      header: "الرقم",
      value: (r: OpsRecord) => r.data.code || r.id,
    },
    {
      key: "kind",
      header: "القسم",
      value: (r: OpsRecord) => KIND_LABELS[r.kind],
    },
    { key: "name", header: "العنوان", value: (r: OpsRecord) => r.name },
    { key: "status", header: "الحالة", value: (r: OpsRecord) => r.status },
    {
      key: "priority",
      header: "الأولوية",
      value: (r: OpsRecord) => r.priority,
    },
    {
      key: "institution",
      header: "المؤسسة",
      value: (r: OpsRecord) => linked(ctx, r.institutionId),
    },
    {
      key: "mosque",
      header: "المسجد",
      value: (r: OpsRecord) => linked(ctx, r.mosqueId),
    },
    {
      key: "employee",
      header: "المسؤول",
      value: (r: OpsRecord) => linked(ctx, r.assigneeId),
    },
    {
      key: "date",
      header: "تاريخ التشغيل",
      value: (r: OpsRecord) => date(r.date),
    },
    {
      key: "due",
      header: "التنفيذ المطلوب",
      value: (r: OpsRecord) => date(r.dueDate),
    },
    {
      key: "completed",
      header: "الإنجاز",
      value: (r: OpsRecord) => str(r.completedAt),
    },
    {
      key: "created",
      header: "الإنشاء",
      value: (r: OpsRecord) => str(r.createdAt),
    },
    {
      key: "updated",
      header: "آخر تحديث",
      value: (r: OpsRecord) => str(r.updatedAt),
    },
    {
      key: "archived",
      header: "الأرشفة",
      value: (r: OpsRecord) => str(r.archivedAt),
    },
    {
      key: "type",
      header: "النوع",
      value: (r: OpsRecord) =>
        r.data.taskType || r.data.reportType || r.data.type || "—",
    },
    {
      key: "description",
      header: "الوصف",
      value: (r: OpsRecord) => str(r.data.description),
    },
    {
      key: "notes",
      header: "الملاحظات",
      value: (r: OpsRecord) => str(r.data.notes),
    },
    {
      key: "quantity",
      header: "الكمية",
      value: (r: OpsRecord) => r.data.quantity ?? "",
    },
    {
      key: "unit",
      header: "الوحدة",
      value: (r: OpsRecord) => r.data.unit || "",
    },
    {
      key: "assetCode",
      header: "رقم الأصل",
      value: (r: OpsRecord) => r.data.assetCode || r.data.serialNumber || "",
    },
    {
      key: "warrantyEnd",
      header: "نهاية الضمان",
      value: (r: OpsRecord) => r.data.warrantyEnd || "",
    },
    {
      key: "before",
      header: "الرصيد قبل الحركة",
      value: (r: OpsRecord) =>
        r.kind === "movement" ? (r.data.before ?? "") : "",
    },
    {
      key: "after",
      header: "الرصيد بعد الحركة",
      value: (r: OpsRecord) =>
        r.kind === "movement" ? (r.data.after ?? "") : "",
    },
    {
      key: "max",
      header: "الحد الأعلى",
      value: (r: OpsRecord) =>
        r.kind === "balance" ? (stockLimit(r, "max") ?? "") : "",
    },
    {
      key: "alert",
      header: "حد التنبيه",
      value: (r: OpsRecord) =>
        r.kind === "balance" ? (stockLimit(r, "alert") ?? "") : "",
    },
    {
      key: "lastSupply",
      header: "آخر توريد",
      value: (r: OpsRecord) => r.data.lastSupply || "",
    },
    {
      key: "lastIssue",
      header: "آخر صرف",
      value: (r: OpsRecord) => r.data.lastIssue || "",
    },
    {
      key: "periodFrom",
      header: "بداية فترة التقرير",
      value: (r: OpsRecord) => r.data.periodFrom || "",
    },
    {
      key: "periodTo",
      header: "نهاية فترة التقرير",
      value: (r: OpsRecord) => r.data.periodTo || "",
    },
    ...(ctx.admin
      ? [
          {
            key: "cost",
            header: "التكلفة المسجلة (ر.س)",
            value: (r: OpsRecord) =>
              r.kind === "supply"
                ? supplyCost(r)
                : r.kind === "maintenance"
                  ? (maintenanceActualCost(r) ?? "")
                  : r.data.cost === undefined || r.data.cost === null
                    ? ""
                    : n(r.data.cost),
          },
          {
            key: "estimatedCost",
            header: "التكلفة التقديرية — ليست مصروفًا فعليًا (ر.س)",
            value: (r: OpsRecord) =>
              r.kind === "maintenance"
                ? (maintenanceEstimatedCost(r) ?? "")
                : "",
          },
        ]
      : []),
  ];
}
function styleSheet(sheet: ExcelJS.Worksheet) {
  sheet.views = [{ rightToLeft: true, state: "frozen", ySplit: 1 }];
  sheet.getRow(1).font = {
    name: FONT,
    bold: true,
    color: { argb: "FFFFFFFF" },
    size: 12,
  };
  sheet.getRow(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF" + palette.green },
  };
  sheet.getRow(1).height = 28;
  sheet.columns.forEach(c => {
    c.width = 25;
    c.alignment = { horizontal: "right", vertical: "middle", wrapText: true };
  });
  sheet.eachRow((r, index) => {
    if (index > 1) {
      r.font = { name: FONT, size: 12 };
      r.height = 28;
    }
  });
  if (sheet.rowCount > 1)
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: sheet.rowCount, column: sheet.columnCount },
    };
}
function addAudit(
  workbook: ExcelJS.Workbook,
  entries: AuditEntry[],
  admin: boolean
) {
  const sheet = workbook.addWorksheet("سجل التحديثات");
  sheet.addRow([
    "السجل",
    "الإجراء",
    "المستخدم",
    "الوقت",
    ...(admin ? ["ملاحظة"] : []),
  ]);
  for (const entry of entries)
    sheet.addRow([
      entry.recordId,
      entry.action,
      entry.actorName,
      entry.createdAt,
      ...(admin ? [entry.note || ""] : []),
    ]);
  styleSheet(sheet);
}
async function xlsx(ctx: ExportContext) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "جمعية يُعمِر";
  workbook.created = new Date();
  if (ctx.report) {
    const r = ctx.report,
      m = reportMetrics(ctx.records, r),
      lines = financialLines(r);
    const overview = workbook.addWorksheet("ملخص التقرير");
    overview.addRow(["المؤشر", "القيمة"]);
    [
      [r.name, institution(ctx)],
      ["النوع", r.data.reportType],
      ["من", r.data.periodFrom],
      ["إلى", r.data.periodTo],
      ["الحالة", r.status],
      ["المهام", m.tasks],
      ["المهام المكتملة", m.completedTasks],
      ["طلبات الصيانة", m.maintenance],
      ["الصيانة المكتملة", m.completedMaintenance],
      ["الزيارات", m.visits],
      ["الزيارات المنفذة", m.completedVisits],
      ["التوريدات", m.supplies],
      ["تكاليف الصيانة المسجلة", m.maintenanceCost],
      ["طلبات بلا تكلفة صيانة فعلية مدخلة", m.maintenanceWithoutActualCost],
      ["تكاليف التوريد المسجلة", m.supplyCost],
      ["ملخص الإنجاز المحرر", r.data.achievementSummary || ""],
      ["التحديات", r.data.challenges || ""],
      ["التوصيات", r.data.recommendations || ""],
    ].forEach(row => overview.addRow(row));
    styleSheet(overview);
    overview.getColumn(2).width = 70;
    const finances = workbook.addWorksheet("الجدول المالي");
    finances.addRow(["البند", "المبلغ (ر.س)"]);
    lines.forEach(l => finances.addRow([l.label, l.amount]));
    const last = lines.length + 1;
    const total = lines.reduce((s, l) => s + l.amount, 0);
    finances.addRow([
      "الإجمالي",
      lines.length ? { formula: `SUM(B2:B${last})`, result: total } : 0,
    ]);
    finances.getColumn(2).numFmt = "#,##0.00";
    styleSheet(finances);
    if (Array.isArray(r.data.achievements) && r.data.achievements.length) {
      const achievements = workbook.addWorksheet("الإنجازات المحررة");
      achievements.addRow(["الإنجاز", "القيمة", "الوحدة"]);
      r.data.achievements.forEach((a: any) =>
        achievements.addRow([str(a.label), a.value ?? "", str(a.unit)])
      );
      styleSheet(achievements);
    }
    ctx = { ...ctx, selected: m.scoped };
  }
  const sheet = workbook.addWorksheet("السجلات");
  const cols = commonColumns(ctx);
  sheet.addRow(cols.map(c => c.header));
  ctx.selected.forEach(r => sheet.addRow(cols.map(c => c.value(r))));
  styleSheet(sheet);
  if (ctx.admin) {
    const finances = workbook.addWorksheet("تفاصيل المواد والتوريد");
    finances.addRow([
      "رقم السجل",
      "عنوان السجل",
      "البند / المنتج",
      "الكمية",
      "سعر الوحدة",
      "التكلفة",
    ]);
    ctx.selected.forEach(r => {
      const items = r.data.lines || r.data.materials;
      if (Array.isArray(items))
        for (const l of items) {
          const rowIndex = finances.rowCount + 1;
          const quantity = n(l.quantity),
            unitCost = n(l.rate ?? l.unitCost ?? l.unitPrice ?? l.price);
          finances.addRow([
            r.id,
            r.name,
            l.label || l.name || linked(ctx, l.productId),
            quantity,
            unitCost,
            {
              formula: `D${rowIndex}*E${rowIndex}`,
              result: quantity * unitCost,
            },
          ]);
        }
    });
    styleSheet(finances);
    finances.getColumn(5).numFmt = "#,##0.00";
    finances.getColumn(6).numFmt = "#,##0.00";
  }
  addAudit(workbook, ctx.audit, ctx.admin);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
export function fontPath() {
  const candidates = [
    path.resolve("client/public/brand/DGShamael-Regular.ttf"),
    path.resolve("dist/public/brand/DGShamael-Regular.ttf"),
  ];
  const found = candidates.find(existsSync);
  if (!found)
    throw new Error("خط DG Shamael غير متوفر على الخادم؛ تعذر تصدير PDF عربي.");
  return found;
}
export function visual(text: string, hasGlyph?: (point: number) => boolean): string {
  // DG Shamael omits a few isolated presentation-codepoint aliases, but has the base glyphs.
  const shaped = [...ArabicShaper.convertArabic(text)]
    .map(c =>
      hasGlyph && !hasGlyph(c.codePointAt(0)!)
        ? ArabicShaper.convertArabicBack(c)
        : c
    )
    .join("");
  return bidi.getReorderedString(
    shaped,
    bidi.getEmbeddingLevels(shaped, "rtl")
  );
}
async function pdf(ctx: ExportContext) {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 48, right: 46, bottom: 48, left: 46 },
      info: {
        Title: ctx.report?.name || "تصدير قسم التشغيل",
        Author: "جمعية يُعمِر",
      },
    });
    const chunks: Buffer[] = [];
    doc.on("data", c => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      doc.registerFont("brand", fontPath());
      doc.font("brand");
      // fontkit detects Arabic and reverses glyphs by default. We already reordered with bidi;
      // force LTR glyph placement and disable secondary joining on this document's font only.
      const embedded = (doc as any)._font.font;
      const layout = embedded.layout.bind(embedded);
      embedded.layout = (value: string) =>
        layout(
          value,
          {
            liga: false,
            rlig: false,
            calt: false,
            init: false,
            medi: false,
            fina: false,
            isol: false,
          },
          undefined,
          undefined,
          "ltr"
        );
      const rtl = (value: string) =>
        visual(value, (point: number) => embedded.hasGlyphForCodePoint(point));
      const width = doc.page.width - 92;
      function ensure(height = 35) {
        if (doc.y + height > doc.page.height - 60) {
          doc.addPage();
          doc.font("brand");
        }
      }
      function text(value: unknown, size = 13, color = palette.ink) {
        doc.fontSize(size).fillColor("#" + color);
        const logical = String(value ?? "");
        for (const paragraph of logical.split("\n")) {
          const words = paragraph.split(/\s+/);
          let line = "";
          for (const word of words) {
            const next = line ? `${line} ${word}` : word;
            if (line && doc.widthOfString(rtl(next)) > width) {
              ensure(size * 1.7);
              doc.text(rtl(line), 46, doc.y, {
                width,
                align: "right",
                lineBreak: false,
                features: [],
              });
              doc.y += size * 1.7;
              line = word;
            } else line = next;
          }
          ensure(size * 1.7);
          doc.text(rtl(line), 46, doc.y, {
            width,
            align: "right",
            lineBreak: false,
            features: [],
          });
          doc.y += size * 1.7;
        }
      }
      function section(title: string) {
        ensure(55);
        doc.y += 12;
        doc.rect(46, doc.y, width, 3).fill("#" + palette.green);
        doc.y += 12;
        text(title, 17, palette.green);
      }
      function financialTable(lines: { label: string; amount: number }[]) {
        const amountWidth = width * 0.28,
          labelWidth = width - amountWidth;
        const rows = [
          { label: "البند", value: "المبلغ (ر.س)", header: true },
          ...lines.map(l => ({
            label: l.label,
            value: cash(l.amount),
            header: false,
          })),
          {
            label: "الإجمالي",
            value: cash(lines.reduce((s, l) => s + l.amount, 0)),
            header: true,
          },
        ];
        for (const row of rows) {
          doc.fontSize(13);
          const wrapped: string[] = [];
          let current = "";
          for (const word of row.label.split(/\s+/)) {
            const next = current ? `${current} ${word}` : word;
            if (current && doc.widthOfString(rtl(next)) > labelWidth - 22) {
              wrapped.push(current);
              current = word;
            } else current = next;
          }
          wrapped.push(current);
          const height = Math.max(34, wrapped.length * 21 + 14);
          ensure(height + 10);
          const top = doc.y;
          doc
            .rect(46, top, width, height)
            .fill(row.header ? "#" + palette.green : "#FFFFFF");
          doc
            .strokeColor("#DCE4DE")
            .lineWidth(0.6)
            .moveTo(46, top + height)
            .lineTo(46 + width, top + height)
            .stroke();
          doc.fillColor(row.header ? "#FFFFFF" : "#" + palette.ink);
          wrapped.forEach((line, i) =>
            doc.text(rtl(line), 46 + amountWidth + 11, top + 7 + i * 21, {
              width: labelWidth - 22,
              align: "right",
              lineBreak: false,
            })
          );
          doc.text(rtl(row.value), 57, top + 7, {
            width: amountWidth - 22,
            align: "right",
            lineBreak: false,
          });
          doc.y = top + height;
        }
      }
      text("جمعية يُعمِر للعناية بالمساجد", 16, palette.green);
      text(ctx.report?.name || "سجلات قسم التشغيل", 25);
      text(institution(ctx), 14, palette.muted);
      if (ctx.report) {
        const r = ctx.report,
          m = reportMetrics(ctx.records, r);
        text(
          `تقرير ${str(r.data.reportType)}  |  ${r.data.periodFrom} — ${r.data.periodTo}`
        );
        text(
          `الحالة: ${r.status}  |  وقت التصدير: ${new Date().toISOString()}`,
          11,
          palette.muted
        );
        section("مؤشرات الفترة من السجلات الفعلية");
        text(`المهام: ${m.tasks}  ·  المكتملة: ${m.completedTasks}`);
        text(
          `الصيانة: ${m.maintenance}  ·  المكتملة: ${m.completedMaintenance}`
        );
        text(
          `الزيارات: ${m.visits}  ·  المنفذة: ${m.completedVisits}  ·  التوريدات: ${m.supplies}`
        );
        text(
          `تكاليف الصيانة المسجلة: ${cash(m.maintenanceCost)}  ·  التوريد: ${cash(m.supplyCost)}`
        );
        text(
          `طلبات بلا تكلفة صيانة فعلية مدخلة: ${m.maintenanceWithoutActualCost}`,
          11,
          palette.muted
        );
        text(
          "العدّ بحسب تاريخ التشغيل ضمن الفترة. غياب تكلفة مسجلة ليس إثباتًا لعدم وجود مصروف.",
          11,
          palette.muted
        );
        section("الإنجاز والأثر");
        text(r.data.achievementSummary || "لم يُدخل ملخص الإنجاز بعد.");
        if (Array.isArray(r.data.achievements))
          r.data.achievements.forEach((a: any) =>
            text(`${str(a.label)}: ${str(a.value)} ${a.unit || ""}`)
          );
        section("الجدول المالي المحرر");
        const lines = financialLines(r);
        if (!lines.length) text("لم تُدخل بنود مالية؛ لا توجد مبالغ مفترضة.");
        if (lines.length) financialTable(lines);
        if (r.data.challenges) {
          section("التحديات");
          text(r.data.challenges);
        }
        if (r.data.recommendations) {
          section("التوصيات");
          text(r.data.recommendations);
        }
        if (r.data.notes) {
          section("الملاحظات");
          text(r.data.notes);
        }
      } else {
        section("السجلات المختارة");
        if (!ctx.selected.length) text("لا توجد سجلات مطابقة.");
        ctx.selected.forEach(r => {
          ensure(110);
          text(`${r.data.code || r.id} · ${r.name}`, 16, palette.green);
          text(`${KIND_LABELS[r.kind]} · ${r.status} · ${date(r.date)}`);
          text(
            `المسجد: ${linked(ctx, r.mosqueId)} · المسؤول: ${linked(ctx, r.assigneeId)}`
          );
          if (r.data.description) text(r.data.description);
          if (ctx.admin && r.data.notes) text(r.data.notes);
          if (ctx.admin && r.kind === "maintenance") {
            const actual = maintenanceActualCost(r);
            const estimate = maintenanceEstimatedCost(r);
            text(
              actual === null
                ? "التكلفة الفعلية غير مدخلة"
                : `التكلفة الفعلية: ${cash(actual)}`
            );
            if (estimate !== null)
              text(`تقدير التكلفة — ليس مصروفًا فعليًا: ${cash(estimate)}`);
          } else if (ctx.admin && r.data.cost !== undefined)
            text(`التكلفة: ${cash(r.data.cost)}`);
          doc.y += 8;
        });
      }
      for (const image of ctx.images || []) {
        if (!["image/jpeg", "image/png"].includes(image.mimeType)) continue;
        section("صور الإنجاز");
        text(image.fileName, 11, palette.muted);
        ensure(280);
        doc.image(image.bytes, 46, doc.y, {
          fit: [width, 250],
          align: "center",
        });
        doc.y += 260;
      }
      section("سجل التحديثات");
      if (!ctx.audit.length) text("لا توجد تحديثات إضافية.");
      ctx.audit.forEach(a => {
        text(`${a.action} · ${a.actorName} · ${str(a.createdAt)}`, 11);
        if (ctx.admin && a.note) text(a.note, 11, palette.muted);
      });
      doc.end();
    } catch (error) {
      reject(error);
      doc.end();
    }
  });
}
async function pptx(ctx: ExportContext) {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "جمعية يُعمِر";
  pptx.subject = "قسم التشغيل";
  pptx.title = ctx.report?.name || "سجلات التشغيل";
  pptx.rtlMode = true;
  pptx.theme = { headFontFace: FONT, bodyFontFace: FONT };
  const opts = {
    fontFace: FONT,
    lang: "ar-SA",
    rtlMode: true,
    align: "right" as const,
    color: palette.ink,
    breakLine: false,
    margin: 0.1,
  };
  const cells = (rows: string[][]): PptxGenJS.TableRow[] =>
    rows.map((row, i) =>
      row.map(text => ({
        text,
        options: {
          ...opts,
          bold: i === 0,
          fill: { color: i === 0 ? palette.green : "FFFFFF" },
          color: i === 0 ? "FFFFFF" : palette.ink,
        },
      }))
    );
  function slide(title: string) {
    const s = pptx.addSlide();
    s.background = { color: palette.cream };
    s.addShape(pptx.ShapeType.rect, {
      x: 12.9,
      y: 0,
      w: 0.43,
      h: 7.5,
      fill: { color: palette.green },
      line: { color: palette.green },
    });
    s.addText(title, {
      ...opts,
      x: 0.6,
      y: 0.6,
      w: 11.7,
      h: 0.75,
      fontSize: 25,
      bold: true,
      color: palette.green,
    });
    s.addText("جمعية يُعمِر · قسم التشغيل", {
      ...opts,
      x: 0.6,
      y: 6.95,
      w: 11.7,
      h: 0.25,
      fontSize: 11,
      color: palette.muted,
    });
    return s;
  }
  const title = slide(ctx.report?.name || "سجلات التشغيل");
  title.addText(institution(ctx), {
    ...opts,
    x: 0.7,
    y: 2.3,
    w: 11.4,
    h: 1,
    fontSize: 30,
  });
  if (ctx.report)
    title.addText(
      `تقرير ${ctx.report.data.reportType}\n${ctx.report.data.periodFrom} — ${ctx.report.data.periodTo}\n${ctx.report.status}`,
      { ...opts, x: 0.7, y: 3.6, w: 11.4, h: 1.5, fontSize: 20 }
    );
  if (ctx.report) {
    const r = ctx.report,
      m = reportMetrics(ctx.records, r);
    const metrics = slide("مؤشرات الفترة · بيانات فعلية");
    const metricRows = [
      ["المؤشر", "الإجمالي", "المكتمل"],
      ["المهام", String(m.tasks), String(m.completedTasks)],
      ["الصيانة", String(m.maintenance), String(m.completedMaintenance)],
      ["الزيارات", String(m.visits), String(m.completedVisits)],
      ["التوريدات", String(m.supplies), "—"],
    ];
    metrics.addTable(cells(metricRows), {
      ...opts,
      x: 0.8,
      y: 1.7,
      w: 11.3,
      h: 3,
      fontSize: 20,
      border: { color: "DCE4DE", pt: 1 },
      fill: { color: "FFFFFF" },
      color: palette.ink,
      autoPage: false,
    });
    metrics.addText(
      `تكاليف الصيانة المسجلة: ${cash(m.maintenanceCost)} · ${m.maintenanceWithoutActualCost} طلب بلا تكلفة فعلية مدخلة\nتكاليف التوريد المسجلة: ${cash(m.supplyCost)}\nالعد حسب تاريخ التشغيل؛ التكاليف غير المدخلة ليست مصروفًا صفريًا مثبتًا.`,
      { ...opts, x: 0.8, y: 5, w: 11.3, h: 1.4, fontSize: 16 }
    );
    const achievements = slide("الإنجاز والأثر");
    const narrative = [
      r.data.achievementSummary || "لم يُدخل ملخص الإنجاز بعد.",
      ...(Array.isArray(r.data.achievements)
        ? r.data.achievements.map(
            (a: any) => `${str(a.label)}: ${str(a.value)} ${a.unit || ""}`
          )
        : []),
    ].join("\n");
    const chunks = narrative.match(/[\s\S]{1,1000}/g) || [""];
    chunks.forEach((chunk, i) =>
      (i === 0 ? achievements : slide("الإنجاز والأثر · تابع")).addText(chunk, {
        ...opts,
        x: 0.8,
        y: 1.7,
        w: 11.3,
        h: 4.8,
        fontSize: 20,
        valign: "top",
        fit: "shrink",
      })
    );
    const lines = financialLines(r);
    for (let offset = 0; offset < Math.max(lines.length, 1); offset += 10) {
      const finances = slide("الجدول المالي");
      const rows = [
        ["البند", "المبلغ (ر.س)"],
        ...lines.slice(offset, offset + 10).map(l => [l.label, cash(l.amount)]),
      ];
      if (offset + 10 >= lines.length)
        rows.push(["الإجمالي", cash(lines.reduce((s, l) => s + l.amount, 0))]);
      finances.addTable(cells(rows), {
        ...opts,
        x: 0.8,
        y: 1.6,
        w: 11.3,
        h: 4.8,
        fontSize: 18,
        border: { color: "DCE4DE", pt: 1 },
        fill: { color: "FFFFFF" },
        autoPage: false,
      });
    }
    for (const [heading, body] of [
      ["التحديات", r.data.challenges],
      ["التوصيات", r.data.recommendations],
      ["الملاحظات", r.data.notes],
    ])
      if (body) {
        for (const chunk of String(body).match(/[\s\S]{1,1000}/g) || [])
          slide(heading).addText(chunk, {
            ...opts,
            x: 0.8,
            y: 1.7,
            w: 11.3,
            h: 4.8,
            fontSize: 20,
            valign: "top",
            fit: "shrink",
          });
      }
  } else
    for (let offset = 0; offset < ctx.selected.length; offset += 8) {
      const s = slide("السجلات المختارة");
      s.addTable(
        cells([
          ["العنوان", "الحالة", "التاريخ", "المسجد"],
          ...ctx.selected
            .slice(offset, offset + 8)
            .map(r => [
              r.name,
              r.status,
              date(r.date),
              linked(ctx, r.mosqueId),
            ]),
        ]),
        {
          ...opts,
          x: 0.8,
          y: 1.7,
          w: 11.3,
          h: 4.8,
          fontSize: 16,
          border: { color: "DCE4DE", pt: 1 },
          fill: { color: "FFFFFF" },
          autoPage: false,
        }
      );
    }
  for (const image of ctx.images || []) {
    if (!["image/jpeg", "image/png"].includes(image.mimeType)) continue;
    const s = slide("صور الإنجاز");
    s.addText(image.fileName, {
      ...opts,
      x: 0.8,
      y: 1.4,
      w: 11.3,
      h: 0.4,
      fontSize: 14,
    });
    s.addImage({
      data: `data:${image.mimeType};base64,${image.bytes.toString("base64")}`,
      x: 1.3,
      y: 1.8,
      w: 10.4,
      h: 4.7,
      sizing: { type: "contain", w: 10.4, h: 4.7 },
    });
  }
  return Buffer.from(
    (await pptx.write({ outputType: "nodebuffer" })) as Buffer
  );
}
export async function renderExport(
  format: "xlsx" | "pdf" | "pptx",
  ctx: ExportContext
) {
  const bytes =
    format === "xlsx"
      ? await xlsx(ctx)
      : format === "pdf"
        ? await pdf(ctx)
        : await pptx(ctx);
  const mimeType =
    format === "xlsx"
      ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      : format === "pdf"
        ? "application/pdf"
        : "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  const title = (ctx.report?.name || "سجلات-قسم-التشغيل")
    .replace(/[\\/:*?"<>|\r\n]/g, "-")
    .slice(0, 120);
  return {
    bytes,
    fileName: `${title}-${new Date().toISOString().replace(/[:.]/g, "-")}.${format}`,
    mimeType,
  };
}
