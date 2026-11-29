import { useState } from "react";
import { Link } from "react-router";
import { ArrowLeft, PanelLeftClose, Plus } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { Brand } from "@/components/Layout";
import { axisColor } from "@/lib/experiences";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { AddLesson, shownType, TypeTile } from "./Outline";
import { PART_GROUPS, type PartKey } from "./labels";
import { ProlongerPicker } from "./Prolonger";

type Module = RouterOutputs["build"]["module"];
type Lesson = Module["parts"]["presentation"][number];

const groups = (m: Module) => PART_GROUPS.map((g) => ({ ...g, lessons: m.parts[g.key || "sans"] as Lesson[] })).filter((g) => g.key || g.lessons.length);

/** Le bandeau de la brique, à gauche de l'expérience : on passe d'une expérience à l'autre sans repasser par la fiche du module. */
export function ModulePanel({ m, currentLesson, onHide }: { m: Module | undefined; currentLesson?: number; onHide?: () => void }) {
  const me = trpc.members.me.useQuery();
  const [adding, setAdding] = useState<PartKey | null>(null);
  const all = m ? groups(m).flatMap((g) => g.lessons) : [];
  const totalMin = all.reduce((n, l) => n + (l.durationMin ?? 0), 0);
  return (
    <div className="flex flex-col flex-1 px-5 pt-7 pb-6">
      <div className="flex items-center justify-between gap-2">
        <Link to="/" title="Retour à l’accueil" aria-label="Présence, retour à l’accueil" className="no-underline" style={{ color: "var(--p-ink)" }}><Brand compact /></Link>
        {onHide && <button type="button" aria-label="Masquer la brique" title="Masquer la brique" className="cr-icon hidden lg:inline-flex" style={{ color: "var(--p-ink-2)" }} onClick={onHide}><PanelLeftClose size={17} /></button>}
      </div>
      <Link to="/admin/createur" className="mt-7 inline-flex items-center gap-1.5 text-[12px] font-medium no-underline" style={{ color: "var(--p-accent)" }}><ArrowLeft size={14} /> Formations et modules</Link>
      {!m ? <p className="m-0 mt-6 text-[13px] p-muted">Chargement…</p> : (
        <>
          <p className="m-0 mt-4 text-[10px] font-semibold tracking-[0.16em]" style={{ color: axisColor(m.axis) }}>{[m.code, m.axis].filter(Boolean).join(" · ").toUpperCase()}</p>
          <Link to={`/admin/createur/modules/${m.id}`} className="mt-1.5 text-[18px] leading-[1.3] font-bold no-underline" style={{ color: "var(--p-ink)" }}>{m.name}</Link>
          <p className="m-0 mt-1.5 text-[12px] p-muted">{all.length} expérience{all.length > 1 ? "s" : ""}{totalMin ? ` · ${totalMin} min` : ""}</p>
          <span className="mt-2.5 self-start inline-flex items-center px-2.5 py-1 rounded-full text-[11px] p-muted" style={{ background: "var(--p-surface-2)" }} title={m.formations.map((f) => f.title).join(" · ")}>{m.formations.length === 1 ? m.formations[0].title.split(/\s*:\s*/)[0] : m.formations.length ? `Dans ${m.formations.length} formations` : "Dans aucune formation"}</span>
          <nav aria-label="Les expériences de la brique" className="mt-5 flex flex-col gap-1.5">
            {groups(m).map((g) => (
              <div key={g.key || "sans"} className="border-t pt-3 pb-1.5" style={{ borderColor: "var(--p-line)" }}>
                <span className="block px-0.5 py-1 text-[13px] font-semibold" style={g.key === "experience" ? { color: "var(--p-gold)" } : undefined}>{g.key === "experience" && g.lessons.length > 1 ? `L’expérience · ${g.lessons.length} principales` : g.label}</span>
                <div className="mt-1 flex flex-col gap-0.5">
                  {g.lessons.map((l) => {
                    const on = l.id === currentLesson;
                    return (
                      <Link key={l.id} to={`/admin/createur/experiences/${l.id}`} aria-current={on ? "page" : undefined} className="flex items-center gap-2.5 rounded-[10px] p-2 no-underline" style={on ? { background: "var(--p-accent-soft)", color: "var(--p-accent)" } : { color: "var(--p-ink)" }}>
                        <TypeTile type={shownType(l)} size={28} />
                        <span className="flex-1 min-w-0"><span className={`block text-[12px] leading-[1.35] ${on ? "font-semibold" : "font-medium"}`}>{l.title}</span><span className="block mt-px text-[10px] p-muted">{[l.durationMin ? `${l.durationMin} min` : "", l.status === "publie" ? "" : l.status === "relecture" ? "En relecture" : "Brouillon"].filter(Boolean).join(" · ")}</span></span>
                      </Link>
                    );
                  })}
                  {g.key === "presentation" && (m.parts.experience[0]
                    ? <Link to={`/admin/createur/experiences/${m.parts.experience[0].id}#presentation`} className="self-start flex items-center gap-1.5 p-2 text-[12px] no-underline" style={{ color: "var(--p-accent)" }}>Écrire la présentation</Link>
                    : <span className="p-2 text-[11px] p-muted">S’écrit dans l’expérience principale.</span>)}
                  {g.key === "experience" && <button type="button" className="self-start flex items-center gap-1.5 p-2 text-[12px] p-muted" onClick={() => setAdding(g.key)}><Plus size={13} /> Ajouter</button>}
                  {g.key === "prolonger" && <ProlongerPicker m={m} compact exclude={currentLesson} onCreate={() => setAdding("prolonger")} />}
                </div>
              </div>
            ))}
          </nav>
          <AddLesson module={m} part={adding} onClose={() => setAdding(null)} />
        </>
      )}
      {me.data && <div className="mt-auto pt-7"><div className="flex items-center gap-3 border-t pt-5" style={{ borderColor: "var(--p-line)" }}><Avatar m={me.data} size={36} /><span className="flex flex-col min-w-0"><span className="text-[14px] font-medium truncate">{me.data.firstName} {me.data.lastName}</span><span className="text-[12px] p-muted">Espace créateur</span></span></div></div>}
    </div>
  );
}

/** La partie et le rang de l'expérience, pour le haut du document, et ses voisines dans la brique pour le bas. */
export function lessonPlace(m: Module | undefined, lessonId: number) {
  if (!m) return null;
  const flat = groups(m).flatMap((g) => g.lessons.map((l, li) => ({ l, g, li })));
  const i = flat.findIndex((x) => x.l.id === lessonId);
  if (i < 0) return null;
  const here = flat[i];
  return { part: `${m.name.toUpperCase()} · ${here.g.label.toUpperCase()}`, position: `${here.li + 1} sur ${here.g.lessons.length}`, prev: flat[i - 1]?.l ?? null, next: flat[i + 1]?.l ?? null };
}
