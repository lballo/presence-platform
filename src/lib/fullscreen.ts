import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

type FsDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };
type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

const fullscreenElement = () => document.fullscreenElement ?? (document as FsDocument).webkitFullscreenElement ?? null;

/**
 * Passer un test ou un exercice en plein écran, sans le menu de Présence. Le plein écran du navigateur d'abord ;
 * là où il n'existe pas (iPhone), la zone couvre la page. C'est toujours le même élément qui grandit : le cadre
 * n'est jamais rechargé, rien de ce qui est en cours n'est perdu. Échap ou « Réduire » pour revenir.
 */
export function useFullscreen() {
  const ref = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"off" | "native" | "overlay">("off");
  // Ce que la personne a demandé en dernier : une réponse tardive du navigateur ne va jamais contre
  const wanted = useRef(false);

  // Sortie par Échap ou par le navigateur : la page suit
  useEffect(() => {
    const onChange = () => {
      if (fullscreenElement()) return;
      setMode((m) => { if (m !== "native") return m; wanted.current = false; return "off"; });
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
    };
  }, []);

  // Le repli couvre la page : la page dessous ne défile plus, Échap ferme
  useEffect(() => {
    if (mode !== "overlay") return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { wanted.current = false; setMode("off"); } };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = before; window.removeEventListener("keydown", onKey); };
  }, [mode]);

  const enter = useCallback(() => {
    const el = ref.current as FsElement | null;
    if (!el) return;
    wanted.current = true;
    // Tout de suite, la zone couvre la page et masque le menu ; le plein écran du navigateur, s'il est permis, vient ensuite
    setMode("overlay");
    const request = el.requestFullscreen ?? el.webkitRequestFullscreen;
    if (!request || document.fullscreenEnabled === false) return;
    // Demandé pendant le clic lui-même : certains navigateurs refusent sinon
    let asked: Promise<void> | void;
    try { asked = request.call(el); } catch { return; }
    Promise.resolve(asked)
      .then(() => {
        if (wanted.current) { setMode("native"); return; }
        const d = document as FsDocument;
        if (fullscreenElement()) void (d.exitFullscreen ?? d.webkitExitFullscreen)?.call(d);
      })
      .catch(() => { /* refusé : la zone reste sur la page */ });
  }, []);

  const leave = useCallback(() => {
    wanted.current = false;
    const d = document as FsDocument;
    if (fullscreenElement()) void (d.exitFullscreen ?? d.webkitExitFullscreen)?.call(d);
    setMode("off");
  }, []);

  const full = mode !== "off";
  // Les deux modes ont la même mise en page : toute la fenêtre, au fond de la page, défilement à l'intérieur
  const style: CSSProperties | undefined = full
    ? { position: "fixed", inset: 0, zIndex: 100, width: "100%", height: "100dvh", background: "var(--p-bg)", overflowY: "auto", display: "flex", flexDirection: "column" }
    : undefined;
  return { ref, full, enter, leave, style };
}
