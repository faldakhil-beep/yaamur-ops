import type { OpsRecord } from "./ops";

export function recordedAmount(value: unknown): number | null {
  if (
    value === undefined ||
    value === null ||
    value === "" ||
    typeof value === "boolean"
  )
    return null;
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

/** An estimate must never be counted as an actual recorded expenditure. */
export function maintenanceActualCost(record: OpsRecord): number | null {
  return (
    recordedAmount(record.data.actualCost) ?? recordedAmount(record.data.cost)
  );
}
export function maintenanceEstimatedCost(record: OpsRecord): number | null {
  return recordedAmount(record.data.estimatedCost);
}
export function stockLimit(
  record: OpsRecord,
  field: "max" | "alert"
): number | null {
  const data = record.data;
  return field === "max"
    ? (recordedAmount(data.maxStock) ??
        recordedAmount(data.maxQuantity) ??
        recordedAmount(data.max))
    : (recordedAmount(data.alertAt) ??
        recordedAmount(data.alertQuantity) ??
        recordedAmount(data.alert));
}
