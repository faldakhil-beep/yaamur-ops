/**
 * Field visit report (محضر الزيارة الميدانية), filled by the field monitor and stored on the
 * visit record as data.report. Shared by client (form, view, print) and server (validation).
 *
 * The checklist follows the association's approved periodic-visit form
 * («نموذج الزيارة الدورية»): 5 sections detailed into 101 items. Each item answers «ملاحظة»:
 * «يوجد» (a remark: note + photo of the item required) or «لا يوجد» (owner request 2026-12-09,
 * replacing تم / لم يتم). A section the mosque lacks is marked «القسم غير موجود».
 * Keys must stay stable once reports are saved; labels can change freely.
 */

/**
 * Who may fill and approve reports: the admin, plus employee accounts the admin explicitly
 * grants it to (employee profile data.visitReports === true). Off by default for everyone,
 * so the operations team picks the accounts later from the employee form.
 */
export const VISIT_REPORT_PERMISSION_LABEL = "صلاحية محضر الزيارة الميدانية";
export function hasVisitReportPermission(
  profile: { kind?: string; archivedAt?: string | null; data?: Record<string, any> } | null | undefined
): boolean {
  return (
    !!profile &&
    profile.kind === "employee" &&
    !profile.archivedAt &&
    profile.data?.active === true &&
    profile.data?.visitReports === true &&
    profile.data?.scope !== "donor" &&
    profile.data?.scope !== "contractor"
  );
}

/** «ملاحظة» per item: يوجد = there is a remark on the item, لا يوجد = the item is fine. */
export const REPORT_RATINGS = ["يوجد", "لا يوجد"] as const;
export type ReportRating = (typeof REPORT_RATINGS)[number];
export const HAS_NOTE: ReportRating = "يوجد";
export const NO_NOTE: ReportRating = "لا يوجد";
export const RATING_COLUMN_LABEL = "ملاحظة";
/** Answers from the earlier تم / لم يتم form, mapped when a draft is reopened. */
const LEGACY_RATING: Record<string, ReportRating> = { تم: "لا يوجد", "لم يتم": "يوجد" };

const section = (key: string, title: string, labels: string[]) => ({
  key,
  title,
  items: labels.map((label, i) => ({ key: `${key}${i + 1}`, label })),
});

const WC_ITEMS = [
  "عمل الخلاطات وخلوها من التسريب",
  "سلامة المغاسل وسرعة التصريف",
  "نظافة المغاسل والمرايا",
  "عمل الشطافات وخلوها من التسريب",
  "سلامة الكراسي وثباتها",
  "عمل صناديق الطرد (السيفون)",
  "خلو الصرف من الانسداد",
  "عمل صنابير المواضئ",
  "نظافة أحواض الوضوء ومقاعدها",
  "عمل السخانات",
  "خلو الأرضيات والجدران من التسربات",
  "نظافة الأرضيات وجفافها",
  "توفر الصابون وسلامة علبه",
  "توفر المناديل وسلال المهملات",
  "سلامة الأبواب وإحكام إغلاقها",
  "سلامة الأقفال من الداخل",
  "سلامة مقابض الأبواب",
  "عمل جميع الإنارات",
  "عمل مراوح الشفط",
  "خلو المكان من الروائح",
];

/** The association's detailed checklist: 101 items in the 5 sections of the periodic-visit form. */
export const VISIT_REPORT_SECTIONS: {
  key: string;
  title: string;
  items: { key: string; label: string }[];
}[] = [
  section("mh", "فحص مصلى الرجال", [
    "تشغيل جميع وحدات التكييف",
    "التبريد مناسب في كامل المصلى",
    "نظافة فلاتر المكيفات",
    "خلو المكيفات من تسريب المياه",
    "عمل أجهزة التحكم (الريموت / الثرموستات)",
    "نظافة الفرش وخلوه من البقع والروائح",
    "سلامة الفرش من التمزق والتجعد",
    "استقامة خطوط الصفوف",
    "عمل جميع الإنارات",
    "سلامة المفاتيح والأفياش الكهربائية",
    "سلامة لوحة الكهرباء وإغلاقها",
    "عمل المراوح والأجهزة الكهربائية",
    "عمل السماعات الداخلية",
    "وضوح الصوت وخلوه من التشويش",
    "سلامة الميكروفونات وتوصيلاتها",
    "سهولة فتح الأبواب وإغلاقها",
    "سلامة مقابض الأبواب وأقفالها",
    "سلامة الدهان وخلو الجدران من التشققات والرطوبة",
    "سلامة النوافذ والزجاج",
    "ترتيب المصاحف ونظافة الرفوف",
    "نظافة المحراب والمنبر",
    "ضبط الساعات ولوحة مواقيت الصلاة",
    "وجود طفاية حريق صالحة",
  ]),
  section("mw", "فحص دورات مياه الرجال", WC_ITEMS),
  section("wh", "فحص مصلى النساء", [
    "تشغيل جميع وحدات التكييف",
    "التبريد مناسب في كامل المصلى",
    "نظافة فلاتر المكيفات",
    "خلو المكيفات من تسريب المياه",
    "نظافة الفرش وخلوه من البقع والروائح",
    "سلامة الفرش من التمزق والتجعد",
    "عمل جميع الإنارات",
    "سلامة المفاتيح والأفياش الكهربائية",
    "عمل المراوح والأجهزة الكهربائية",
    "وصول صوت الإمام بوضوح",
    "عمل السماعات الداخلية",
    "عمل الشاشة الناقلة (إن وُجدت)",
    "سلامة المدخل الخاص وبابه",
    "إحكام إغلاق باب المدخل وأقفاله",
    "سلامة الساتر أو الحاجز",
    "خصوصية النوافذ (ستائر أو عازل)",
    "سلامة الأبواب الداخلية ومقابضها",
    "سلامة الدهان وخلو الجدران من الرطوبة",
    "ترتيب المصاحف ونظافة الرفوف",
    "توفر الكراسي للمصليات ونظافتها",
    "ضبط الساعات ولوحة مواقيت الصلاة",
    "نظافة المصلى عمومًا",
    "وجود طفاية حريق صالحة",
  ]),
  section("ww", "فحص دورات مياه النساء", [
    ...WC_ITEMS,
    "ضمان الخصوصية (إحكام الأبواب، وعدم وجود فتحات مكشوفة)",
  ]),
  section("yd", "فحص الفناء الخارجي", [
    "نظافة الساحة الخارجية وخلوها من المخلفات",
    "نظافة المداخل والممرات",
    "سلامة البلاط والأرضيات من التكسر",
    "سلامة الوطايات أو الدواسات عند المداخل",
    "سلامة الأشجار والمزروعات وتقليمها",
    "عمل شبكة الري وخلوها من التسريب",
    "سلامة الجزامات ونظافتها",
    "ترتيب الأحذية وعدم تكدسها عند المداخل",
    "عمل الإنارة الخارجية",
    "عمل إنارة المنارة",
    "سلامة التمديدات الكهربائية الخارجية",
    "عمل السماعات الخارجية ووضوح الأذان",
    "سلامة المنارة من التشققات والتلف",
    "سلامة الدرابزين وثباته",
  ]),
];

/**
 * Two-step approval (owner request 2026-12-10): the monitor submits the finished report
 * («بانتظار الاعتماد النهائي», locked), it appears in the admin's decisions box, and the admin
 * gives the final approval, which makes the PDF and publishes it to the mosque's institution,
 * or returns it to the monitor with a note (back to «مسودة»).
 */
export const REPORT_DRAFT = "مسودة";
export const REPORT_PENDING = "بانتظار الاعتماد النهائي";
export const REPORT_APPROVED = "معتمد";
export const REPORT_STATUSES = [REPORT_DRAFT, REPORT_PENDING, REPORT_APPROVED] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
/** Submitted by the monitor (or already approved): this is what completes a visit. */
export const isReportFiled = (r: { status?: string } | null | undefined) =>
  r?.status === REPORT_PENDING || r?.status === REPORT_APPROVED;
export const isPendingReport = (r: { status?: string } | null | undefined) =>
  r?.status === REPORT_PENDING;

/** A section the mosque does not have (e.g. no women's prayer hall). */
export const SECTION_ABSENT_LABEL = "القسم غير موجود";
export const SECTION_KEYS = VISIT_REPORT_SECTIONS.map(s => s.key);

/** Items that count for this report: every item outside sections marked «لا يوجد». */
export function activeItemKeys(report: Pick<VisitReport, "absentSections"> | undefined) {
  const absent = new Set(report?.absentSections ?? []);
  return VISIT_REPORT_SECTIONS.filter(s => !absent.has(s.key)).flatMap(s =>
    s.items.map(i => i.key)
  );
}

export const REPORT_ITEM_KEYS = VISIT_REPORT_SECTIONS.flatMap(s =>
  s.items.map(i => i.key)
);

export interface VisitReport {
  /** Not on the approved form; kept optional so earlier drafts still load. */
  arrivalTime?: string;
  departureTime?: string;
  workerPresent?: "" | "نعم" | "لا";
  /** Per item: «ملاحظة» يوجد / لا يوجد; with يوجد the note and a photo of the item are required. */
  checks: Record<
    string,
    { rating: ReportRating | ""; note?: string; images?: string[]; maintenance?: boolean }
  >;
  /** Stamped by the server on final approval: item key -> the maintenance request raised for it. */
  maintenanceRequestIds?: Record<string, string>;
  /** Section keys marked «القسم غير موجود»: their items are skipped in approval and score. */
  absentSections?: string[];
  summary?: string;
  recommendations?: string;
  images?: string[];
  status: ReportStatus;
  /** Stamped by the server. */
  savedAt?: string;
  savedBy?: string;
  /** The monitor's submission for final approval. */
  submittedAt?: string;
  submittedBy?: string;
  submittedById?: string;
  /** The admin's final approval, which also publishes the report to the institution. */
  approvedAt?: string;
  approvedBy?: string;
  approvedById?: string;
  /** Set when the admin returns a submitted report to the monitor. */
  returnedAt?: string;
  returnedBy?: string;
  returnNote?: string;
  /** The PDF stored with the visit when the report is approved. */
  pdfFileId?: string;
}

export function emptyVisitReport(): VisitReport {
  return { checks: {}, status: "مسودة", images: [] };
}

/**
 * Reports made before the approved form used other item keys and ratings. Their PDF stays the
 * record; for editing, only answers that fit the current form are kept.
 */
export function isLegacyReport(report: VisitReport | undefined) {
  return Object.keys(report?.checks ?? {}).some(k => !REPORT_ITEM_KEYS.includes(k));
}
export function currentFormReport(report: VisitReport): VisitReport {
  const checks: VisitReport["checks"] = {};
  for (const [key, raw] of Object.entries(report.checks ?? {})) {
    const rating: string = LEGACY_RATING[raw?.rating as string] ?? raw?.rating;
    if (
      REPORT_ITEM_KEYS.includes(key) &&
      (rating === "" || REPORT_RATINGS.includes(rating as ReportRating))
    )
      checks[key] = { ...raw, rating: rating as ReportRating | "" };
  }
  const absentSections = (report.absentSections ?? []).filter(k => SECTION_KEYS.includes(k));
  return { ...report, checks, absentSections };
}

/** Photo limits: per item, and for the whole report (general + item photos) to keep the PDF small. */
export const MAX_ITEM_PHOTOS = 3;
export const MAX_REPORT_PHOTOS = 40;

/** Every photo the report refers to: general photos first, then item photos in form order. */
export function reportImageIds(report: Pick<VisitReport, "images" | "checks"> | undefined) {
  const ids = [...(report?.images ?? [])];
  for (const key of REPORT_ITEM_KEYS)
    for (const id of report?.checks?.[key]?.images ?? []) ids.push(id);
  return ids;
}

/** Active items marked «يوجد» (or carrying a note) without a photo of the item yet. */
export function itemsMissingPhoto(report: VisitReport | undefined) {
  return activeItemKeys(report).filter(k => {
    const item = report?.checks?.[k];
    return (item?.rating === HAS_NOTE || !!item?.note?.trim()) && !item?.images?.length;
  });
}
/** Active items marked «يوجد» whose note is still empty. */
export function itemsMissingNote(report: VisitReport | undefined) {
  return activeItemKeys(report).filter(k => {
    const item = report?.checks?.[k];
    return item?.rating === HAS_NOTE && !item.note?.trim();
  });
}

/**
 * Owner request 2026-12-15: beside each item the monitor can tick «رفع طلب صيانة»; on the
 * report's final approval one maintenance request (status «جديد») is raised per ticked item.
 * Only active items with a remark («يوجد») count.
 */
export const RAISE_MAINTENANCE_LABEL = "رفع طلب صيانة";
export function maintenanceItems(report: VisitReport | undefined) {
  return VISIT_REPORT_SECTIONS.flatMap(section =>
    (report?.absentSections ?? []).includes(section.key)
      ? []
      : section.items
          .filter(item => {
            const check = report?.checks?.[item.key];
            return check?.rating === HAS_NOTE && check.maintenance === true;
          })
          .map(item => ({ section, item, check: report!.checks[item.key] }))
  );
}

/** Ordered rules: item wording -> maintenance category / sub-type (shared/ops MAINTENANCE_CATEGORIES). */
const CATEGORY_RULES: [RegExp, string, string][] = [
  [/طفاية/, "أمن وسلامة", "طفايات الحريق"],
  [/تسريب المياه/, "تكييف", "تسريب ماء من المكيف"],
  [/فلاتر/, "تكييف", "تنظيف الفلاتر"],
  [/الريموت|الثرموستات/, "تكييف", "ريموت أو ثرموستات"],
  [/التكييف|التبريد|المكيفات/, "تكييف", "المكيف لا يبرد"],
  [/الإنارة|الإنارات|إنارة/, "كهرباء وإنارة", "إنارة لا تعمل"],
  [/الأفياش|المفاتيح/, "كهرباء وإنارة", "أفياش ومقابس"],
  [/لوحة الكهرباء|التمديدات الكهربائية/, "كهرباء وإنارة", "لوحة كهرباء وقواطع"],
  [/المراوح|مراوح/, "كهرباء وإنارة", "مراوح"],
  [/الأذان|السماعات/, "صوتيات", "سماعات"],
  [/الميكروفون/, "صوتيات", "مايكروفون"],
  [/الصوت|صوت الإمام|الشاشة/, "صوتيات", "مكبر الصوت"],
  [/السخانات/, "سباكة ودورات مياه", "سخانات"],
  [/الشطافات/, "سباكة ودورات مياه", "شطافات"],
  [/الكراسي وثباتها|السيفون/, "سباكة ودورات مياه", "كراسي وسيفونات"],
  [/الانسداد|التصريف/, "سباكة ودورات مياه", "انسداد"],
  [/الخلاطات|صنابير/, "سباكة ودورات مياه", "صنابير وخلاطات"],
  [/تسرب|التسريب|الري/, "سباكة ودورات مياه", "تسريب ماء"],
  [/الأقفال|أقفال|أقفاله/, "أبواب ونوافذ ونجارة", "أقفال ومفاتيح"],
  [/النوافذ/, "أبواب ونوافذ ونجارة", "نوافذ"],
  [/الرفوف|الجزامات/, "أبواب ونوافذ ونجارة", "رفوف ودواليب"],
  [/الكراسي/, "أبواب ونوافذ ونجارة", "كراسي المصلين"],
  [/الأبواب|باب|المدخل|الساتر|الدرابزين|مقابض/, "أبواب ونوافذ ونجارة", "أبواب"],
  [/التشققات/, "دهانات وتشطيبات", "تشققات"],
  [/الدهان|الرطوبة/, "دهانات وتشطيبات", "دهان الجدران"],
  [/البلاط|الوطايات|الدواسات/, "دهانات وتشطيبات", "بلاط وأرضيات"],
  [/الفرش|الصفوف/, "فرش وسجاد", "سجاد تالف"],
  [/نظافة|الروائح|الصابون|المناديل|ترتيب|المخلفات|الأشجار|المحراب/, "نظافة ومكافحة حشرات", "نظافة عامة"],
];
export function maintenanceCategoryOf(label: string): { type: string; subType: string } {
  const rule = CATEGORY_RULES.find(([re]) => re.test(label));
  return rule ? { type: rule[1], subType: rule[2] } : { type: "أخرى", subType: "أخرى" };
}

/** Counts of يوجد / لا يوجد among answered items; score = share of items with no remark (0–100). */
export function reportScore(report: VisitReport | undefined) {
  const counts: Record<string, number> = {};
  let answered = 0;
  const keys = activeItemKeys(report);
  for (const key of keys) {
    const rating = report?.checks?.[key]?.rating;
    if (!rating || !REPORT_RATINGS.includes(rating)) continue;
    counts[rating] = (counts[rating] ?? 0) + 1;
    answered++;
  }
  return {
    counts,
    answered,
    total: keys.length,
    score: answered ? Math.round(((counts[NO_NOTE] ?? 0) / answered) * 100) : null,
  };
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const validIds = (list: unknown, max: number) =>
  Array.isArray(list) &&
  list.length <= max &&
  list.every(id => typeof id === "string" && !!id && id.length <= 64) &&
  new Set(list).size === list.length;

/** Returns an Arabic error message, or null when the report is well formed. */
export function checkVisitReport(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return "المحضر غير صالح";
  const r = value as Record<string, any>;
  const allowed = new Set([
    "arrivalTime",
    "departureTime",
    "workerPresent",
    "checks",
    "absentSections",
    "summary",
    "recommendations",
    "images",
    "status",
    "savedAt",
    "savedBy",
    "submittedAt",
    "submittedBy",
    "submittedById",
    "approvedAt",
    "approvedBy",
    "approvedById",
    "returnedAt",
    "returnedBy",
    "returnNote",
    "pdfFileId",
    "maintenanceRequestIds",
  ]);
  if (Object.keys(r).some(k => !allowed.has(k))) return "حقل غير معروف في المحضر";
  if (!(REPORT_STATUSES as readonly string[]).includes(r.status)) return "حالة المحضر غير صالحة";
  if (r.returnNote !== undefined && (typeof r.returnNote !== "string" || r.returnNote.length > 2000))
    return "ملاحظة الإعادة نص بحد أقصى 2000 حرف";
  for (const k of ["arrivalTime", "departureTime"])
    if (r[k] !== undefined && r[k] !== "" && (typeof r[k] !== "string" || !TIME.test(r[k])))
      return "وقت الحضور أو الانصراف غير صالح";
  if (r.workerPresent !== undefined && !["", "نعم", "لا"].includes(r.workerPresent))
    return "قيمة حضور العامل غير صالحة";
  for (const k of ["summary", "recommendations"])
    if (r[k] !== undefined && (typeof r[k] !== "string" || r[k].length > 5000))
      return "الملاحظات والتوصيات نص بحد أقصى 5000 حرف";
  if (!r.checks || typeof r.checks !== "object" || Array.isArray(r.checks))
    return "بنود الفحص غير صالحة";
  for (const [key, item] of Object.entries(r.checks as Record<string, any>)) {
    if (!REPORT_ITEM_KEYS.includes(key)) return "بند فحص غير معروف";
    if (!item || typeof item !== "object") return "بند فحص غير صالح";
    if (Object.keys(item).some(k => !["rating", "note", "images", "maintenance"].includes(k)))
      return "بند فحص غير صالح";
    if (item.maintenance !== undefined && typeof item.maintenance !== "boolean")
      return "خيار «رفع طلب صيانة» غير صالح";
    if (item.images !== undefined && !validIds(item.images, MAX_ITEM_PHOTOS))
      return `صور البند غير صالحة (بحد أقصى ${MAX_ITEM_PHOTOS} صور لكل بند)`;
    if (item.rating !== "" && !REPORT_RATINGS.includes(item.rating))
      return "تقييم بند غير صالح";
    if (item.note !== undefined && (typeof item.note !== "string" || item.note.length > 1000))
      return "ملاحظة البند نص بحد أقصى 1000 حرف";
  }
  if (r.absentSections !== undefined) {
    const list = r.absentSections;
    if (
      !Array.isArray(list) ||
      list.some((k: unknown) => typeof k !== "string" || !SECTION_KEYS.includes(k)) ||
      new Set(list).size !== list.length ||
      list.length >= SECTION_KEYS.length
    )
      return "الأقسام المحددة «القسم غير موجود» غير صالحة";
  }
  if (r.maintenanceRequestIds !== undefined) {
    const map = r.maintenanceRequestIds;
    if (
      !map ||
      typeof map !== "object" ||
      Array.isArray(map) ||
      Object.entries(map).some(
        ([k, v]) => !REPORT_ITEM_KEYS.includes(k) || typeof v !== "string" || !v || v.length > 64
      )
    )
      return "روابط طلبات الصيانة في المحضر غير صالحة";
  }
  if (r.images !== undefined && !validIds(r.images, 30))
    return "صور المحضر غير صالحة (بحد أقصى 30 صورة)";
  const allIds = reportImageIds(r as VisitReport);
  if (new Set(allIds).size !== allIds.length) return "الصورة مرفقة أكثر من مرة في المحضر";
  if (allIds.length > MAX_REPORT_PHOTOS)
    return `مجموع صور المحضر بحد أقصى ${MAX_REPORT_PHOTOS} صورة`;
  // Submitted and approved reports must be complete.
  if (r.status === REPORT_APPROVED || r.status === REPORT_PENDING) {
    const missing = activeItemKeys(r as VisitReport).filter(k => !r.checks[k]?.rating);
    if (missing.length)
      return `حدد «يوجد» أو «لا يوجد» في خانة الملاحظة لجميع البنود قبل الاعتماد (متبقٍ ${missing.length})`;
    const noNote = itemsMissingNote(r as VisitReport);
    if (noNote.length)
      return `اكتب الملاحظة لكل بند اخترت فيه «يوجد» قبل الاعتماد (متبقٍ ${noNote.length})`;
    const noPhoto = itemsMissingPhoto(r as VisitReport);
    if (noPhoto.length)
      return `التقط صورة لكل بند اخترت فيه «يوجد» قبل الاعتماد (متبقٍ ${noPhoto.length})`;
  }
  return null;
}
