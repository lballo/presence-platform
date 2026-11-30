import { useState } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";

/**
 * Le bloc noir du défi. Le défi reste personnel (Laura, 30 nov. 2026) : « Relever le défi » ouvre une note privée, que
 * personne d'autre ne lit, et le défi est marqué relevé. Le miel est crédité la première fois, une seule fois.
 */
export function ChallengeBlock({ lessonId, text, title, doneAt, note, honey, preview }: {
  lessonId: number; text: string; title: string; doneAt: Date | string | null; note?: string; honey: number; preview?: boolean;
}) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(note ?? "");
  const save = trpc.courses.saveChallenge.useMutation({
    onSuccess: (r, v) => {
      setOpen(false);
      utils.courses.lesson.invalidate({ id: lessonId }); utils.chemin.honey.invalidate({ lessonId });
      if (v.done) toast.success(r.honey ? `Défi relevé · +${r.honey} miel` : "Défi relevé");
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <section className="pf-black p-7 sm:p-9 flex flex-col gap-4" aria-label={title}>
      <span className="pf-label pf-label-rose">{title}</span>
      <p className="pf-serif text-[24px] leading-snug whitespace-pre-line">{text}</p>
      {doneAt && !open ? (
        <div className="flex flex-col gap-3">
          <span className="flex items-center gap-2 text-[13px]"><Check size={16} style={{ color: "var(--pf-gold)" }} /> Défi relevé</span>
          {note && <p className="text-[14px] pf-light whitespace-pre-line" style={{ color: "#d9cfc6" }}>{note}</p>}
          <button type="button" className="pf-link self-start text-[12.5px]" style={{ color: "#d9cfc6" }} onClick={() => { setDraft(note ?? ""); setOpen(true); }}>{note ? "Modifier ma note" : "Ajouter une note"}</button>
        </div>
      ) : !open ? (
        <button type="button" className="pf-btn pf-btn-red self-start" disabled={preview} onClick={() => setOpen(true)}>Relever le défi{honey ? ` · +${honey} miel` : ""}</button>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate({ lessonId, done: true, note: draft }); }}>
          <textarea className="pf-field" rows={4} maxLength={4000} autoFocus value={draft}
            onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)} onChange={(e) => setDraft(e.target.value)}
            placeholder="Ce que vous avez fait, ce que vous avez ressenti (facultatif)" aria-label="Ma note sur le défi" />
          <span className="flex flex-wrap gap-3">
            <button type="submit" className="pf-btn pf-btn-red" disabled={save.isPending}>{doneAt ? "Enregistrer" : "J’ai relevé le défi"}</button>
            <button type="button" className="pf-btn pf-btn-white" onClick={() => setOpen(false)}>Annuler</button>
          </span>
        </form>
      )}
      <p className="text-[12.5px] pf-muted">Votre note reste privée : personne d’autre ne la lit.</p>
    </section>
  );
}
