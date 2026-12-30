import { MAINTENANCE_AWAITING_INSTITUTION } from "@shared/ops";

/** One colour per request stage, the same on every dashboard. */
export const STAGE_COLOR: Record<string, string> = {
  جديد: "#EFD664",
  "قيد المعاينة": "#7B5BB5",
  "قيد التسعير": "#C98A2E",
  [MAINTENANCE_AWAITING_INSTITUTION]: "#3E7CB1",
  "قيد التنفيذ": "#00A186",
  مكتمل: "#D2DED7",
  متأخر: "#B3452F",
  ملغي: "#8E9690",
};
