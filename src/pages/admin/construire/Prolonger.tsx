import { Link } from "react-router";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";

type Module = RouterOutputs["build"]["module"];
type Lesson = Module["parts"]["presentation"][number];

const PLACE: Record<"presentation" | "sans", string> = { presentation: "ancienne fiche Présentation", sans: "sans place" };

/**
 * Les expériences du même module qui ne sont dans aucune partie (ou dans une ancienne fiche « Présentation »).
 * L'expérience principale n'y est jamais : elle change de place depuis sa propre fiche, pas par erreur depuis cette liste.
 */
function prolongerCandidates(m: Module, exclude?: number): (Lesson & { from: string })[] {
  return (["sans", "presentation"] as const).flatMap((k) => m.parts[k].filter((l) => l.id !== exclude).map((l) => ({ ...l, from: PLACE[k] })));
}

/**
 * « Pour prolonger » : on choisit parmi les expériences qui existent déjà dans le même module (base Expériences de Notion),
 * dans une liste déroulante. L'expérience choisie passe à la fin de « Pour prolonger » ; Notion suit (partie et ordre).
 */
export function ProlongerPicker({ m, exclude, onCreate, compact }: { m: Module; exclude?: number; onCreate?: () => void; compact?: boolean }) {
  const utils = trpc.useUtils();
  const move = trpc.build.reorderLessons.useMutation({
    onSuccess: async () => { await Promise.all([utils.build.module.invalidate({ id: m.id }), utils.build.lesson.invalidate()]); },
    onError: (e) => toast.error(e.message, { duration: 8000 }),
  });
  const candidates = prolongerCandidates(m, exclude);
  const add = (id: number) => {
    const l = candidates.find((x) => x.id === id);
    if (!l) return;
    move.mutate({ moduleId: m.id, part: "prolonger", lessonIds: [...m.parts.prolonger.map((x) => x.id), id] }, { onSuccess: () => toast.success(`« ${l.title} » est dans Pour prolonger`) });
  };
  return (
    <div className={`flex flex-col ${compact ? "gap-1 px-2 py-1" : "gap-1.5"}`}>
      <label className="flex flex-col gap-1">
        <span className="sr-only">Ajouter une expérience du module à Pour prolonger</span>
        <select className={`w-full rounded-lg border cursor-pointer disabled:cursor-default ${compact ? "h-8 px-2 text-[12px]" : "h-9 px-2.5 text-[13px]"}`} style={{ borderColor: "var(--p-line)", background: "var(--p-surface-2)", color: "var(--p-ink)" }}
          value="" disabled={move.isPending || !candidates.length} onChange={(e) => { if (e.target.value) add(Number(e.target.value)); }}>
          <option value="">{move.isPending ? "Ajout dans Notion…" : candidates.length ? "Ajouter une expérience du module…" : "Aucune autre expérience dans ce module"}</option>
          {candidates.map((l) => <option key={l.id} value={l.id}>{l.title} · {l.from}</option>)}
        </select>
      </label>
      {onCreate && <button type="button" className={`self-start flex items-center gap-1.5 p-muted ${compact ? "text-[11px] px-0.5" : "text-[12px]"}`} onClick={onCreate}><Plus size={12} /> Créer une nouvelle expérience</button>}
    </div>
  );
}

/** Dans la fiche de l'expérience principale : ce qui la prolonge, à retirer d'un clic, et la liste pour en ajouter. */
export function ProlongerSection({ m, current, onCreate }: { m: Module; current: number; onCreate?: () => void }) {
  const utils = trpc.useUtils();
  const out = trpc.build.reorderLessons.useMutation({
    onSuccess: async () => { await Promise.all([utils.build.module.invalidate({ id: m.id }), utils.build.lesson.invalidate()]); toast.success("Retirée de Pour prolonger : elle reste dans le module, sans place"); },
    onError: (e) => toast.error(e.message, { duration: 8000 }),
  });
  const list = m.parts.prolonger;
  return (
    <section className="flex flex-col mt-7" aria-labelledby="pour-prolonger">
      <div className="px-2"><h2 id="pour-prolonger" className="cr-doc-h">Pour prolonger</h2><p className="m-0 mt-0.5 mb-3 text-[12px] p-muted">Les expériences du même module proposées après celle-ci, dans cet ordre. Choisissez-les dans la liste.</p></div>
      <ul className="list-none m-0 p-0 px-2 flex flex-col gap-1.5">
        {list.map((l, i) => (
          <li key={l.id} className="flex items-center gap-2.5 rounded-[10px] border px-3 py-2" style={{ borderColor: "var(--p-line)" }}>
            <span className="text-[12px] p-muted w-5 flex-none">{i + 1}.</span>
            <Link to={`/admin/createur/experiences/${l.id}`} className="flex-1 min-w-0 text-[14px] font-medium no-underline" style={{ color: "var(--p-ink)" }}>{l.title}<span className="block text-[11px] font-normal p-muted">{[l.durationMin ? `${l.durationMin} min` : "", l.status === "publie" ? "Publiée" : l.status === "relecture" ? "En relecture" : "Brouillon"].filter(Boolean).join(" · ")}</span></Link>
            <button type="button" aria-label={`Retirer « ${l.title} » de Pour prolonger`} title="Retirer de Pour prolonger" className="cr-icon flex-none" disabled={out.isPending}
              onClick={() => out.mutate({ moduleId: m.id, part: "", lessonIds: [...m.parts.sans.map((x) => x.id), l.id] })}><X size={15} /></button>
          </li>
        ))}
        {!list.length && <li className="text-[13px] p-muted">Rien pour l’instant.</li>}
      </ul>
      <div className="px-2 mt-2.5 max-w-[420px]"><ProlongerPicker m={m} exclude={current} onCreate={onCreate} /></div>
    </section>
  );
}
