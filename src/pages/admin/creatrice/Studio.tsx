import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { useUpload } from "@/lib/upload";
import { lessonUrl, PILLARS, pillarBg } from "@/lib/formation";
import { since } from "@/lib/espace";
import { BlockEditor, DocProvider, DocToolbar, HashtagPicker, sendableBlocks } from "../construire/BlockEditor";
import { useLeaveWarning } from "../construire/EditorParts";
import type { CourseBlock } from "../../../../server/lib/courseBlocks";

type Mod = RouterOutputs["studio"]["module"];
type Lesson = RouterOutputs["studio"]["lesson"];
type SectionKey = Lesson["sections"][number]["key"];
type Section = { uid: string; key: SectionKey; title: string; heading: string | null; blocks: CourseBlock[]; editable: boolean };
type Form = { format: "classique" | "experience"; title: string; status: "brouillon" | "relecture" | "publie"; hashtagIds: number[]; videoUrl: string; durationMin: number | null; challenge: string; presentation: string; steps: string; exerciseKey: string; sections: Section[] };

const ADDABLE: { key: SectionKey; title: string; hint: string }[] = [
  { key: "contenu", title: "Contenu", hint: "Texte, citation, image, vidéo, audio" },
  { key: "questions", title: "Questions clés", hint: "Les membres y répondent, dans Mes réponses" },
  { key: "ressources", title: "Ressources", hint: "Fichier, audio, lien : à droite de la leçon" },
];
const STATUS_LABEL = { brouillon: "Brouillon", relecture: "En relecture", publie: "Publié" } as const;
const small = "text-[12px] pf-muted";
let uidCounter = 0;
const uid = () => `s${Date.now().toString(36)}${uidCounter++}`;

const formOf = (l: Lesson): Form => ({
  format: l.format, title: l.title, status: l.status, hashtagIds: l.hashtagIds, videoUrl: l.videoUrl, durationMin: l.durationMin, challenge: l.challenge,
  presentation: l.presentation, steps: l.steps, exerciseKey: l.exerciseKey,
  sections: l.sections.map((s) => ({ uid: s.heading, key: s.key, title: s.title, heading: s.heading, blocks: s.blocks, editable: s.editable })),
});

/** /admin/createur/experiences/:lessonId (ancienne adresse) : on ouvre la leçon dans le Studio de son module. */
export function StudioFromLesson() {
  const id = Number(useParams().lessonId);
  const q = trpc.studio.lesson.useQuery({ id }, { retry: false });
  if (q.isLoading) return <p className="p-10 text-center">Chargement…</p>;
  if (!q.data?.moduleId) return <Navigate to="/admin/createur/contenus" replace />;
  return <Navigate to={`/admin/createur/modules/${q.data.moduleId}?lecon=${id}`} replace />;
}

/** Le Studio : la structure du module à gauche, la leçon en mode page au centre, les réglages à droite. */
export default function Studio() {
  const moduleId = Number(useParams().moduleId);
  const [params, setParams] = useSearchParams();
  const m = trpc.studio.module.useQuery({ id: moduleId });
  const wanted = Number(params.get("lecon")) || m.data?.lessons[0]?.id || 0;
  const pick = (id: number) => setParams({ lecon: String(id) }, { replace: true });
  if (m.isLoading) return <div className="pf p-12 pf-muted">Chargement du Studio…</div>;
  if (!m.data) return <div className="pf p-12"><p>{m.error?.message ?? "Ce module n’existe plus."}</p><Link to="/admin/createur/contenus">← Formations et modules</Link></div>;
  return <StudioPage key={moduleId} m={m.data} lessonId={wanted} onPick={pick} />;
}

function StudioPage({ m, lessonId, onPick }: { m: Mod; lessonId: number; onPick: (id: number) => void }) {
  const utils = trpc.useUtils();
  const lq = trpc.studio.lesson.useQuery({ id: lessonId }, { enabled: !!lessonId });
  const tags = trpc.hashtags.list.useQuery();
  const status = trpc.build.status.useQuery();
  const [form, setForm] = useState<Form | null>(null);
  const [dirty, setDirty] = useState(false);
  const loadedFor = useRef<string>("");
  // La leçon chargée remplit le formulaire ; une relecture après enregistrement aussi, mais jamais par-dessus une saisie en cours
  useEffect(() => {
    const l = lq.data;
    if (!l) return;
    const stamp = `${l.id}-${String(l.notionEditedAt)}`;
    if (loadedFor.current === stamp || (dirty && loadedFor.current.startsWith(`${l.id}-`))) return;
    loadedFor.current = stamp;
    setForm(formOf(l));
    setDirty(false);
  }, [lq.data, dirty]);
  useLeaveWarning(dirty);
  const set = (p: Partial<Form>) => { setForm((f) => (f ? { ...f, ...p } : f)); setDirty(true); };
  const setSection = (u: string, p: Partial<Section>) => set({ sections: form!.sections.map((s) => (s.uid === u ? { ...s, ...p } : s)) });
  const moveSection = (i: number, d: -1 | 1) => { const s = [...form!.sections]; const j = i + d; if (j < 0 || j >= s.length) return; [s[i], s[j]] = [s[j], s[i]]; set({ sections: s }); };

  const save = trpc.studio.save.useMutation();
  const canWrite = !!status.data?.notionReady;
  const doSave = async (publish?: boolean) => {
    if (!form || !lq.data) return;
    try {
      const r = await save.mutateAsync({
        id: lq.data.id, format: form.format, title: form.title, status: publish ? "publie" : form.status, hashtagIds: form.hashtagIds, videoUrl: form.videoUrl, durationMin: form.durationMin,
        challenge: form.challenge, presentation: form.presentation, steps: form.steps, exerciseKey: form.exerciseKey,
        sections: form.sections.map((s) => ({ key: s.key, heading: s.heading, blocks: (s.editable ? sendableBlocks(s.blocks) : s.blocks) as never })),
      });
      setDirty(false);
      loadedFor.current = "";
      await Promise.all([utils.studio.invalidate(), utils.build.invalidate(), utils.creatrice.invalidate()]);
      toast.success(publish ? "Publié : la leçon est visible des membres" : "Enregistré dans Notion");
      if (r.issues.length) toast.message(`À vérifier : ${r.issues[0]}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : "L’enregistrement n’a pas abouti"); }
  };

  const current = m.lessons.find((x) => x.id === lessonId);
  const crumbs = <><Link to="/admin/createur/contenus" style={{ color: "#B9AEA3" }}>Formations et modules</Link> / {m.name}{current ? ` / Leçon ${current.number}` : ""}</>;
  return (
    <div className="pf min-h-screen" style={{ background: "#fff" }}>
      <header className="sticky top-0 z-30" style={{ background: "var(--pf-black)", color: "#F4EFE9" }}>
        <div className="flex flex-wrap items-center gap-6 px-8 py-3.5">
          <Link to="/admin/createur" className="no-underline" style={{ fontFamily: "var(--pf-serif)", fontSize: 24, fontWeight: 500, color: "#F4EFE9" }}>Présence <span className="pf-label ml-1.5" style={{ fontSize: 10, letterSpacing: "0.18em", color: "var(--pf-rose)" }}>Studio</span></Link>
          <div className="flex-1 min-w-0 text-[12px] font-light" style={{ color: "#B9AEA3" }}>{crumbs}</div>
          <span className="text-[12px] font-light" style={{ color: "#B9AEA3" }}>{dirty ? <span style={{ color: "var(--pf-rose)" }}>● Modifications non enregistrées</span> : `● ${canWrite ? "Synchronisé avec Notion" : "Notion n’est pas relié"}`}</span>
          {current && <Link to={lessonUrl(m.id, current.id)} target="_blank" className="pf-label no-underline px-[18px] py-2.5" style={{ border: "1px solid #5A534D", color: "#F4EFE9" }}>Aperçu</Link>}
          {form && <button type="button" className="pf-label px-[18px] py-2.5 border-0 cursor-pointer disabled:opacity-50" style={{ background: dirty ? "transparent" : "transparent", color: "#F4EFE9", border: "1px solid #5A534D" }} disabled={!canWrite || save.isPending || !dirty} onClick={() => doSave()}>{save.isPending ? "Enregistrement…" : "Enregistrer"}</button>}
          {form && <button type="button" className="pf-btn pf-btn-red pf-btn-sm" disabled={!canWrite || save.isPending || (!dirty && form.status === "publie")} onClick={() => doSave(true)}>Publier</button>}
        </div>
      </header>

      <div className="flex flex-wrap items-start">
        <Structure key={m.lessons.map((l) => l.id).join("-")} m={m} current={lessonId} canWrite={canWrite} dirty={dirty} onPick={(id) => { if (dirty && !confirm("Des modifications ne sont pas enregistrées. Changer de leçon quand même ?")) return; setDirty(false); onPick(id); }} />

        <main className="min-w-0 flex flex-col gap-8 px-6 lg:px-14 pt-10 pb-24 flex-[999_1_560px]">
          {!lessonId && <p className="pf-muted pf-light">Ce module n’a pas encore de leçon : ajoutez une leçon classique ou une expérience à gauche.</p>}
          {lessonId > 0 && !form && <p className="pf-muted">{lq.error?.message ?? "Chargement de la leçon…"}</p>}
          {form && lq.data && (
            <DocProvider className="flex flex-col gap-8">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div role="group" aria-label="Type de page" className="flex" style={{ border: "1px solid var(--pf-ink)" }}>
                  {(["classique", "experience"] as const).map((f) => (
                    <button key={f} type="button" aria-pressed={form.format === f} onClick={() => set({ format: f })} className="pf-label px-4 py-2.5 border-0 cursor-pointer" style={{ fontSize: 11, background: form.format === f ? "var(--pf-ink)" : "transparent", color: form.format === f ? "#fff" : "var(--pf-ink)" }}>
                      {f === "classique" ? "Leçon classique" : "Expérience"}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-2.5 text-[12px] pf-muted">Statut
                  <select className="px-2.5 py-2 text-[12px]" style={{ border: "1px solid #E5DED6", background: "#fff", color: "var(--pf-ink)" }} value={form.status} onChange={(e) => set({ status: e.target.value as Form["status"] })}>
                    {(Object.keys(STATUS_LABEL) as Form["status"][]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
                  </select>
                </label>
              </div>

              <div>
                <label htmlFor="titre" className="pf-label pf-muted" style={{ fontSize: 10 }}>{form.format === "classique" ? "Titre de la leçon" : "Titre de l’expérience"}</label>
                <input id="titre" type="text" value={form.title} onChange={(e) => set({ title: e.target.value })} className="w-full mt-2 py-2 border-0 outline-none bg-transparent" style={{ fontFamily: "var(--pf-serif)", fontSize: 44, lineHeight: 1.1, color: "var(--pf-ink)", borderBottom: "1px solid var(--pf-line)" }} />
                <div className="mt-3.5"><HashtagPicker all={tags.data ?? []} value={form.hashtagIds} onChange={(hashtagIds) => set({ hashtagIds })} /></div>
              </div>

              {lq.data.issues.length > 0 && <div className="px-5 py-4 text-[13px]" style={{ background: "#F7E4E1", color: "var(--pf-red)" }}>{lq.data.issues.map((i) => <div key={i}>{i}</div>)}</div>}

              <Card title={form.format === "classique" ? "Vidéo principale" : "Le mot de Laura · vidéo"}>
                <div className="flex flex-wrap gap-4 items-center">
                  <div aria-hidden="true" className="flex-[0_0_160px] h-[90px] flex items-center justify-center" style={{ background: "var(--pf-black)" }}><span className="w-[30px] h-[30px] rounded-full" style={{ background: "var(--pf-red)" }} /></div>
                  <label className={`flex-[1_1_260px] ${small}`}>Lien de la vidéo (YouTube, Vimeo…)
                    <input type="url" className="pf-field mt-1.5 text-[13px]" placeholder="https://…" value={form.videoUrl} onChange={(e) => set({ videoUrl: e.target.value })} />
                  </label>
                </div>
              </Card>

              {form.format === "experience" && (
                <>
                  <Card title="Présentation"><textarea className="pf-field text-[14px]" rows={4} value={form.presentation} onChange={(e) => set({ presentation: e.target.value })} placeholder="L’intention de l’expérience, en quelques phrases." /></Card>
                  <Card title="Comment ça se passe · une étape par ligne"><textarea className="pf-field text-[14px]" rows={4} value={form.steps} onChange={(e) => set({ steps: e.target.value })} /></Card>
                  <Card title="L’exercice interactif">
                    <select className="pf-field text-[14px]" value={form.exerciseKey} onChange={(e) => set({ exerciseKey: e.target.value })}>
                      <option value="">Aucun exercice</option>
                      {lq.data.exercises.map((x) => <option key={x.key} value={x.key}>{x.title}</option>)}
                    </select>
                    <p className={`mt-2 ${small} pf-light`}>La question à garder s’écrit dans une section « Questions clés » ci-dessous.</p>
                  </Card>
                </>
              )}

              <DocToolbar />
              {form.sections.map((s, i) => (
                <Card key={s.uid} title={s.key === "questions" ? "Questions clés · les membres y répondent" : s.title}
                  actions={<>
                    <button type="button" className="pf-link no-underline" aria-label="Monter" disabled={i === 0} onClick={() => moveSection(i, -1)}>↑</button>
                    <button type="button" className="pf-link no-underline" aria-label="Descendre" disabled={i === form.sections.length - 1} onClick={() => moveSection(i, 1)}>↓</button>
                    {s.editable && <button type="button" className="pf-link no-underline" onClick={() => { if (!s.blocks.length || confirm(`Supprimer la section « ${s.title} » et son contenu ?`)) set({ sections: form.sections.filter((x) => x.uid !== s.uid) }); }}>· Supprimer</button>}
                  </>}>
                  {!s.editable
                    ? <p className={`${small} pf-light`}>Rubrique d’une version précédente ({s.blocks.length} bloc{s.blocks.length > 1 ? "s" : ""}) : elle se déplace ici, et se modifie dans Notion.</p>
                    : s.key === "questions"
                      ? <BlockEditor label={s.title} marker="?" addKind="bullet" addLabel="Ajouter une question" placeholder="Une question…" blocks={s.blocks} onChange={(b) => setSection(s.uid, { blocks: b })} />
                      : s.key === "ressources"
                        ? <BlockEditor label={s.title} addLabel="Fichier, audio, lien ou test" placeholder="Tapez « / » pour joindre un fichier, un audio ou un lien…" blocks={s.blocks} onChange={(b) => setSection(s.uid, { blocks: b })} />
                        : <BlockEditor label={s.title} emptyHeight blocks={s.blocks} onChange={(b) => setSection(s.uid, { blocks: b })} />}
                </Card>
              ))}
              <AddSection onAdd={(key) => set({ sections: [...form.sections, { uid: uid(), key, title: ADDABLE.find((a) => a.key === key)!.title, heading: null, blocks: [], editable: true }] })} />

              <Card title="Défi de la semaine">
                <textarea aria-label="Défi de la semaine" className="pf-field text-[14px]" rows={3} value={form.challenge} onChange={(e) => set({ challenge: e.target.value })} placeholder="Un défi personnel, à relever dans la semaine." />
                <p className={`mt-2 ${small} pf-light`}>Le défi reste personnel : le membre le relève avec une note privée, le miel est crédité une fois.</p>
              </Card>
            </DocProvider>
          )}
        </main>

        <Side m={m} lesson={lq.data} durationMin={form?.durationMin ?? null} onDuration={(n) => set({ durationMin: n })} canWrite={canWrite} />
      </div>
    </div>
  );
}

function Card({ title, actions, children }: { title: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="px-6 py-[22px]" style={{ border: "1px solid var(--pf-line)" }}>
      <div className="flex justify-between pf-label pf-muted mb-3.5" style={{ fontSize: 10 }}><span>{title}</span>{actions && <span className="flex gap-2.5 normal-case tracking-normal text-[12px]">{actions}</span>}</div>
      {children}
    </section>
  );
}

function AddSection({ onAdd }: { onAdd: (k: SectionKey) => void }) {
  const [open, setOpen] = useState(false);
  return open ? (
    <div className="grid gap-2 sm:grid-cols-3">
      {ADDABLE.map((a) => (
        <button key={a.key} type="button" className="text-left px-4 py-3.5 cursor-pointer bg-white" style={{ border: "1px solid var(--pf-line)" }} onClick={() => { onAdd(a.key); setOpen(false); }}>
          <span className="block text-[14px]">+ {a.title}</span><span className={`block mt-1 ${small} pf-light`}>{a.hint}</span>
        </button>
      ))}
    </div>
  ) : (
    <button type="button" className="pf-label w-full min-h-[44px] cursor-pointer" style={{ fontSize: 11, border: "1px dashed #CFC5BB", background: "var(--pf-s1)", color: "var(--pf-muted)" }} onClick={() => setOpen(true)}>+ Ajouter une section</button>
  );
}

/** La structure du module : les leçons numérotées, déplaçables par glisser-déposer, et les deux boutons d'ajout. */
function Structure({ m, current, canWrite, dirty, onPick }: { m: Mod; current: number; canWrite: boolean; dirty: boolean; onPick: (id: number) => void }) {
  const utils = trpc.useUtils();
  const [order, setOrder] = useState(m.lessons.map((l) => l.id));
  const [drag, setDrag] = useState<number | null>(null);
  const [adding, setAdding] = useState<"classique" | "experience" | null>(null);
  const [title, setTitle] = useState("");
  const reorder = trpc.studio.reorder.useMutation({ onSuccess: () => { utils.studio.invalidate(); toast.success("Ordre enregistré dans Notion"); }, onError: (e) => { toast.error(e.message); setOrder(m.lessons.map((l) => l.id)); } });
  const create = trpc.studio.create.useMutation({
    onSuccess: (r) => { utils.studio.invalidate(); utils.build.invalidate(); setAdding(null); setTitle(""); onPick(r.id); toast.success("Leçon créée dans Notion, en brouillon"); },
    onError: (e) => toast.error(e.message),
  });
  const byId = useMemo(() => new Map(m.lessons.map((l) => [l.id, l])), [m.lessons]);
  const drop = (target: number) => {
    if (drag === null || drag === target) return;
    const next = order.filter((id) => id !== drag);
    next.splice(next.indexOf(target) + (order.indexOf(drag) < order.indexOf(target) ? 1 : 0), 0, drag);
    setOrder(next); setDrag(null);
    reorder.mutate({ moduleId: m.id, lessonIds: next });
  };
  return (
    <nav aria-label="Structure du module" className="box-border min-h-screen py-8 flex-[1_1_260px] max-w-[300px]" style={{ borderRight: "1px solid var(--pf-line)", background: "var(--pf-s1)" }}>
      <div className="px-6 pb-5">
        <div className="pf-label pf-muted" style={{ fontSize: 10 }}>Module · {m.axis || "sans pilier"}</div>
        <div className="mt-1.5" style={{ fontFamily: "var(--pf-serif)", fontSize: 26, lineHeight: 1.15 }}>{m.name}</div>
      </div>
      {order.map((id, i) => {
        const l = byId.get(id);
        if (!l) return null;
        const on = id === current;
        return (
          <button key={id} type="button" aria-current={on} draggable={canWrite && !dirty} onDragStart={() => setDrag(id)} onDragOver={(e) => e.preventDefault()} onDrop={() => drop(id)} onClick={() => onPick(id)}
            className="w-full flex gap-3 items-start text-left px-6 py-3 border-0 cursor-pointer" style={{ background: on ? "var(--pf-s3)" : "transparent", opacity: drag === id ? 0.4 : 1 }}>
            <span aria-hidden="true" className="text-[12px] leading-[1.6]" style={{ color: "#B9AEA3", cursor: "grab" }}>⋮⋮</span>
            <span className="w-3.5 italic text-[18px] pf-muted" style={{ fontFamily: "var(--pf-serif)" }}>{i + 1}</span>
            <span className="flex-1 min-w-0">
              <span className="block text-[13px] leading-snug" style={{ fontWeight: on ? 500 : 300 }}>{l.title}</span>
              <span className="block mt-0.5 text-[11px] font-light" style={{ color: l.status === "publie" ? "var(--pf-muted)" : "var(--pf-red)" }}>{l.format === "classique" ? "Classique" : "Expérience"} · {STATUS_LABEL[l.status]}{l.commentsEnabled ? "" : " · sans commentaires"}</span>
            </span>
          </button>
        );
      })}
      {dirty && order.length > 1 && <p className="px-6 pt-2 text-[11px] pf-muted pf-light">Enregistrez la leçon avant de changer l’ordre.</p>}
      <div className="px-6 pt-5 flex flex-col gap-2">
        <div className="pf-label pf-muted" style={{ fontSize: 10 }}>Ajouter une leçon</div>
        {adding ? (
          <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (title.trim()) create.mutate({ moduleId: m.id, format: adding, title: title.trim() }); }}>
            <input autoFocus className="pf-field text-[13px]" placeholder={adding === "classique" ? "Titre de la leçon" : "Titre de l’expérience"} value={title} onChange={(e) => setTitle(e.target.value)} />
            <span className="flex gap-2"><button type="submit" className="pf-btn pf-btn-red pf-btn-sm flex-1" disabled={!title.trim() || create.isPending}>{create.isPending ? "Création…" : "Créer"}</button><button type="button" className="pf-btn pf-btn-line pf-btn-sm" onClick={() => setAdding(null)}>Annuler</button></span>
          </form>
        ) : (
          <>
            <button type="button" className="pf-btn pf-btn-line pf-btn-sm" disabled={!canWrite} onClick={() => setAdding("classique")}>+ Leçon classique</button>
            <button type="button" className="pf-btn pf-btn-line pf-btn-sm" disabled={!canWrite} onClick={() => setAdding("experience")}>+ Expérience</button>
          </>
        )}
      </div>
      <div className="px-6 pt-8"><Link to={`/admin/createur/modules/${m.id}/fiche`} className="text-[12px]">Fiche du module (intention, problématiques…) →</Link></div>
    </nav>
  );
}

/** La colonne de droite : la leçon (commentaires, durée), la couverture, la vente, le pilier, Notion. */
function Side({ m, lesson, durationMin, onDuration, canWrite }: { m: Mod; lesson: Lesson | undefined; durationMin: number | null; onDuration: (n: number | null) => void; canWrite: boolean }) {
  const utils = trpc.useUtils();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const { upload, progress } = useUpload("courseImage");
  const comments = trpc.studio.setComments.useMutation({ onSuccess: () => utils.studio.invalidate(), onError: (e) => toast.error(e.message) });
  const cover = trpc.studio.setCover.useMutation({ onSuccess: () => { utils.studio.invalidate(); toast.success("Couverture enregistrée dans Notion"); }, onError: (e) => toast.error(e.message) });
  const pillar = trpc.studio.setPillar.useMutation({ onSuccess: () => { utils.studio.invalidate(); utils.build.invalidate(); toast.success("Pilier enregistré dans Notion"); }, onError: (e) => toast.error(e.message) });
  const on = lesson?.commentsEnabled ?? true;
  const h2 = "pf-label pf-muted mb-3.5";
  const pickFile = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { toast.error("Choisissez une photo JPG, PNG ou WebP."); return; }
    try { const u = await upload(f); if (!u.publicUrl) throw new Error("La photo n’a pas d’adresse publique."); cover.mutate({ moduleId: m.id, url: u.publicUrl }); } catch (e) { toast.error(e instanceof Error ? e.message : "L’envoi n’a pas abouti"); }
  };
  return (
    <aside className="flex flex-col gap-8 px-6 pt-10 pb-16 flex-[1_1_280px] max-w-[340px]" style={{ borderLeft: "1px solid var(--pf-line)" }}>
      {lesson && (
        <section>
          <h2 className={h2} style={{ fontFamily: "var(--pf-sans)", fontSize: 10, fontWeight: 500 }}>Cette leçon</h2>
          <div className="flex justify-between items-center text-[13px] py-2">Commentaires
            <button type="button" role="switch" aria-checked={on} aria-label="Commentaires" disabled={comments.isPending} onClick={() => comments.mutate({ lessonId: lesson.id, enabled: !on })}
              className="relative w-10 h-[22px] rounded-full border-0 cursor-pointer" style={{ background: on ? "var(--pf-red)" : "#CFC5BB" }}>
              <span className="absolute top-[3px] w-4 h-4 rounded-full bg-white transition-all" style={{ left: on ? 21 : 3 }} />
            </button>
          </div>
          <label className={`block mt-2.5 ${small}`}>Durée affichée (minutes)
            <input type="number" min={0} max={1000} className="pf-field mt-1.5 text-[13px]" value={durationMin ?? ""} onChange={(e) => onDuration(e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value))))} />
          </label>
        </section>
      )}

      <section>
        <h2 className={h2} style={{ fontFamily: "var(--pf-sans)", fontSize: 10, fontWeight: 500 }}>Couverture du module</h2>
        <div className="relative flex flex-col items-center justify-center gap-1.5 text-center text-[12px] pf-muted overflow-hidden" style={{ aspectRatio: "4 / 3", background: m.coverUrl ? undefined : pillarBg(m.axis), border: m.coverUrl ? undefined : "1px dashed #CFC5BB" }}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (canWrite) void pickFile(e.dataTransfer.files[0]); }}>
          {m.coverUrl ? <img src={m.coverUrl} alt="" className="absolute inset-0 w-full h-full object-cover" /> : <><span>Glissez une photo ici</span><span className="text-[11px]">JPG ou PNG · 1600 × 1200 px conseillé</span></>}
          {progress !== null && <span className="absolute inset-x-0 bottom-0 h-1" style={{ background: "var(--pf-red)", width: `${progress}%` }} />}
        </div>
        <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} />
        <div className="flex gap-3 mt-2.5">
          <button type="button" className="pf-btn pf-btn-line pf-btn-sm flex-1" disabled={!canWrite || cover.isPending || progress !== null} onClick={() => fileRef.current?.click()}>{m.coverUrl ? "Changer la photo" : "Choisir une photo"}</button>
          {m.coverUrl && <button type="button" className="pf-link text-[12px]" disabled={!canWrite || cover.isPending} onClick={() => cover.mutate({ moduleId: m.id, url: "" })}>Retirer</button>}
        </div>
      </section>

      <section className="p-[22px]" style={{ background: "var(--pf-black)", color: "#F4EFE9" }}>
        <h2 className="pf-label mb-3.5" style={{ fontFamily: "var(--pf-sans)", fontSize: 10, fontWeight: 500, color: "var(--pf-rose)" }}>Vente du module</h2>
        <div className="flex justify-between items-center text-[13px]">Vendu seul<span className="text-[12px]" style={{ color: "var(--pf-rose)" }}>Pas encore</span></div>
        <p className="mt-3 text-[12px] font-light" style={{ color: "#B9AEA3" }}>Le prix et l’offre liée viendront avec la base Offres.</p>
        <div className="mt-3.5 text-[12px]" style={{ color: "#B9AEA3" }}>Inclus dans</div>
        <div className="flex flex-wrap gap-1.5 mt-2 text-[11px]">
          {m.formations.length ? m.formations.map((f) => <span key={f.id} className="px-2.5 py-1.5" style={{ border: "1px solid #5A534D" }}>{f.title}</span>) : <span style={{ color: "#B9AEA3" }}>Aucune formation</span>}
        </div>
      </section>

      <section>
        <h2 className="pf-label pf-muted mb-2.5" style={{ fontFamily: "var(--pf-sans)", fontSize: 10, fontWeight: 500 }}>Pilier</h2>
        <select aria-label="Pilier" className="pf-field text-[13px]" disabled={!canWrite || pillar.isPending} value={m.axis} onChange={(e) => pillar.mutate({ moduleId: m.id, axis: e.target.value as (typeof PILLARS)[number] })}>
          {!m.axis && <option value="">—</option>}
          {PILLARS.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </section>

      <section className="text-[12px] font-light leading-[1.7] pf-muted">
        <h2 className="pf-label pf-muted mb-1.5" style={{ fontFamily: "var(--pf-sans)", fontSize: 10, fontWeight: 500 }}>Notion</h2>
        {canWrite ? `Dernière synchro ${m.lastSync ? since(m.lastSync.at) : "jamais"}${m.lastSync?.status === "erreur" ? " · en erreur" : ""}` : "Notion n’est pas relié : rien ne peut être enregistré."}<br />
        {lesson && <a href={lesson.notionUrl} target="_blank" rel="noopener">Ouvrir la leçon dans Notion →</a>}<br />
        <a href={m.notionUrl} target="_blank" rel="noopener">Ouvrir le module dans Notion →</a><br />
        <button type="button" className="pf-link mt-2 text-[12px]" onClick={() => navigate("/admin/createur/contenus")}>← Formations et modules</button>
      </section>
    </aside>
  );
}
