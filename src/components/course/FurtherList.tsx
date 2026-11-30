import { Link } from "react-router";
import { ArrowUpRight, Clock, Lock } from "lucide-react";

export type FurtherItem = { id: number; moduleId: number; title: string; durationMin: number | null; module: string; open: boolean };

/**
 * « Pour aller plus loin » : les expériences reliées dans Notion, de n'importe quel module (Laura, 30 nov. 2026).
 * Une expérience d'un module pas encore ouvert pour la personne reste visible, sans lien.
 */
export function FurtherList({ items, preview, titleClass }: { items: FurtherItem[]; preview?: boolean; titleClass: string }) {
  if (!items.length) return null;
  return (
    <section aria-labelledby="t-plus-loin" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <h2 id="t-plus-loin" className={titleClass}>Pour aller plus loin</h2>
        <p className="m-0 text-[14.5px] p-muted">D’autres expériences de Présence, quand vous voulez continuer.</p>
      </div>
      <ul className="list-none m-0 p-0 grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(260px, 100%), 1fr))" }}>
        {items.map((x) => {
          const body = (
            <>
              <span className="text-[12px] p-muted flex flex-wrap items-center gap-x-2">{x.module}{x.durationMin ? <span className="inline-flex items-center gap-1"><Clock size={12} /> {x.durationMin} min</span> : null}</span>
              <span className="serif text-[21px] leading-[1.2]">{x.title}</span>
              {x.open
                ? <span className="mt-auto inline-flex items-center gap-1 text-[14px] font-medium" style={{ color: "var(--p-accent-text)" }}>{preview ? "Aperçu" : "Découvrir"} <ArrowUpRight size={14} /></span>
                : <span className="mt-auto inline-flex items-center gap-1.5 text-[13px] p-faint"><Lock size={13} /> S’ouvrira dans votre parcours</span>}
            </>
          );
          const card = "h-full p-[18px] flex flex-col gap-2 rounded-[18px] border no-underline";
          return (
            <li key={x.id}>
              {x.open && !preview
                ? <Link to={`/parcours/experiences/${x.moduleId}/${x.id}`} className={`${card} hover:brightness-[.98]`} style={{ borderColor: "var(--p-line)", background: "var(--p-surface)", color: "var(--p-ink)" }}>{body}</Link>
                : <div className={card} style={{ borderColor: "var(--p-line)", background: "var(--p-surface)", color: "var(--p-ink)", opacity: x.open ? 1 : 0.7 }}>{body}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
