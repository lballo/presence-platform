import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";
import { trpc } from "@/providers/trpc";
import { ESPACE_MENU, since } from "@/lib/espace";

/**
 * L'Espace créatrice (maquette de Laura, 30 nov. 2026) : un en-tête noir « Présence · Espace créatrice », le menu à gauche,
 * toujours en clair. Réservé aux administrateurs : CreatorLayout le vérifie avant d'afficher quoi que ce soit.
 */
/** L'état de la liaison avec Notion, dans l'en-tête noir. */
function SyncState() {
  const st = trpc.build.status.useQuery(undefined, { refetchInterval: 60_000 });
  const d = st.data;
  if (!d) return null;
  const last = d.lastSync;
  const text = !d.notionReady ? "Notion n’est pas relié" : d.running ? "Synchronisation en cours…" : last?.status === "erreur" ? "Dernière synchro en erreur" : `Synchronisé avec Notion${last?.finishedAt ? ` · ${since(last.finishedAt)}` : ""}`;
  const dot = !d.notionReady || last?.status === "erreur" ? "#E8A49C" : "#B9AEA3";
  return <span className="text-[12px] font-light" style={{ color: "#B9AEA3" }}><span style={{ color: dot }}>●</span> {text}</span>;
}

export function EspaceShell({ children, label = "Espace créatrice", crumbs }: { children: ReactNode; label?: string; crumbs?: ReactNode }) {
  return (
    <div className="pf min-h-screen" style={{ background: "#fff" }}>
      <header style={{ background: "var(--pf-black)", color: "#F4EFE9" }}>
        <div className="flex flex-wrap items-center gap-6 px-8 py-3.5">
          <Link to="/" title="Retour à l’accueil" className="no-underline" style={{ fontFamily: "var(--pf-serif)", fontSize: 24, fontWeight: 500, color: "#F4EFE9" }}>
            Présence <span className="pf-label ml-1.5" style={{ fontSize: 10, letterSpacing: "0.18em", color: "var(--pf-rose)" }}>{label}</span>
          </Link>
          <div className="flex-1 text-[12px] font-light min-w-0" style={{ color: "#B9AEA3" }}>{crumbs}</div>
          <SyncState />
          <Link to="/parcours/formations" className="pf-label no-underline px-[18px] py-2.5" style={{ border: "1px solid #5A534D", color: "#F4EFE9" }}>Voir côté membre</Link>
        </div>
      </header>
      <div className="flex flex-wrap items-start">
        <nav aria-label="Espace créatrice" className="box-border min-h-screen py-8 text-[13px] flex-[1_1_220px] max-w-[240px]" style={{ borderRight: "1px solid var(--pf-line)", background: "var(--pf-s1)" }}>
          {ESPACE_MENU.map((m) => (
            <NavLink key={m.to} to={m.to} end={m.end} className="block px-7 py-[11px] no-underline"
              style={({ isActive }) => (isActive ? { color: "var(--pf-ink)", background: "var(--pf-s3)", fontWeight: 500 } : { color: "var(--pf-muted)" })}>
              {m.label}
            </NavLink>
          ))}
          <Link to="/admin" className="block px-7 py-[11px] mt-6 no-underline text-[12px]" style={{ color: "var(--pf-muted)" }}>Administration du réseau →</Link>
        </nav>
        <main className="min-w-0 flex flex-col gap-11 px-6 lg:px-14 pt-12 pb-24 flex-[999_1_640px]">{children}</main>
      </div>
    </div>
  );
}

/** Le haut d'une page : le petit libellé, le grand titre, les boutons à droite. */
export function EspaceTitle({ over, title, actions }: { over: ReactNode; title: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between items-end gap-5">
      <div>
        <div className="pf-label pf-muted">{over}</div>
        <h1 className="mt-2.5" style={{ fontSize: 56 }}>{title}</h1>
      </div>
      {actions && <div className="flex flex-wrap gap-2.5">{actions}</div>}
    </div>
  );
}

/** Une page pas encore construite : dite simplement, sans faux contenu. */
export function EspaceBientot({ title, text }: { title: string; text: string }) {
  return (
    <EspaceShell>
      <EspaceTitle over="Espace créatrice" title={title} />
      <p className="pf-muted pf-light max-w-[560px]">{text}</p>
    </EspaceShell>
  );
}
