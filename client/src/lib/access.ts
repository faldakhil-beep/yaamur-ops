import type { OpsUser } from "@shared/ops";

/**
 * Who sees the full (admin) views: the admin, and the view-only executive director
 * (owner request 2026-12-09). The server is the authority: it returns all records to the
 * executive and refuses every write, so showing the admin views here exposes nothing extra.
 */
export function seesAll(user: OpsUser | null | undefined): boolean {
  return !!user && (user.role === "admin" || user.executive === true);
}

/** The executive director's account: view-only, no edit controls. */
export function isReadOnlyAccount(user: OpsUser | null | undefined): boolean {
  return !!user && user.role !== "admin" && user.executive === true;
}

export const READ_ONLY_MESSAGE =
  "حساب المدير التنفيذي للاطلاع فقط؛ لا يمكن الحفظ أو التعديل منه.";
