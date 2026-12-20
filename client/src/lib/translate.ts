/**
 * Translating workers' and contractors' typed notes into Arabic for the operations admin,
 * using the browser's built-in, on-device Translator API (desktop Chrome 138+). Nothing is
 * sent to any server and nothing is saved: the original text stays the record.
 */
export type SourceLang = "bn" | "hi" | "ur" | "en";
export type Availability = "available" | "downloadable" | "downloading" | "unavailable" | "unsupported";

const BENGALI = /[ঀ-৿]/;
const DEVANAGARI = /[ऀ-ॿ]/;
// Letters used in Urdu but not in Arabic: ٹ ڈ ڑ ں ھ ہ ے ۓ
const URDU = /[ٹڈڑںھہےۓ]/;
const ARABIC_LETTER = /[ء-ي]/g;
const LATIN_LETTER = /[A-Za-z]/g;

/** The language of a typed note when it is not Arabic; null for Arabic (or nothing to translate). */
export function detectSourceLang(text: string): SourceLang | null {
  if (!text || !text.trim()) return null;
  if (BENGALI.test(text)) return "bn";
  if (DEVANAGARI.test(text)) return "hi";
  if (URDU.test(text)) return "ur";
  const latin = text.match(LATIN_LETTER)?.length ?? 0;
  const arabic = text.match(ARABIC_LETTER)?.length ?? 0;
  if (latin >= 3 && latin > arabic) return "en";
  return null;
}

const api = () => (globalThis as any).Translator as
  | {
      availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
      create(o: {
        sourceLanguage: string;
        targetLanguage: string;
        monitor?: (m: EventTarget) => void;
      }): Promise<{ translate(text: string): Promise<string> }>;
    }
  | undefined;

export async function translationAvailability(source: SourceLang): Promise<Availability> {
  const T = api();
  if (!T) return "unsupported";
  try {
    const a = await T.availability({ sourceLanguage: source, targetLanguage: "ar" });
    return a === "available" || a === "downloadable" || a === "downloading" ? a : "unavailable";
  } catch {
    return "unavailable";
  }
}

const translators = new Map<SourceLang, Promise<{ translate(text: string): Promise<string> }>>();
const results = new Map<string, Promise<string>>();

/**
 * Translate to Arabic. When the language pack still has to be downloaded, Chrome requires
 * this to start from a click; onProgress reports the download (0..1).
 */
export function translateToArabic(
  source: SourceLang,
  text: string,
  onProgress?: (fraction: number) => void
): Promise<string> {
  const key = `${source}\u0000${text}`;
  const cached = results.get(key);
  if (cached) return cached;
  const T = api();
  if (!T) return Promise.reject(new Error("unsupported"));
  let translator = translators.get(source);
  if (!translator) {
    translator = T.create({
      sourceLanguage: source,
      targetLanguage: "ar",
      monitor: m =>
        m.addEventListener("downloadprogress", (e: any) => onProgress?.(Number(e.loaded) || 0)),
    });
    translators.set(source, translator);
    translator.catch(() => translators.delete(source));
  }
  const result = translator.then(t => t.translate(text));
  results.set(key, result);
  result.catch(() => results.delete(key));
  return result;
}
