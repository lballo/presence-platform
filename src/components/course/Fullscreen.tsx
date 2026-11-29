import type { ReactNode } from "react";
import { Maximize2, Minimize2 } from "lucide-react";

/**
 * Les boutons et la barre du plein écran ; le passage lui-même est dans @/lib/fullscreen (useFullscreen).
 * « Plein écran » agrandit le test ou l'exercice jusqu'à masquer le menu de Présence ; « Réduire » le remet en place.
 */
export function FullscreenButton({ onClick, className = "" }: { onClick: () => void; className?: string }) {
  return <button type="button" className={`p-btn-outline p-btn-sm ${className}`} onClick={onClick} title="Agrandir jusqu’à masquer le menu de Présence"><Maximize2 size={14} /> Plein écran</button>;
}

/** En plein écran : le titre, ce qui se passe (enregistrement…) et la sortie, toujours visibles en haut. */
export function FullscreenBar({ title, status, onLeave }: { title: string; status?: ReactNode; onLeave: () => void }) {
  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 sm:px-6 py-2.5" style={{ background: "var(--p-bg)", borderBottom: "1px solid var(--p-line)" }}>
      <span className="font-semibold text-[15px] truncate min-w-0 flex-[1_1_200px]">{title}</span>
      <span className="flex items-center gap-3">
        {status && <span className="text-[13px] p-muted flex items-center gap-2">{status}</span>}
        <button type="button" className="p-btn-outline p-btn-sm" onClick={onLeave} title="Revenir à la page (touche Échap)"><Minimize2 size={14} /> Réduire</button>
      </span>
    </div>
  );
}
