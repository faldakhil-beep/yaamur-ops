import path from "node:path";
import PDFDocument from "pdfkit";
import { fontPath, visual } from "./ops-export";

/**
 * Drawing surface for the approved report templates. Coordinates are the pixels of the owner's
 * own reports rendered 1125 px wide, so positions can be read straight off the originals; the
 * page is scaled to A4 underneath.
 */
export const C = {
  green: "#0A613D",
  deep: "#0B5033",
  ink: "#1E3A2F",
  muted: "#7B827C",
  gold: "#C99A32",
  teal: "#368693",
  soft: "#F1F5EE",
  total: "#E6EFE4",
  line: "#D9E0D6",
  track: "#E8ECE5",
  cream: "#FBF8F1",
  note: "#FDF4E0",
  red: "#A8472B",
  amber: "#A87B1C",
};
export const TRACK_COLOR: Record<string, string> = {
  الصيانة: C.gold,
  السقيا: C.teal,
  العناية: "#126A43",
  الهوية: "#7A6B8F",
};
export const asset = (name: string) => path.resolve("server/assets/report", name);
/** The official riyal symbol (its own coordinate box is 1124 × 1256). */
const RIYAL = [
  "M699.62,1113.02h0c-20.06,44.48-33.32,92.75-38.4,143.37l424.51-90.24c20.06-44.47,33.31-92.75,38.4-143.37l-424.51,90.24Z",
  "M1085.73,895.8c20.06-44.47,33.32-92.75,38.4-143.37l-330.68,70.33v-135.2l292.27-62.11c20.06-44.47,33.32-92.75,38.4-143.37l-330.68,70.27V66.13c-50.67,28.45-95.67,66.32-132.25,110.99v403.35l-132.25,28.11V0c-50.67,28.44-95.67,66.32-132.25,110.99v525.69l-295.91,62.88c-20.06,44.47-33.33,92.75-38.42,143.37l334.33-71.05v170.26l-358.3,76.14c-20.06,44.47-33.32,92.75-38.4,143.37l375.04-79.7c30.53-6.35,56.77-24.4,73.83-49.24l68.78-101.97v-.02c7.14-10.55,11.3-23.27,11.3-36.97v-149.98l132.25-28.11v270.4l424.53-90.28Z",
];
export const amountText = (v: number) =>
  new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);

export type Align = "right" | "center" | "left";
export interface TextOptions {
  color?: string;
  align?: Align;
  bold?: boolean;
  /** Figures read left to right («2 / 8», a date range): kept in the order given. */
  ltr?: boolean;
}

export function createReport(options: { landscape: boolean; title: string }) {
  const doc = new PDFDocument({
    size: "A4",
    layout: options.landscape ? "landscape" : "portrait",
    margin: 0,
    autoFirstPage: false,
    bufferPages: true,
    info: { Title: options.title, Author: "جمعية يعمر للعناية بالمساجد" },
  });
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", c => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  doc.registerFont("brand", fontPath());
  doc.font("brand");
  // Text is shaped and reordered before fontkit sees it (same treatment as ops-export).
  const embedded = (doc as any)._font.font;
  const layout = embedded.layout.bind(embedded);
  const off = { liga: false, rlig: false, calt: false, init: false, medi: false, fina: false, isol: false };
  embedded.layout = (value: string) => layout(value, off, undefined, undefined, "ltr");
  // The brand font has no long dashes, guillemets or bullets, and stacks vowel marks badly.
  const clean = (value: string) =>
    value
      .replace(/[\u064B-\u0652\u0670]/g, "")
      .replace(/[–—]/g, "-")
      .replace(/[«»]/g, '"');
  const rtl = (value: string, ltr = false) =>
    ltr
      ? clean(value)
      : visual(clean(value), (point: number) => embedded.hasGlyphForCodePoint(point));

  const width = 1125;
  const height = options.landscape ? 795.5 : 1591;
  function page() {
    doc.addPage();
    doc.font("brand");
    doc.scale(doc.page.width / width);
  }
  const widthOf = (value: string, size: number, ltr = false) =>
    doc.fontSize(size).widthOfString(rtl(value, ltr));
  /** One line, vertically centred on `cy`; `x` is the right edge, centre or left edge per align. */
  function text(value: string, x: number, cy: number, size: number, o: TextOptions = {}) {
    const color = o.color ?? C.ink;
    const w = widthOf(value, size, o.ltr);
    const left = o.align === "center" ? x - w / 2 : o.align === "left" ? x : x - w;
    const top = cy - doc.currentLineHeight() / 2;
    doc.fillColor(color);
    // The brand font has one weight; a hairline stroke gives the figures their heavier look.
    if (o.bold) doc.lineWidth(size * 0.022).strokeColor(color);
    doc.text(rtl(value, o.ltr), left, top, { lineBreak: false, fill: true, stroke: !!o.bold });
    return w;
  }
  function wrap(value: string, size: number, max: number, limit = 99): string[] {
    const out: string[] = [];
    let line = "";
    for (const word of value.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && widthOf(next, size) > max) {
        out.push(line);
        line = word;
      } else line = next;
    }
    if (line) out.push(line);
    return out.length > limit ? [...out.slice(0, limit - 1), `${out[limit - 1]}…`] : out;
  }
  /** Wrapped text from the line centred on `cy`; returns the centre of the line after it. */
  function paragraph(value: string, x: number, cy: number, size: number, max: number, step: number, o: TextOptions & { limit?: number } = {}) {
    for (const line of wrap(value, size, max, o.limit)) {
      text(line, x, cy, size, o);
      cy += step;
    }
    return cy;
  }
  /** Amount with the riyal symbol on its left, as in the approved reports. */
  function money(value: number, x: number, cy: number, size: number, o: TextOptions & { symbol?: string; suffix?: string } = {}) {
    const figure = (value < 0 ? "-" : "") + amountText(Math.abs(value));
    const sw = size * 0.72;
    const gap = size * 0.2;
    const w = widthOf(figure, size, true);
    const extra = o.suffix ? widthOf(o.suffix, size, true) + size * 0.3 : 0;
    const total = w + gap + sw + extra;
    const left = o.align === "center" ? x - total / 2 : o.align === "left" ? x : x - total;
    if (o.suffix) text(o.suffix, left, cy, size, { ...o, align: "left", ltr: true });
    doc.save();
    doc.translate(left + extra, cy - size * 0.4).scale(sw / 1124.14);
    for (const d of RIYAL) doc.path(d).fill(o.symbol ?? "#3D5F54");
    doc.restore();
    text(figure, left + extra + sw + gap, cy, size, { ...o, align: "left", ltr: true });
    return total;
  }
  function box(x: number, y: number, w: number, h: number, o: { fill?: string; stroke?: string; radius?: number } = {}) {
    doc.roundedRect(x, y, w, h, o.radius ?? 9).lineWidth(1);
    if (o.fill) doc.fillAndStroke(o.fill, o.stroke ?? C.line);
    else doc.strokeColor(o.stroke ?? C.line).stroke();
  }
  const rect = (x: number, y: number, w: number, h: number, fill: string) =>
    doc.rect(x, y, w, h).fill(fill);
  const rule = (x1: number, x2: number, y: number, color = C.line, w = 1) =>
    doc.moveTo(x1, y).lineTo(x2, y).lineWidth(w).strokeColor(color).stroke();
  /** Progress bar growing from the right. */
  function bar(x: number, y: number, w: number, percent: number, color: string, h = 9) {
    doc.roundedRect(x, y, w, h, h / 2).fill(C.track);
    const filled = Math.min(w, (w * Math.max(0, percent)) / 100);
    if (filled > 0.5) {
      const part = Math.max(h, filled);
      doc.roundedRect(x + w - part, y, part, h, h / 2).fill(color);
    }
  }
  function image(src: string | Buffer, x: number, y: number, w: number, h: number, align: "left" | "right" | "center" = "center") {
    try {
      doc.image(src as any, x, y, { fit: [w, h], align: align as any, valign: "center" });
      return true;
    } catch {
      return false;
    }
  }
  /** The header ornament; `unit` is the width of one crescent and arch. */
  function pattern(clip: number, unit: number) {
    const scale = unit / 181.3; // of pattern.png, 8 units per 1450 px, first row starting at 80
    doc.save();
    doc.rect(0, 0, width, clip).clip();
    for (let x = -18 * scale; x < width; x += 1450 * scale) {
      doc.save();
      doc.rect(x, 0, 1450 * scale, clip).clip();
      doc.image(asset("pattern.png"), x, -80 * scale, { width: 1500 * scale });
      doc.restore();
    }
    doc.restore();
  }
  return { pattern, doc, finished, page, width, height, text, widthOf, wrap, paragraph, money, box, rect, rule, bar, image };
}
export type Report = ReturnType<typeof createReport>;
