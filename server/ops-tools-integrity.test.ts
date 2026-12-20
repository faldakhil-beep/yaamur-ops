import { describe, expect, it } from "vitest";
import { cellValue } from "./ops-tools";

// Pure conversion only: no authentication, persistence, or production writes.
describe("Excel source timestamp fidelity", () => {
  it("preserves the time and instant of a native Excel Date", () => {
    const date = new Date("2024-09-13T16:24:35.123+03:00");
    expect(cellValue(date)).toBe("2024-09-13T13:24:35.123Z");
  });
  it("does not invent a timestamp for a source date-only string", () => {
    expect(cellValue("2024-09-13")).toBe("2024-09-13");
  });
  it("preserves explicit source offsets and formula values", () => {
    expect(cellValue("2024-09-13T16:24:35+03:00")).toBe(
      "2024-09-13T16:24:35+03:00"
    );
    expect(cellValue({ formula: "1+2", result: 3 })).toBe(3);
  });
});
