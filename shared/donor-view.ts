/**
 * Readable wording for the institutions' page. Display only: the stored records keep the
 * names they were raised or imported with.
 */
const CATEGORY: Record<string, string> = {
  "تغير كهرباء": "كهرباء",
  "تركيب كهرباء": "كهرباء",
  "تغيير سباكة": "سباكة",
  "تركيب سباكة": "سباكة",
  "تكييف اسبليت": "تكييف سبليت",
  "تكيف مركزي": "تكييف مركزي",
  "تكيف شباك": "تكييف شباك",
  اخري: "أعمال أخرى",
};
export interface RequestTitle {
  title: string;
  category: string | null;
  /** The request number of an imported request. */
  number: string | null;
}
/** «طلب صيانة 26179 — تغير كهرباء / تغيير سبوت لايت [نجفة ]» → title, category and number. */
export function requestTitle(name: string): RequestTitle {
  const imported = /^طلب صيانة\s+(\d+)\s+—\s+(.+)$/.exec(name.trim());
  const text = (imported?.[2] ?? name).trim();
  const [head, ...rest] = text.split(imported ? " / " : " — ");
  const detail = rest.join(imported ? " / " : " — ");
  const number = imported?.[1] ?? null;
  if (!detail.trim()) return { title: text, category: null, number };
  const tidy = detail
    .replace(/\[\s*/g, "(")
    .replace(/\s*\]/g, ")")
    .replace(/\s*(?:--|–)\s*/g, "، ")
    .replace(/\s+/g, " ")
    .trim();
  return {
    // The worker's «I don't know the problem» option.
    title: /^ما اعرف المشكلة/.test(tidy) ? "عطل يحتاج إلى فحص" : tidy,
    category: CATEGORY[head.trim()] ?? head.trim(),
    number,
  };
}
/** District and city from a full map address, without codes, numbers or the country. */
export function shortAddress(address: string | null): string | null {
  const parts = (address ?? "")
    .split(/[،,]/)
    .filter(p => !/[A-Za-z]/.test(p))
    .map(p => p.replace(/[\d+]+\S*/g, "").replace(/\s+/g, " ").trim())
    .filter(p => p.length > 2 && p !== "السعودية");
  return [...new Set(parts)].slice(-2).join("، ") || null;
}
