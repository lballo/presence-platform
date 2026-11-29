import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { ArrowLeft, ArrowRight, Check, Clock, Lock, Share2 } from "lucide-react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { VideoEmbed } from "@/components/VideoEmbed";
import type { TestResult } from "@/lib/courseTest";
import { lessonBackHref } from "@/lib/experiences";
import { exerciseKeyIn, LESSON_TYPE_LABEL, type CourseBlock } from "../../../server/lib/courseBlocks";
import { ExerciseFrame } from "./ExerciseFrame";
import { BlockList } from "./Blocks";
import { HashtagPanel } from "./HashtagPanel";
import { TestEmbed } from "./TestEmbed";
import { IntegratedTest } from "@/pages/parcours/TestPage";

type Preview = RouterOutputs["build"]["preview"];
type Live = RouterOutputs["courses"]["lesson"];
type Tag = Live["hashtags"][number];

export function Rubric({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="flex flex-col gap-3" aria-label={title}>
      <h2 className="m-0 text-[clamp(25px,3vw,30px)] leading-tight">{title}</h2>
      {children}
    </section>
  );
}

const hasContent = (blocks: CourseBlock[]) => blocks.length > 0;

/** La lecture d'une expérience. En aperçu : le même affichage, sans rien enregistrer. */
export function LessonReader({ m }: { m: Live | Preview }) {
  const live = m.preview ? null : (m as Live);
  const [tag, setTag] = useState<Tag | null>(null);
  return (
    <article className="max-w-[760px] mx-auto flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        {m.module && <span className="p-eyebrow">{m.module.title}</span>}
        <h1 className="text-[clamp(34px,5vw,48px)] leading-[1.08] m-0">{m.title}</h1>
        <div className="flex flex-wrap items-center gap-2 text-[14px] p-muted">
          <span>{LESSON_TYPE_LABEL[m.type]}</span>
          {m.durationMin ? <span className="flex items-center gap-1"><Clock size={14} /> {m.durationMin} min</span> : null}
          {m.hashtags.map((t) => <button key={t.id} type="button" className="p-pill h-[26px] text-[12.5px] hover:brightness-95" style={{ color: "var(--p-ink)" }} onClick={() => setTag(t)}>#{t.name}</button>)}
        </div>
      </header>
      <HashtagPanel tag={tag} onClose={() => setTag(null)} />
      <LessonBody m={m} />
      {live && <Finish m={live} />}
    </article>
  );
}

/**
 * Le corps d'une leçon : intention, vidéo, contenu, test, exercice, défi. Seul dans la page d'une expérience
 * (la pièce interactive au centre), ou dans la page de la leçon. `noVideo` : pas de vidéo de présentation.
 */
export function LessonBody({ m, noVideo, hideSummary, hideExercise }: { m: Live | Preview; noVideo?: boolean; hideSummary?: boolean; hideExercise?: boolean }) {
  const live = m.preview ? null : (m as Live);
  const r = { intention: m.rubrics.intention ?? [], contenu: m.rubrics.contenu ?? [], exercice: m.rubrics.exercice ?? [], defi: m.rubrics.defi ?? [], plusLoin: m.rubrics.plusLoin ?? [] };
  // L'encadré vient des champs de l'expérience (« Ce que vous allez vivre », « Vous repartez avec »)
  const steps = m.steps ?? [];
  const takeaway = m.takeaway ?? "";
  // L'exercice choisi en propriété ; un lien vers lui encore dans le contenu suffit, il ne s'affiche pas deux fois
  const exercise = !hideExercise && m.exerciseKey && !exerciseKeyIn([...r.contenu, ...r.exercice]) ? m.exerciseKey : "";
  const intro = r.intention.filter((b) => b.type !== "heading");
  const questions = r.exercice.filter((b) => b.type === "bullet" || b.type === "number");
  const exerciseText = r.exercice.filter((b) => b.type !== "bullet" && b.type !== "number");
  return (
    <>
      {(hasContent(intro) || m.intention) && (
        <div className="serif italic text-[clamp(21px,2.6vw,26px)] leading-snug px-5 py-4 rounded-2xl [&_.p-rich]:text-[length:inherit] [&_.p-rich]:leading-snug" style={{ background: "var(--p-accent-soft)" }}>
          {hasContent(intro) ? <BlockList blocks={intro} /> : m.intention}
        </div>
      )}

      {m.videoUrl && !noVideo && <VideoEmbed url={m.videoUrl} title={m.title} />}
      {hasContent(r.contenu) && <Rubric title="Contenu"><BlockList blocks={r.contenu} /></Rubric>}
      {!hideSummary && (steps.length > 0 || takeaway) && (
        <aside className="p-6 flex flex-col gap-[18px] rounded-[20px]" style={{ border: "1px solid var(--p-line)", background: "var(--p-surface)" }} aria-label="Ce que vous allez vivre">
          {steps.length > 0 && (
            <div className="flex flex-col gap-2.5">
              <span className="flex flex-col gap-1"><span className="text-[11px] font-semibold uppercase tracking-[0.16em]" style={{ color: "var(--p-gold)" }}>Ce que vous allez vivre</span>{m.durationMin ? <span className="text-[13.5px] p-muted">{m.durationMin} minutes, à votre rythme</span> : null}</span>
              <ol className="m-0 pl-5 flex flex-col gap-2.5 text-[14.5px] leading-normal">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            </div>
          )}
          {takeaway && <div className={`flex flex-col gap-1 ${steps.length ? "pt-3.5 border-t" : ""}`} style={{ borderColor: "var(--p-line)" }}><span className="text-[11px] font-semibold uppercase tracking-[0.16em]" style={{ color: "var(--p-gold)" }}>Vous repartez avec</span><span className="text-[14.5px] leading-normal">{takeaway}</span></div>}
        </aside>
      )}
      {m.testUrl && <TestRubric m={m} live={live} />}
      {m.test && (
        <Rubric title="Test">
          {live ? <IntegratedTest id={m.test.id} /> : (
            <div className="p-card p-4 sm:p-5 flex flex-col gap-1.5">
              <span className="font-medium">{m.test.title}{m.test.durationMin ? <span className="p-muted font-normal"> · {m.test.durationMin} min</span> : null}</span>
              {m.test.description && <span className="text-[14px] p-muted">{m.test.description}</span>}
              <span className="text-[13px] p-muted">Aperçu : les membres passent le test ici, dans son cadre, et retrouvent leur résultat dans Mes tests.</span>
            </div>
          )}
        </Rubric>
      )}

      {(hasContent(r.exercice) || live || exercise) && (
        <Rubric title="Exercice">
          {exercise && <div className="p-card p-4 sm:p-5"><ExerciseFrame exerciseKey={exercise} inline /></div>}
          {hasContent(exerciseText) && <BlockList blocks={exerciseText} />}
          <p className="m-0 flex items-start gap-2 text-[13.5px] p-muted"><Lock size={14} className="flex-none mt-0.5" /> Vos réponses sont privées : personne d’autre ne les lit, sauf si vous en partagez une avec Laura. Vous les retrouvez dans <Link to="/parcours/reponses" className="p-link">Mes réponses</Link>.</p>
          {questions.map((q) => <Answer key={q.id} lessonId={m.id} questionId={q.id} label={"html" in q ? q.html : ""} saved={live?.answers.find((a) => a.questionId === q.id)} preview={!live} />)}
          <Answer lessonId={m.id} questionId="note" label="Mes réflexions" saved={live?.answers.find((a) => a.questionId === "note")} preview={!live} />
        </Rubric>
      )}

      {hasContent(r.defi) && (
        <Rubric title="Défi dans le réseau">
          <BlockList blocks={r.defi} />
          {live ? <Challenge m={live} /> : <button type="button" className="p-btn-outline p-btn-sm self-start" disabled>J’ai relevé ce défi</button>}
        </Rubric>
      )}

      {hasContent(r.plusLoin) && <Rubric title="Pour aller plus loin"><BlockList blocks={r.plusLoin} /></Rubric>}
    </>
  );
}

/** Une réponse du journal : enregistrée toute seule, partageable avec Laura. */
function Answer({ lessonId, questionId, label, saved, preview }: { lessonId: number; questionId: string; label: string; saved?: Live["answers"][number]; preview: boolean }) {
  const utils = trpc.useUtils();
  const [text, setText] = useState(saved?.answer ?? "");
  const [id, setId] = useState<number | null>(saved?.id ?? null);
  const [shared, setShared] = useState(!!saved?.sharedAt);
  const [status, setStatus] = useState<"" | "saving" | "saved">("");
  const last = useRef(saved?.answer ?? "");
  const timer = useRef<number | undefined>(undefined);
  const save = trpc.courses.saveAnswer.useMutation({
    onSuccess: (r) => { setId(r.id); if (!r.id) setShared(false); setStatus("saved"); utils.courses.answers.invalidate(); utils.coachMemory.invalidate(); },
    onError: (e) => { setStatus(""); toast.error(e.message); },
  });
  const share = trpc.courses.shareAnswer.useMutation({
    onSuccess: (_r, v) => { setShared(v.shared); utils.courses.answers.invalidate(); toast.success(v.shared ? "Laura retrouvera cette réponse dans la préparation de votre coaching" : "Option retirée : cette réponse redevient privée"); },
    onError: (e) => toast.error(e.message),
  });
  const flush = (value = text) => {
    window.clearTimeout(timer.current);
    if (value === last.current || preview) return;
    last.current = value;
    setStatus("saving");
    save.mutate({ lessonId, questionId, answer: value });
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const inputId = `reponse-${questionId}`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-[15.5px] font-medium leading-snug" dangerouslySetInnerHTML={{ __html: label }} />
      <textarea id={inputId} className="p-field text-[15px] leading-relaxed" rows={4} maxLength={8000} disabled={preview} placeholder={preview ? "Aperçu : rien n’est enregistré" : "Écrivez ici, avec vos mots…"} value={text}
        onChange={(e) => { const v = e.target.value; setText(v); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => flush(v), 1200); }}
        onBlur={() => flush()} />
      <span className="flex flex-wrap items-center justify-between gap-2 min-h-[28px]">
        <span className="text-[12.5px] p-faint" role="status">{status === "saving" ? "Enregistrement…" : status === "saved" ? "Enregistré dans Mes réponses" : ""}</span>
        {id && <button type="button" className="p-btn-ghost text-[13px] min-h-0" disabled={share.isPending} onClick={() => share.mutate({ id, shared: !shared })}><Share2 size={13} /> {shared ? "À travailler en coaching avec Laura · retirer" : "À travailler en coaching avec Laura"}</button>}
      </span>
    </div>
  );
}

function TestRubric({ m, live }: { m: Live | Preview; live: Live | null }) {
  const utils = trpc.useUtils();
  const [taking, setTaking] = useState(!live?.testResults.length);
  const save = trpc.courses.saveTestResult.useMutation({
    onSuccess: () => { utils.courses.lesson.invalidate({ id: m.id }); utils.courses.answers.invalidate(); utils.coachMemory.invalidate(); setTaking(false); toast.success("Votre résultat est enregistré"); },
    onError: (e) => toast.error(e.message),
  });
  const share = trpc.courses.shareTest.useMutation({ onSuccess: (_r, v) => { utils.courses.lesson.invalidate({ id: m.id }); toast.success(v.shared ? "Résultat partagé avec Laura" : "Partage repris : ce résultat redevient privé"); }, onError: (e) => toast.error(e.message) });
  const onResult = (result: TestResult) => {
    if (!live) { toast.info(`Aperçu : résultat reçu (${result.label || result.summary}), rien n’est enregistré`); return; }
    save.mutate({ lessonId: m.id, result });
  };
  const latest = live?.testResults[0];
  return (
    <Rubric title="Test" id="test">
      {latest?.result && (
        <div className="p-soft p-4 flex flex-col gap-1.5">
          <span className="text-[12px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--p-gold)" }}>Votre résultat</span>
          {latest.result.label && <span className="serif text-[24px] leading-tight">{latest.result.label}</span>}
          {latest.result.summary && <p className="m-0 text-[15px] leading-relaxed whitespace-pre-line">{latest.result.summary}</p>}
          <span className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
            <button type="button" className="p-btn-ghost text-[13px] min-h-0" onClick={() => setTaking(!taking)}>{taking ? "Masquer le test" : "Refaire le test"}</button>
            <button type="button" className="p-btn-ghost text-[13px] min-h-0" disabled={share.isPending} onClick={() => share.mutate({ id: latest.id, shared: !latest.sharedAt })}><Share2 size={13} /> {latest.sharedAt ? "Partagé avec Laura · reprendre" : "Partager avec Laura"}</button>
          </span>
        </div>
      )}
      {taking && <TestEmbed url={m.testUrl} title={`Test : ${m.title}`} onResult={onResult} />}
    </Rubric>
  );
}

function Challenge({ m }: { m: Live }) {
  const utils = trpc.useUtils();
  const save = trpc.courses.saveChallenge.useMutation({
    onSuccess: (_r, v) => { utils.courses.lesson.invalidate({ id: m.id }); utils.courses.answers.invalidate(); utils.coachMemory.invalidate(); if (v.done) toast.success("Bravo, c’est noté"); },
    onError: (e) => toast.error(e.message),
  });
  return <ChallengeForm doneAt={m.challengeDoneAt} savedNote={m.challengeNote} pending={save.isPending} onSave={(done, note) => save.mutate({ lessonId: m.id, done, note })} />;
}

/** « J'ai relevé ce défi », avec une note facultative : le même geste dans chaque expérience. */
export function ChallengeForm({ doneAt, savedNote, pending, onSave }: { doneAt: Date | string | null; savedNote: string; pending: boolean; onSave: (done: boolean, note: string) => void }) {
  const [note, setNote] = useState(savedNote);
  const [open, setOpen] = useState(false);
  const done = !!doneAt;
  useEffect(() => { setOpen(false); }, [doneAt]);
  if (!done && !open) return <button type="button" className="p-btn-outline p-btn-sm self-start" onClick={() => setOpen(true)}>J’ai relevé ce défi</button>;
  return (
    <div className="p-soft p-4 flex flex-col gap-2.5">
      {done && <span className="flex items-center gap-2 font-medium"><Check size={16} style={{ color: "var(--p-accent-text)" }} /> Défi relevé</span>}
      <label className="flex flex-col gap-1 text-[13.5px] p-muted"><span>Une note pour vous (facultative)</span><textarea className="p-field text-[15px]" rows={2} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <span className="flex flex-wrap gap-2">
        <button type="button" className="p-btn-primary p-btn-sm" disabled={pending} onClick={() => onSave(true, note)}>{done ? "Enregistrer ma note" : "C’est relevé"}</button>
        {done ? <button type="button" className="p-btn-ghost" disabled={pending} onClick={() => { setNote(""); onSave(false, ""); }}>Pas encore relevé</button> : <button type="button" className="p-btn-outline p-btn-sm" onClick={() => setOpen(false)}>Annuler</button>}
      </span>
    </div>
  );
}

/** « J'ai terminé cet exercice », puis les exercices voisins dans l'expérience, ou le retour à l'expérience. */
function Finish({ m }: { m: Live }) {
  const utils = trpc.useUtils();
  const memory = trpc.coachMemory.state.useQuery();
  const complete = trpc.courses.complete.useMutation({
    onSuccess: (_r, v) => { utils.courses.invalidate(); if (v.done) toast.success("C’est noté : exercice terminé"); },
    onError: (e) => toast.error(e.message),
  });
  const done = !!m.completedAt;
  return (
    <footer className="flex flex-col gap-4 pt-6 border-t" style={{ borderColor: "var(--p-line)" }}>
      {done
        ? <div className="flex flex-wrap items-center justify-between gap-3"><span className="flex items-center gap-2 font-semibold"><Check size={18} style={{ color: "var(--p-accent-text)" }} /> Exercice terminé</span><button type="button" className="p-btn-ghost" disabled={complete.isPending} onClick={() => complete.mutate({ lessonId: m.id, done: false })}>Marquer comme non terminée</button></div>
        : <button type="button" className="p-btn-primary self-center" disabled={complete.isPending} onClick={() => complete.mutate({ lessonId: m.id, done: true })}><Check size={18} /> J’ai terminé cet exercice</button>}
      {memory.data?.active && <p className="m-0 text-[14px] p-muted text-center">Le coach garde le fil de votre chemin. <Link to="/parametres/confidentialite/memoire" className="p-link">Voir ce qu’il retient de vous</Link></p>}
      <nav className="flex flex-wrap items-stretch justify-between gap-3" aria-label="Expériences voisines">
        {m.prev && m.module
          ? <Link to={`/parcours/experiences/${m.module.id}/${m.prev.id}`} className="no-underline flex items-center gap-2 min-w-0 flex-[1_1_220px]" style={{ color: "var(--p-ink)" }}><ArrowLeft size={16} className="flex-none" /><span className="flex flex-col min-w-0"><span className="text-[12.5px] p-muted">Expérience précédente</span><span className="font-medium leading-snug">{m.prev.title}</span></span></Link>
          : <Link to={m.module ? lessonBackHref(m.module.id, m.part) : "/parcours"} className="p-btn-ghost no-underline"><ArrowLeft size={15} /> Retour à l’expérience</Link>}
        {m.next && m.module
          ? <Link to={`/parcours/experiences/${m.module.id}/${m.next.id}`} className="no-underline flex items-center justify-end gap-2 min-w-0 flex-[1_1_220px] text-right" style={{ color: "var(--p-ink)" }}><span className="flex flex-col min-w-0"><span className="text-[12.5px] p-muted">Expérience suivante</span><span className="font-medium leading-snug">{m.next.title}</span></span><ArrowRight size={16} className="flex-none" /></Link>
          : m.prev && <Link to={m.module ? lessonBackHref(m.module.id, m.part) : "/parcours"} className="p-btn-outline no-underline self-center" style={{ color: "var(--p-ink)" }}>Retour à l’expérience</Link>}
      </nav>
    </footer>
  );
}
