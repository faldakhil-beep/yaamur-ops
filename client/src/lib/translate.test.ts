import { describe, expect, it } from "vitest";
import { detectSourceLang, translationAvailability } from "./translate";

describe("detecting notes to translate for the admin", () => {
  it("recognises Bengali, Hindi, Urdu and English", () => {
    expect(detectSourceLang("এসি থেকে পানি পড়ছে")).toBe("bn");
    expect(detectSourceLang("नल से पानी टपक रहा है")).toBe("hi");
    expect(detectSourceLang("اے سی سے پانی ٹپک رہا ہے")).toBe("ur");
    expect(detectSourceLang("The tap in the men's toilet is leaking")).toBe("en");
  });
  it("leaves Arabic alone, including Arabic with a few Latin letters", () => {
    expect(detectSourceLang("تسريب ماء في دورات المياه")).toBeNull();
    expect(detectSourceLang("المكيف AC لا يبرد في المصلى")).toBeNull();
    expect(detectSourceLang("")).toBeNull();
    expect(detectSourceLang("12 / 3")).toBeNull();
  });
  it("reports unsupported when the browser has no Translator API", async () => {
    expect(await translationAvailability("bn")).toBe("unsupported");
  });
});
