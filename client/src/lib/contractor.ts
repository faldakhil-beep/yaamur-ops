import type { OpsRecord } from "@shared/ops";

/** Same rule as the server's contractorWorkOf: no engagement record means awaiting a decision. */
export function contractorWorkOf(r: OpsRecord) {
  const w = r.data.contractorWork;
  const valid = !!w && typeof w === "object" && w.contractorId === r.data.contractorId;
  return {
    decision: valid && w.decision === "accepted" ? ("accepted" as const) : ("pending" as const),
    decidedAt: valid && typeof w.decidedAt === "string" ? (w.decidedAt as string) : null,
    progressUpdates: valid ? Number(w.progressUpdates) || 0 : 0,
    progressPhotos: valid ? Number(w.progressPhotos) || 0 : 0,
  };
}

const CLOSED = ["مكتمل", "تمت المراجعة"];

/** Short contractor status for the admin's request list, or null when no contractor is involved. */
export function contractorStatusOf(r: OpsRecord): string | null {
  if (r.data.contractorId) {
    if (CLOSED.includes(r.status) && r.data.contractorActivity?.kind === "done")
      return "أنجزه المقاول";
    return contractorWorkOf(r).decision === "accepted"
      ? "قيد التنفيذ لدى المقاول"
      : "بانتظار رد المقاول";
  }
  if (r.data.contractorRejection && typeof r.data.contractorRejection === "object")
    return "اعتذر المقاول";
  return null;
}

/** A contractor acted (accepted, rejected, updated, finished) since the admin last opened it. */
export function hasNewContractorActivity(r: OpsRecord): boolean {
  const at = r.data.contractorActivity?.at;
  return (
    r.kind === "maintenance" &&
    !r.archivedAt &&
    typeof at === "string" &&
    at > String(r.data.contractorSeenAt ?? "")
  );
}

export const CONTRACTOR_ACTIVITY_LABEL: Record<string, string> = {
  accept: "قبول الطلب",
  reject: "اعتذار عن الطلب",
  update: "تحديث",
  done: "إبلاغ بالإنجاز",
};

/** Contractor-authored entries of a request (tagged by the server), oldest first. */
export function contractorEntries(r: OpsRecord) {
  const list: any[] = Array.isArray(r.data.updates) ? r.data.updates : [];
  return list.filter(e => e && typeof e === "object" && e.source === "contractor");
}
