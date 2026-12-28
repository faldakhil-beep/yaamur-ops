import { MONTHS_AR } from "../shared/institution-report";
import { counted, monthName, numberPages, type InstitutionReportInput } from "./institution-report-pdf";
import { C, TRACK_COLOR, amountText, asset, createReport } from "./report-canvas";

const L = 102;
const R = 1023;
const GREEN = "#126A43";
const DEEP = "#0C5034";
const MUTED = "#767676";
const GOLD = "#D6A648";
const LINE = "#D9DED5";
const pct = (v: number) => `${v.toFixed(2)}%`;
const slash = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** The approved portrait half-year report («التقرير المالي والتشغيلي», first half of 2026). */
export function renderHalfYearReport(input: InstitutionReportInput): Promise<Buffer> {
  const { report } = input;
  const { institution: inst } = report;
  const f = report.finance!;
  const year = report.from.slice(0, 4);
  const first = report.from.slice(5, 7) === "01";
  const half = first ? "النصف الأول" : "النصف الثاني";
  const quarterNames = first ? ["الربع الأول", "الربع الثاني"] : ["الربع الثالث", "الربع الرابع"];
  const isJami = inst.many === "جوامع";
  const theMosque = isJami ? "الجامع" : "المسجد";
  const theMosques = isJami ? "الجوامع" : "المساجد";
  const scope = counted(report.mosqueCount, `${inst.one} واحد`, isJami ? "جامعان" : "مسجدان", inst.many, inst.one);
  const works = f.total - f.operating;
  const dates = `${slash(report.from)} - ${slash(report.to)}`;
  const r = createReport({ landscape: false, title: `التقرير المالي والتشغيلي ل${half} ${year} - ${inst.title}` });
  const { doc, text, money, box, rect, rule, bar, image, paragraph } = r;
  /** The three tracks of the template; «الهوية» joins them only when it has spending. */
  const shownTracks = f.tracks
    .map((t, i) => ({ ...t, i }))
    .filter(t => t.track !== "الهوية" || t.amount)
    .sort((a, b) => ["الصيانة", "العناية", "السقيا", "الهوية"].indexOf(a.track) - ["الصيانة", "العناية", "السقيا", "الهوية"].indexOf(b.track));
  /** «ارتفاع 13.76%» of the second quarter over the first. */
  const change = (a: number, b: number) =>
    !a ? (b ? "إنفاق جديد" : "دون تغيير") : b === a ? "دون تغيير" : `${b > a ? "ارتفاع" : "انخفاض"} ${pct((Math.abs(b - a) / a) * 100)}`;
  const versus = (a: number, b: number) =>
    !a || a === b ? "" : `${b > a ? "ارتفع" : "انخفض"} إنفاق ${quarterNames[1]} بنسبة ${pct((Math.abs(b - a) / a) * 100)} مقارنة ب${quarterNames[0]}`;

  const logo = (x: number, y: number, w: number, h: number) => {
    if (input.logo && image(input.logo.bytes, x, y, w, h, "left")) return;
    const size = Math.min(21, (21 * w) / r.widthOf(inst.party, 21));
    text(inst.party, x, y + h / 2, size, { color: DEEP, align: "left" });
  };

  // ── Cover: the institution's own picture carries the whole design ──
  r.page();
  const covered =
    !!input.cover &&
    (() => {
      try {
        doc.image(input.cover!.bytes, 0, 0, { width: r.width, height: r.height });
        return true;
      } catch {
        return false;
      }
    })();
  if (!covered) {
    rect(0, 0, r.width, r.height, "#FBF4E9");
    rect(0, 0, 70, r.height, DEEP);
    rect(70, 0, 8, r.height, GOLD);
    doc.save();
    doc.opacity(0.5);
    image(asset("mark.png"), 140, 420, 330, 760);
    doc.restore();
  }
  image(asset("yaamur.png"), 880, 28, 138, 60, "right");
  logo(376, 14, 262, 96);
  text("جمعية يعمُر للعناية بالمساجد", 832, 268, 22.6, { color: GREEN, align: "center" });
  text("التقرير المالي والتشغيلي", 801, 364, 45, { color: DEEP, align: "center" });
  text(`لل${half.slice(2)}`, 801, 425, 45, { color: DEEP, align: "center" });
  text(`${inst.title} | ${monthName(report.from)} – ${monthName(report.to)} ${year}م`, 811, 508, 21.5, { color: MUTED, align: "center" });
  rect(748, 617, 149, 3, GOLD);
  text(`إجمالي المصروفات والتشغيل ل${theMosques.slice(1)}`, 829, 709, 21, { color: MUTED, align: "center" });
  money(f.total, 813, 788, 52, { color: DEEP, align: "center", bold: true, symbol: DEEP });
  const kinds = [
    ...shownTracks.filter(t => t.amount).map(t => t.track),
    ...(f.operating ? ["المصروفات التشغيلية"] : []),
  ];
  paragraph(
    f.operations
      ? `${counted(f.operations, "عملية مالية واحدة", "عمليتان ماليتان", "عمليات مالية", "عملية مالية")} موزعة على ${scope}، تشمل ${kinds.join(" و")}`
      : "لا مصروفات مسجلة خلال الفترة",
    811,
    973,
    20,
    440,
    26,
    { color: MUTED, align: "center" }
  );
  const foot = covered ? "#FFFFFF" : MUTED;
  (
    [
      [907, "فترة التقرير", dates, C.ink],
      [545, "نطاق التقرير", scope, foot],
      [241, "الجهة المانحة", inst.party, foot],
    ] as const
  ).forEach(([x, label, value, color]) => {
    text(label, x, 1490, 14.5, { color, align: "center" });
    text(value, x, 1509, 14.5, { color, align: "center", ltr: value === dates });
  });

  // ── Inner pages ──
  function page(section: string) {
    r.page();
    image(asset("yaamur.png"), 880, 28, 138, 60, "right");
    logo(80, 10, 250, 78);
    text(section, 1020, 108, 12.6, { color: MUTED });
    rule(L, R, 126, "#D5DDD3", 1.5);
  }
  function title(value: string, cy: number) {
    doc.roundedRect(1014, cy - 25, 8.5, 41, 4).fill(GOLD);
    text(value, 1004, cy, 31, { color: DEEP });
  }
  function figure(x: number, y: number, w: number, h: number, value: number | string | null, label: string, o: { money?: boolean; gold?: boolean; size?: number; ltr?: boolean } = {}) {
    box(x, y, w, h, { fill: "#FFFFFF", stroke: LINE, radius: 20 });
    if (o.gold) rect(x + 11, y, w - 22, 4, GOLD);
    const cx = x + w / 2;
    const size = o.size ?? 27;
    const cy = y + h * 0.41;
    if (value === null) text("غير مسجل", cx, cy, size * 0.8, { color: MUTED, align: "center" });
    else if (o.money) money(value as number, cx, cy, size, { color: DEEP, align: "center", bold: true, symbol: DEEP });
    else text(String(value), cx, cy, size, { color: DEEP, align: "center", bold: true, ltr: o.ltr });
    const lines = r.wrap(label, 14.5, w - 30, 2);
    lines.forEach((line, i) =>
      text(line, cx, y + h * 0.73 + (i - (lines.length - 1) / 2) * 18, 14.5, { color: MUTED, align: "center" })
    );
  }
  type Cell = string | { money: number; sign?: boolean };
  /** Bordered table of the half-year template; column widths are listed right to left. */
  function table(y: number, heads: string[], widths: number[], rows: Cell[][], total: boolean, x = L, row = 48, size = 14.5) {
    const w = widths.reduce((a, b) => a + b, 0);
    rect(x - 1, y, w + 2, row, GREEN);
    let right = x + w;
    heads.forEach((h, i) => {
      text(h, right - widths[i] / 2, y + row / 2 + 4, size, { color: "#FFFFFF", align: "center" });
      right -= widths[i];
    });
    y += row;
    rows.forEach((cells, n) => {
      const last = total && n === rows.length - 1;
      rect(x, y, w, row, last ? "#EAF1E8" : n % 2 ? "#F4F7F1" : "#FFFFFF");
      right = x + w;
      cells.forEach((cell, i) => {
        doc.rect(right - widths[i], y, widths[i], row).lineWidth(1).strokeColor("#DBE4D4").stroke();
        const cx = right - widths[i] / 2;
        const o = { align: "center", color: last ? DEEP : C.ink, bold: last } as const;
        if (typeof cell === "string") text(cell, cx, y + row / 2 + 3, size, o);
        else
          money(cell.money, cx, y + row / 2 + 3, size, { ...o, symbol: DEEP });
        right -= widths[i];
      });
      y += row;
    });
    return y;
  }
  function noteBox(value: string, y: number, h = 76) {
    const lines = r.wrap(value, 18.5, R - L - 50, 3);
    const height = Math.max(h, lines.length * 28 + 34);
    doc.roundedRect(L, y, R - L, height, 11).fill("#FFF7E8");
    lines.forEach((line, i) =>
      text(line, 1000, y + height / 2 + (i - (lines.length - 1) / 2) * 28, 18.5, { color: C.ink })
    );
  }
  function bullets(items: string[], x: number, y: number, w: number) {
    for (const item of items) {
      doc.circle(x - 3, y + 1, 3).fill(MUTED);
      y = paragraph(item, x - 13, y, 19, w - 13, 25, { color: MUTED });
    }
  }

  // ── 2: executive summary ──
  const sorted = [...f.tracks].sort((a, b) => b.amount - a.amount);
  const month = [...f.months].sort((a, b) => b.total - a.total)[0];
  const [q1, q2] = f.quarters;
  page(`التقرير النصفي ${year}م`);
  title("الملخص التنفيذي", 188);
  paragraph(
    `يستعرض التقرير أوجه الصرف على ${inst.title} خلال ${half} من عام ${year}م، بتنفيذ جمعية يعمر ودعم ${inst.party}. بلغ إجمالي المصروفات ${amountText(f.total)} ريال${kinds.length ? `، موزعة على ${kinds.join(" و")}` : ""}.`,
    1022,
    228,
    21,
    920,
    27.5,
    { limit: 3 }
  );
  figure(790, 328, 233, 128, f.total, `إجمالي المصروفات والتشغيل`, { money: true, gold: true });
  figure(561, 328, 215, 128, f.operations, "عملية مالية");
  figure(331, 328, 216, 128, f.served, `${theMosques} المستفيدة`);
  figure(102, 328, 215, 128, f.remaining, "المتبقي في المحفظة", { money: true });
  figure(577, 487, 446, 163, q1.total, quarterNames[0], { money: true, size: 38 });
  figure(102, 487, 446, 163, q2.total, `${quarterNames[1]} - ${change(q1.total, q2.total)}`, { money: true, size: 38 });
  box(568, 682, 446, 272, { fill: "#FFFFFF", stroke: LINE, radius: 20 });
  text("أبرز المؤشرات", 995, 729, 25.5, { color: DEEP });
  const bigger = q2.total > q1.total ? 1 : 0;
  bullets(
    f.operations
      ? [
          `مثّلت مصروفات ${sorted[0].track} ${pct((sorted[0].amount / f.total) * 100)} من إجمالي المصروفات.`,
          `استحوذ ${quarterNames[bigger]} على ${pct((f.quarters[bigger].total / (works || 1)) * 100)} من مصروفات الفترة.`,
          `سجّل ${MONTHS_AR[Number(month.month.slice(5)) - 1]} أعلى إنفاق شهري بقيمة ${amountText(month.total)} ريال.`,
        ]
      : ["لا توجد مصروفات مسجلة في المنصة لهذه الفترة."],
    989,
    799,
    395
  );
  box(108, 683, 446, 271, { fill: "#F4F7EF", stroke: LINE, radius: 20 });
  text("نطاق الخدمات", 520, 729, 25.5, { color: DEEP });
  bullets(
    [
      "أعمال الصيانة والكهرباء والسباكة والتكييف والتجهيزات.",
      "السجاد وغسيله ومواد العناية والنظافة والتعطير.",
      "توفير مياه السقيا.",
      ...(f.operating ? ["الرواتب والمصروفات التشغيلية."] : []),
    ],
    522,
    799,
    390
  );
  if (f.operations) {
    const v = versus(q1.total, q2.total);
    noteBox(
      `تركز الإنفاق على ${sorted.filter(t => t.amount).slice(0, 2).map(t => t.track).join(" و") || "المصروفات التشغيلية"}${v ? `، و${v}` : ""}.`,
      1059,
      102
    );
  }

  // ── 3: trend ──
  page("تحليل الاتجاه المالي");
  title("التطور الشهري للمصروفات", 188);
  const peak = Math.max(1, ...f.months.map(m => m.total));
  const base = 523;
  f.months.forEach((m, i) => {
    const x = 170 + i * 139.4;
    let y = base;
    for (const t of shownTracks) {
      const h = (m.tracks[t.i] / peak) * 221;
      y -= h;
      if (h) rect(x, y, 82, h, trackColor(t.track));
    }
    if (m.total) text(amountText(m.total), x + 41, y - 14, 14, { color: MUTED, align: "center" });
    text(MONTHS_AR[Number(m.month.slice(5)) - 1], x + 41, 541, 16, { color: MUTED, align: "center" });
  });
  rule(142, 978, base, "#D0D6CC", 1.5);
  let lx = 562 + (shownTracks.length * 70) / 2;
  for (const t of shownTracks) {
    rect(lx - 9, 571, 9, 9, trackColor(t.track));
    const w = text(t.track, lx - 13, 575, 15, { color: MUTED });
    lx -= w + 34;
  }
  title("التوزيع حسب المسار", 674);
  const barStep = shownTracks.length > 3 ? 70 : 85;
  shownTracks.forEach((t, i) => {
    const y = 738 + i * barStep;
    trackBar(t.track, t.amount, t.percent, y);
  });
  box(102, 715, 440, 320, { fill: "#FFFFFF", stroke: LINE, radius: 22 });
  text("قراءة الاتجاه", 519, 740, 24.5, { color: DEEP });
  const low = [...f.months].sort((a, b) => a.total - b.total)[0];
  bullets(
    f.operations
      ? [
          `سجّل ${MONTHS_AR[Number(month.month.slice(5)) - 1]} أعلى إنفاق بقيمة ${amountText(month.total)} ريال، بينما كان ${MONTHS_AR[Number(low.month.slice(5)) - 1]} الأقل بقيمة ${amountText(low.total)} ريال.`,
          ...(versus(q1.total, q2.total) ? [`${versus(q1.total, q2.total)}.`] : []),
          `تصدّرت مصروفات ${sorted[0].track} بنسبة ${pct(sorted[0].percent)} من إجمالي المسارات.`,
        ]
      : ["لا توجد مصروفات مسجلة في المنصة لهذه الفترة."],
    518,
    781,
    375
  );
  title("المقارنة الربعية حسب المسار", 1041);
  const cols = shownTracks.length + 2;
  const quarterRow = (name: string, q: { tracks: number[]; total: number }): Cell[] => [
    name,
    ...shownTracks.map(t => ({ money: q.tracks[t.i] })),
    { money: q.total },
  ];
  table(
    1077,
    ["الفترة", ...shownTracks.map(t => t.track), "الإجمالي"],
    Array(cols).fill((R - L) / cols),
    [
      quarterRow(quarterNames[0], q1),
      quarterRow(quarterNames[1], q2),
      quarterRow(half, { tracks: f.tracks.map(t => t.amount), total: works }),
    ],
    true,
    L,
    51
  );
  if (f.operating)
    noteBox("تقتصر بيانات هذه الصفحة على مسارات المساجد، وتُعرض الرواتب والمصروفات التشغيلية ضمن الموقف المالي.", 1351, 62);

  // ── 4: mosques and wallet ──
  page(`التوزيع حسب ${theMosques}`);
  title(`ملخص المصروفات حسب ${theMosque} والبند`, 188);
  const mosques = f.mosques;
  const row = Math.min(48, 300 / (mosques.length + 2));
  const trackW = (R - L - 240 - 157 - 110) / shownTracks.length;
  let y = table(
    254,
    [theMosque, ...shownTracks.map(t => t.track), "الإجمالي", "النسبة"],
    [240, ...shownTracks.map(() => trackW), 157, 110],
    [
      ...mosques.map(m => [m.mosque, ...shownTracks.map(t => ({ money: m.tracks[t.i].amount })), { money: m.total }, pct(m.percent)]),
      ["الإجمالي", ...shownTracks.map(t => ({ money: t.amount })), { money: works }, works ? "100%" : "0%"],
    ],
    true,
    L,
    row
  );
  title(`مقارنة الربعين حسب ${theMosque}`, y + 100);
  y = table(
    y + 137,
    [theMosque, ...quarterNames, "التغير", "الاتجاه"],
    [277, 166, 165, 166, 147],
    [
      ...mosques.map(m => [
        m.mosque,
        { money: m.quarters[0] },
        { money: m.quarters[1] },
        { money: m.quarters[1] - m.quarters[0] },
        change(m.quarters[0], m.quarters[1]),
      ]),
      ["الإجمالي", { money: q1.total }, { money: q2.total }, { money: q2.total - q1.total }, change(q1.total, q2.total)],
    ],
    true,
    L,
    row
  );
  title("الموقف المالي للمحفظة", y + 44);
  y += 98;
  figure(790, y, 233, 131, f.remaining === null ? null : f.available, "الرصيد الافتتاحي والإيرادات", { money: true, gold: true, size: 25 });
  figure(561, y, 215, 131, works, `مصروفات ${theMosques}`, { money: true, size: 25 });
  figure(331, y, 216, 131, f.operating, "مصروفات تشغيلية", { money: true, size: 25 });
  figure(102, y, 215, 131, f.remaining, "الرصيد المتبقي", { money: true, size: 25 });
  y += 158;
  const used = f.remaining !== null && f.available > 0 ? (f.total / f.available) * 100 : null;
  box(L, y, R - L, 125, { fill: "#FFFFFF", stroke: LINE, radius: 20 });
  const label = "إجمالي المصروفات المالية:";
  text(label, 994, y + 40, 21);
  money(f.total, 994 - r.widthOf(label, 21) - 10, y + 40, 21, { symbol: DEEP });
  bar(130, y + 70, 865, used ?? 0, GREEN, 18);
  text(used === null ? "لا توجد إيداعات مسجلة للمحفظة" : `${pct(used)} مستخدم`, 130, y + 112, 17, { color: MUTED, align: "left" });
  y += 164;
  (
    [
      [598, 1023, `ممثل الجمعية: جمعية يعمر للعناية بالمساجد`],
      [102, 527, `ممثل المؤسسة المانحة: ${inst.party}`],
    ] as const
  ).forEach(([x1, x2, who]) => {
    rule(x1, x2, y, "#6F7F76", 1.5);
    text(who, x2, y + 25, 15.5);
    text("الاسم: ____________________    التوقيع: __________", x2, y + 47, 14.5);
  });

  // ── One page per mosque ──
  for (const m of mosques) {
    page(`الملخص المالي — ${m.mosque}`);
    title(m.mosque, 188);
    figure(740, 241, 283, 136, m.operations, "عدد العمليات", { gold: true });
    figure(421, 241, 283, 136, m.total, `إجمالي مصروفات ${theMosque}`, { money: true });
    figure(102, 241, 283, 136, dates, "فترة التقرير", { size: 19, ltr: true });
    title(`توزيع مصروفات ${theMosque}`, 455);
    shownTracks.forEach((t, i) =>
      trackBar(t.track, m.tracks[t.i].amount, m.tracks[t.i].percent, 525 + i * (shownTracks.length > 3 ? 76 : 99))
    );
    table(
      510,
      ["البند", "المبلغ", "النسبة"],
      [162, 153, 111],
      [
        ...shownTracks.map(t => [t.track, { money: m.tracks[t.i].amount }, pct(m.tracks[t.i].percent)] as Cell[]),
        ["الإجمالي", { money: m.total }, m.total ? "100%" : "0%"],
      ],
      true,
      L,
      shownTracks.length > 3 ? 50 : 59.5
    );
    title("المقارنة الربعية", 908);
    figure(577, 978, 446, 169, m.quarters[0], quarterNames[0], { money: true, size: 38 });
    figure(102, 978, 446, 169, m.quarters[1], quarterNames[1], { money: true, size: 38 });
    const top = [...m.tracks].sort((a, b) => b.amount - a.amount)[0];
    const v = versus(m.quarters[0], m.quarters[1]);
    noteBox(
      m.total
        ? `استحوذ مسار ${top.track} على ${pct(top.percent)} من مصروفات ${theMosque}${v ? `، و${v}` : ""}.`
        : `لا توجد مصروفات مسجلة ل${theMosque.slice(1)} خلال الفترة.`,
      1183
    );
  }

  function trackColor(track: string) {
    return track === "الصيانة" ? GOLD : track === "السقيا" ? "#347B88" : (TRACK_COLOR[track] ?? C.muted);
  }
  function trackBar(track: string, value: number, percent: number, cy: number) {
    text(track, 1006, cy, 15.6);
    money(value, 582, cy + 3, 15.6, { align: "left", symbol: DEEP, suffix: `${pct(percent)} -` });
    bar(580, cy + 23, 427, percent, trackColor(track), 15);
  }

  numberPages(r, 1, (n, total) => {
    if (n === 1) return;
    rule(L, R, 1523, "#D5DDD3", 1.5);
    text(`التقرير النصفي لعام ${year}م`, 1020, 1546, 13, { color: DEEP });
    text(`${n} / ${total}`, L, 1549, 13, { color: DEEP, align: "left", ltr: true });
  });
  doc.end();
  return r.finished;
}
