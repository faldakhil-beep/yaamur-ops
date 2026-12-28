import { useState } from "react";
import { FileDown, Loader2, Upload } from "lucide-react";
import { todayRiyadh, type OpsRecord } from "@shared/ops";
import {
  INSTITUTION_REPORT_TYPES,
  MONTHS_AR,
  type InstitutionReportPeriod,
  type InstitutionReportType,
} from "@shared/institution-report";
import { addMonths } from "@shared/plans";
import { useOps } from "@/contexts/OpsContext";
import { isReadOnlyAccount } from "@/lib/access";
import { api, downloadInstitutionReport } from "@/lib/ops-api";
import { SecureImage } from "./Photos";
import { Field, InfoNotice, Panel } from "./ui";
import { toJpegBase64 } from "@/pages/ops/RequestMaintenance";

const HELP: Record<InstitutionReportType, string> = {
  financial: "المبالغ المحوّلة لمزودي الخدمة",
  technical: "طلبات الصيانة وصورها",
  both: "الاثنان في ملف واحد",
};
const label = (start: string) => `${MONTHS_AR[Number(start.slice(5)) - 1]} ${start.slice(0, 4)}`;

/** Months and halves already started, newest first. */
function periods(today: string) {
  const month = `${today.slice(0, 7)}-01`;
  const half = `${today.slice(0, 4)}-${Number(today.slice(5, 7)) > 6 ? "07" : "01"}-01`;
  return {
    monthly: Array.from({ length: 24 }, (_, i) => addMonths(month, -i).slice(0, 7)).map(start => ({
      start,
      label: label(start),
    })),
    half: Array.from({ length: 4 }, (_, i) => addMonths(half, -6 * i).slice(0, 7)).map(start => ({
      start,
      label: `النصف ${start.endsWith("01") ? "الأول" : "الثاني"} ${start.slice(0, 4)}`,
    })),
  };
}

/**
 * Pull a report in the owner's approved templates (2026-12-28): the monthly one, financial,
 * technical or both, and the half-year one. An institution's account has no institution choice.
 */
export function InstitutionReportPanel({ institutions }: { institutions?: OpsRecord[] }) {
  const { preview } = useOps();
  const options = periods(todayRiyadh());
  const [period, setPeriod] = useState<InstitutionReportPeriod>("monthly");
  const [type, setType] = useState<InstitutionReportType>("both");
  const [institutionId, setInstitutionId] = useState("");
  // The last completed month or half: the one a report is usually pulled for.
  const [start, setStart] = useState(options.monthly[1].start);
  const name = period === "half" ? "التقرير النصفي" : `التقرير الشهري (${INSTITUTION_REPORT_TYPES[type]})`;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function download() {
    if (busy) return;
    if (institutions && !institutionId) return setError("اختر المؤسسة.");
    setBusy(true);
    setError("");
    try {
      await downloadInstitutionReport({ period, start, type, institutionId });
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر تجهيز التقرير");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel title="سحب تقرير" subtitle="ملف PDF بالقالب المعتمد وشعار المؤسسة، من البيانات المسجلة في المنصة.">
      <div className="tabs" role="tablist" aria-label="دورية التقرير">
        {(
          [
            ["monthly", "شهري"],
            ["half", "نصف سنوي"],
          ] as const
        ).map(([id, text]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={period === id}
            className={period === id ? "active" : ""}
            onClick={() => {
              setPeriod(id);
              setStart(options[id][1].start);
            }}
          >
            {text}
          </button>
        ))}
      </div>
      {period === "monthly" ? (
        <div className="report-types" role="radiogroup" aria-label="نوع التقرير">
          {(Object.keys(INSTITUTION_REPORT_TYPES) as InstitutionReportType[]).map(t => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={type === t}
              className={"report-type" + (type === t ? " active" : "")}
              onClick={() => setType(t)}
            >
              <b>{INSTITUTION_REPORT_TYPES[t]}</b>
              <small>{HELP[t]}</small>
            </button>
          ))}
        </div>
      ) : (
        <p className="muted">
          التقرير المالي والتشغيلي للنصف: الملخص، والاتجاه الشهري، ومقارنة الربعين، والمحفظة، وصفحة لكل مسجد.
        </p>
      )}
      <div className="form-grid">
        {institutions && (
          <Field label="المؤسسة" required>
            <select value={institutionId} onChange={e => setInstitutionId(e.target.value)}>
              <option value="">اختر المؤسسة</option>
              {institutions.map(i => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={period === "half" ? "النصف" : "الشهر"} required>
          <select value={start} onChange={e => setStart(e.target.value)}>
            {options[period].map(p => (
              <option key={p.start} value={p.start}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {preview && !institutions ? (
        <InfoNotice>سحب التقرير متاح للمؤسسة من حسابها. لسحبه بنفسك أنهِ المعاينة وافتح صفحة التقارير.</InfoNotice>
      ) : (
        // btn-secondary: primary buttons are hidden on the executive's view-only account.
        <button
          type="button"
          className="btn btn-secondary report-download"
          disabled={busy}
          onClick={() => void download()}
        >
          {busy ? <Loader2 size={17} className="spin" /> : <FileDown size={17} />}
          {busy ? "جارٍ تجهيز التقرير…" : `تنزيل ${name}`}
        </button>
      )}
    </Panel>
  );
}

/** Re-encodes any picked image as a small PNG, keeping a transparent background. */
async function toLogoPng(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("تعذر قراءة الصورة؛ جرّب ملف PNG أو JPG."));
      el.src = url;
    });
    const width = img.naturalWidth || 600;
    const height = img.naturalHeight || 600;
    const scale = Math.min(1, 700 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png").split(",")[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

const ARTWORK = {
  logoFileId: { name: "الشعار", file: "شعار", mime: "image/png", encode: toLogoPng },
  coverFileId: { name: "غلاف النصفي", file: "غلاف", mime: "image/jpeg", encode: toJpegBase64 },
} as const;
type Artwork = keyof typeof ARTWORK;

/** The logo on each institution's reports and the cover of its half-year one; admin only. */
export function InstitutionLogos({ institutions }: { institutions: OpsRecord[] }) {
  const { user, run, busy } = useOps();
  const [error, setError] = useState("");
  const editable = !isReadOnlyAccount(user);
  async function upload(institution: OpsRecord, key: Artwork, file: File | undefined) {
    if (!file) return;
    setError("");
    const art = ARTWORK[key];
    try {
      await run(async () => {
        const saved = await api.upload({
          recordId: institution.id,
          fileName: `${art.file} ${institution.name}.${art.mime === "image/png" ? "png" : "jpg"}`,
          mimeType: art.mime,
          base64: await art.encode(file),
        });
        return api.save({
          id: institution.id,
          kind: "institution",
          name: institution.name,
          data: { [key]: saved.id },
        });
      }, "حُفظت الصورة، وستظهر في تقارير المؤسسة");
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر رفع الصورة");
    }
  }
  return (
    <Panel
      title="شعارات المؤسسات وأغلفة التقارير"
      subtitle="الشعار يظهر في كل تقارير المؤسسة، والغلاف في تقريرها النصفي. دون شعار يُكتب اسمها مكانه."
    >
      <div className="logo-grid">
        {institutions.map(i => (
          <div key={i.id} className="logo-card">
            <div className="logo-frame">
              {i.data.logoFileId ? (
                <SecureImage key={i.data.logoFileId} id={i.data.logoFileId} />
              ) : (
                <span className="muted small">لا يوجد شعار</span>
              )}
            </div>
            <b>{i.name}</b>
            {editable && (
              <div className="row-actions">
                {(Object.keys(ARTWORK) as Artwork[]).map(key => (
                  <label key={key} className="btn btn-secondary small" style={{ cursor: "pointer" }}>
                    <Upload size={14} /> {i.data[key] ? "تغيير" : "رفع"} {ARTWORK[key].name}
                    <input
                      type="file"
                      accept="image/*"
                      hidden
                      disabled={busy}
                      onChange={e => {
                        void upload(i, key, e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
    </Panel>
  );
}
