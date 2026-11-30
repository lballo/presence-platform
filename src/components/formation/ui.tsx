import { useEffect, type ReactNode } from "react";
import { pillarBg, pillarDark } from "@/lib/formation";


/** Une page formation : la charte claire, et la zone de contenu en blanc tant qu'elle est ouverte. */
export function PfPage({ children, className = "" }: { children: ReactNode; className?: string }) {
  useEffect(() => {
    document.documentElement.classList.add("pf-on");
    return () => document.documentElement.classList.remove("pf-on");
  }, []);
  return <div className={`pf pf-page ${className}`}>{children}</div>;
}

/**
 * La couverture 4/3 d'un module ou d'une formation. Sans photo : un emplacement vide, de la couleur du pilier,
 * que Laura remplira avec ses vraies photos (aucune image générée). Le pilier en étiquette, jamais un numéro.
 */
export function Cover({ axis, url, label, children, className = "", style }: { axis?: string | null; url?: string | null; label?: ReactNode; children?: ReactNode; className?: string; style?: React.CSSProperties }) {
  const dark = pillarDark(axis);
  return (
    <div className={`pf-cover ${dark ? "pf-cover-dark" : ""} ${className}`} style={{ background: pillarBg(axis), color: dark ? "#F4EFE9" : "#6F655C", ...style }}>
      {url ? <img src={url} alt="" loading="lazy" /> : <span className="pf-cover-hint">[Photo de couverture]</span>}
      {label && <span className="pf-tag pf-label">{label}</span>}
      {children}
    </div>
  );
}



/** La barre de progression rouge. */
export function Bar({ value, total, gold, className = "" }: { value: number; total: number; gold?: boolean; className?: string }) {
  const pct = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return <div className={`pf-bar ${gold ? "pf-bar-gold" : ""} ${className}`} role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={value}><span style={{ width: `${pct}%` }} /></div>;
}

/** La progression d'un module en segments, un par leçon. */
export function Segments({ done }: { done: boolean[] }) {
  return (
    <div className="flex gap-1.5" aria-label={`${done.filter(Boolean).length} leçons sur ${done.length}`}>
      {done.map((d, i) => <span key={i} className="flex-1 h-[3px]" style={{ background: d ? "var(--pf-red)" : "var(--pf-line)" }} />)}
    </div>
  );
}
