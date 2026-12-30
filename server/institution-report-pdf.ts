import type { ExportImage } from "./ops-export";
import { MONTHS_AR, type InstitutionReport, type ReportRequest } from "../shared/institution-report";
import { maintenanceStatusLabel } from "../shared/ops";
import { C, TRACK_COLOR, amountText, asset, createReport, type Report } from "./report-canvas";

export interface InstitutionReportInput {
  report: InstitutionReport;
  logo: ExportImage | null;
  /** Half-year cover picture of the institution (its mosque), full page. */
  cover: ExportImage | null;
  photos: Map<string, ExportImage>;
  /** The day the figures were read, YYYY-MM-DD. */
  issuedAt: string;
}
const L = 65;
const R = 1061;
const CARDS_PER_PAGE = 6;
const pct = (v: number) => (v >= 99.95 ? "100%" : `${v.toFixed(1)}%`);
export const monthName = (date: string) => MONTHS_AR[Number(date.slice(5, 7)) - 1];
const longDate = (date: string) =>
  `${Number(date.slice(8))} ${monthName(date)} ${date.slice(0, 4)}م`;
/** Arabic counted noun: 1 «عملية مالية واحدة», 2 «عمليتان ماليتان», 3–10 plural, 11+ singular. */
export function counted(n: number, one: string, two: string, few: string, many: string) {
  return n === 1 ? one : n === 2 ? two : n >= 3 && n <= 10 ? `${n} ${few}` : `${n} ${many}`;
}
const operations = (n: number) =>
  counted(n, "عملية مالية واحدة", "عمليتان ماليتان", "عمليات مالية", "عملية مالية");
const requestsCount = (n: number) =>
  counted(n, "طلب صيانة واحد", "طلبا صيانة", "طلبات صيانة", "طلب صيانة");

/** The approved landscape monthly report («التقرير الفني والمالي الشهري», November 2026). */
export function renderMonthlyReport(input: InstitutionReportInput): Promise<Buffer> {
  const { report } = input;
  const { finance: f, technical: t, institution: inst } = report;
  const month = `${monthName(report.from)} ${report.from.slice(0, 4)}م`;
  const kind = f && t ? "التقرير الفني والمالي" : f ? "التقرير المالي" : "التقرير الفني";
  const mosque = inst.one === "جامع" ? "الجامع" : "المسجد";
  const mosques = inst.many === "جوامع" ? "الجوامع" : "المساجد";
  const r = createReport({ landscape: true, title: `${kind} الشهري - ${inst.title} - ${month}` });
  const { doc, text, money, box, rect, rule, bar, image, paragraph } = r;

  /** Logo of the institution, or its name when none is saved. */
  function logo(x: number, y: number, w: number, h: number) {
    if (input.logo && image(input.logo.bytes, x, y, w, h, "left")) return;
    const size = Math.min(17, (17 * w) / r.widthOf(inst.party, 17));
    text(inst.party, x, y + h / 2, size, { color: C.green, align: "left" });
  }

  // ── Cover ──
  r.page();
  rect(0, 0, r.width, r.height, C.cream);
  r.pattern(94, 135);
  rect(0, 0, 35, r.height, C.green);
  rect(35, 0, 6, r.height, C.gold);
  image(asset("yaamur.png"), 905, 45, 146, 62, "right");
  logo(90, 47, 200, 68);
  doc.save();
  doc.opacity(0.55);
  image(asset("mark.png"), 134, 214, 226, 498);
  doc.restore();
  text("جمعية يعمر للعناية بالمساجد", 1049, 199, 15, { color: C.muted });
  if (f && t) {
    text("التقرير الفني", 1049, 247, 43, { color: C.green });
    text("والمالي الشهري", 1049, 303, 43, { color: C.green });
  } else {
    text(kind, 1049, 247, 43, { color: C.green });
    text("الشهري", 1049, 303, 43, { color: C.green });
  }
  text(`${inst.title} - ${month}`, 1049, 358, 19.5, { color: C.muted });
  rule(765, 1049, 397);
  text(f ? "إجمالي مصروفات الشهر" : "إجمالي طلبات الصيانة", 1049, 426, 14.5);
  const under: string[] = [];
  if (f) {
    money(f.total, 1049, 470, 45, { color: C.green, bold: true });
    under.push(
      f.operations
        ? `${operations(f.operations)} موزعة على ${counted(f.served, `${inst.one} واحد`, inst.one === "جامع" ? "جامعين" : "مسجدين", inst.many, inst.one)}`
        : "لا مصروفات مسجلة خلال الشهر"
    );
    if (t) under.push(`و${requestsCount(t.total)} ${t.total === 1 ? "سُجّل" : "سُجّلت"} خلال الفترة`);
  } else {
    text(String(t!.total), 1049, 470, 45, { color: C.green, bold: true });
    under.push(`اكتمل منها ${t!.done}، و${t!.open} غير مكتملة`);
  }
  under.forEach((line, i) => text(line, 1049, 528 + i * 29, 16, { color: C.muted }));
  rule(341, 1049, 681, "#A9B0A7");
  for (const x of [813, 577]) doc.moveTo(x, 698).lineTo(x, 750).lineWidth(1).strokeColor(C.line).stroke();
  (
    [
      [931, "نوع التقرير", f && t ? "تقرير فني ومالي" : f ? "تقرير مالي" : "تقرير فني"],
      [695, "مصادر البيانات", "منصة يعمر للتشغيل"],
      [459, "فترة التقرير", `01 - ${report.to.slice(8)} ${month}`],
    ] as const
  ).forEach(([x, label, value]) => {
    text(label, x, 711, 14, { color: C.muted, align: "center" });
    text(value, x, 736, 17.5, { color: C.deep, align: "center" });
  });

  // ── Inner pages ──
  const footers: number[] = [];
  let pages = 1;
  function page() {
    r.page();
    footers.push(pages++);
    r.pattern(55, 72);
    image(asset("yaamur.png"), 184, 36, 96, 44);
    logo(L + 3, 36, 108, 46);
    text("جمعية يعمر للعناية بالمساجد", R - 1, 46, 16);
    text(`${kind} - ${month}`, R - 1, 70, 12.2, { color: C.muted });
    rule(0, r.width, 112);
  }
  function title(value: string, x: number, cy: number, size = 24) {
    rect(x - 4, cy - 13, 4, 26, C.gold);
    text(value, x - 18, cy, size, { color: C.green });
  }
  function cards(items: { label: string; value: number | null; money?: boolean }[], first: "gold" | "plain") {
    const gap = 16;
    const lead = first === "gold" ? 292 : 0;
    const w = lead ? (R - L - lead - gap * 3) / 3 : (R - L - gap * 3) / 4;
    let x = R;
    items.forEach((item, i) => {
      const cw = lead && i === 0 ? lead : w;
      x -= cw;
      const gold = lead && i === 0;
      box(x, 215, cw, 99, { fill: gold ? C.soft : "#FFFFFF", radius: 11 });
      if (gold) {
        doc.save();
        doc.roundedRect(x, 215, cw, 99, 11).clip();
        rect(x, 215, cw, 5, C.gold);
        doc.restore();
      }
      const cx = x + cw / 2;
      text(item.label, cx, 244, 16, { color: C.muted, align: "center" });
      if (item.value === null) text("غير مسجل", cx, 278, 22, { color: C.muted, align: "center" });
      else if (item.money) money(item.value, cx, 278, 30, { color: C.green, align: "center", bold: true });
      else text(String(item.value), cx, 278, 30, { color: C.green, align: "center", bold: true });
      x -= gap;
    });
  }
  interface Col {
    label: string;
    /** Centre of the column, or its right edge when align is right. */
    x: number;
    align?: "right" | "center";
    /** Header size when it differs from the table's. */
    size?: number;
  }
  type Cell = string | { money: number };
  /** Green header, striped rows, green rule above the shaded total row. */
  function table(x: number, y: number, w: number, cols: Col[], rows: Cell[][], total: Cell[] | null, size = 14, head = 41, row = 41.5) {
    rect(x, y, w, head, C.green);
    cols.forEach(c => {
      const lines = c.label.split("\n");
      lines.forEach((line, i) =>
        text(line, c.x, y + head / 2 + (i - (lines.length - 1) / 2) * 15, c.size ?? size, {
          color: "#FFFFFF",
          align: c.align ?? "center",
        })
      );
    });
    y += head;
    const cells = (values: Cell[], cy: number) =>
      values.forEach((v, i) => {
        const o = { align: cols[i].align ?? "center" } as const;
        if (typeof v === "string") text(v, cols[i].x, cy, size, o);
        else money(v.money, cols[i].x, cy, size, o);
      });
    rows.forEach((values, i) => {
      if (i % 2) rect(x, y, w, row, C.soft);
      cells(values, y + row / 2);
      y += row;
      if (i < rows.length - 1 || !total) rule(x, x + w, y);
    });
    if (total) {
      rect(x, y, w, row + 3, C.total);
      rect(x, y - 1, w, 4, C.green);
      cells(total, y + row / 2 + 3);
      y += row + 3;
    }
    return y;
  }

  if (f) {
    // ── Executive summary ──
    page();
    title("الملخص التنفيذي", R, 153);
    text(
      t
        ? `يوحّد التقرير البيانات المالية المسجلة في المنصة مع المؤشرات الفنية لطلبات الصيانة في ${inst.title} خلال ${month}.`
        : `يعرض التقرير المصروفات المالية المسجلة في المنصة لـ${inst.title} خلال ${month}.`,
      R,
      190,
      16,
      { color: C.muted }
    );
    cards(
      [
        { label: "إجمالي المصروفات", value: f.total, money: true },
        { label: "عملية مالية", value: f.operations },
        { label: `${mosques} المستفيدة`, value: f.served },
        { label: "الرصيد المتبقي", value: f.remaining, money: true },
      ],
      "gold"
    );
    title(`ملخص ${mosques}`, R, 345);
    table(
      576,
      370,
      485,
      [
        { label: mosque, x: 1034, align: "right" },
        { label: "العمليات", x: 857 },
        { label: "الإجمالي", x: 735 },
        { label: "النسبة", x: 619 },
      ],
      f.mosques.map(m => [m.mosque, String(m.operations), { money: m.total }, pct(m.percent)]),
      ["الإجمالي", String(f.operations), { money: f.total }, f.total ? "100%" : "0.0%"],
      14,
      41,
      Math.min(41.5, 300 / (f.mosques.length + 1))
    );
    title("التوزيع حسب المسار", 550, 345);
    const tracks = [
      ...f.tracks.map(x => ({ ...x, percent: f.total ? (x.amount / f.total) * 100 : 0 })),
      ...(f.operating
        ? [{ track: "مصروفات تشغيلية", amount: f.operating, percent: (f.operating / f.total) * 100 }]
        : []),
    ];
    const step = tracks.length > 4 ? 33 : 40;
    box(L, 370, 485, 174, { radius: 11 });
    tracks.forEach((x, i) => {
      const cy = 390 + i * step;
      text(x.track, 529, cy, 14);
      money(x.amount, 84, cy, 14.5, { align: "left", suffix: `${pct(x.percent)} -` });
      bar(85, cy + 13, 444, x.percent, TRACK_COLOR[x.track] ?? C.muted);
    });
    box(L, 556, 485, 180, { fill: C.soft, radius: 11 });
    text("أبرز النتائج", 529, 580, 18, { color: C.green });
    let cy = 606;
    for (const line of financeHighlights(report)) {
      doc.circle(525, cy + 1, 2.6).fill(C.ink);
      cy = paragraph(line, 512, cy, 15.5, 425, 24, { limit: 2 }) + 3;
    }
  }

  if (t) {
    // ── Requests of the month ──
    page();
    title(`طلبات الصيانة خلال ${monthName(report.from)}`, R, 153);
    text(
      `تحليل الطلبات المسجلة خلال الفترة من 01 إلى ${report.to.slice(8)} ${month}، والحالات وفق المنصة بتاريخ ${longDate(input.issuedAt)}`,
      R,
      190,
      16,
      { color: C.muted }
    );
    cards(
      [
        { label: "إجمالي الطلبات", value: t.total },
        { label: "طلبات مكتملة", value: t.done },
        { label: "غير مكتملة", value: t.open },
        { label: "طلبات لها صور في المنصة", value: t.documented },
      ],
      "plain"
    );
    // Many stages in one month: their headers take two lines to stay inside narrow columns.
    const crowded = t.stages.length > 4;
    const stageLabel = (s: string) => {
      const label = maintenanceStatusLabel(s);
      return crowded || label.length > 12 ? label.replace(/ (\S+)$/, "\n$1") : label;
    };
    const columns = ["الطلبات", ...t.stages.map(stageLabel), "موثق"];
    const span = (930 - 576) / columns.length;
    const end = table(
      576,
      332,
      485,
      [
        { label: mosque, x: 1042, align: "right" },
        ...columns.map((label, i) => ({
          label,
          x: 930 - span * (i + 0.5),
          size: t.stages.length > 5 ? 9.5 : crowded || label.includes("\n") ? 11 : undefined,
        })),
      ],
      t.mosques.map(m => [m.mosque, String(m.total), ...m.stages.map(String), String(m.documented)]),
      [
        "الإجمالي",
        String(t.total),
        ...t.stages.map((_, i) => String(t.mosques.reduce((s, m) => s + m.stages[i], 0))),
        String(t.documented),
      ],
      13.2,
      41,
      Math.min(40.5, 280 / (t.mosques.length + 1))
    );
    const note =
      "احتُسب الالتزام من تاريخ إنشاء الطلب حتى أول انتقال له إلى حالة «مكتمل»؛ الجمعة والسبت غير محسوبين ضمن أيام العمل للأولوية المتوسطة." +
      (t.untimed ? ` لا يشمل الجدول ${requestsCount(t.untimed)} بلا وقت إكمال مسجل.` : "");
    const noteLines = r.wrap(note, 14, 440).length;
    rect(576, end + 16, 485, noteLines * 23 + 24, C.note);
    rect(1057, end + 16, 4, noteLines * 23 + 24, C.gold);
    paragraph(note, 1040, end + 16 + 24, 14, 440, 23, { color: "#6B5320" });

    box(L, 332, 485, 170, { radius: 11 });
    text("الالتزام بالزمن المستهدف للطلبات المغلقة", 529, 355, 18, { color: C.green });
    const slaX = [269, 195, 120];
    text("الأولوية / المعيار", 529, 389, 14.5, { color: C.muted });
    ["مغلق", "ملتزم", "متأخر"].forEach((h, i) => text(h, slaX[i], 389, 14.5, { color: C.muted, align: "center" }));
    t.sla.forEach((s, i) => {
      const y = 417 + i * 29;
      text(s.label, 529, y, 14.5);
      [s.closed, s.within, s.after].forEach((v, j) => text(String(v), slaX[j], y, 14.5, { align: "center" }));
      rule(85, 530, y + 14.5);
    });
    const accounts = t.entries.length > 3
      ? [...t.entries.slice(0, 2), { account: "حسابات أخرى", count: t.entries.slice(2).reduce((s, e) => s + e.count, 0) }]
      : t.entries;
    const entryH = Math.max(96, 70 + accounts.length * 40);
    box(L, 514, 485, entryH, { radius: 11 });
    text("فرز الطلبات حسب حساب الإدخال", 529, 537, 18, { color: C.green });
    accounts.forEach((e, i) => {
      const y = 566 + i * 40;
      text(e.account, 529, y, 15);
      text(String(e.count), 85, y, 15, { align: "left" });
      bar(85, y + 13, 444, (e.count / t.total) * 100, C.green);
    });
    if (!accounts.length) text("لا توجد طلبات في هذا الشهر.", 529, 572, 15, { color: C.muted });
  }

  if (f) {
    // ── Statement of operations ──
    const per = 4;
    for (let start = 0; start === 0 || start < f.mosques.length; start += per) {
      page();
      title("بيان العمليات المالية", R, 153);
      f.mosques.slice(start, start + per).forEach((m, i) => {
        const y = 185 + i * 136;
        box(487, y, 574, 122, { radius: 11 });
        text(m.mosque, 1043, y + 27, 17, { color: C.green });
        money(m.total, 505, y + 27, 21, { color: C.green, align: "left", bold: true });
        const cells: [string, Cell, number][] = [
          ["العمليات", String(m.operations), 70],
          ...m.tracks.map(x => [x.track, { money: x.amount }, 107.5] as [string, Cell, number]),
        ];
        let x = 1043;
        for (const [label, value, w] of cells) {
          x -= w;
          doc.roundedRect(x, y + 51, w, 55, 6).fill(C.soft);
          text(label, x + w / 2, y + 66, 13, { color: C.muted, align: "center" });
          if (typeof value === "string") text(value, x + w / 2, y + 87, 14.5, { align: "center" });
          else money(value.money, x + w / 2, y + 87, 14.5, { align: "center" });
          x -= 9.7;
        }
      });
      if (start) continue;
      title("الإجمالي حسب المسار", 461, 153);
      const rows: Cell[][] = [
        ...f.tracks.map(x => [x.track, { money: x.amount }, pct(f.total ? (x.amount / f.total) * 100 : 0)] as Cell[]),
        ...(f.operating ? [["مصروفات تشغيلية", { money: f.operating }, pct((f.operating / f.total) * 100)] as Cell[]] : []),
      ];
      table(
        L,
        185,
        396,
        [
          { label: "المسار", x: 434, align: "right" },
          { label: "المبلغ", x: 236 },
          { label: "النسبة", x: 111 },
        ],
        rows,
        ["الإجمالي", { money: f.total }, f.total ? "100%" : "0.0%"],
        14,
        41,
        36
      );
    }
    entriesPages();
  }

  /** «قيود الشهر»: beside the statement when every entry fits there, else on pages of its own. */
  function entriesPages() {
    if (!f!.entries.length) return;
    const side = { x: L, w: 396, y: 185 + 41 + 36 * (f!.tracks.length + (f!.operating ? 1 : 0)) + 39 + 34 };
    const statement = (w: number) => w - 74 - 142;
    const heightOf = (value: string, w: number) => r.wrap(value, 12, statement(w), 3).length * 15 + 12;
    const needed = f!.entries.reduce((s, e) => s + heightOf(e.statement, side.w), 0);
    let { x, w, y } = side;
    if (f!.mosques.length > 4 || y + 56 + needed > 738) {
      page();
      [x, w, y] = [L, R - L, 153];
    }
    const head = () => {
      title("قيود الشهر", x + w, y, y === 153 ? 24 : 21);
      y += 24;
      rect(x, y, w, 32, C.green);
      const cy = y + 16;
      const o = { color: "#FFFFFF", align: "center" } as const;
      text("التاريخ", x + w - 34, cy, 12.5, o);
      text("البيان", x + 142 + statement(w) / 2, cy, 12.5, o);
      text("المسار", x + 112, cy, 12.5, o);
      text("المبلغ", x + 45, cy, 12.5, o);
      y += 32;
    };
    head();
    f!.entries.forEach((e, i) => {
      const h = heightOf(e.statement, w);
      if (y + h > 738) {
        page();
        y = 153;
        head();
      }
      const lines = r.wrap(e.statement, 12, statement(w), 3);
      if (i % 2) rect(x, y, w, h, C.soft);
      const cy = y + h / 2;
      text(e.date, x + w - 34, cy, 11.5, { align: "center", ltr: true });
      lines.forEach((line, j) => text(line, x + w - 74, cy + (j - (lines.length - 1) / 2) * 15, 12));
      text(e.track, x + 112, cy, 12, { align: "center" });
      money(e.amount, x + 45, cy, 12, { align: "center" });
      y += h;
      rule(x, x + w, y);
    });
  }

  if (t) {
    // ── Requests with photos ──
    const shown = t.requests.filter(q => q.photo && input.photos.has(q.photo));
    for (let start = 0; start < shown.length; start += CARDS_PER_PAGE) {
      const part = shown.slice(start, start + CARDS_PER_PAGE);
      page();
      title("طلبات الصيانة المصورة", R, 153);
      text(
        `${part.length === 1 ? `الطلب ${start + 1}` : `الطلبات ${start + 1} - ${start + part.length}`} من أصل ${shown.length} طلبًا مصورًا`,
        R,
        190,
        16,
        { color: C.muted }
      );
      part.forEach((q, i) => card(q, 739 - (i % 3) * 337, 215 + Math.floor(i / 3) * 246.5));
    }
  }
  function card(q: ReportRequest, x: number, y: number) {
    const w = 321.5;
    const h = 230;
    const pw = 126;
    doc.save();
    doc.roundedRect(x, y, w, h, 11).clip();
    doc.rect(x + w - pw, y, pw, h).clip();
    rect(x + w - pw, y, pw, h, C.soft);
    try {
      doc.image(input.photos.get(q.photo!)!.bytes, x + w - pw, y, {
        cover: [pw, h],
        align: "center",
        valign: "center",
      } as any);
    } catch {
      text("تعذر عرض الصورة", x + w - pw / 2, y + h / 2, 12, { color: C.muted, align: "center" });
    }
    doc.restore();
    box(x, y, w, h, { radius: 11 });
    const right = x + w - pw - 13;
    const done = q.stage === "مكتمل";
    text(q.code, right, y + 22, 12.5, { color: C.green, ltr: true });
    const label = maintenanceStatusLabel(q.stage);
    const bw = r.widthOf(label, 12) + 20;
    doc.roundedRect(x + 14, y + 12, bw, 20, 10).fill(done ? "#DFEEE2" : q.stage === "متأخر" ? "#F9DFD6" : "#FBECCB");
    text(label, x + 14 + bw / 2, y + 22, 12, {
      color: done ? C.green : q.stage === "متأخر" ? C.red : C.amber,
      align: "center",
    });
    paragraph(q.title, right, y + 52, 15, w - pw - 26, 21.5, { limit: 3 });
    const closure = {
      within: ["أُغلق ضمن المدة", C.green],
      after: ["أُغلق بعد المدة", C.red],
      unknown: ["مكتمل", C.green],
      open: ["غير مغلق", C.amber],
      cancelled: ["ملغي", C.muted],
    }[q.closure];
    const meta = [q.mosque, ...r.wrap(`الأولوية: ${q.priority} | المُدخل: ${q.entry}`, 13, w - pw - 26, 2)];
    let cy = y + h - 20 - meta.length * 20.5;
    for (const line of meta) {
      text(line, right, cy, 13, { color: C.muted });
      cy += 20.5;
    }
    text(closure[0], right, y + h - 20, 13, { color: closure[1] });
  }

  numberPages(r, 1, (n, total) => {
    if (n === 1) return text(`1 / ${total}`, 46, 768, 9, { color: C.green, align: "left", ltr: true });
    rule(L, R, 747);
    text(`${kind} - ${month}`, R - 1, 765, 13, { color: C.green });
    text(`${n} / ${total}`, L, 765, 14, { color: C.green, align: "left", ltr: true });
  });
  doc.end();
  return r.finished;
}

/** Runs once per finished page, so the page count is known. */
export function numberPages(r: Report, _first: number, draw: (n: number, total: number) => void) {
  const range = r.doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    r.doc.switchToPage(range.start + i);
    draw(i + 1, range.count);
  }
}

/** The bullets of «أبرز النتائج», worded as in the approved reports and derived from the figures. */
export function financeHighlights(report: InstitutionReport): string[] {
  const f = report.finance!;
  if (!f.operations) return ["لا توجد مصروفات مسجلة في المنصة لهذه الفترة."];
  const out: string[] = [];
  const track = [...f.tracks].sort((a, b) => b.amount - a.amount)[0];
  if (track.amount)
    out.push(
      `${track.track} أعلى المسارات بقيمة ${amountText(track.amount)}، وبنسبة ${pct((track.amount / f.total) * 100)}.`
    );
  const top = f.mosques[0];
  const largest = [...f.entries].sort((a, b) => b.amount - a.amount)[0];
  if (top?.total && f.mosques.filter(m => m.total).length > 1)
    out.push(
      `استحوذ ${top.mosque.startsWith("جامع") || top.mosque.startsWith("مسجد") ? "" : `${report.institution.one} `}${top.mosque} على ${pct(top.percent)} من مصروفات ${report.institution.many === "جوامع" ? "الجوامع" : "المساجد"}.`
    );
  if (largest) out.push(`أكبر عملية: ${largest.statement} بقيمة ${amountText(largest.amount)}.`);
  if (f.remaining !== null) out.push(`الرصيد المتبقي في المحفظة ${amountText(f.remaining)}.`);
  return out;
}
