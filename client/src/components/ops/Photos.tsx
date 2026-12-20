import { useEffect, useState } from "react";
import type { OpsRecord } from "@shared/ops";
import { fileObjectUrl } from "@/lib/ops-api";
import { useLang } from "@/lib/i18n";

const ids = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** Thumbnail of a private attachment, fetched with the session; click opens it full size. */
export function SecureImage({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { t } = useLang();
  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    setUrl(null);
    setFailed(false);
    fileObjectUrl(id)
      .then(u => {
        made = u;
        if (alive) setUrl(u);
        else URL.revokeObjectURL(u);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [id]);
  if (failed) return <span className="contractor-photo muted small">{t("تعذر عرض الصورة")}</span>;
  if (!url) return <span className="contractor-photo" aria-busy="true" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="contractor-photo" title={t("فتح الصورة بالحجم الكامل")}>
      <img src={url} alt={t("صورة مرفقة")} />
    </a>
  );
}

export function PhotoStrip({ title, ids: list }: { title: string; ids: string[] }) {
  if (!list.length) return null;
  return (
    <div>
      <h4 className="donor-list-title">
        {title} ({list.length})
      </h4>
      <div className="contractor-photos">
        {list.map(id => (
          <SecureImage key={id} id={id} />
        ))}
      </div>
    </div>
  );
}

/** The photos a maintenance request references: the fault, the contractor's work, completion. */
export function RequestPhotos({ record, emptyText }: { record: OpsRecord; emptyText?: string }) {
  const defect = ids(record.data.images);
  const work = ids(record.data.contractorImages);
  const done = ids(record.data.completionImages);
  const { t } = useLang();
  if (!defect.length && !work.length && !done.length)
    return emptyText ? <p className="muted small">{emptyText}</p> : null;
  return (
    <div className="request-photos">
      <PhotoStrip title={t("صور الطلب")} ids={defect} />
      <PhotoStrip title={t("صور أثناء العمل")} ids={work} />
      <PhotoStrip title={t("صور الإنجاز")} ids={done} />
    </div>
  );
}
