import { useEffect, useRef } from "react";
import { Link, useParams } from "react-router";
import { ArrowLeft, ArrowRight, Check, Clock, Eye, Lock } from "lucide-react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { BlockList } from "@/components/course/Blocks";
import { LessonBody } from "@/components/course/LessonReader";
import { axisColor, moduleLine, opensLine } from "@/lib/experiences";
import { LESSON_TYPE_LABEL } from "../../../server/lib/courseBlocks";

type X = RouterOutputs["courses"]["experience"];
type Row = X["prolonger"][number];

const eyebrow = "text-[11px] font-semibold uppercase tracking-[0.16em]";
const h2 = "serif m-0 text-[clamp(28px,3.4vw,34px)] font-medium leading-tight";

/**
 * Une expérience (maquette « Mon parcours en expériences », écran 2) : la section en ligne reliée au module.
 * Présentation en haut, la pièce interactive au centre et en grand, puis « Pour prolonger » (exercices en cartes,
 * puis le défi dans le réseau). Une leçon sans partie s'affiche comme aujourd'hui, en liste.
 */
export default function ExperiencePage() {
  const sectionId = Number(useParams().sectionId);
  const utils = trpc.useUtils();
  const q = trpc.courses.experience.useQuery({ sectionId }, { retry: false });
  const opened = trpc.courses.openExperience.useMutation({ onSuccess: (r) => { if (r.ok) utils.courses.paths.invalidate(); } });
  const marked = useRef(0);
  const live = !!q.data && !q.data.preview;
  useEffect(() => {
    if (live && marked.current !== sectionId) { marked.current = sectionId; opened.mutate({ sectionId }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, sectionId]);

  const back = <Link to="/parcours/formations" className="self-start inline-flex items-center gap-2 text-[14px] p-muted no-underline"><ArrowLeft size={15} /> {q.data?.context?.pathTitle ?? "Mes parcours"}</Link>;
  if (q.isLoading) return <p className="p-muted text-center py-10 m-0">Chargement…</p>;
  if (!q.data) return <div className="max-w-[760px] mx-auto flex flex-col gap-4">{back}<p className="p-soft p-6 m-0 text-center">{q.error?.message ?? "Cette expérience n’est pas accessible."}</p></div>;
  const x = q.data;
  const c = x.context;
  const exercises = x.prolonger.filter((l) => l.type !== "defi");
  const challenges = x.prolonger.filter((l) => l.type === "defi");
  const lessonHref = (id: number) => `/parcours/experiences/${x.sectionId}/lecon/${id}`;

  return (
    <div className="max-w-[1180px] mx-auto flex flex-col gap-9">
      {back}
      {x.preview && <p className="m-0 p-soft px-4 py-3 text-[13.5px] flex items-center gap-2"><Eye size={15} className="flex-none" /> Aperçu de l’administration : cette expérience n’est pas dans votre parcours. Rien n’est enregistré.</p>}

      <header className="flex flex-col gap-3 max-w-[760px]">
        {(c?.module || c) && <span className={eyebrow} style={{ color: axisColor(c?.module?.axis), letterSpacing: "0.22em" }}>{[moduleLine(c?.module ?? null), c?.position ? `Expérience ${c.position} sur ${c.total}` : ""].filter(Boolean).join(" · ")}</span>}
        <h1 className="serif m-0 text-[clamp(40px,5vw,58px)] font-medium leading-[1.05]">{x.name}</h1>
        {x.intention && <p className="serif italic m-0 text-[clamp(20px,2.4vw,24px)] leading-snug p-muted">{x.intention}</p>}
      </header>

      <nav aria-label="Dans cette expérience" className="flex flex-wrap gap-2">
        <a href="#presentation" className="p-chip p-chip-on min-h-[38px] no-underline">Présentation</a>
        {x.experience.length > 0 && <a href="#experience" className="p-chip min-h-[38px] no-underline">L’expérience</a>}
        {x.prolonger.length > 0 && <a href="#prolonger" className="p-chip min-h-[38px] no-underline">Pour prolonger{exercises.length ? ` · ${exercises.length} exercice${exercises.length > 1 ? "s" : ""}` : ""}</a>}
      </nav>

      <section id="presentation" aria-labelledby="t-presentation" className="flex flex-wrap gap-7 scroll-mt-20">
        <div className="flex-[1_1_460px] min-w-0 flex flex-col gap-4">
          <h2 id="t-presentation" className={h2}>Présentation de l’expérience</h2>
          {x.presentation.map((p) => <div key={p.id} className="max-w-[640px] text-[15.5px] leading-relaxed"><BlockList blocks={p.blocks} /></div>)}
          {!x.presentation.length && <p className="m-0 text-[15px] p-muted max-w-[640px]">La présentation de cette expérience arrive bientôt.</p>}
        </div>
        {(x.steps.length > 0 || x.minutes || x.takeaway || x.experience.length > 0) && (
          <aside className="flex-[1_1_300px] self-start p-card p-6 flex flex-col gap-4">
            {(x.steps.length > 0 || x.minutes) && (
              <div className="flex flex-col gap-1">
                <span className={eyebrow} style={{ color: "var(--p-gold)" }}>Ce que vous allez vivre</span>
                {x.minutes ? <span className="text-[13.5px] p-muted">{x.minutes} minutes, à votre rythme</span> : null}
              </div>
            )}
            {x.steps.length > 0 && <ol className="m-0 pl-5 flex flex-col gap-2.5 text-[14.5px] leading-normal">{x.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
            {x.takeaway && (
              <div className="flex flex-col gap-1 pt-3.5 border-t" style={{ borderColor: "var(--p-line)" }}>
                <span className={eyebrow} style={{ color: "var(--p-gold)" }}>Vous repartez avec</span>
                <span className="text-[14.5px] leading-normal">{x.takeaway}</span>
              </div>
            )}
            {x.experience.length > 0 && <a href="#experience" className="p-btn-primary no-underline justify-center">Commencer l’expérience</a>}
          </aside>
        )}
      </section>

      {x.experience.length > 0 && (
        <section id="experience" aria-labelledby="t-experience" className="flex flex-col gap-4 scroll-mt-20">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="t-experience" className={h2}>L’expérience</h2>
            <span className="text-[13px] p-muted">Vos réponses s’enregistrent au fil de l’eau et restent privées.</span>
          </div>
          {x.experience.map((l) => <Piece key={l.id} id={l.id} preview={x.preview} />)}
        </section>
      )}

      {x.prolonger.length > 0 && (
        <section id="prolonger" aria-labelledby="t-prolonger" className="flex flex-col gap-4 scroll-mt-20">
          <div className="flex flex-col gap-1.5">
            <h2 id="t-prolonger" className={h2}>Pour prolonger</h2>
            {exercises.length > 0 && <p className="m-0 text-[14.5px] p-muted">{exercises.length > 1 ? `${exercises.length} exercices pour faire vivre cette expérience dans votre semaine. Faites-les dans l’ordre qui vous parle.` : "Un exercice pour faire vivre cette expérience dans votre semaine."}</p>}
          </div>
          {x.constellation && !x.preview && <KeyValues />}
          {exercises.length > 0 && (
            <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))" }}>
              {exercises.map((l, i) => <ExerciseCard key={l.id} l={l} n={i + 1} href={x.preview ? null : lessonHref(l.id)} />)}
            </div>
          )}
          {challenges.map((l) => (
            <div key={l.id} className="p-soft px-6 py-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3.5">
              <div className="flex-[1_1_420px] flex flex-col gap-1">
                <span className={eyebrow} style={{ color: "var(--p-gold)" }}>Défi dans le réseau</span>
                <span className="text-[15px] leading-relaxed">{l.intention || l.title}</span>
              </div>
              {l.done
                ? <Link to={lessonHref(l.id)} className="p-btn-outline no-underline" style={{ color: "var(--p-ink)" }}><Check size={16} /> Défi relevé</Link>
                : x.preview ? <span className="p-btn-primary opacity-60">Relever le défi</span> : <Link to={lessonHref(l.id)} className="p-btn-primary no-underline">Relever le défi</Link>}
            </div>
          ))}
          <p className="m-0 text-[13px] p-muted">Vos réponses vont dans votre journal privé. Avec votre accord, le coach IA s’en souvient pour la suite de votre parcours.</p>
        </section>
      )}

      {x.others.length > 0 && (
        <section aria-label="Les leçons" className="flex flex-col gap-2.5">
          <h2 className={h2}>Les leçons</h2>
          <ul className="list-none m-0 p-0 flex flex-col gap-1">
            {x.others.map((l) => {
              const body = (
                <>
                  <span className="w-6 h-6 rounded-full flex items-center justify-center flex-none" style={l.done ? { background: "var(--p-accent)", color: "#fff" } : { border: "1.5px solid var(--p-line-2)" }}>{l.done ? <Check size={13} strokeWidth={3} /> : null}</span>
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className="leading-snug">{l.title}</span>
                    <span className="text-[12.5px] p-faint flex flex-wrap items-center gap-x-2.5"><span>{LESSON_TYPE_LABEL[l.type]}</span>{l.durationMin ? <span className="flex items-center gap-1"><Clock size={12} /> {l.durationMin} min</span> : null}</span>
                  </span>
                </>
              );
              return <li key={l.id}>{x.preview ? <div className="flex items-center gap-3 p-2">{body}</div> : <Link to={lessonHref(l.id)} className="flex items-center gap-3 p-2 rounded-lg no-underline hover:bg-black/5 dark:hover:bg-white/5" style={{ color: "var(--p-ink)" }}>{body}</Link>}</li>;
            })}
          </ul>
        </section>
      )}

      {c && <Footer x={x} />}
    </div>
  );
}

/** La pièce interactive : la leçon elle-même, au centre et en grand (exercice intégré, test, entraînement…). */
function Piece({ id, preview }: { id: number; preview: boolean }) {
  const utils = trpc.useUtils();
  const live = trpc.courses.lesson.useQuery({ id }, { enabled: !preview, retry: false });
  const draft = trpc.build.preview.useQuery({ id }, { enabled: preview, retry: false });
  const opened = trpc.courses.markOpened.useMutation({ onSuccess: () => utils.courses.experience.invalidate() });
  const marked = useRef(0);
  const ready = !preview && !!live.data;
  useEffect(() => {
    if (ready && marked.current !== id) { marked.current = id; opened.mutate({ id }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, id]);
  const m = preview ? draft.data : live.data;
  const error = preview ? draft.error : live.error;
  return (
    <div className="rounded-[26px] p-5 sm:p-8 flex flex-col gap-6 min-h-[320px]" style={{ background: "var(--p-surface)", border: "1px solid var(--p-line)", boxShadow: "0 1px 3px rgba(0,0,0,.06)" }}>
      {m ? (
        <>
          <h3 className="serif m-0 text-[clamp(24px,2.8vw,30px)] font-medium leading-tight">{m.title}</h3>
          <LessonBody m={m} />
          {!preview && live.data && <Link to={`/parcours/experiences/${live.data.section.id}/lecon/${id}`} className="p-btn-ghost self-start no-underline text-[13.5px]">Ouvrir sur une page à part <ArrowRight size={14} /></Link>}
        </>
      ) : error ? <p className="m-0 p-muted">{error.message}</p> : <p className="m-0 p-muted">Chargement de l’expérience…</p>}
    </div>
  );
}

function ExerciseCard({ l, n, href }: { l: Row; n: number; href: string | null }) {
  return (
    <article className="p-card p-6 flex flex-col gap-3">
      <span className="text-[12px] p-muted flex items-center gap-2">Exercice {n}{l.durationMin ? ` · ${l.durationMin} min` : ""}{l.done && <span className="inline-flex items-center gap-1" style={{ color: "var(--p-accent-text)" }}><Check size={13} /> Fait</span>}</span>
      <span className="serif text-[25px] leading-[1.15]">{l.title}</span>
      {l.intention && <p className="m-0 text-[14px] leading-relaxed">{l.intention}</p>}
      {href ? <Link to={href} className="mt-auto text-[14px] font-medium p-link">{l.done ? "Revoir" : "Commencer"}</Link> : <span className="mt-auto text-[13px] p-faint">Aperçu</span>}
    </article>
  );
}

/** Ses trois valeurs clés, quand l'expérience est celle de la constellation. */
function KeyValues() {
  const d = trpc.parcours.dashboard.useQuery().data;
  if (!d?.values.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <span className="text-[13.5px] p-muted">Vos trois valeurs clés :</span>
      {d.values.map((v) => <span key={v.name} className="h-[34px] px-3.5 rounded-full inline-flex items-center text-[14px]" style={{ background: "var(--p-surface-2)" }}>{v.name}</span>)}
    </div>
  );
}

/** La prochaine expérience et « J'ai terminé cette expérience ». */
function Footer({ x }: { x: X }) {
  const utils = trpc.useUtils();
  const c = x.context!;
  const finish = trpc.courses.finishExperience.useMutation({
    onSuccess: (r, v) => {
      utils.courses.experience.invalidate();
      utils.courses.paths.invalidate();
      if (v.done) toast.success(r.nextOpen ? "Bravo, expérience vécue. La suivante vous attend." : "Bravo, expérience vécue");
    },
    onError: (e) => toast.error(e.message),
  });
  const n = c.next;
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 px-6 py-5 rounded-[20px] border border-dashed" style={{ borderColor: "var(--p-line-2)" }}>
      <div className="flex flex-col gap-1 min-w-0">
        {n ? (
          <>
            <span className="text-[12px] font-semibold tracking-[0.1em] uppercase" style={{ color: "var(--p-accent-text)" }}>Prochaine expérience</span>
            <span className="serif text-[26px] leading-tight">{n.name}</span>
            {n.open && n.sectionId
              ? <Link to={`/parcours/experiences/${n.sectionId}`} className="text-[13.5px] p-link">Elle est ouverte : la vivre maintenant</Link>
              : <span className="text-[13.5px] p-muted flex items-center gap-1.5"><Lock size={13} /> {n.sectionId ? opensLine(c.mode, n.afterSession, n.on) : "En préparation"}</span>}
          </>
        ) : <span className="serif text-[24px] leading-tight">C’est la dernière expérience de votre chemin.</span>}
      </div>
      {c.done
        ? <span className="flex flex-wrap items-center gap-3"><span className="flex items-center gap-2 font-semibold"><Check size={18} style={{ color: "var(--p-accent-text)" }} /> Expérience vécue</span><button type="button" className="p-btn-ghost text-[13px]" disabled={finish.isPending} onClick={() => finish.mutate({ sectionId: x.sectionId, done: false })}>Marquer comme non terminée</button></span>
        : <button type="button" className="p-btn-outline" disabled={finish.isPending} onClick={() => finish.mutate({ sectionId: x.sectionId, done: true })}>J’ai terminé cette expérience</button>}
    </section>
  );
}
