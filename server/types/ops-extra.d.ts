declare module "arabic-persian-reshaper" {
  type Shaper = {
    convertArabic(text: string): string;
    convertArabicBack(text: string): string;
  };
  const reshaper: { ArabicShaper: Shaper; PersianShaper: Shaper };
  export default reshaper;
}
declare module "bidi-js" {
  type Levels = { levels: Uint8Array; paragraphs: unknown[] };
  export default function bidiFactory(): {
    getEmbeddingLevels(text: string, direction?: "rtl" | "ltr"): Levels;
    getReorderedString(text: string, levels: Levels): string;
  };
}
declare module "pdf-parse/lib/pdf-parse.js" {
  export default function parsePdf(
    bytes: Buffer,
    options?: { max?: number }
  ): Promise<{ text: string; numpages: number; info: Record<string, unknown> }>;
}
