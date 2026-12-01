import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { GripVertical } from "lucide-react";
import { ImagePicker } from "./ImagePicker";
import { DeleteModule, RenameModule } from "../construire/ManageDialogs";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Caption } from "@/components/course/Blocks";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { useUpload } from "@/lib/upload";
import { lessonUrl, PILLARS, pillarBg } from "@/lib/formation";
import { since } from "@/lib/espace";
import { BlockEditor, DocProvider, DocToolbar, HashtagPicker, SectionToolbar, sendableBlocks } from "../construire/BlockEditor";
import { useLeaveWarning } from "../construire/EditorParts";
import { isKeyQuestion, isQuestion, plainOf, type CourseBlock } from "../../../../server/lib/courseBlocks";

type Mod = RouterOutputs["studio"]["module"];
type Lesson = RouterOutputs["studio"]["lesson"];
type SectionKey = Lesson["sections"][number]["key"];
type Section = { uid: string; key: SectionKey; title: string; heading: string | null; blocks: CourseBlock[]; editable: boolean };
type Form = { format: "classique" | "experience"; title: string; status: "brouillon" | "relecture" | "publie"; hashtagIds: number[]; videoUrl: string; durationMin: number | null; challenge: string; presentation: string; steps: string; needs: string; keeps: string; exerciseKey: string; testId: number | null; sections: Section[] };

const ADDABLE: { key: SectionKey; title: string; hint: string }[] = [
  { key: "contenu", title: "Contenu", hint: "Texte, citation, image, vidéo, audio" },
  { key: "questions", title: "Questions clés", hint: "Les membres y répondent, dans Mes réponses" },
  { key: "exercice", title: "Exercice", hint: "Une consigne et des questions : les membres y répondent" },
  { key: "ressources", title: "Ressources", hint: "Fichier, audio, lien : à droite de la leçon" },
];
const STATUS_LABEL = { brouillon: "Brouillon", relecture: "En relecture", publie: "Publié" } as const;
const small = "text-[12px] pf-muted";
const field = { border: "1px solid #E5DED6", color: "var(--pf-ink)" } as const;
const escapeHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
let uidCounter = 0;
const uid = () => `s${Date.now().toString(36)}${uidCounter++}`;

const formOf = (l: Lesson): Form => ({
  format: l.format, title: l.title, status: l.status, hashtagIds: l.hashtagIds, videoUrl: l.videoUrl, durationMin: l.durationMin, challenge: l.challenge,
  presentation: l.presentation, steps: l.steps, needs: l.needs, keeps: l.keeps, exerciseKey: l.exerciseKey, testId: l.testId,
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

  // Les sections du corps de la page, glissées par leur poignée ⋮⋮ (maquette) ; une rubrique d'avant se déplace sans se modifier
  const [dragUid, setDragUid] = useState<string | null>(null);
  // La fenêtre « Choisir une image » : la section qui recevra l'image
  const [pickingFor, setPickingFor] = useState<string | null>(null);
  const bodySections = form?.sections ?? [];
  const dropOn = (target: string) => {
    if (!form || !dragUid || dragUid === target) return;
    const list = [...form.sections];
    const from = list.findIndex((x) => x.uid === dragUid);
    const [moved] = list.splice(from, 1);
    list.splice(list.findIndex((x) => x.uid === target) + (from <= list.findIndex((x) => x.uid === target) ? 1 : 0), 0, moved);
    setDragUid(null);
    set({ sections: list });
  };
  const removeSection = (sec: Section) => { if (!form) return; if (!sec.blocks.length || confirm(`Supprimer la section « ${sec.title} » et son contenu ?`)) set({ sections: form.sections.filter((x) => x.uid !== sec.uid) }); };
  // Expérience, étape 3 : « Question à garder » est la première question de la section « Questions clés »
  const qSection = form?.sections.find((x) => x.key === "questions");
  const qBlock = qSection?.blocks.find(isKeyQuestion);
  const keptQuestion = qBlock && "html" in qBlock ? plainOf(qBlock.html) : "";
  const setKeptQuestion = (text: string) => {
    if (!form) return;
    const html = escapeHtml(text);
    if (qSection && qBlock) return setSection(qSection.uid, { blocks: qSection.blocks.map((b) => (b === qBlock ? { ...b, html } as CourseBlock : b)) });
    const fresh = { id: `tmp-q-${uid()}`, type: "bullet", html } as CourseBlock;
    if (qSection) return setSection(qSection.uid, { blocks: [fresh, ...qSection.blocks] });
    set({ sections: [...form.sections, { uid: uid(), key: "questions", title: "Questions clés", heading: null, blocks: [fresh], editable: true }] });
  };
  /** Une section du corps : son en-tête (⋮⋮ · Supprimer) et son éditeur, selon sa nature. */
  const renderSection = (sec: Section, note?: string) => (
    <section key={sec.uid} className="px-6 py-[22px]" style={{ border: "1px solid var(--pf-line)", opacity: dragUid === sec.uid ? 0.45 : 1 }} onDragOver={(e) => e.preventDefault()} onDrop={() => dropOn(sec.uid)}>
      <div className="flex justify-between pf-label pf-muted" style={{ fontSize: 10 }}>
        <span>{sec.key === "questions" ? "Questions clés · les membres y répondent" : sec.key === "exercice" ? "Exercice · une consigne, puis les questions" : sec.title}{note ? ` · ${note}` : ""}</span>
        <span className="flex gap-1.5 items-center">
          <span draggable onDragStart={() => setDragUid(sec.uid)} onDragEnd={() => setDragUid(null)} title="Glisser pour déplacer" aria-label="Glisser pour déplacer" className="cursor-grab select-none inline-flex"><GripVertical size={13} /></span> ·
          {sec.editable ? <button type="button" className="pf-label pf-muted border-0 bg-transparent p-0 cursor-pointer" style={{ fontSize: 10 }} onClick={() => removeSection(sec)}>Supprimer</button> : <span>Ancienne rubrique</span>}
        </span>
      </div>
      {!sec.editable
        ? <p className={`mt-3.5 ${small} pf-light`}>Rubrique d’une version précédente ({sec.blocks.length} bloc{sec.blocks.length > 1 ? "s" : ""}) : elle se déplace ici, et se modifie dans Notion.</p>
        : sec.key === "questions" ? <QuestionsEditor blocks={sec.blocks} onChange={(blocks) => setSection(sec.uid, { blocks })} />
        : sec.key === "exercice" ? <ExerciseEditor blocks={sec.blocks} onChange={(blocks) => setSection(sec.uid, { blocks })} onImage={() => setPickingFor(sec.uid)} />
        : sec.key === "ressources" ? <ResourcesEditor blocks={sec.blocks} onChange={(blocks) => setSection(sec.uid, { blocks })} tests={lq.data?.tests ?? []} testId={form!.testId} onTest={(testId) => set({ testId })} />
        : (
          <>
            <div className="mt-3.5 pb-2.5" style={{ borderBottom: "1px solid var(--pf-line)" }}><SectionToolbar onInsert={(b) => setSection(sec.uid, { blocks: [...sec.blocks, b] })} onImage={() => setPickingFor(sec.uid)} /></div>
            <div className="pt-4"><BlockEditor label={sec.title} bare placeholder="Écrivez ici…" blocks={sec.blocks} onChange={(b) => setSection(sec.uid, { blocks: b })} /></div>
          </>
        )}
    </section>
  );
  const save = trpc.studio.save.useMutation();
  const canWrite = !!status.data?.notionReady;
  const doSave = async (publish?: boolean) => {
    if (!form || !lq.data) return;
    try {
      const r = await save.mutateAsync({
        id: lq.data.id, format: form.format, title: form.title, status: publish ? "publie" : form.status, hashtagIds: form.hashtagIds, videoUrl: form.videoUrl, durationMin: form.durationMin,
        challenge: form.challenge, presentation: form.presentation, steps: form.steps, needs: form.needs, keeps: form.keeps, exerciseKey: form.exerciseKey, testId: form.testId,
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
                    <button key={f} type="button" aria-pressed={form.format === f} onClick={() => set({ format: f })} className="pf-label min-h-10 px-[18px] py-2 border-0 cursor-pointer" style={{ fontSize: 11, background: form.format === f ? "var(--pf-ink)" : "transparent", color: form.format === f ? "#fff" : "var(--pf-ink)" }}>
                      {f === "classique" ? "Leçon classique" : "Expérience"}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-2.5 text-[12px] pf-muted">Statut
                  <select className="px-2.5 py-2 text-[12px]" style={field} value={form.status} onChange={(e) => set({ status: e.target.value as Form["status"] })}>
                    {(Object.keys(STATUS_LABEL) as Form["status"][]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
                  </select>
                </label>
              </div>

              <div>
                <label htmlFor="titre" className="pf-label pf-muted" style={{ fontSize: 10 }}>Titre de la leçon</label>
                <input id="titre" type="text" value={form.title} onChange={(e) => set({ title: e.target.value })} className="block w-full box-border mt-1.5 pt-1.5 pb-2.5 border-0 outline-none bg-transparent" style={{ fontFamily: "var(--pf-serif)", fontSize: 46, lineHeight: 1.1, color: "var(--pf-ink)", borderBottom: "1px solid var(--pf-line)" }} />
                <div className="mt-3.5"><HashtagPicker all={tags.data ?? []} value={form.hashtagIds} onChange={(hashtagIds) => set({ hashtagIds })} /></div>
              </div>

              <DocToolbar />
              {lq.data.issues.length > 0 && <div className="px-5 py-4 text-[13px]" style={{ background: "#F7E4E1", color: "var(--pf-red)" }}>{lq.data.issues.map((i) => <div key={i}>{i}</div>)}</div>}

              {form.format === "classique" ? (
                <div className="flex flex-col gap-7">
                  <Card title="Vidéo principale">
                    <div className="flex flex-wrap gap-4 items-center">
                      <div aria-hidden="true" className="flex-[0_0_160px] h-[90px] flex items-center justify-center" style={{ background: "var(--pf-black)" }}><span className="w-[30px] h-[30px] rounded-full" style={{ background: "var(--pf-red)" }} /></div>
                      <label className={`flex-[1_1_260px] ${small}`}>Lien de la vidéo
                        <input type="url" className="block w-full box-border mt-1.5 px-3 py-2.5 text-[13px]" style={field} placeholder="https://vimeo.com/…" value={form.videoUrl} onChange={(e) => set({ videoUrl: e.target.value })} />
                      </label>
                    </div>
                  </Card>
                  {bodySections.map((sec) => renderSection(sec))}
                  <Card title="Défi de la semaine">
                    <textarea aria-label="Défi de la semaine" rows={3} className="block w-full box-border px-3 py-3 text-[13px] leading-[1.7] resize-y" style={field} value={form.challenge} onChange={(e) => set({ challenge: e.target.value })} placeholder="Un défi personnel, à relever dans la semaine." />
                    <HoneyLine amount={lq.data.defiHoney} />
                  </Card>
                </div>
              ) : (
                <div className="flex flex-col gap-7">
                  <Card title="Étape 1 · Présentation" red>
                    <label className={`block ${small}`}>Texte de présentation
                      <textarea rows={3} className="block w-full box-border mt-1.5 p-3 text-[13px] leading-[1.7] resize-y" style={field} value={form.presentation} onChange={(e) => set({ presentation: e.target.value })} />
                    </label>
                    <div className="grid gap-3.5 mt-3.5 sm:grid-cols-2">
                      <label className={small}>Vidéo « Le mot de Laura »<input type="url" placeholder="Lien de la vidéo" className="block w-full box-border mt-1.5 px-3 py-2.5 text-[13px]" style={field} value={form.videoUrl} onChange={(e) => set({ videoUrl: e.target.value })} /></label>
                      <label className={small}>Durée (minutes)<input type="number" min={0} max={1000} placeholder="10" className="block w-full box-border mt-1.5 px-3 py-2.5 text-[13px]" style={field} value={form.durationMin ?? ""} onChange={(e) => set({ durationMin: e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value))) })} /></label>
                      <label className={small}>Ce qu’il vous faut<input type="text" maxLength={300} placeholder="Un moment au calme" className="block w-full box-border mt-1.5 px-3 py-2.5 text-[13px]" style={field} value={form.needs} onChange={(e) => set({ needs: e.target.value })} /></label>
                      <label className={small}>Ce que vous gardez<input type="text" maxLength={300} placeholder="Vos réponses, enregistrées dans votre journal" className="block w-full box-border mt-1.5 px-3 py-2.5 text-[13px]" style={field} value={form.keeps} onChange={(e) => set({ keeps: e.target.value })} /></label>
                    </div>
                    <label className={`block mt-3.5 ${small}`}>Comment ça se passe · une étape par ligne
                      <textarea rows={3} className="block w-full box-border mt-1.5 p-3 text-[13px] leading-[1.7] resize-y" style={field} value={form.steps} onChange={(e) => set({ steps: e.target.value })} />
                    </label>
                  </Card>

                  <Card title="Étape 2 · Expérience interactive" red>
                    <p className="text-[13px] font-light pf-muted" style={{ margin: "-4px 0 16px" }}>Choisissez une expérience de votre bibliothèque ou importez un fichier HTML.</p>
                    <ExerciseTiles exercises={lq.data.exercises} value={form.exerciseKey} onChange={(exerciseKey) => set({ exerciseKey })} canWrite={canWrite} onImported={() => utils.studio.lesson.invalidate({ id: lq.data!.id })} />
                  </Card>
                  {bodySections.filter((x) => x.key !== "questions").map((sec) => renderSection(sec, "s’affiche à l’étape 2, sous l’exercice"))}

                  <Card title="Étape 3 · Ce que je retiens" red>
                    <label className={`block ${small}`}>Question à garder
                      <input type="text" className="block w-full box-border mt-1.5 px-3 py-2.5 text-[13px]" style={field} value={keptQuestion} onChange={(e) => setKeptQuestion(e.target.value)} placeholder="Qu’est-ce que vous retenez de cette expérience ?" />
                    </label>
                    <label className={`block mt-3.5 ${small}`}>Défi de la semaine
                      <textarea rows={3} className="block w-full box-border mt-1.5 p-3 text-[13px] leading-[1.7] resize-y" style={field} value={form.challenge} onChange={(e) => set({ challenge: e.target.value })} placeholder="Un défi personnel, à relever dans la semaine (facultatif)." />
                    </label>
                    <HoneyLine amount={lq.data.defiHoney} />
                  </Card>
                </div>
              )}

              <ImagePicker open={!!pickingFor} onClose={() => setPickingFor(null)} onPick={(img) => {
                const sec = form.sections.find((x) => x.uid === pickingFor);
                if (sec) setSection(sec.uid, { blocks: [...sec.blocks, { id: `tmp-img-${uid()}`, type: "image", url: img.url, caption: img.caption } as CourseBlock] });
              }} />
              <AddSection keys={form.format === "experience" ? ["contenu", "ressources"] : undefined} onAdd={(key) => set({ sections: [...form.sections, { uid: uid(), key, title: ADDABLE.find((a) => a.key === key)!.title, heading: null, blocks: [], editable: true }] })} />
            </DocProvider>
          )}
        </main>

        <Side m={m} lesson={lq.data} durationMin={form?.durationMin ?? null} onDuration={(n) => set({ durationMin: n })} canWrite={canWrite} />
      </div>
    </div>
  );
}

function Card({ title, red, children }: { title: string; red?: boolean; children: React.ReactNode }) {
  return (
    <section className="px-6 py-[22px]" style={{ border: "1px solid var(--pf-line)" }}>
      <div className="pf-label mb-3.5" style={{ fontSize: 10, color: red ? "var(--pf-red)" : "var(--pf-muted)" }}>{title}</div>
      {children}
    </section>
  );
}

/** Le miel du défi : le barème commun (Réglages du miel), rappelé ici sans être modifiable leçon par leçon. */
function HoneyLine({ amount }: { amount: number }) {
  return (
    <label className={`flex items-center gap-2.5 mt-3 ${small}`} title="Le barème du miel est le même pour tous les défis">
      Miel gagné <input type="number" readOnly value={amount} className="w-[70px] px-2 py-1.5 text-[13px]" style={{ ...field, background: "var(--pf-s1)" }} />
    </label>
  );
}

/** Questions clés : une ligne par question (chaque question est une puce de la page Notion). */
function QuestionsEditor({ blocks, onChange }: { blocks: CourseBlock[]; onChange: (b: CourseBlock[]) => void }) {
  // Chaque ligne de texte est une question, même vide (celle qu'on vient d'ajouter)
  const rows = blocks.filter((b) => b.type === "bullet" || b.type === "number" || b.type === "paragraph");
  const setText = (b: CourseBlock, text: string) => onChange(blocks.map((x) => (x === b ? { ...x, html: escapeHtml(text) } as CourseBlock : x)));
  return (
    <div className="flex flex-col gap-2.5 mt-3.5">
      {rows.map((b, i) => (
        <div key={b.id} className="flex gap-2 items-center">
          <input type="text" aria-label={`Question ${i + 1}`} className="flex-1 px-3 py-2.5 text-[13px]" style={field} value={"html" in b ? plainOf(b.html) : ""} onChange={(e) => setText(b, e.target.value)} placeholder="Une question…" />
          <button type="button" aria-label={`Retirer la question ${i + 1}`} className="border-0 bg-transparent cursor-pointer text-[12px] pf-muted" onClick={() => onChange(blocks.filter((x) => x !== b))}>Retirer</button>
        </div>
      ))}
      <button type="button" className="self-start py-1.5 border-0 bg-transparent cursor-pointer text-[12px]" style={{ color: "var(--pf-red)" }} onClick={() => onChange([...blocks, { id: `tmp-q-${uid()}`, type: "bullet", html: "" } as CourseBlock])}>+ Ajouter une question</button>
    </div>
  );
}

/**
 * Exercice : la consigne (texte libre, avec la barre de mise en forme), puis les questions, une par ligne. Côté membre,
 * chaque question reçoit une réponse, gardée dans Mes réponses. Dans la page Notion, les questions sont des puces.
 */
function ExerciseEditor({ blocks, onChange, onImage }: { blocks: CourseBlock[]; onChange: (b: CourseBlock[]) => void; onImage: () => void }) {
  const intro = blocks.filter((b) => !isQuestion(b));
  const questions = blocks.filter(isQuestion);
  const setQ = (b: CourseBlock, text: string) => onChange([...intro, ...questions.map((x) => (x === b ? { ...x, html: escapeHtml(text) } as CourseBlock : x))]);
  return (
    <>
      <div className="mt-3.5 pb-2.5" style={{ borderBottom: "1px solid var(--pf-line)" }}><SectionToolbar onInsert={(b) => onChange([...intro, b, ...questions])} onImage={onImage} /></div>
      <div className="pt-4"><BlockEditor label="Consigne de l’exercice" bare placeholder="La consigne : ce que le membre va faire…" blocks={intro} onChange={(b) => onChange([...b, ...questions])} /></div>
      <span className="block mt-5 pf-label pf-muted" style={{ fontSize: 10 }}>Questions</span>
      <div className="flex flex-col gap-2.5 mt-2.5">
        {questions.map((b, i) => (
          <div key={b.id} className="flex gap-2 items-center">
            <input type="text" aria-label={`Question ${i + 1} de l’exercice`} className="flex-1 px-3 py-2.5 text-[13px]" style={field} value={"html" in b ? plainOf(b.html) : ""} onChange={(e) => setQ(b, e.target.value)} placeholder="Une question…" />
            <button type="button" aria-label={`Retirer la question ${i + 1}`} className="border-0 bg-transparent cursor-pointer text-[12px] pf-muted" onClick={() => onChange([...intro, ...questions.filter((x) => x !== b)])}>Retirer</button>
          </div>
        ))}
        <button type="button" className="self-start py-1.5 border-0 bg-transparent cursor-pointer text-[12px]" style={{ color: "var(--pf-red)" }} onClick={() => onChange([...blocks, { id: `tmp-q-${uid()}`, type: "bullet", html: "" } as CourseBlock])}>+ Ajouter une question</button>
      </div>
    </>
  );
}

const extOf = (name: string) => name.split(".").pop()?.toUpperCase() ?? "";
/** Ressources : la liste des fichiers, audios, liens et du test relié, chacun avec « Retirer ». */
function ResourcesEditor({ blocks, onChange, tests, testId, onTest }: { blocks: CourseBlock[]; onChange: (b: CourseBlock[]) => void; tests: Lesson["tests"]; testId: number | null; onTest: (id: number | null) => void }) {
  const [adding, setAdding] = useState<"" | "lien" | "test">("");
  const [link, setLink] = useState({ url: "", title: "" });
  const file = useUpload("courseFile");
  const test = tests.find((t) => t.id === testId);
  const label = (b: CourseBlock) => b.type === "file" ? `${b.name.replace(/\.[a-z0-9]{2,5}$/i, "")} · ${extOf(b.name) || "fichier"}` : b.type === "audio" ? `${b.title || "Audio"} · audio` : b.type === "link" ? `${b.title || b.url} · lien` : "html" in b ? plainOf(b.html) : b.type;
  const upload = async (f: File | undefined, kind: "file" | "audio") => {
    if (!f) return;
    if (f.size > 50 * 1048576) return void toast.error("Le fichier dépasse 50 Mo.");
    try {
      const r = await file.upload(f);
      if (!r.publicUrl) throw new Error("Le fichier n’a pas d’adresse publique.");
      const id = `tmp-r-${uid()}`;
      onChange([...blocks, kind === "audio" ? { id, type: "audio", url: r.publicUrl, title: f.name.replace(/\.[a-z0-9]{2,5}$/i, ""), caption: "" } as CourseBlock : { id, type: "file", url: r.publicUrl, name: f.name } as CourseBlock]);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Envoi impossible"); }
  };
  const row = "flex justify-between gap-4 py-2.5";
  return (
    <div className="mt-2.5 text-[13px]">
      {blocks.map((b) => (
        <div key={b.id} className={row} style={{ borderBottom: "1px solid var(--pf-line)" }}>
          <span className="min-w-0 truncate">{label(b)}</span>
          <button type="button" className="border-0 bg-transparent cursor-pointer pf-muted text-[13px] p-0" onClick={() => onChange(blocks.filter((x) => x !== b))}>Retirer</button>
        </div>
      ))}
      {test && (
        <div className={row} style={{ borderBottom: "1px solid var(--pf-line)" }}>
          <span>Test · {test.title}</span>
          <button type="button" className="border-0 bg-transparent cursor-pointer pf-muted text-[13px] p-0" onClick={() => onTest(null)}>Retirer</button>
        </div>
      )}
      {adding === "lien" ? (
        <form className="flex flex-wrap gap-2 mt-2.5" onSubmit={(e) => { e.preventDefault(); if (!/^https?:\/\/\S+$/i.test(link.url.trim())) return void toast.error("Indiquez une adresse complète (https://…)."); onChange([...blocks, { id: `tmp-r-${uid()}`, type: "link", url: link.url.trim(), title: link.title.trim() } as CourseBlock]); setLink({ url: "", title: "" }); setAdding(""); }}>
          <input autoFocus type="url" placeholder="https://…" className="flex-[2_1_200px] px-3 py-2 text-[13px]" style={field} value={link.url} onChange={(e) => setLink({ ...link, url: e.target.value })} />
          <input type="text" placeholder="Titre affiché" className="flex-[1_1_140px] px-3 py-2 text-[13px]" style={field} value={link.title} onChange={(e) => setLink({ ...link, title: e.target.value })} />
          <button type="submit" className="pf-btn pf-btn-red pf-btn-sm">Ajouter</button><button type="button" className="pf-btn pf-btn-line pf-btn-sm" onClick={() => setAdding("")}>Annuler</button>
        </form>
      ) : adding === "test" ? (
        <div className="flex flex-wrap gap-2 mt-2.5 items-center">
          <select autoFocus className="flex-1 px-3 py-2 text-[13px]" style={field} value={testId ?? ""} onChange={(e) => { onTest(e.target.value ? Number(e.target.value) : null); setAdding(""); }}>
            <option value="">Choisir un test du catalogue…</option>
            {tests.map((t) => <option key={t.id} value={t.id}>{t.title}{t.status !== "publie" ? " (brouillon)" : ""}</option>)}
          </select>
          <button type="button" className="pf-btn pf-btn-line pf-btn-sm" onClick={() => setAdding("")}>Annuler</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-[12px]" style={{ color: "var(--pf-red)" }}>
          <span>+ Fichier, audio, lien ou test :</span>
          <label className="cursor-pointer underline underline-offset-2">{file.busy ? `Envoi… ${file.progress ?? 0} %` : "fichier"}<input type="file" className="hidden" onChange={(e) => { void upload(e.target.files?.[0], "file"); e.target.value = ""; }} /></label>
          <label className="cursor-pointer underline underline-offset-2">audio<input type="file" accept="audio/*" className="hidden" onChange={(e) => { void upload(e.target.files?.[0], "audio"); e.target.value = ""; }} /></label>
          <button type="button" className="border-0 bg-transparent p-0 cursor-pointer underline underline-offset-2 text-[12px]" style={{ color: "var(--pf-red)" }} onClick={() => setAdding("lien")}>lien</button>
          <button type="button" className="border-0 bg-transparent p-0 cursor-pointer underline underline-offset-2 text-[12px]" style={{ color: "var(--pf-red)" }} onClick={() => setAdding("test")}>test</button>
        </div>
      )}
    </div>
  );
}

/** Étape 2 : les exercices de la bibliothèque en tuiles, et « + Importer un fichier HTML ». */
function ExerciseTiles({ exercises, value, onChange, canWrite, onImported }: { exercises: Lesson["exercises"]; value: string; onChange: (k: string) => void; canWrite: boolean; onImported: () => void }) {
  const utils = trpc.useUtils();
  const up = useUpload("testFile");
  const [pending, setPending] = useState<{ path: string; name: string } | null>(null);
  const [title, setTitle] = useState("");
  const importIt = trpc.studio.importExercise.useMutation({
    onSuccess: (r) => { setPending(null); setTitle(""); onChange(r.key); onImported(); utils.creatrice.exercises.invalidate(); toast.success(`« ${r.title} » ajouté à votre bibliothèque`); },
    onError: (e) => toast.error(e.message),
  });
  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!/\.html?$/i.test(f.name)) return void toast.error("Choisissez un fichier .html");
    try { const r = await up.upload(new File([f], f.name, { type: "text/html" })); setPending({ path: r.path, name: f.name }); setTitle(f.name.replace(/\.html?$/i, "").replace(/[-_]+/g, " ")); } catch (e) { toast.error(e instanceof Error ? e.message : "Envoi impossible"); }
  };
  const tile = "min-h-24 p-3.5 text-left text-[13px] cursor-pointer";
  return (
    <>
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {exercises.map((x) => {
          const on = x.key === value;
          return (
            <button key={x.key} type="button" aria-pressed={on} className={tile} onClick={() => onChange(on ? "" : x.key)}
              style={on ? { border: "1px solid var(--pf-black)", background: "var(--pf-black)", color: "#F4EFE9" } : { ...field, background: "#fff", color: "var(--pf-ink)" }}>
              {x.title}
              {on && <span className="block mt-2 text-[11px]" style={{ color: "var(--pf-rose)" }}>✓ Choisie</span>}
            </button>
          );
        })}
        <label className={`${tile} ${canWrite ? "" : "opacity-50 pointer-events-none"}`} style={{ border: "1px dashed #CFC5BB", background: "var(--pf-s1)", color: "var(--pf-muted)" }}>
          {up.busy ? `Envoi… ${up.progress ?? 0} %` : "+ Importer un fichier HTML"}
          <input type="file" accept=".html,.htm,text/html" className="hidden" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
      </div>
      {pending && (
        <form className="flex flex-wrap gap-2 items-end mt-4 p-4" style={{ background: "var(--pf-s1)" }} onSubmit={(e) => { e.preventDefault(); importIt.mutate({ ...pending, title }); }}>
          <label className={`flex-1 ${small}`}>Nom de l’exercice, tel que vous le verrez dans la bibliothèque
            <input autoFocus type="text" maxLength={120} className="block w-full box-border mt-1.5 px-3 py-2.5 text-[13px]" style={field} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <button type="submit" className="pf-btn pf-btn-red pf-btn-sm" disabled={title.trim().length < 2 || importIt.isPending}>{importIt.isPending ? "Import…" : "Ajouter à la bibliothèque"}</button>
          <button type="button" className="pf-btn pf-btn-line pf-btn-sm" onClick={() => setPending(null)}>Annuler</button>
        </form>
      )}
    </>
  );
}

function AddSection({ onAdd, keys }: { onAdd: (k: SectionKey) => void; keys?: SectionKey[] }) {
  const [open, setOpen] = useState(false);
  return open ? (
    <div className="grid gap-2 sm:grid-cols-3">
      {ADDABLE.filter((a) => !keys || keys.includes(a.key)).map((a) => (
        <button key={a.key} type="button" className="text-left px-4 py-3.5 cursor-pointer bg-white" style={{ border: "1px solid var(--pf-line)" }} onClick={() => { onAdd(a.key); setOpen(false); }}>
          <span className="block text-[14px]">+ {a.title}</span><span className={`block mt-1 ${small} pf-light`}>{a.hint}</span>
        </button>
      ))}
    </div>
  ) : (
    <button type="button" className="pf-label w-full min-h-[52px] cursor-pointer" style={{ fontSize: 12, border: "1px dashed #CFC5BB", background: "var(--pf-s1)", color: "var(--pf-muted)" }} onClick={() => setOpen(true)}>+ Ajouter une section</button>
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
            <span aria-hidden="true" className="mt-0.5" style={{ color: "#B9AEA3", cursor: "grab" }}><GripVertical size={13} /></span>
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

/** Supprimer une leçon ou une expérience : sa page part à la corbeille de Notion ; les réponses des membres restent dans leur journal. */
function DeleteLesson({ lesson, open, onClose, onDone }: { lesson: Lesson; open: boolean; onClose: () => void; onDone: () => void }) {
  const utils = trpc.useUtils();
  const kind = lesson.format === "experience" ? "l’expérience" : "la leçon";
  const remove = trpc.build.archiveLesson.useMutation({
    onSuccess: async () => { await utils.studio.invalidate(); utils.build.invalidate(); onClose(); onDone(); toast.success(`${kind[0].toUpperCase()}${kind.slice(1)} est à la corbeille de Notion`); },
    onError: (e) => toast.error(e.message, { duration: 8000 }),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="pf sm:max-w-[500px]" aria-describedby={undefined}>
        <DialogTitle style={{ fontFamily: "var(--pf-serif)", fontWeight: 400, fontSize: 30 }}>Supprimer {kind}</DialogTitle>
        <p className="text-[14px] leading-relaxed">« {lesson.title} » part à la corbeille de Notion et disparaît du module pour les membres. Leurs réponses restent dans leur journal. On peut la restaurer depuis la corbeille de Notion.</p>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="pf-btn pf-btn-line pf-btn-sm" onClick={onClose}>Annuler</button>
          <button type="button" className="pf-btn pf-btn-red pf-btn-sm" disabled={remove.isPending} onClick={() => remove.mutate({ id: lesson.id })}>{remove.isPending ? "Suppression…" : `Supprimer ${kind}`}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** La colonne de droite : la leçon (commentaires, durée), la couverture, la vente, le pilier, Notion. */
function Side({ m, lesson, durationMin, onDuration, canWrite }: { m: Mod; lesson: Lesson | undefined; durationMin: number | null; onDuration: (n: number | null) => void; canWrite: boolean }) {
  const utils = trpc.useUtils();
  const navigate = useNavigate();
  const { upload, progress } = useUpload("courseImage");
  const [picking, setPicking] = useState(false);
  const [manage, setManage] = useState<"" | "lecon" | "renommer" | "supprimer">("");
  const modRef = { id: m.id, title: m.title, name: m.name, displayName: m.displayName, lessonCount: m.lessons.length, formations: m.formations };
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
        {m.coverCredit && <p className="mt-1.5 text-[11px] pf-muted"><Caption text={m.coverCredit} /></p>}
        {/* Ordinateur, banque Unsplash ou adresse : la même fenêtre que pour les images des sections */}
        <ImagePicker open={picking} onClose={() => setPicking(false)} onPick={(img) => cover.mutate({ moduleId: m.id, url: img.url, credit: img.caption })} />
        <div className="flex gap-3 mt-2.5">
          <button type="button" className="pf-btn pf-btn-line pf-btn-sm flex-1" disabled={!canWrite || cover.isPending || progress !== null} onClick={() => setPicking(true)}>{m.coverUrl ? "Changer la photo" : "Choisir une photo"}</button>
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

      {/* Renommer, supprimer : le module, ou la leçon ouverte (Laura, 1er déc. 2026). Tout part à la corbeille de Notion. */}
      <section className="flex flex-col items-start gap-2 text-[13px]">
        <h2 className="pf-label pf-muted mb-1.5" style={{ fontFamily: "var(--pf-sans)", fontSize: 10, fontWeight: 500 }}>Gérer</h2>
        <button type="button" className="pf-link" disabled={!canWrite} onClick={() => setManage("renommer")}>Renommer le module</button>
        <button type="button" className="pf-link" style={{ color: "var(--pf-red)" }} disabled={!canWrite} onClick={() => setManage("supprimer")}>Supprimer le module</button>
        {lesson && <button type="button" className="pf-link" style={{ color: "var(--pf-red)" }} disabled={!canWrite} onClick={() => setManage("lecon")}>Supprimer cette {lesson.format === "experience" ? "expérience" : "leçon"}</button>}
      </section>
      <RenameModule m={modRef} open={manage === "renommer"} onClose={() => { setManage(""); utils.studio.invalidate(); }} />
      <DeleteModule m={modRef} open={manage === "supprimer"} onClose={() => setManage("")} home />
      {lesson && <DeleteLesson lesson={lesson} open={manage === "lecon"} onClose={() => setManage("")} onDone={() => navigate(`/admin/createur/modules/${m.id}`, { replace: true })} />}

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
