import { useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { isResultShown, readTestHeight, readTestResult, type TestResult } from "@/lib/courseTest";

export type Replay = { result: TestResult; passedAt: Date | string };

/**
 * Un test déposé sur le réseau, servi par /api/test-html dans un cadre isolé.
 * `replay` : un résultat déjà enregistré, que le test réaffiche avec sa propre page de résultat s'il le sait
 * (il répond « presence:test-result-shown ») ; sinon `onReplay(false)`, et la page montre le résultat à sa façon.
 */
export function HostedTest({ src, title, onResult, replay, onReplay }: { src: string; title: string; onResult: (r: TestResult) => void; replay?: Replay; onReplay?: (shown: boolean) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(640);
  // Le lien signé change à chaque relecture de la page : le cadre garde le premier, sinon le test repartirait de zéro
  // au moment même où il affiche son résultat (constaté le 30 nov. 2026). Un nouveau passage remonte le composant.
  const [stableSrc] = useState(src);
  const handler = useRef(onResult);
  useEffect(() => { handler.current = onResult; }, [onResult]);
  const replayed = useRef(onReplay);
  useEffect(() => { replayed.current = onReplay; }, [onReplay]);
  const answered = useRef(false);
  const waiting = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      // Un cadre isolé n'a pas d'origine : c'est « null ». Seul ce cadre-là est écouté.
      if (e.source !== frame.current?.contentWindow || e.origin !== "null") return;
      const h = readTestHeight(e.data);
      if (h) { setHeight(h); return; }
      if (isResultShown(e.data)) {
        if (!answered.current) { answered.current = true; if (waiting.current) clearTimeout(waiting.current); replayed.current?.(true); }
        return;
      }
      // En relecture, le cadre montre un ancien résultat : rien n'est enregistré
      if (replay) return;
      const result = readTestResult(e.data);
      if (result) handler.current(result);
    };
    window.addEventListener("message", onMessage);
    return () => { window.removeEventListener("message", onMessage); if (waiting.current) clearTimeout(waiting.current); };
  }, [replay]);
  // Le test est chargé : on lui confie le résultat à réafficher. Sans réponse, la page prend le relais.
  const onLoad = () => {
    if (!replay || answered.current) return;
    frame.current?.contentWindow?.postMessage({ type: "presence:test-show-result", version: 1, result: replay.result, passedAt: new Date(replay.passedAt).toISOString() }, "*");
    waiting.current = setTimeout(() => { if (!answered.current) { answered.current = true; replayed.current?.(false); } }, 2500);
  };
  // Sans allow-same-origin : le test ne peut lire ni la session, ni le stockage, ni la page de l'application.
  return <iframe ref={frame} src={stableSrc} title={title} onLoad={onLoad} sandbox="allow-scripts allow-forms allow-modals allow-downloads" referrerPolicy="no-referrer" className="w-full rounded-2xl border" style={{ height, borderColor: "var(--p-line)", background: "#fff" }} />;
}

/**
 * Un test en page HTML autonome, sur un autre domaine que l'application.
 * Seuls les messages de cette page, venant de son origine exacte, sont lus : tout autre message est ignoré.
 */
export function TestEmbed({ url, title, onResult }: { url: string; title: string; onResult: (r: TestResult) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(640);
  const origin = useMemo(() => { try { return new URL(url).origin; } catch { return null; } }, [url]);
  const handler = useRef(onResult);
  useEffect(() => { handler.current = onResult; }, [onResult]);

  useEffect(() => {
    if (!origin) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || e.source !== frame.current?.contentWindow) return;
      const h = readTestHeight(e.data);
      if (h) { setHeight(h); return; }
      const result = readTestResult(e.data);
      if (result) handler.current(result);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin]);

  if (!origin || origin === window.location.origin) return <p className="m-0 text-[14px] p-muted">Ce test ne peut pas s’afficher ici.</p>;
  return (
    <div className="flex flex-col gap-2">
      {/* Le test reste enfermé dans son cadre : il ne peut ni changer de page, ni lire l'application. */}
      <iframe ref={frame} src={url} title={title} sandbox="allow-scripts allow-forms allow-same-origin allow-popups" referrerPolicy="no-referrer" className="w-full rounded-2xl border" style={{ height, borderColor: "var(--p-line)", background: "#fff" }} />
      <a href={url} target="_blank" rel="noopener noreferrer" className="p-link text-[13px] flex items-center gap-1.5 self-start"><ExternalLink size={13} /> Le test ne s’affiche pas ? Ouvrez-le à part (votre résultat ne sera alors pas enregistré).</a>
    </div>
  );
}
