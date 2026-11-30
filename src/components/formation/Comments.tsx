import { useState } from "react";
import { Heart } from "lucide-react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";

type C = RouterOutputs["chemin"]["comments"]["comments"][number];
type R = C["replies"][number];

const ago = (d: Date | string) => {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return "à l’instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  const days = Math.floor(s / 86400);
  if (days === 1) return "hier";
  if (days < 30) return `il y a ${days} jours`;
  return new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
};

function Avatar({ a }: { a: C["author"] }) {
  return a.photoUrl
    ? <img src={a.photoUrl} alt="" className="w-9 h-9 rounded-full object-cover flex-none" />
    : <span className="w-9 h-9 rounded-full flex-none flex items-center justify-center text-[11px] font-medium" style={{ background: a.coach ? "var(--pf-black)" : "var(--pf-s2)", color: a.coach ? "#fff" : "var(--pf-muted)" }}>{a.initials}</span>;
}

/**
 * Les commentaires d'une leçon (classique ou expérience) : réponses sur un niveau, tri Récents / Utiles,
 * « Visible seulement par Laura », badge Coach rouge sur les réponses de Laura.
 */
export function Comments({ lessonId, prompt = "Partagez votre ressenti ou une question sur cette leçon" }: { lessonId: number; prompt?: string }) {
  const utils = trpc.useUtils();
  const [sort, setSort] = useState<"recents" | "utiles">("recents");
  const [body, setBody] = useState("");
  const [priv, setPriv] = useState(false);
  const [shown, setShown] = useState(5);
  const q = trpc.chemin.comments.useQuery({ lessonId, sort });
  const refresh = () => { utils.chemin.comments.invalidate({ lessonId }); utils.chemin.module.invalidate(); };
  const add = trpc.chemin.comment.useMutation({ onSuccess: () => { setBody(""); setPriv(false); refresh(); toast.success(priv ? "Envoyé à Laura seulement" : "Commentaire publié"); }, onError: (e) => toast.error(e.message) });
  const total = q.data?.total ?? 0;
  const list = q.data?.comments ?? [];
  return (
    <section id="commentaires" className="flex flex-col gap-6 scroll-mt-24" aria-label="Commentaires">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2>Commentaires ({total})</h2>
        <span className="text-[13px] pf-muted flex gap-2">
          {(["recents", "utiles"] as const).map((s, i) => (
            <span key={s} className="flex gap-2">{i > 0 && <span aria-hidden="true">·</span>}<button type="button" className="pf-link" style={{ textDecoration: sort === s ? "underline" : "none", color: sort === s ? "var(--pf-ink)" : undefined }} onClick={() => setSort(s)}>{s === "recents" ? "Récents" : "Utiles"}</button></span>
          ))}
        </span>
      </div>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (body.trim()) add.mutate({ lessonId, body, privateToCoach: priv, parentId: null }); }}>
        <textarea className="pf-field" rows={3} maxLength={4000} placeholder={prompt} value={body} onChange={(e) => setBody(e.target.value)} aria-label="Votre commentaire" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="pf-check"><input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> Visible seulement par Laura</label>
          <button type="submit" className="pf-btn pf-btn-line pf-btn-sm" disabled={!body.trim() || add.isPending}>Publier</button>
        </div>
      </form>
      {q.isLoading && <p className="pf-muted text-[14px]">Chargement…</p>}
      {q.data && !list.length && <p className="pf-muted text-[14px] pf-light">Pas encore de commentaire. Le premier mot est souvent le plus précieux.</p>}
      <ul className="list-none m-0 p-0 flex flex-col">
        {list.slice(0, shown).map((c) => <Thread key={c.id} c={c} lessonId={lessonId} onChange={refresh} />)}
      </ul>
      {list.length > shown && <button type="button" className="pf-btn pf-btn-line pf-btn-sm self-start" onClick={() => setShown(shown + 10)}>Commentaires plus anciens</button>}
    </section>
  );
}

function Thread({ c, lessonId, onChange }: { c: C; lessonId: number; onChange: () => void }) {
  const [replying, setReplying] = useState(false);
  const [open, setOpen] = useState(c.replies.length <= 1);
  const [text, setText] = useState("");
  const reply = trpc.chemin.comment.useMutation({ onSuccess: () => { setText(""); setReplying(false); setOpen(true); onChange(); }, onError: (e) => toast.error(e.message) });
  return (
    <li className="py-5 flex flex-col gap-3" style={{ borderTop: "1px solid var(--pf-line)" }}>
      <Item c={c} onChange={onChange} onReply={() => setReplying(!replying)} />
      {c.replies.length > 0 && (open
        ? <ul className="list-none m-0 p-0 pl-12 flex flex-col gap-4">{c.replies.map((r) => <li key={r.id}><Item c={r} onChange={onChange} /></li>)}</ul>
        : <button type="button" className="pf-link text-[13px] pf-muted self-start ml-12" onClick={() => setOpen(true)}>Voir les {c.replies.length} réponses</button>)}
      {replying && (
        <form className="pl-12 flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) reply.mutate({ lessonId, parentId: c.id, body: text, privateToCoach: false }); }}>
          <textarea className="pf-field" rows={2} maxLength={4000} autoFocus placeholder="Votre réponse" value={text} onChange={(e) => setText(e.target.value)} aria-label="Votre réponse" />
          <span className="flex gap-2"><button type="submit" className="pf-btn pf-btn-line pf-btn-sm" disabled={!text.trim() || reply.isPending}>Répondre</button><button type="button" className="pf-link text-[13px] pf-muted" onClick={() => setReplying(false)}>Annuler</button></span>
        </form>
      )}
    </li>
  );
}

function Item({ c, onChange, onReply }: { c: C | R; onChange: () => void; onReply?: () => void }) {
  const like = trpc.chemin.like.useMutation({ onSuccess: onChange, onError: (e) => toast.error(e.message) });
  const remove = trpc.chemin.removeComment.useMutation({ onSuccess: onChange, onError: (e) => toast.error(e.message) });
  return (
    <div className="flex gap-3">
      <Avatar a={c.author} />
      <div className="flex-1 min-w-0 flex flex-col gap-1.5">
        <span className="text-[13px] flex flex-wrap items-center gap-x-2">
          <span className="font-medium">{c.author.coach ? c.author.fullName : c.author.name}</span>
          {c.author.coach && <span className="pf-label px-1.5 py-0.5 text-white" style={{ background: "var(--pf-red)", fontSize: 9.5 }}>Coach</span>}
          <span className="pf-muted">· {ago(c.createdAt)}</span>
          {c.private && <span className="pf-muted">· visible par Laura seulement</span>}
        </span>
        {c.deleted ? <p className="pf-muted italic text-[14px]">Commentaire retiré.</p> : <p className="pf-light text-[15px] whitespace-pre-line" style={{ lineHeight: 1.65 }}>{c.body}</p>}
        {!c.deleted && (
          <span className="flex items-center gap-4 text-[12.5px] pf-muted">
            <button type="button" className="inline-flex items-center gap-1 bg-transparent border-0 p-0 cursor-pointer" style={{ color: c.liked ? "var(--pf-red)" : "var(--pf-muted)" }} aria-pressed={c.liked} aria-label={`J’aime ce commentaire (${c.likes})`} disabled={like.isPending} onClick={() => like.mutate({ commentId: c.id, liked: !c.liked })}>
              <Heart size={13} fill={c.liked ? "currentColor" : "none"} /> {c.likes}
            </button>
            {onReply && <button type="button" className="pf-link" style={{ textDecoration: "none" }} onClick={onReply}>Répondre</button>}
            {c.mine && <button type="button" className="pf-link" style={{ textDecoration: "none" }} disabled={remove.isPending} onClick={() => { if (window.confirm("Retirer ce commentaire ?")) remove.mutate({ commentId: c.id }); }}>Retirer</button>}
          </span>
        )}
      </div>
    </div>
  );
}
