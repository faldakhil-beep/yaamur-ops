import { inArray } from "drizzle-orm";
import { opsFiles, opsRecords } from "../drizzle/schema";
import {
  INSTITUTION_REPORT_TYPES,
  MONTHS_AR,
  buildInstitutionReport,
  reportRange,
  type InstitutionReportPeriod,
  type InstitutionReportType,
} from "../shared/institution-report";
import { isExecutiveProfile, todayRiyadh } from "../shared/ops";
import { readPrivate } from "./ops-crypto";
import type { ExportImage } from "./ops-export";
import {
  activeProfileOf,
  authenticatedActor,
  entity,
  fail,
  institutionProfileOf,
  opsDb,
  requireAdmission,
  serializeRecord,
  type OpsActor,
} from "./ops-service";
import { renderHalfYearReport } from "./institution-half-report-pdf";
import { renderMonthlyReport } from "./institution-report-pdf";

/** Photos are embedded as stored, so their total size is what keeps the file (and memory) small. */
const MAX_PHOTO_BYTES = 24 * 1024 * 1024;

/**
 * An institution report in the approved template, as a PDF. An institution's account always gets
 * its own institution, whatever it asks for; the admin and the executive director choose one.
 */
export async function institutionReportPdf(
  user: OpsActor,
  input: { period: string; start: string; type: string; institutionId: string | null }
): Promise<{ bytes: Buffer; fileName: string }> {
  const range = reportRange(input.period, input.start) ?? fail("اختر الشهر أو النصف المطلوب");
  if (range.from > todayRiyadh()) fail("الفترة المختارة لم تبدأ بعد");
  if (!Object.hasOwn(INSTITUTION_REPORT_TYPES, input.type)) fail("اختر نوع التقرير");
  const period = input.period as InstitutionReportPeriod;
  const type = input.type as InstitutionReportType;
  const db = await opsDb();
  const actual = await authenticatedActor(user, db);
  requireAdmission(actual);
  const chooses =
    actual.role === "admin" || isExecutiveProfile(await activeProfileOf(db, actual));
  const institutionId = chooses
    ? input.institutionId || fail("اختر المؤسسة")
    : (await institutionProfileOf(db, actual)).institutionId;
  const institution = await entity(db, institutionId, "institution");
  const records = (
    await db
      .select()
      .from(opsRecords)
      .where(
        inArray(opsRecords.kind, [
          "institution",
          "mosque",
          "employee",
          "maintenance",
          "expense",
          "funding",
        ])
      )
  ).map(serializeRecord);
  const report = buildInstitutionReport(records, { type, period, ...range, institutionId });

  // Only files attached to that very record are read.
  const wanted = new Map<string, string>();
  for (const r of report.technical?.requests ?? []) if (r.photo) wanted.set(r.photo, r.id);
  const own = [institution.data?.logoFileId, period === "half" ? institution.data?.coverFileId : null].map(
    id => (typeof id === "string" ? id : null)
  );
  const ids = [...wanted.keys(), ...own.filter((id): id is string => !!id)];
  const files = ids.length
    ? await db.select().from(opsFiles).where(inArray(opsFiles.id, ids))
    : [];
  const byId = new Map(files.map(f => [f.id, f]));
  const load = async (id: string | null, recordId: string): Promise<ExportImage | null> => {
    const f = id ? byId.get(id) : undefined;
    if (!f || f.recordId !== recordId || !["image/jpeg", "image/png"].includes(f.mimeType))
      return null;
    try {
      return {
        fileName: f.fileName,
        mimeType: f.mimeType,
        bytes: await readPrivate(f.storageKey, f.id, f.encrypted),
      };
    } catch (error) {
      console.error("[institution-report] photo unreadable", id, (error as Error)?.message);
      return null;
    }
  };
  const [logo, cover] = await Promise.all(own.map(id => load(id, institutionId)));
  const photos = new Map<string, ExportImage>();
  let used = 0;
  const fitting = [...wanted].filter(([id]) => {
    const size = byId.get(id)?.size ?? 0;
    if (used + size > MAX_PHOTO_BYTES) return false;
    used += size;
    return true;
  });
  // A few at a time: quick enough for a month of photos without flooding the database.
  for (let i = 0; i < fitting.length; i += 6) {
    const batch = fitting.slice(i, i + 6);
    const loaded = await Promise.all(batch.map(([id, recordId]) => load(id, recordId)));
    loaded.forEach((photo, j) => photo && photos.set(batch[j][0], photo));
  }
  const render = period === "half" ? renderHalfYearReport : renderMonthlyReport;
  const bytes = await render({ report, logo, cover, photos, issuedAt: todayRiyadh() });
  const year = range.from.slice(0, 4);
  const month = Number(range.from.slice(5, 7));
  const label = { financial: "المالي", technical: "الفني", both: "الفني والمالي" }[report.type];
  return {
    bytes,
    fileName:
      period === "half"
        ? `التقرير النصفي - ${report.institution.title} - النصف ${month === 1 ? "الأول" : "الثاني"} ${year}.pdf`
        : `التقرير ${label} - ${report.institution.title} - ${MONTHS_AR[month - 1]} ${year}.pdf`,
  };
}
