import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/providers/trpc";

/**
 * Renommer et supprimer une formation ou un module, depuis leur carte ou leur page (Laura, 30 nov. 2026).
 * Tout passe par Notion : la page est renommée ou part à sa corbeille, puis l'application relit.
 */

type CourseRef = { id: number; title: string; participants?: number };
type ModuleRef = { id: number; title: string; name: string; displayName?: string; lessonCount: number; formations: { title: string }[] };

const field = "flex flex-col gap-1 text-[13px] p-muted";
const actions = "flex flex-wrap justify-end gap-2 pt-1";

export function RenameCourse({ c, open, onClose }: { c: CourseRef; open: boolean; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [title, setTitle] = useState(c.title);
  const rename = trpc.build.renameCourse.useMutation({
    onSuccess: async () => { await utils.build.invalidate(); onClose(); toast.success("Formation renommée dans Notion"); },
    onError: (e) => toast.error(e.message, { duration: 8000 }),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); else setTitle(c.title); }}>
      <DialogContent className="sm:max-w-[480px]" aria-describedby={undefined}>
        <DialogTitle className="serif text-[28px] font-normal">Renommer la formation</DialogTitle>
        <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); if (title.trim() && title.trim() !== c.title) rename.mutate({ id: c.id, title }); }}>
          <label className={field}><span>Titre</span><input className="p-field" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <span className={actions}><button type="button" className="p-btn-outline p-btn-sm" onClick={onClose}>Annuler</button><button type="submit" className="p-btn-primary p-btn-sm" disabled={!title.trim() || title.trim() === c.title || rename.isPending}>{rename.isPending ? "Écriture dans Notion…" : "Renommer"}</button></span>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Une formation a des participants : on écrit SUPPRIMER pour confirmer, comme dans sa page. */
export function DeleteCourse({ c, open, onClose, home }: { c: CourseRef; open: boolean; onClose: () => void; home?: boolean }) {
  const utils = trpc.useUtils();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const remove = trpc.build.archiveCourse.useMutation({
    onSuccess: () => { utils.build.invalidate(); onClose(); toast.success("Formation supprimée, à la corbeille de Notion"); if (home) navigate("/admin/createur"); },
    onError: (e) => toast.error(e.message, { duration: 8000 }),
  });
  const n = c.participants ?? 0;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { onClose(); setTyped(""); } }}>
      <DialogContent className="sm:max-w-[500px]" aria-describedby={undefined}>
        <DialogTitle className="serif text-[28px] font-normal">Supprimer la formation</DialogTitle>
        <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); if (typed === "SUPPRIMER") remove.mutate({ id: c.id }); }}>
          <p className="m-0 text-[14.5px] leading-relaxed">« {c.title} » part à la corbeille de Notion{n ? ` et disparaît pour ${n} participant${n > 1 ? "s" : ""}` : ""}. Ses modules et leurs expériences restent dans la bibliothèque. Les réponses des membres restent dans leur journal.</p>
          <label className={field}><span>Écrivez SUPPRIMER pour confirmer</span><input className="p-field" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
          <span className={actions}><button type="button" className="p-btn-outline p-btn-sm" onClick={onClose}>Annuler</button><button type="submit" className="p-btn-primary p-btn-sm" disabled={typed !== "SUPPRIMER" || remove.isPending}>{remove.isPending ? "Suppression…" : "Supprimer la formation"}</button></span>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RenameModule({ m, open, onClose }: { m: ModuleRef; open: boolean; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [f, setF] = useState({ title: m.title, displayName: m.displayName ?? "" });
  const rename = trpc.build.renameModule.useMutation({
    // On attend la relecture : la fiche du module repart du nouveau nom, sans risque de réécrire l'ancien
    onSuccess: async () => { await utils.build.invalidate(); onClose(); toast.success("Module renommé dans Notion"); },
    onError: (e) => toast.error(e.message, { duration: 8000 }),
  });
  const changed = f.title.trim() !== m.title || f.displayName.trim() !== (m.displayName ?? "");
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); else setF({ title: m.title, displayName: m.displayName ?? "" }); }}>
      <DialogContent className="sm:max-w-[480px]" aria-describedby={undefined}>
        <DialogTitle className="serif text-[28px] font-normal">Renommer le module</DialogTitle>
        <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); if (f.title.trim() && changed) rename.mutate({ id: m.id, ...f }); }}>
          <label className={field}><span>Nom du module</span><input className="p-field" autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
          <label className={field}><span>Nom affiché à la personne</span><input className="p-field" value={f.displayName} placeholder={f.title} onChange={(e) => setF({ ...f, displayName: e.target.value })} /><span className="text-[11.5px]">Laissé vide, le nom du module s’affiche.</span></label>
          <span className={actions}><button type="button" className="p-btn-outline p-btn-sm" onClick={onClose}>Annuler</button><button type="submit" className="p-btn-primary p-btn-sm" disabled={!f.title.trim() || !changed || rename.isPending}>{rename.isPending ? "Écriture dans Notion…" : "Renommer"}</button></span>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Un module encore dans une formation ne se supprime pas : son retrait décalerait le calendrier des membres. */
export function DeleteModule({ m, open, onClose, home }: { m: ModuleRef; open: boolean; onClose: () => void; home?: boolean }) {
  const utils = trpc.useUtils();
  const navigate = useNavigate();
  const remove = trpc.build.archiveModule.useMutation({
    onSuccess: () => { utils.build.invalidate(); onClose(); toast.success("Module supprimé, à la corbeille de Notion"); if (home) navigate("/admin/createur"); },
    onError: (e) => toast.error(e.message, { duration: 10000 }),
  });
  const used = m.formations.length > 0;
  const n = m.lessonCount;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-[500px]" aria-describedby={undefined}>
        <DialogTitle className="serif text-[28px] font-normal">Supprimer le module</DialogTitle>
        {used ? (
          <>
            <p className="m-0 text-[14.5px] leading-relaxed">« {m.name} » est encore dans {m.formations.length > 1 ? "ces formations" : "la formation"} {m.formations.map((f) => `« ${f.title} »`).join(", ")}. Retirez-le d’abord de la formation : son retrait décale le calendrier des membres.</p>
            <span className={actions}><button type="button" className="p-btn-outline p-btn-sm" onClick={onClose}>Fermer</button></span>
          </>
        ) : (
          <>
            <p className="m-0 text-[14.5px] leading-relaxed">« {m.name} »{n ? ` et ${n > 1 ? `ses ${n} expériences partent` : "son expérience partent"}` : " part"} à la corbeille de Notion. Les réponses des membres restent dans leur journal.</p>
            <span className={actions}><button type="button" className="p-btn-outline p-btn-sm" onClick={onClose}>Annuler</button><button type="button" className="p-btn-primary p-btn-sm" disabled={remove.isPending} onClick={() => remove.mutate({ id: m.id })}>{remove.isPending ? "Suppression…" : "Supprimer le module"}</button></span>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
