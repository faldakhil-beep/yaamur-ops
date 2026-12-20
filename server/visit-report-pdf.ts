import { existsSync } from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { fontPath, visual, type ExportImage } from "./ops-export";
import {
  SECTION_ABSENT_LABEL,
  VISIT_REPORT_SECTIONS,
  reportScore,
  type VisitReport,
} from "../shared/visit-report";

export type VisitReportPdfInput = {
  report: VisitReport;
  mosque: string;
  date: string;
  monitor: string;
  approvedBy: string;
  approvedAt: string;
  images: ExportImage[];
  /** Photos of each item's note, by item key. */
  itemImages?: Record<string, ExportImage[]>;
  /** Short reference printed on every page. */
  reference?: string;
};

function brandAsset(name: string) {
  return [
    path.resolve("client/public/brand", name),
    path.resolve("dist/public/brand", name),
  ].find(existsSync);
}

const GREEN = "#085041";
const GOLD = "#B08D57";
const IVORY = "#FBF7EE";
const BORDER = "#2B2B2B";
const INK = "#1F2D27";
const MUTED = "#6F685A";
const DONE = "#0F6E56";
const NOT_DONE = "#C1462F";

const riyadh = (iso: string) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Riyadh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map(p => [p.type, p.value])
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
};

/**
 * A4 Arabic PDF of an approved field visit report, laid out like the association's approved
 * periodic-visit form: logo header, mosque name and visit date, then the table
 * الرقم | البند | تم / لم يتم | ملاحظة by section.
 */
export function renderVisitReportPdf(input: VisitReportPdfInput) {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      bufferPages: true,
      margins: { top: 40, right: 40, bottom: 40, left: 40 },
      info: {
        Title: `محضر زيارة ميدانية - ${input.mosque} - ${input.date}`,
        Author: "جمعية يعمر للعناية بالمساجد",
      },
    });
    const chunks: Buffer[] = [];
    doc.on("data", c => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      doc.registerFont("brand", fontPath());
      doc.font("brand");
      // Same treatment as ops-export: text is shaped and reordered before fontkit sees it.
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
      const L = 40;
      const W = doc.page.width - 80;
      const R = L + W;
      const bottom = doc.page.height - 62;

      function lines(value: string, width: number, size: number) {
        doc.fontSize(size);
        const out: string[] = [];
        for (const paragraph of String(value || "").split("\n")) {
          let line = "";
          for (const word of paragraph.split(/\s+/).filter(Boolean)) {
            const next = line ? `${line} ${word}` : word;
            if (line && doc.widthOfString(rtl(next)) > width) {
              out.push(line);
              line = word;
            } else line = next;
          }
          out.push(line);
        }
        return out;
      }
      function put(
        value: string,
        x: number,
        y: number,
        width: number,
        size: number,
        color = INK,
        align: "right" | "center" | "left" = "right"
      ) {
        // Positioned text must not move the flow cursor; layout below tracks doc.y itself.
        const keep = doc.y;
        doc
          .fontSize(size)
          .fillColor(color)
          .text(rtl(value), x, y, { width, align, lineBreak: false });
        doc.y = keep;
      }
      function newPage() {
        doc.addPage();
        doc.font("brand");
        doc.y = 40;
      }
      function box(x: number, y: number, w: number, h: number, width = 0.7, fill?: string) {
        if (fill) doc.rect(x, y, w, h).fill(fill);
        doc.rect(x, y, w, h).lineWidth(width).strokeColor(BORDER).stroke();
      }

      // ── Header, as on the form: logo, then mosque name and visit date ──
      const headH = 112;
      box(L, doc.y, W, headH, 1.2);
      const logo = brandAsset("yaamur-full.png");
      if (logo)
        try {
          doc.image(logo, L + (W - 340) / 2, doc.y + 10, {
            fit: [340, 46],
            align: "center",
            valign: "center",
          });
        } catch {
          put("جمعية يعمر للعناية بالمساجد", L, doc.y + 20, W, 16, GREEN, "center");
        }
      else put("جمعية يعمر للعناية بالمساجد", L, doc.y + 20, W, 16, GREEN, "center");
      const top = doc.y;
      put(`اسم المسجد: ${input.mosque}`, L, top + 64, W - 12, 12.5);
      put(`تاريخ الزيارة: ${input.date}`, L, top + 86, W - 12, 12.5);
      put("محضر زيارة ميدانية", L + 12, top + 64, 200, 12.5, GREEN, "left");
      put(`المراقب: ${input.monitor}`, L + 12, top + 86, 200, 10.5, MUTED, "left");
      doc.y = top + headH + 12;

      // ── Checklist table: الرقم | البند | ملاحظة (يوجد / لا يوجد) | تفاصيل الملاحظة (right to left) ──
      const numW = 48;
      const itemW = 230;
      const itemSize = 9.5;
      const checkW = 78;
      const numX = R - numW;
      const itemX = numX - itemW;
      const checkX = itemX - checkW;
      const noteW = checkX - L;
      const noteSize = 9;

      function tableHeader() {
        const y = doc.y;
        const h = 26;
        box(L, y, W, h, 1.2, IVORY);
        for (const x of [numX, itemX, checkX])
          doc.moveTo(x, y).lineTo(x, y + h).lineWidth(0.7).strokeColor(BORDER).stroke();
        put("الرقم", numX, y + 7, numW, 11.5, INK, "center");
        put("البند", itemX, y + 7, itemW, 11.5, INK, "center");
        put("ملاحظة", checkX, y + 7, checkW, 11.5, INK, "center");
        put("تفاصيل الملاحظة وصورتها", L, y + 7, noteW, 11.5, INK, "center");
        doc.y = y + h;
      }
      function mark(rating: string, x: number, y: number) {
        // A drawn box (not a glyph): ticked green for «لا يوجد», filled red for «يوجد» (a remark).
        const s = 9;
        const bx = x + checkW - 22;
        const by = y - s / 2;
        doc.rect(bx, by, s, s).lineWidth(0.8).strokeColor(BORDER).stroke();
        if (rating === "لا يوجد" || rating === "تم") {
          doc
            .moveTo(bx + 1.8, by + 4.8)
            .lineTo(bx + 3.8, by + 7)
            .lineTo(bx + 7.6, by + 2)
            .lineWidth(1.4)
            .strokeColor(DONE)
            .stroke();
        } else if (rating === "يوجد" || rating === "لم يتم") {
          doc.rect(bx + 2, by + 2, s - 4, s - 4).fill(NOT_DONE);
        }
        const good = rating === "لا يوجد" || rating === "تم";
        if (rating)
          put(rating, x + 4, y - 5.5, checkW - 30, 9.5, good ? DONE : NOT_DONE, "right");
      }

      // Items whose note has photos get a reference number, used in the table and photo annex.
      const absentKeys = new Set(input.report.absentSections ?? []);
      const isImage = (p: ExportImage) => ["image/jpeg", "image/png"].includes(p.mimeType);
      const noted: { ref: number; title: string; label: string; note: string; photos: ExportImage[] }[] = [];
      const refOf = new Map<string, number>();
      for (const section of VISIT_REPORT_SECTIONS) {
        if (absentKeys.has(section.key)) continue;
        section.items.forEach((item, index) => {
          const photos = (input.itemImages?.[item.key] ?? []).filter(isImage);
          if (!photos.length) return;
          const ref = noted.length + 1;
          refOf.set(item.key, ref);
          noted.push({
            ref,
            title: section.title,
            label: `البند ${index + 1}: ${item.label}`,
            note: input.report.checks[item.key]?.note ?? "",
            photos,
          });
        });
      }

      tableHeader();
      for (const section of VISIT_REPORT_SECTIONS) {
        if (doc.y + 22 + 20 > bottom) {
          newPage();
          tableHeader();
        }
        const sy = doc.y;
        box(L, sy, W, 22, 1.2);
        doc.moveTo(checkX, sy).lineTo(checkX, sy + 22).lineWidth(1.2).strokeColor(BORDER).stroke();
        put(section.title, checkX, sy + 5, R - checkX, 12, GREEN, "center");
        doc.y = sy + 22;
        if ((input.report.absentSections ?? []).includes(section.key)) {
          if (doc.y + 22 > bottom) {
            newPage();
            tableHeader();
          }
          const y = doc.y;
          box(L, y, W, 22);
          put(
            `${SECTION_ABSENT_LABEL} في المسجد (${section.items.length} بندًا لا تُحتسب)`,
            L,
            y + 6,
            W,
            10.5,
            MUTED,
            "center"
          );
          doc.y = y + 22;
          continue;
        }
        section.items.forEach((item, index) => {
          const check = input.report.checks[item.key] || { rating: "" };
          const ref = refOf.get(item.key);
          const note = [
            ...(check.note ? lines(check.note, noteW - 10, noteSize) : []),
            ...(ref ? [`صورة الملاحظة (${ref})`] : []),
          ];
          const label = lines(item.label, itemW - 10, itemSize);
          const h = Math.max(20, note.length * 12 + 8, label.length * 13 + 8);
          if (doc.y + h > bottom) {
            newPage();
            tableHeader();
          }
          const y = doc.y;
          box(L, y, W, h);
          for (const x of [numX, itemX, checkX])
            doc.moveTo(x, y).lineTo(x, y + h).lineWidth(0.7).strokeColor(BORDER).stroke();
          put(String(index + 1), numX, y + h / 2 - 6, numW, 10.5, INK, "center");
          const ly = y + (h - label.length * 13) / 2 + 1;
          label.forEach((line, i) => put(line, itemX + 5, ly + i * 13, itemW - 10, itemSize, INK, "right"));
          mark(check.rating, checkX, y + h / 2);
          note.forEach((line, i) => put(line, L + 4, y + 5 + i * 12, noteW - 8, noteSize, MUTED));
          doc.y = y + h;
        });
      }

      // Totals under the table
      const s = reportScore(input.report);
      if (doc.y + 24 > bottom) newPage();
      doc.y += 8;
      put(
        `عدد البنود ${s.total}، عليها ملاحظة (يوجد) ${s.counts["يوجد"] ?? 0}، بلا ملاحظة (لا يوجد) ${s.counts["لا يوجد"] ?? 0}${s.score === null ? "" : `، نسبة البنود السليمة ${s.score}%`}`,
        L,
        doc.y,
        W,
        10.5,
        MUTED
      );
      doc.y += 20;

      /** `keep` is the room needed after the heading, so it is never left alone at a page end. */
      function heading(title: string, keep = 26) {
        if (doc.y + 30 + keep > bottom) newPage();
        doc.y += 6;
        doc.rect(L, doc.y, W, 24).fill(IVORY);
        doc.rect(R - 4, doc.y, 4, 24).fill(GOLD);
        put(title, L, doc.y + 5, W - 14, 12, GREEN);
        doc.y += 30;
      }
      function paragraph(value: string) {
        for (const line of lines(value, W - 10, 11)) {
          if (doc.y + 20 > bottom) newPage();
          put(line, L, doc.y, W - 6, 11);
          doc.y += 18;
        }
      }
      if (input.report.summary?.trim()) {
        heading("ملاحظات عامة");
        paragraph(input.report.summary);
      }
      if (input.report.recommendations?.trim()) {
        heading("التوصيات");
        paragraph(input.report.recommendations);
      }

      function photoRows(list: ExportImage[], ph: number) {
        const pw = (W - 12) / 2;
        for (let i = 0; i < list.length; i += 2) {
          if (doc.y + ph + 12 > bottom) newPage();
          const y = doc.y;
          list.slice(i, i + 2).forEach((p, j) => {
            const x = R - pw - j * (pw + 12);
            try {
              doc.image(p.bytes, x, y, { fit: [pw, ph], align: "center", valign: "center" });
            } catch {
              put("تعذر عرض الصورة", x, y + ph / 2, pw, 10, MUTED, "center");
            }
          });
          doc.y = y + ph + 12;
        }
      }
      if (noted.length) {
        heading("صور ملاحظات البنود", 22 + 15 * 2 + 4 + 150 + 12);
        for (const entry of noted) {
          const noteLines = entry.note.trim() ? lines(entry.note, W - 16, 10) : [];
          // Keep the caption with at least the first row of its photos.
          if (doc.y + 22 + noteLines.length * 15 + 150 + 12 > bottom) newPage();
          put(`(${entry.ref}) ${entry.title} - ${entry.label}`, L, doc.y, W - 6, 11, GREEN);
          doc.y += 18;
          for (const line of noteLines) {
            put(line, L, doc.y, W - 16, 10, MUTED);
            doc.y += 15;
          }
          doc.y += 4;
          photoRows(entry.photos, 150);
        }
      }

      const photos = input.images.filter(isImage);
      if (photos.length) {
        heading("صور الزيارة", 170 + 12);
        photoRows(photos, 170);
      }

      // Approval block
      if (doc.y + 84 > bottom) newPage();
      doc.y += 10;
      doc.roundedRect(L, doc.y, W, 64, 6).lineWidth(1).strokeColor(GOLD).stroke();
      put(`اعتمد المحضر: ${input.approvedBy}`, L, doc.y + 12, W - 16, 12);
      put(`وقت الاعتماد: ${riyadh(input.approvedAt)} (بتوقيت الرياض)`, L, doc.y + 34, W - 16, 10, MUTED);
      put("التوقيع: ..............................", L + 14, doc.y + 34, 220, 10, MUTED, "left");

      // Footer on every page: association, reference, page x of n
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        const fy = doc.page.height - 44;
        const keepMargin = doc.page.margins.bottom;
        doc.page.margins.bottom = 0; // writing inside the margin must not add pages
        doc.moveTo(L, fy).lineTo(R, fy).lineWidth(0.6).strokeColor(GOLD).stroke();
        put(
          `جمعية يعمر للعناية بالمساجد - قسم التشغيل${input.reference ? ` - مرجع ${input.reference}` : ""}`,
          L,
          fy + 8,
          W - 4,
          8.5,
          MUTED
        );
        put(`صفحة ${i - range.start + 1} من ${range.count}`, L, fy + 8, 160, 8.5, MUTED, "left");
        doc.page.margins.bottom = keepMargin;
      }
      doc.end();
    } catch (error) {
      reject(error);
      doc.end();
    }
  });
}
