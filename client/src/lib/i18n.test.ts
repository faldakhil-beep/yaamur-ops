import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAINTENANCE_CATEGORIES, MAINTENANCE_STAGES } from "@shared/ops";
import { LANGS, TRANSLATED_KEYS } from "./i18n";

const root = path.resolve(import.meta.dirname, "..");
const FIELD_FILES = [
  "pages/ops/MosqueWorker.tsx",
  "pages/ops/Contractor.tsx",
  "pages/ops/RequestMaintenance.tsx",
  "components/ops/Photos.tsx",
  "components/ops/MaintenanceFilter.tsx",
  "lib/i18n.tsx",
];

/** Every literal passed to t("…") / t(cond ? "…" : "…") in the field pages. */
function usedKeys() {
  const keys = new Set<string>();
  for (const file of FIELD_FILES) {
    const src = fs.readFileSync(path.join(root, file), "utf8");
    for (const call of src.matchAll(/\bt\(([^()]*?)(?:,\s*\{[^}]*\})?\)/g))
      for (const lit of call[1].matchAll(/"([^"]*[؀-ۿ][^"]*)"/g)) keys.add(lit[1]);
    // Labels translated indirectly (tabs, outcomes, fact rows): t(tb.label), t(o.label), t(k)
    for (const lit of src.matchAll(/(?:label: |\[)"([^"]*[؀-ۿ][^"]*)"/g)) keys.add(lit[1]);
  }
  return [...keys];
}

describe("field page languages", () => {
  const known = new Set(TRANSLATED_KEYS);
  it("translates every text shown on the worker and contractor pages", () => {
    // Language names are always shown in their own script.
    const names = new Set(LANGS.map(l => l.label));
    const missing = usedKeys().filter(k => !known.has(k) && !names.has(k));
    expect(missing).toEqual([]);
  });
  it("translates every maintenance category, fault type and stage", () => {
    const all = [
      ...Object.keys(MAINTENANCE_CATEGORIES),
      ...Object.values(MAINTENANCE_CATEGORIES).flat(),
      ...MAINTENANCE_STAGES,
    ];
    expect(all.filter(k => !known.has(k))).toEqual([]);
  });
  it("keeps the same placeholders in every language", async () => {
    const src = fs.readFileSync(path.join(root, "lib/i18n.tsx"), "utf8");
    const rows = [...src.matchAll(/^\s*"([^"]+)": \[\s*((?:"[^"]*",?\s*){4})\]/gm)];
    expect(rows.length).toBeGreaterThan(150);
    for (const [, key, body] of rows) {
      const values = [...body.matchAll(/"([^"]*)"/g)].map(m => m[1]);
      expect(values, key).toHaveLength(4);
      const want = (key.match(/\{\w+\}/g) ?? []).sort().join();
      for (const v of values) {
        expect(v.trim(), key).not.toBe("");
        expect((v.match(/\{\w+\}/g) ?? []).sort().join(), `${key} → ${v}`).toBe(want);
      }
    }
  });
});
