import { useState } from "react";
import { Link, useParams } from "react-router";
import { Check, ExternalLink, Eye, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AXES, axisColor } from "@/lib/experiences";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { Select } from "../shared";
import { CreatorShell } from "./CreatorShell";
import { NotionConflict, useLeaveWarning } from "./EditorParts";
import { notionUrl } from "./labels";
import { DeleteModule, RenameModule } from "./ManageDialogs";
import { Outline } from "./Outline";

type Module = RouterOutputs["build"]["module"];
type Axis = "Enracinement" | "Souveraineté" | "Singularité" | "Expression";

/** Un module de la bibliothèque : sa fiche (ce que la personne lit en haut de sa brique), puis ses expériences en trois parties. */
export default function BuildModule() {
  const id = Number(useParams().moduleId);
  const q = trpc.build.module.useQuery({ id }, { retry: false, refetchOnWindowFocus: false });
  const [revision, setRevision] = useState(0);
  const [managing, setManaging] = useState<"rename" | "delete" | null>(null);
  const crumbs = [{ label: "Formations et modules", to: "/admin/createur" }];
  if (!q.data) return <CreatorShell crumbs={crumbs}><p className="p-muted text-center py-16 m-0">{q.isLoading ? "Chargement…" : (q.error?.message ?? "Module introuvable")}</p></CreatorShell>;
  const m = q.data;
  return (
    <CreatorShell crumbs={[...crumbs, { label: m.name }]} actions={<Link to={`/parcours/experiences/${m.id}`} className="cr-btn"><Eye size={16} /> Aperçu de la brique</Link>}>
      <main className="w-full max-w-[1250px] mx-auto px-3 sm:px-6 lg:px-10 pt-7 pb-14 flex flex-wrap gap-7 items-start">
        <div className="flex-[999_1_560px] min-w-0 flex flex-col gap-8">
          <div>
            <p className="m-0 mb-2 text-[12px] font-semibold tracking-[0.14em]" style={{ color: axisColor(m.axis) }}>{[m.code, m.axis].filter(Boolean).join(" · ").toUpperCase()}</p>
            <h1 className="m-0 text-[30px] leading-9">{m.name}</h1>
            {m.name !== m.title && <p className="m-0 mt-1 text-[14px] p-muted">{m.title}</p>}
          </div>
          <Fiche key={`${m.id}-${revision}`} m={m} onSaved={() => setRevision((r) => r + 1)} />
          <Outline m={m} />
        </div>
        <aside aria-label="Le module en un regard" className="flex-[1_1_200px] lg:max-w-[235px] lg:border-l lg:pl-6 pt-1 w-full flex flex-col gap-4 text-[13px]" style={{ borderColor: "var(--p-line)" }}>
          <h3 className="m-0 text-[14px]">Le module en un regard</h3>
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium">Dans les formations</span>
            {m.formations.length ? m.formations.map((f) => <Link key={f.id} to={`/admin/createur/${f.id}`} className="no-underline hover:underline" style={{ color: "var(--p-ink)" }}>{f.title}</Link>) : <span className="p-muted">Aucune pour l’instant. Un coaché peut tout de même le recevoir dans son parcours.</span>}
          </div>
          <p className="m-0 text-[12px] p-muted leading-snug">La personne ne voit jamais le code du module : seulement l’axe et le nom affiché.</p>
          <a href={notionUrl(m.notionPageId)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 no-underline p-muted"><ExternalLink size={14} /> Ouvrir dans Notion</a>
          <button type="button" className="self-start flex items-center gap-1.5 p-muted" onClick={() => setManaging("rename")}><Pencil size={14} /> Renommer le module</button>
          <button type="button" className="self-start flex items-center gap-1.5" style={{ color: "var(--p-accent-text)" }} onClick={() => setManaging("delete")}><Trash2 size={14} /> Supprimer le module</button>
        </aside>
        {managing && (() => {
          const ref = { id: m.id, title: m.title, name: m.name, displayName: m.displayName, lessonCount: Object.values(m.parts).flat().length, formations: m.formations };
          return managing === "rename"
            ? <RenameModule key={`r${revision}`} m={ref} open onClose={() => { setManaging(null); setRevision((r) => r + 1); }} />
            : <DeleteModule m={ref} open home onClose={() => setManaging(null)} />;
        })()}
      </main>
    </CreatorShell>
  );
}

/** La fiche du module : enregistrée dans Notion (base Modules Présence), puis relue ici. */
function Fiche({ m, onSaved }: { m: Module; onSaved: () => void }) {
  const utils = trpc.useUtils();
  const start = { code: m.code, axis: m.axis as Axis, title: m.title, displayName: m.displayName, intention: m.intention, steps: m.steps, takeaway: m.takeaway, minutes: m.minutes, problems: m.problems, objective: m.objective };
  const [f, setF] = useState(start);
  const [conflict, setConflict] = useState(false);
  const dirty = JSON.stringify(f) !== JSON.stringify(start);
  useLeaveWarning(dirty);
  const save = trpc.build.saveModule.useMutation({
    onSuccess: async () => { await utils.build.invalidate(); onSaved(); toast.success("Fiche enregistrée dans Notion"); },
    onError: (e) => { if (e.data?.code === "CONFLICT") setConflict(true); else toast.error(e.message, { duration: 8000 }); },
  });
  const field = "flex flex-col gap-1 text-[13px] p-muted";
  return (
    <section className="p-card p-4 sm:p-6 flex flex-col gap-4" aria-label="Fiche du module">
      {conflict && <NotionConflict onResolved={() => { setConflict(false); void utils.build.module.invalidate({ id: m.id }).then(onSaved); }} />}
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="m-0 text-[20px]">La fiche de la brique</h2><span className="text-[12px] p-muted">Ce que la personne lit en haut de sa brique</span></div>
      <div className="grid gap-3 sm:grid-cols-[110px_1fr]">
        <label className={field}><span>Code</span><input className="p-field" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
        <Select label="Axe" value={f.axis} onChange={(axis) => setF({ ...f, axis })} options={AXES.map((a): [Axis, string] => [a as Axis, a])} />
      </div>
      <label className={field}><span>Nom du module (dans Notion)</span><input className="p-field" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
      <label className={field}><span>Nom affiché à la personne</span><input className="p-field" value={f.displayName} placeholder={f.title} onChange={(e) => setF({ ...f, displayName: e.target.value })} /><span className="text-[11.5px]">Laissé vide, le nom du module s’affiche.</span></label>
      <label className={field}><span>Intention</span><textarea className="p-field" rows={2} value={f.intention} onChange={(e) => setF({ ...f, intention: e.target.value })} /></label>
      <p className="m-0 text-[12.5px] p-muted">« Ce que vous allez vivre », « Vous repartez avec » et la durée s’écrivent dans l’expérience principale de la brique : ils remplissent l’encadré de présentation.</p>
      <label className={field}><span>Objectif (pour vous)</span><textarea className="p-field" rows={2} value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} /></label>
      <label className={field}><span>Problématiques (séparées par des virgules)</span><input className="p-field" value={f.problems.join(", ")} onChange={(e) => setF({ ...f, problems: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} /></label>
      <span className="flex flex-wrap items-center gap-3">
        <button type="button" className="p-btn-primary p-btn-sm" disabled={!dirty || !f.title.trim() || save.isPending || conflict} onClick={() => save.mutate({ id: m.id, ...f })}><Check size={15} /> {save.isPending ? "Écriture dans Notion…" : "Enregistrer la fiche"}</button>
        {dirty && <button type="button" className="p-btn-ghost" onClick={() => setF(start)}>Annuler les changements</button>}
      </span>
    </section>
  );
}
