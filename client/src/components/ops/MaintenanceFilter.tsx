import { useMemo, useState } from "react";
import { Filter, Search, X } from "lucide-react";
import {
  MAINTENANCE_CLOSED_STATUSES,
  MAINTENANCE_LATE,
  MAINTENANCE_STAGES,
  maintenanceStatusLabel,
  todayRiyadh,
  type OpsRecord,
} from "@shared/ops";

/**
 * One filter for maintenance requests, used by every account that sees requests (owner request
 * 2026-12-10): admin / executive / supervisors / field monitors on the maintenance page, the
 * mosque worker's «طلباتي», the contractor's assigned requests and the donor's lists.
 * Only fields with more than one value in the list are offered, so a small list stays simple.
 */
export interface RequestFilter {
  query: string;
  status: string;
  mosqueId: string;
  institutionId: string;
  type: string;
  urgency: "" | "urgent" | "normal";
  from: string;
  to: string;
  overdue: boolean;
}
export const EMPTY_FILTER: RequestFilter = {
  query: "",
  status: "",
  mosqueId: "",
  institutionId: "",
  type: "",
  urgency: "",
  from: "",
  to: "",
  overdue: false,
};

const URGENT = ["عاجلة", "عاجل", "طارئ", "طارئة", "عالية"];
const s = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const norm = (v: string) =>
  v
    .toLocaleLowerCase("ar")
    .replace(/[إأآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[ً-ْ]/g, "")
    .trim();

export const requestType = (r: OpsRecord) => s(r.data.type) || s(r.data.category);
export const isUrgentRequest = (r: OpsRecord) =>
  r.data.emergency === true || URGENT.includes(s(r.priority));
export const isOverdueRequest = (r: OpsRecord) =>
  r.status === MAINTENANCE_LATE ||
  (!!r.dueDate &&
    r.dueDate.slice(0, 10) < todayRiyadh() &&
    !MAINTENANCE_CLOSED_STATUSES.includes(r.status));
const requestDay = (r: OpsRecord) => s(r.date || r.createdAt).slice(0, 10);

export function activeFilterCount(f: RequestFilter) {
  return (Object.keys(EMPTY_FILTER) as (keyof RequestFilter)[]).filter(
    k => f[k] !== EMPTY_FILTER[k]
  ).length;
}

/** `nameOf` resolves mosque / institution / employee ids so they can be searched by name. */
export function matchesRequest(
  r: OpsRecord,
  f: RequestFilter,
  nameOf: (id: string | null) => string = () => ""
) {
  if (f.status && r.status !== f.status) return false;
  if (f.mosqueId && r.mosqueId !== f.mosqueId) return false;
  if (f.institutionId && r.institutionId !== f.institutionId) return false;
  if (f.type && requestType(r) !== f.type) return false;
  if (f.urgency === "urgent" && !isUrgentRequest(r)) return false;
  if (f.urgency === "normal" && isUrgentRequest(r)) return false;
  if (f.overdue && !isOverdueRequest(r)) return false;
  const day = requestDay(r);
  if (f.from && (!day || day < f.from)) return false;
  if (f.to && (!day || day > f.to)) return false;
  const q = norm(f.query);
  if (!q) return true;
  const hay = [
    r.name,
    r.data.code,
    r.data.description,
    r.data.subType,
    requestType(r),
    r.data.contractor,
    r.data.supplier,
    r.data.requester,
    r.data.nextResponsible,
    maintenanceStatusLabel(r.status),
    nameOf(r.mosqueId),
    nameOf(r.institutionId),
    nameOf(r.assigneeId),
    nameOf(s(r.data.contractorId) || null),
  ]
    .map(v => norm(s(v)))
    .join(" ");
  // Every word must appear somewhere: "تكييف الربوة" finds AC requests at that mosque.
  return q.split(/\s+/).every(word => hay.includes(word));
}

type Option = { value: string; label: string };
const uniq = (values: Option[]) =>
  Array.from(new Map(values.filter(o => o.value).map(o => [o.value, o])).values()).sort((a, b) =>
    a.label.localeCompare(b.label, "ar")
  );

export function MaintenanceFilterBar({
  requests,
  value,
  onChange,
  nameOf = () => "",
  t = (x: string) => x,
  hide = [],
  placeholder,
}: {
  requests: OpsRecord[];
  value: RequestFilter;
  onChange: (next: RequestFilter) => void;
  nameOf?: (id: string | null) => string;
  /** Translation for the worker / contractor apps. */
  t?: (text: string) => string;
  /** Fields the page already filters another way (e.g. status tabs). */
  hide?: (keyof RequestFilter)[];
  placeholder?: string;
}) {
  const [more, setMore] = useState(false);
  const options = useMemo(
    () => ({
      // Every stage in its usual order, then any older status still on a request.
      status: Array.from(new Set([...MAINTENANCE_STAGES, ...requests.map(r => r.status)])).map(s => ({
        value: s,
        label: maintenanceStatusLabel(s),
      })),
      mosqueId: uniq(requests.map(r => ({ value: r.mosqueId ?? "", label: nameOf(r.mosqueId) }))),
      institutionId: uniq(
        requests.map(r => ({ value: r.institutionId ?? "", label: nameOf(r.institutionId) }))
      ),
      type: uniq(requests.map(r => ({ value: requestType(r), label: requestType(r) }))),
    }),
    [requests, nameOf]
  );
  const set = (patch: Partial<RequestFilter>) => onChange({ ...value, ...patch });
  const shows = (k: keyof RequestFilter, opts?: Option[]) =>
    !hide.includes(k) && (opts ? opts.length > 1 || !!value[k] : true);
  const count = activeFilterCount(value);
  const anyUrgent = requests.some(isUrgentRequest);
  const anyOverdue = requests.some(isOverdueRequest);
  const select = (k: "status" | "mosqueId" | "institutionId" | "type", label: string, all: string) =>
    shows(k, options[k]) && (
      <label className="rf-field">
        <span>{t(label)}</span>
        <select value={value[k]} onChange={e => set({ [k]: e.target.value })}>
          <option value="">{t(all)}</option>
          {options[k].map(o => (
            <option key={o.value} value={o.value}>
              {k === "status" || k === "type" ? t(o.label) : o.label}
            </option>
          ))}
        </select>
      </label>
    );
  return (
    <div className="request-filter" role="search">
      <div className="rf-main">
        <label className="rf-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={value.query}
            onChange={e => set({ query: e.target.value })}
            placeholder={t(placeholder || "ابحث برقم الطلب أو المسجد أو نوع الخلل أو الوصف…")}
            aria-label={t("بحث في الطلبات")}
          />
        </label>
        {select("status", "الحالة", "كل الحالات")}
        <button
          type="button"
          className={"btn btn-secondary rf-more" + (more ? " on" : "")}
          aria-expanded={more}
          onClick={() => setMore(v => !v)}
        >
          <Filter size={15} /> {t("فلاتر أخرى")}
          {count > 0 && <i className="rf-count">{count}</i>}
        </button>
        {count > 0 && (
          <button
            type="button"
            className="btn btn-ghost rf-clear"
            onClick={() => onChange({ ...EMPTY_FILTER, ...pick(value, hide) })}
          >
            <X size={14} /> {t("مسح الفلاتر")}
          </button>
        )}
      </div>
      {more && (
        <div className="rf-more-panel">
          {select("institutionId", "المؤسسة", "كل المؤسسات")}
          {select("mosqueId", "المسجد", "كل المساجد")}
          {select("type", "نوع الطلب", "كل الأنواع")}
          {shows("urgency") && (anyUrgent || value.urgency) && (
            <label className="rf-field">
              <span>{t("الأولوية")}</span>
              <select
                value={value.urgency}
                onChange={e => set({ urgency: e.target.value as RequestFilter["urgency"] })}
              >
                <option value="">{t("الكل")}</option>
                <option value="urgent">{t("عاجلة / طارئة")}</option>
                <option value="normal">{t("عادية")}</option>
              </select>
            </label>
          )}
          {shows("from") && (
            <label className="rf-field">
              <span>{t("من تاريخ")}</span>
              <input type="date" value={value.from} max={value.to || undefined} onChange={e => set({ from: e.target.value })} />
            </label>
          )}
          {shows("to") && (
            <label className="rf-field">
              <span>{t("إلى تاريخ")}</span>
              <input type="date" value={value.to} min={value.from || undefined} onChange={e => set({ to: e.target.value })} />
            </label>
          )}
          {shows("overdue") && (anyOverdue || value.overdue) && (
            <label className="rf-check">
              <input type="checkbox" checked={value.overdue} onChange={e => set({ overdue: e.target.checked })} />
              {t("المتأخرة فقط")}
            </label>
          )}
        </div>
      )}
    </div>
  );
}

/** Keeps the values of fields the page controls itself when the user clears the filters. */
function pick(f: RequestFilter, keys: (keyof RequestFilter)[]): Partial<RequestFilter> {
  return Object.fromEntries(keys.map(k => [k, f[k]]));
}

/** Result line under the bar: "12 of 40 requests". */
export function FilterResult({
  shown,
  total,
  t = (x: string) => x,
}: {
  shown: number;
  total: number;
  t?: (text: string) => string;
}) {
  if (shown === total) return null;
  return (
    <p className="rf-result">
      {t("النتائج")}: {shown} / {total}
    </p>
  );
}
