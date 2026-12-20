import { seesAll } from "@/lib/access";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "wouter";
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock3,
  Undo2,
  Wrench,
  Download,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Save,
  ShieldCheck,
  X,
} from "lucide-react";
import { useOps } from "@/contexts/OpsContext";
import { api, downloadFile, fileBase64 } from "@/lib/ops-api";
import {
  DataTable,
  EmptyState,
  InfoNotice,
  PageHead,
  Panel,
  SearchBox,
  Stat,
  formatDate,
  num,
} from "@/components/ops/ui";
import { SecureImage } from "@/components/ops/Photos";
import {
  HAS_NOTE,
  MAX_ITEM_PHOTOS,
  MAX_REPORT_PHOTOS,
  NO_NOTE,
  RAISE_MAINTENANCE_LABEL,
  RATING_COLUMN_LABEL,
  REPORT_PENDING,
  REPORT_RATINGS,
  SECTION_ABSENT_LABEL,
  VISIT_REPORT_PERMISSION_LABEL,
  VISIT_REPORT_SECTIONS,
  checkVisitReport,
  currentFormReport,
  emptyVisitReport,
  hasVisitReportPermission,
  isLegacyReport,
  itemsMissingNote,
  itemsMissingPhoto,
  maintenanceItems,
  reportImageIds,
  reportScore,
  type VisitReport,
} from "@shared/visit-report";
import type { OpsRecord } from "@shared/ops";

const RATING_TONE: Record<string, string> = {
  يوجد: "bad",
  "لا يوجد": "good",
};
/**
 * Phone photos are several MB each: redraw them as JPEG at most 1600px on the long side
 * (fast on mobile data, small PDF). Any format the browser can open (incl. iPhone HEIC in Safari)
 * becomes JPEG; returns null if the image cannot be decoded.
 */
async function shrinkPhoto(file: File): Promise<File | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, "image/jpeg", 0.82));
    if (!blob) return null;
    const base = file.name.replace(/\.[^.]+$/, "") || "photo";
    return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
const pdfName = (mosque: string, date: string) =>
  `محضر زيارة - ${mosque} - ${date}.pdf`;

function useVisitNames(visit: OpsRecord | undefined) {
  const { records } = useOps();
  const nameOf = (id: string | null) =>
    (id && records.find(r => r.id === id)?.name) || "";
  return {
    mosque: (visit && (nameOf(visit.mosqueId) || visit.name)) || "",
    monitor: (visit && nameOf(visit.assigneeId)) || "—",
  };
}

/** The field monitor fills the report; it is saved as a draft and approved once, which creates the PDF. */
export function VisitReportPage() {
  const { id } = useParams<{ id: string }>();
  const ops = useOps();
  const visit = ops.records.find(r => r.id === id && r.kind === "visit");
  const { mosque, monitor } = useVisitNames(visit);
  const stored = visit?.data.report as VisitReport | undefined;
  // Drafts from before the approved form keep only the answers that still fit it.
  const editable = (r: VisitReport | undefined) =>
    r ? (r.status === "معتمد" ? r : currentFormReport(r)) : emptyVisitReport();
  const [report, setReport] = useState<VisitReport>(() => editable(stored));
  const [dirty, setDirty] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState("");
  // In-page confirmation: window.confirm is silently blocked in some phone in-app browsers
  // (e.g. links opened from WhatsApp), which made the approve buttons look dead.
  const [confirming, setConfirming] = useState<null | "submit" | "final">(null);
  const problemRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (problem) problemRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [problem]);
  const fileInput = useRef<HTMLInputElement>(null);
  // One hidden picker shared by every item; photoTarget says which item it is filling.
  const itemInput = useRef<HTMLInputElement>(null);
  const [photoTarget, setPhotoTarget] = useState<string | null>(null);
  const albumInput = useRef<HTMLInputElement>(null);
  const photoTargetRef = useRef<string | null>(null);
  // Follow the stored copy (after save/approve) unless the user has unsaved edits.
  useEffect(() => {
    if (!dirty && stored) setReport(editable(stored));
  }, [stored, dirty]);

  if (!visit)
    return (
      <EmptyState
        title="الزيارة غير متاحة"
        description="قد تكون الزيارة مؤرشفة أو خارج صلاحيتك."
        action={
          <Link className="btn btn-secondary" href="/visits">
            العودة للزيارات
          </Link>
        }
      />
    );
  const approved = stored?.status === "معتمد";
  const pending = stored?.status === REPORT_PENDING;
  const realAdmin = ops.user?.role === "admin";
  const legacy = approved && isLegacyReport(stored);
  const permitted =
    seesAll(ops.user) ||
    (hasVisitReportPermission(
      ops.records.find(r => r.id === ops.user?.employeeId)
    ) &&
      visit.assigneeId === ops.user?.employeeId);
  const canEdit = !approved && !pending && permitted;
  const score = reportScore(report);
  const missingPhotos = itemsMissingPhoto(report).length;
  const missingNotes = itemsMissingNote(report).length;
  const date = (visit.date || "").slice(0, 10);

  function change(next: Partial<VisitReport>) {
    setReport(r => ({ ...r, ...next }));
    setDirty(true);
    setProblem("");
  }
  const raiseCount = maintenanceItems(report).length;
  const raiseText = raiseCount
    ? ` وسيُرفع ${num(raiseCount)} طلب صيانة بحالة «جديد» للبنود المحددة.`
    : "";
  function setCheck(
    key: string,
    patch: { rating?: any; note?: string; images?: string[]; maintenance?: boolean }
  ) {
    const current = report.checks[key] ?? { rating: "" };
    change({ checks: { ...report.checks, [key]: { ...current, ...patch } } });
  }
  function toggleAbsent(key: string, absent: boolean) {
    const list = (report.absentSections ?? []).filter(k => k !== key);
    if (absent) {
      if (list.length + 1 >= VISIT_REPORT_SECTIONS.length) {
        setProblem("لا يمكن تحديد جميع الأقسام «لا يوجد»");
        return;
      }
      list.push(key);
    }
    change({ absentSections: list });
  }
  async function saveDraft(next = report, message = "تم حفظ مسودة المحضر") {
    const draft: VisitReport = { ...next, status: "مسودة" };
    await ops.run(
      () =>
        api.save({
          id: visit!.id,
          kind: "visit",
          name: visit!.name,
          data: { report: draft },
        }),
      message
    );
    setDirty(false);
  }
  /** Uploads photos either as general visit photos or, with itemKey, as photos of that item's note. */
  async function addPhotos(files: FileList | null, itemKey?: string) {
    if (!files?.length) return;
    setUploading(true);
    try {
      const ids: string[] = [];
      const total = reportImageIds(report).length;
      const own = itemKey
        ? MAX_ITEM_PHOTOS - (report.checks[itemKey]?.images?.length ?? 0)
        : 30 - (report.images?.length ?? 0);
      const room = Math.min(own, MAX_REPORT_PHOTOS - total);
      const picked = Array.from(files).slice(0, Math.max(0, room));
      if (picked.length < files.length)
        setProblem(
          room === MAX_REPORT_PHOTOS - total
            ? `الحد الأقصى ${MAX_REPORT_PHOTOS} صورة في المحضر كله`
            : itemKey
              ? `الحد الأقصى ${MAX_ITEM_PHOTOS} صور لكل بند`
              : "الحد الأقصى 30 صورة عامة في المحضر"
        );
      for (const file of picked) {
        const photo = await shrinkPhoto(file);
        if (!photo) {
          setProblem("تعذر قراءة إحدى الصور؛ استخدم صورة JPG أو PNG");
          continue;
        }
        const saved = await api.upload({
          recordId: visit!.id,
          fileName: photo.name,
          mimeType: photo.type,
          base64: await fileBase64(photo),
        });
        ids.push(saved.id);
      }
      if (ids.length) {
        let next: VisitReport;
        if (itemKey) {
          const current = report.checks[itemKey] ?? { rating: "" as const };
          next = {
            ...report,
            checks: {
              ...report.checks,
              [itemKey]: { ...current, images: [...(current.images ?? []), ...ids] },
            },
          };
        } else next = { ...report, images: [...(report.images ?? []), ...ids] };
        setReport(next);
        await saveDraft(next, "تم إرفاق الصور وحفظ المسودة");
      }
    } catch (e: any) {
      setProblem(e.message || "تعذر رفع الصور");
    } finally {
      setUploading(false);
      setPhotoTarget(null);
      photoTargetRef.current = null;
      if (fileInput.current) fileInput.current.value = "";
      if (itemInput.current) itemInput.current.value = "";
      if (albumInput.current) albumInput.current.value = "";
    }
  }
  function removePhoto(fileId: string) {
    change({ images: (report.images ?? []).filter(i => i !== fileId) });
  }
  function removeItemPhoto(itemKey: string, fileId: string) {
    const current = report.checks[itemKey] ?? { rating: "" as const };
    setCheck(itemKey, { images: (current.images ?? []).filter(i => i !== fileId) });
  }
  /** «لا يوجد» clears the item's note and photos; «يوجد» opens them for filling. */
  function setRating(itemKey: string, rating: (typeof REPORT_RATINGS)[number]) {
    const current = report.checks[itemKey] ?? { rating: "" as const };
    if (rating === NO_NOTE && (current.note?.trim() || current.images?.length)) {
      if (!window.confirm("اختيار «لا يوجد» يحذف ملاحظة البند وصوره من المحضر. متابعة؟")) return;
      setCheck(itemKey, { rating, note: "", images: [], maintenance: false });
      return;
    }
    setCheck(itemKey, rating === NO_NOTE ? { rating, maintenance: false } : { rating });
  }
  /** Camera opens the phone camera directly; album opens the photo library (owner request 2026-12-13). */
  function pickItemPhotos(itemKey: string, fromAlbum = false) {
    setPhotoTarget(itemKey);
    photoTargetRef.current = itemKey;
    (fromAlbum ? albumInput : itemInput).current?.click();
  }
  /** Monitor: submit for the admin's final approval. Admin filling their own: approve at once. */
  async function approve() {
    const issue = checkVisitReport({ ...report, status: REPORT_PENDING });
    if (issue) {
      setProblem("");
      setTimeout(() => setProblem(issue), 0); // re-show and scroll even if the same message
      return;
    }
    setProblem("");
    setConfirming("submit");
  }
  async function confirmSubmit() {
    setConfirming(null);
    if (dirty || !stored) await saveDraft(report, "");
    await ops.run(
      () => api.submitVisitReport(visit!.id),
      realAdmin
        ? "تم اعتماد المحضر ونشره للمؤسسة"
        : "تم رفع المحضر للاعتماد النهائي"
    );
  }
  async function confirmFinal() {
    setConfirming(null);
    await ops.run(
      () => api.approveVisitReport(visit!.id),
      "تم الاعتماد النهائي ونشر المحضر للمؤسسة"
    );
  }
  async function sendBack() {
    const note = window.prompt("سبب الإعادة للمراقب (يظهر له في أعلى المحضر):", "");
    if (note === null) return;
    if (note.trim().length < 3) {
      setProblem("اكتب سبب الإعادة للمراقب.");
      return;
    }
    await ops.run(
      () => api.returnVisitReport(visit!.id, note.trim()),
      "أُعيد المحضر للمراقب"
    );
  }

  return (
    <div className="visit-report">
      <PageHead
        eyebrow="الزيارات الميدانية"
        title="محضر زيارة ميدانية"
        subtitle={`${mosque} · ${formatDate(date)}`}
        action={
          <>
            <Link className="btn btn-secondary" href="/visits">
              <ArrowRight size={16} /> الزيارات
            </Link>
            <Link className="btn btn-secondary" href="/visit-reports">
              <FolderOpen size={16} /> مجلد المحاضر
            </Link>
          </>
        }
      />

      {pending && (
        <div className="report-pending">
          <Clock3 size={22} />
          <div>
            <strong>بانتظار الاعتماد النهائي من مسؤول التشغيل</strong>
            <p>
              رفعه {stored?.submittedBy} ·{" "}
              {stored?.submittedAt && formatDate(stored.submittedAt)}
              {!realAdmin && " · لا يمكن تعديله إلا إذا أُعيد إليك."}
            </p>
          </div>
          {realAdmin && (
            <div className="row-actions">
              <button
                className="btn btn-secondary"
                disabled={ops.busy}
                onClick={() => sendBack().catch(() => undefined)}
              >
                <Undo2 size={16} /> إعادة للمراقب
              </button>
              <button
                className="btn btn-primary"
                disabled={ops.busy}
                onClick={() => setConfirming("final")}
              >
                <ShieldCheck size={16} /> اعتماد نهائي ونشر للمؤسسة
              </button>
            </div>
          )}
        </div>
      )}
      {pending && realAdmin && confirming === "final" && (
        <ConfirmBox
          text={
            "اعتماد نهائي: يُحفظ ملف PDF في مجلد المحاضر ويُنشر لحساب المؤسسة المعنية، ولا يمكن تعديله بعدها." +
            raiseText
          }
          confirmLabel="نعم، اعتمد نهائيًا"
          busy={ops.busy}
          onConfirm={() => confirmFinal().catch(() => undefined)}
          onCancel={() => setConfirming(null)}
        />
      )}
      {!pending && !approved && stored?.returnNote && (
        <InfoNotice tone="amber">
          <strong>أعاد مسؤول التشغيل المحضر للتعديل</strong>
          {stored.returnedBy ? ` (${stored.returnedBy}` : ""}
          {stored.returnedAt ? ` · ${formatDate(stored.returnedAt)})` : stored.returnedBy ? ")" : ""}:{" "}
          {stored.returnNote}
        </InfoNotice>
      )}
      {approved ? (
        <div className="report-approved">
          <ShieldCheck size={22} />
          <div>
            <strong>المحضر معتمد نهائيًا ومنشور للمؤسسة المعنية</strong>
            <p>
              {stored?.approvedBy
                ? `اعتمده ${stored.approvedBy} · ${stored.approvedAt ? formatDate(stored.approvedAt) : ""}`
                : `اعتمده ${stored?.submittedBy ?? ""} · ${stored?.submittedAt ? formatDate(stored.submittedAt) : ""}`}
              {stored?.approvedBy && stored?.submittedBy && stored.submittedBy !== stored.approvedBy
                ? ` · رفعه ${stored.submittedBy}`
                : ""}
            </p>
          </div>
          {stored?.pdfFileId && (
            <button
              className="btn btn-primary"
              onClick={() =>
                downloadFile(stored.pdfFileId!, pdfName(mosque, date)).catch(
                  e => setProblem(e.message)
                )
              }
            >
              <Download size={16} /> تنزيل PDF
            </button>
          )}
        </div>
      ) : (
        !canEdit && !pending && (
          <InfoNotice>
            يعبّئ المحضر المراقب المسندة إليه الزيارة متى منحه المدير «
            {VISIT_REPORT_PERMISSION_LABEL}». تعرضه هنا للاطلاع فقط.
          </InfoNotice>
        )
      )}

      <section className="report-facts">
        <div>
          <small>المسجد</small>
          <strong>{mosque}</strong>
        </div>
        <div>
          <small>تاريخ الزيارة</small>
          <strong>{formatDate(date)}</strong>
        </div>
        <div>
          <small>المراقب الميداني</small>
          <strong>{monitor}</strong>
        </div>
        <div>
          <small>نسبة البنود السليمة</small>
          <strong className="report-score">
            {score.score === null ? "—" : `${num(score.score)}%`}
          </strong>
          <small>
            حُدد {num(score.answered)} من {num(score.total)} · عليها ملاحظة{" "}
            {num(score.counts[HAS_NOTE] ?? 0)}
          </small>
        </div>
      </section>

      {legacy && (
        <InfoNotice>
          هذا المحضر اعتُمد بنموذج سابق قبل اعتماد «نموذج الزيارة الدورية». المرجع هو ملف PDF المحفوظ.
        </InfoNotice>
      )}

      {!legacy && VISIT_REPORT_SECTIONS.map(section => {
        const absent = (report.absentSections ?? []).includes(section.key);
        return (
        <Panel
          title={section.title}
          key={section.key}
          subtitle={
            absent
              ? SECTION_ABSENT_LABEL
              : `${num(section.items.filter(i => report.checks[i.key]?.rating).length)} من ${num(section.items.length)}`
          }
          action={
            canEdit && (
              <div className="report-section-tools">
              <label className="section-absent">
                <input
                  type="checkbox"
                  checked={absent}
                  onChange={e => toggleAbsent(section.key, e.target.checked)}
                />
                {SECTION_ABSENT_LABEL}
              </label>
              {!absent && (
              <button
                type="button"
                className="btn btn-ghost small"
                onClick={() =>
                  change({
                    checks: {
                      ...report.checks,
                      ...Object.fromEntries(
                        section.items
                          .filter(i => !report.checks[i.key]?.rating)
                          .map(i => [i.key, { ...report.checks[i.key], rating: NO_NOTE }])
                      ),
                    },
                  })
                }
              >
                <CheckCircle2 size={14} /> المتبقي «لا يوجد»
              </button>
              )}
              </div>
            )
          }
        >
          {absent ? (
            <p className="muted">
              القسم غير موجود في هذا المسجد؛ لا تُحتسب بنوده في المحضر ولا في النسبة.
            </p>
          ) : (
          <div className="check-list">
            <div className="check-head" aria-hidden="true">
              <span>البند</span>
              <span>{RATING_COLUMN_LABEL}</span>
              <span>الصورة</span>
            </div>
            {section.items.map((item, index) => {
              const check = report.checks[item.key] ?? { rating: "" };
              const hasNote = check.rating === HAS_NOTE;
              const photos = check.images ?? [];
              return (
                <div
                  className={
                    "check-row" + (check.rating ? "" : " pending") + (hasNote ? " has-note" : "")
                  }
                  key={item.key}
                >
                  <strong className="check-label">
                    <span className="muted">{num(index + 1)}.</span> {item.label}
                  </strong>
                  <div className="rating-group" role="group" aria-label={RATING_COLUMN_LABEL}>
                    <small className="rating-caption">{RATING_COLUMN_LABEL}</small>
                    {REPORT_RATINGS.map(rating => (
                      <button
                        type="button"
                        key={rating}
                        disabled={!canEdit}
                        aria-pressed={check.rating === rating}
                        className={
                          "rating-chip " +
                          RATING_TONE[rating] +
                          (check.rating === rating ? " on" : "")
                        }
                        onClick={() => setRating(item.key, rating)}
                      >
                        {rating}
                      </button>
                    ))}
                  </div>
                  <div className="check-photo-cell">
                    {hasNote && canEdit && photos.length < MAX_ITEM_PHOTOS && (
                      <>
                        <button
                          type="button"
                          className={"btn small " + (photos.length ? "btn-secondary" : "btn-primary")}
                          disabled={uploading || ops.busy}
                          onClick={() => pickItemPhotos(item.key)}
                        >
                          <Camera size={14} />
                          {uploading && photoTarget === item.key
                            ? "جاري الرفع…"
                            : photos.length
                              ? "صورة أخرى"
                              : "التقاط صورة"}
                        </button>
                        <button
                          type="button"
                          className="btn small btn-secondary"
                          disabled={uploading || ops.busy}
                          onClick={() => pickItemPhotos(item.key, true)}
                        >
                          <ImageIcon size={14} /> من الألبوم
                        </button>
                      </>
                    )}
                    {photos.map(fileId => (
                      <div className="item-photo" key={fileId}>
                        <SecureImage id={fileId} />
                        {canEdit && (
                          <button
                            className="icon-btn"
                            aria-label="إزالة صورة البند"
                            onClick={() => removeItemPhoto(item.key, fileId)}
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {(hasNote || check.note) && (
                    <div className="check-note-row">
                      <input
                        className="check-note"
                        placeholder="اكتب الملاحظة على هذا البند (مطلوبة)"
                        value={check.note ?? ""}
                        maxLength={1000}
                        disabled={!canEdit}
                        required={hasNote}
                        onChange={e => setCheck(item.key, { note: e.target.value })}
                      />
                    </div>
                  )}
                  {hasNote && (canEdit || check.maintenance) && (
                    <div className="check-maint-row">
                      {stored?.maintenanceRequestIds?.[item.key] ? (
                        <Link
                          className="btn small btn-secondary"
                          href={`/maintenance?id=${encodeURIComponent(stored.maintenanceRequestIds[item.key])}`}
                        >
                          <Wrench size={14} /> عرض طلب الصيانة المرفوع
                        </Link>
                      ) : (
                        <label className={"maint-toggle" + (check.maintenance ? " on" : "")}>
                          <input
                            type="checkbox"
                            checked={check.maintenance === true}
                            disabled={!canEdit}
                            onChange={e => setCheck(item.key, { maintenance: e.target.checked })}
                          />
                          <Wrench size={14} /> {RAISE_MAINTENANCE_LABEL}
                          <small>
                            {check.maintenance
                              ? approved
                                ? "اعتُمد المحضر قبل تفعيل هذه الخاصية"
                                : "يُرفع تلقائيًا عند اعتماد المحضر"
                              : ""}
                          </small>
                        </label>
                      )}
                    </div>
                  )}
                  {hasNote && canEdit && (!check.note?.trim() || !photos.length) && (
                    <small className="photo-required">
                      {!check.note?.trim() && !photos.length
                        ? "يلزم كتابة الملاحظة والتقاط صورة للبند قبل اعتماد المحضر"
                        : !photos.length
                          ? "يلزم التقاط صورة للبند قبل اعتماد المحضر"
                          : "يلزم كتابة الملاحظة قبل اعتماد المحضر"}
                    </small>
                  )}
                </div>
              );
            })}          </div>
          )}
        </Panel>
        );
      })}

      {canEdit && (
        <input
          ref={itemInput}
          type="file"
          accept="image/*"
          capture="environment"
          multiple
          hidden
          onChange={e => {
            const key = photoTargetRef.current ?? photoTarget;
            if (key) addPhotos(e.target.files, key);
          }}
        />
      )}
      {canEdit && (
        <input
          ref={albumInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={e => {
            const key = photoTargetRef.current ?? photoTarget;
            if (key) addPhotos(e.target.files, key);
          }}
        />
      )}

      <Panel title="الملاحظات والتوصيات">
        <div className="report-grid two">
          <label className="field">
            <span>الملاحظات العامة</span>
            <textarea
              rows={4}
              maxLength={5000}
              value={report.summary ?? ""}
              disabled={!canEdit}
              onChange={e => change({ summary: e.target.value })}
            />
          </label>
          <label className="field">
            <span>التوصيات</span>
            <textarea
              rows={4}
              maxLength={5000}
              value={report.recommendations ?? ""}
              disabled={!canEdit}
              onChange={e => change({ recommendations: e.target.value })}
            />
          </label>
        </div>
      </Panel>

      <Panel
        title="صور الزيارة"
        subtitle={`صور عامة للزيارة (حتى 30)، وصور البنود تُرفق من البند نفسه. مجموع صور المحضر ${num(reportImageIds(report).length)} من ${num(MAX_REPORT_PHOTOS)}`}
        action={
          canEdit && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={e => addPhotos(e.target.files)}
              />
              <button
                className="btn btn-secondary"
                disabled={uploading || ops.busy}
                onClick={() => fileInput.current?.click()}
              >
                <Camera size={16} /> {uploading ? "جاري الرفع…" : "إضافة صور"}
              </button>
            </>
          )
        }
      >
        {report.images?.length ? (
          <div className="report-photos">
            {report.images.map(fileId => (
              <div className="report-photo" key={fileId}>
                <SecureImage id={fileId} />
                {canEdit && (
                  <button
                    className="icon-btn"
                    aria-label="إزالة الصورة من المحضر"
                    onClick={() => removePhoto(fileId)}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="muted">لا توجد صور مرفقة.</p>
        )}
      </Panel>

      <div ref={problemRef}>
        {problem && <InfoNotice tone="amber">{problem}</InfoNotice>}
      </div>
      {canEdit && confirming === "submit" && (
        <ConfirmBox
          text={
            realAdmin
              ? "سيُعتمد المحضر نهائيًا ويُحفظ ملف PDF ويُنشر للمؤسسة المعنية، ولا يمكن تعديله بعدها." +
                raiseText
              : "سيُرفع المحضر لمسؤول التشغيل للاعتماد النهائي، ولن تستطيع تعديله إلا إذا أعاده إليك." +
                (raiseCount
                  ? ` وعند اعتماده يُرفع ${num(raiseCount)} طلب صيانة للبنود المحددة.`
                  : "")
          }
          confirmLabel={realAdmin ? "نعم، اعتمد وانشر" : "نعم، ارفعه للاعتماد"}
          busy={ops.busy || uploading}
          onConfirm={() => confirmSubmit().catch(() => undefined)}
          onCancel={() => setConfirming(null)}
        />
      )}

      {canEdit && (
        <div className="report-actions">
          {missingNotes > 0 && (
            <span className="photo-required">
              {num(missingNotes)} بند «يوجد» بلا كتابة ملاحظة
            </span>
          )}
          {raiseCount > 0 && (
            <span className="maint-count">
              <Wrench size={14} /> {num(raiseCount)} طلب صيانة عند الاعتماد
            </span>
          )}
          {missingPhotos > 0 && (
            <span className="photo-required">
              {num(missingPhotos)} بند «يوجد» بلا صورة
            </span>
          )}
          <span className="muted">
            {dirty
              ? "تعديلات غير محفوظة"
              : stored?.savedAt
                ? `آخر حفظ: ${formatDate(stored.savedAt)}`
                : "لم يُحفظ بعد"}
          </span>
          <button
            className="btn btn-secondary"
            disabled={ops.busy || uploading}
            onClick={() => saveDraft().catch(() => undefined)}
          >
            <Save size={16} /> حفظ مسودة
          </button>
          <button
            className="btn btn-primary"
            disabled={ops.busy || uploading}
            onClick={() => approve().catch(() => undefined)}
          >
            <CheckCircle2 size={16} />{" "}
            {realAdmin ? "اعتماد نهائي ونشر للمؤسسة" : "رفع للاعتماد النهائي"}
          </button>
        </div>
      )}
    </div>
  );
}

function ConfirmBox(props: {
  text: string;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);
  return (
    <div ref={ref}>
      <InfoNotice tone="amber">
        <strong>تأكيد:</strong> {props.text}
        <div className="row-actions" style={{ marginTop: 10 }}>
          <button className="btn btn-secondary" disabled={props.busy} onClick={props.onCancel}>
            إلغاء
          </button>
          <button className="btn btn-primary" disabled={props.busy} onClick={props.onConfirm}>
            <CheckCircle2 size={16} /> {props.confirmLabel}
          </button>
        </div>
      </InfoNotice>
    </div>
  );
}

/** «مجلد المحاضر»: every report the user can see, with its PDF once approved. */
export function VisitReportsFolder() {
  const ops = useOps();
  const [status, setStatus] = useState("معتمد");
  const [month, setMonth] = useState("");
  const [mosqueId, setMosqueId] = useState("");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const nameOf = (id: string | null) =>
    (id && ops.records.find(r => r.id === id)?.name) || "";
  const all = useMemo(
    () =>
      ops.records
        .filter(r => r.kind === "visit" && !r.archivedAt && r.data.report)
        .sort((a, b) => String(b.date).localeCompare(String(a.date))),
    [ops.records]
  );
  const rows = all.filter(r => {
    const rep = r.data.report as VisitReport;
    if (status && rep.status !== status) return false;
    if (month && !String(r.date || "").startsWith(month)) return false;
    if (mosqueId && r.mosqueId !== mosqueId) return false;
    if (query) {
      const text = `${nameOf(r.mosqueId)} ${r.name} ${nameOf(r.assigneeId)}`;
      if (!text.includes(query.trim())) return false;
    }
    return true;
  });
  const approved = all.filter(r => r.data.report.status === "معتمد");
  const pendingCount = all.filter(r => r.data.report.status === REPORT_PENDING).length;
  const scores = approved
    .map(r => reportScore(r.data.report).score)
    .filter((s): s is number => s !== null);
  const average = scores.length
    ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
    : null;
  const mosques = [
    ...new Map(
      all
        .filter(r => r.mosqueId)
        .map(r => [r.mosqueId!, nameOf(r.mosqueId) || r.name])
    ),
  ];
  return (
    <div>
      <PageHead
        eyebrow="الزيارات الميدانية"
        title="مجلد المحاضر"
        subtitle="محاضر الزيارات الميدانية المعتمدة بصيغة PDF، والمسودات قيد التعبئة"
        action={
          <Link className="btn btn-secondary" href="/visits">
            الزيارات <ArrowRight size={16} />
          </Link>
        }
      />
      <div className="stats-grid">
        <Stat label="محاضر معتمدة" value={num(approved.length)} icon={<ShieldCheck />} />
        <Stat
          label="بانتظار الاعتماد النهائي"
          value={num(pendingCount)}
          icon={<Clock3 />}
          tone="amber"
        />
        <Stat
          label="مسودات"
          value={num(all.length - approved.length - pendingCount)}
          icon={<FileText />}
        />
        <Stat
          label="متوسط الإنجاز"
          value={average === null ? "—" : `${num(average)}%`}
          icon={<CheckCircle2 />}
          tone="teal"
        />
      </div>
      <div className="filter-bar">
        <SearchBox value={query} onChange={setQuery} placeholder="ابحث بالمسجد أو المراقب" />
        <select value={status} onChange={e => setStatus(e.target.value)}>
          <option value="معتمد">المعتمدة والمنشورة</option>
          <option value={REPORT_PENDING}>بانتظار الاعتماد النهائي</option>
          <option value="مسودة">المسودات</option>
          <option value="">الكل</option>
        </select>
        <input type="month" value={month} onChange={e => setMonth(e.target.value)} />
        <select value={mosqueId} onChange={e => setMosqueId(e.target.value)}>
          <option value="">كل المساجد</option>
          {mosques.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {error && <InfoNotice tone="amber">{error}</InfoNotice>}
      <Panel className="flush">
        <DataTable
          rows={rows}
          onRow={r => (window.location.href = "/visit-report/" + r.id)}
          emptyTitle="لا توجد محاضر مطابقة"
          emptyDescription="تُعبّأ المحاضر من صفحة الزيارات الميدانية بزر «تعبئة المحضر»."
          columns={[
            {
              key: "mosque",
              label: "المسجد",
              render: r => (
                <div className="table-primary">
                  <div className="item-icon">
                    <FileText />
                  </div>
                  <div>
                    <b>{nameOf(r.mosqueId) || r.name}</b>
                    <small>{r.name}</small>
                  </div>
                </div>
              ),
            },
            { key: "date", label: "تاريخ الزيارة", render: r => formatDate(r.date) },
            { key: "monitor", label: "المراقب", render: r => nameOf(r.assigneeId) || "—" },
            {
              key: "score",
              label: "نسبة البنود السليمة",
              render: r => {
                const s = reportScore(r.data.report).score;
                return s === null ? "—" : `${num(s)}%`;
              },
            },
            {
              key: "status",
              label: "الحالة",
              render: r => (
                <span
                  className={
                    "status-badge " +
                    (r.data.report.status === "معتمد"
                      ? "green"
                      : r.data.report.status === REPORT_PENDING
                        ? "amber"
                        : "")
                  }
                >
                  {r.data.report.status}
                </span>
              ),
            },
            {
              key: "pdf",
              label: "الملف",
              render: r =>
                r.data.report.pdfFileId ? (
                  <button
                    className="btn btn-secondary small"
                    onClick={e => {
                      e.stopPropagation();
                      setError("");
                      downloadFile(
                        r.data.report.pdfFileId,
                        pdfName(nameOf(r.mosqueId) || r.name, String(r.date || "").slice(0, 10))
                      ).catch(err => setError(err.message));
                    }}
                  >
                    <Download size={14} /> PDF
                  </button>
                ) : (
                  <span className="muted">—</span>
                ),
            },
          ]}
        />
      </Panel>
    </div>
  );
}
