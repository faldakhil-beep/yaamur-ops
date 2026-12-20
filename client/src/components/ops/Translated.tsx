import { useEffect, useState } from "react";
import { Languages } from "lucide-react";
import {
  detectSourceLang,
  translateToArabic,
  translationAvailability,
  type SourceLang,
} from "@/lib/translate";

const LANG_NAME: Record<SourceLang, string> = {
  bn: "البنغالية",
  hi: "الهندية",
  ur: "الأردية",
  en: "الإنجليزية",
};

type State =
  | { kind: "checking" }
  | { kind: "ask" } // language pack must be downloaded once; Chrome needs a click
  | { kind: "working"; progress: number }
  | { kind: "done"; text: string }
  | { kind: "unavailable" }
  | { kind: "unsupported" }
  | { kind: "failed" };

/**
 * Shows the original note and, under it, an Arabic translation made on this computer by the
 * browser (desktop Chrome). Arabic text is shown as is. Nothing is sent or saved.
 */
export function TranslatedNote({ text }: { text: string }) {
  const source = detectSourceLang(text);
  return (
    <>
      <span dir="auto" style={{ whiteSpace: "pre-wrap" }}>
        {text}
      </span>
      {source && <ArabicTranslation key={`${source}:${text}`} source={source} text={text} />}
    </>
  );
}

function ArabicTranslation({ source, text }: { source: SourceLang; text: string }) {
  const [state, setState] = useState<State>({ kind: "checking" });
  function run() {
    setState({ kind: "working", progress: 0 });
    translateToArabic(source, text, p => setState({ kind: "working", progress: p }))
      .then(t => setState({ kind: "done", text: t }))
      .catch(() => setState({ kind: "failed" }));
  }
  useEffect(() => {
    let alive = true;
    translationAvailability(source).then(a => {
      if (!alive) return;
      if (a === "available") run();
      else if (a === "downloadable" || a === "downloading") setState({ kind: "ask" });
      else setState({ kind: a });
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, text]);

  const from = LANG_NAME[source];
  return (
    <span className="auto-translation" dir="rtl" lang="ar">
      <Languages size={14} aria-hidden="true" />
      {state.kind === "checking" && <span className="muted">مكتوب ب{from}…</span>}
      {state.kind === "ask" && (
        <button type="button" className="btn btn-ghost small" onClick={run}>
          ترجمة من {from} إلى العربية
        </button>
      )}
      {state.kind === "working" && (
        <span className="muted">
          جارٍ الترجمة من {from}
          {state.progress > 0 && state.progress < 1 ? ` (تنزيل اللغة ${Math.round(state.progress * 100)}٪)` : "…"}
        </span>
      )}
      {state.kind === "done" && (
        <span>
          <b>الترجمة ({from}):</b> <span style={{ whiteSpace: "pre-wrap" }}>{state.text}</span>
        </span>
      )}
      {state.kind === "unavailable" && (
        <span className="muted">مكتوب ب{from}؛ المتصفح لا يدعم ترجمتها.</span>
      )}
      {state.kind === "unsupported" && (
        <span className="muted">مكتوب ب{from}؛ للترجمة افتح المنصة في Chrome على الكمبيوتر.</span>
      )}
      {state.kind === "failed" && (
        <button type="button" className="btn btn-ghost small" onClick={run}>
          تعذرت الترجمة — إعادة المحاولة
        </button>
      )}
    </span>
  );
}
