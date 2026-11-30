import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { lessonUrl } from "@/lib/formation";
import { EspaceShell, EspaceTitle } from "./EspaceShell";
import { since } from "@/lib/espace";

/** Les commentaires des membres sur toutes les leçons : ceux à lire d'abord, ou tous. Répondre se fait dans la leçon. */
export default function EspaceCommentaires() {
  const [unreadOnly, setUnreadOnly] = useState(true);
  const q = trpc.creatrice.comments.useQuery({ unreadOnly });
  const utils = trpc.useUtils();
  const read = trpc.creatrice.markRead.useMutation({ onSuccess: () => utils.creatrice.invalidate(), onError: (e) => toast.error(e.message) });
  const items = q.data?.items ?? [];
  const unread = unreadOnly ? items : items.filter((c) => !c.read && !c.author.endsWith("(vous)"));
  return (
    <EspaceShell>
      <EspaceTitle over="Espace créatrice" title="Commentaires" actions={unread.length > 1 ? <button type="button" className="pf-btn pf-btn-line" disabled={read.isPending} onClick={() => read.mutate({ ids: unread.map((c) => c.id) })}>Tout marquer comme lu</button> : undefined} />
      <div className="flex gap-2 -mt-4">
        <button type="button" className="pf-pill" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>À lire</button>
        <button type="button" className="pf-pill" aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>Tous</button>
      </div>
      <div className="max-w-[860px] -mt-4">
        {q.isLoading && <p className="pf-muted">Chargement…</p>}
        {q.data && !items.length && <p className="py-4 text-[14px] pf-light pf-muted" style={{ borderTop: "1px solid var(--pf-line)" }}>{unreadOnly ? "Tout est lu." : "Aucun commentaire pour l’instant."}</p>}
        {items.map((c) => {
          const isRead = "read" in c ? c.read : false;
          return (
            <div key={c.id} className="flex gap-3.5 py-4" style={{ borderTop: "1px solid var(--pf-line)", opacity: !unreadOnly && isRead ? 0.75 : 1 }}>
              <div aria-hidden="true" className="flex-[0_0_34px] h-[34px] rounded-full flex items-center justify-center text-[11px] font-medium" style={{ background: "var(--pf-s3)" }}>{c.initials}</div>
              <div className="flex-1 min-w-0">
                <div className="text-[12px] pf-muted"><span className="font-medium" style={{ color: "var(--pf-ink)" }}>{c.author}</span> · {c.where} · {since(c.createdAt)}{c.isReply ? " · réponse" : ""}{c.privateToCoach ? " · pour vous seule" : ""}</div>
                <p className="mt-1 mb-2 text-[14px] pf-light leading-relaxed whitespace-pre-line">{c.body}</p>
                <div className="flex gap-[18px] text-[12px]">
                  {c.moduleId && <Link to={`${lessonUrl(c.moduleId, c.lessonId)}#commentaires`} style={{ color: "var(--pf-red)" }}>Répondre</Link>}
                  {(unreadOnly || !isRead) && !c.author.endsWith("(vous)") && <button type="button" className="p-0 border-0 bg-transparent text-[12px] pf-muted cursor-pointer" disabled={read.isPending} onClick={() => read.mutate({ ids: [c.id] })}>Marquer comme lu</button>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </EspaceShell>
  );
}
