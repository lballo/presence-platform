import { useEffect, useRef, type CSSProperties } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router";
import { ArrowLeft, ArrowRight, Check, Clock, Eye, Lock } from "lucide-react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { BlockList } from "@/components/course/Blocks";
import { ExerciseFrame } from "@/components/course/ExerciseFrame";
import { LessonBody } from "@/components/course/LessonReader";
import { FurtherList } from "@/components/course/FurtherList";
import { exercisePath } from "@/lib/exercises";
import { axisColor, opensLine, splitTitle } from "@/lib/experiences";
import type { CourseBlock } from "../../../server/lib/courseBlocks";
import { LESSON_TYPE_LABEL, readingStyle } from "../../../server/lib/courseBlocks";

type X = RouterOutputs["courses"]["brick"];
type Row = X["prolonger"][number];

const eyebrow = "text-[11px] font-semibold uppercase tracking-[0.16em]";
const NUMBERS = ["", "Un", "Deux", "Trois", "Quatre", "Cinq", "Six", "Sept", "Huit", "Neuf", "Dix"];
const inWords = (n: number) => NUMBERS[n] ?? String(n);
/** Le cadre des cartes de la maquette : un trait fin, sans ombre. */
const frame = { border: "1px solid var(--p-line)", borderRadius: 20, background: "var(--p-surface)" };
const h2 = "serif m-0 text-[clamp(28px,3.4vw,34px)] font-medium leading-tight";

type Step = "presentation" | "experience" | "prolonger";
const STEP_LABEL: Record<Step, string> = { presentation: "Présentation", experience: "L’expérience", prolonger: "Pour prolonger" };
/** L'adresse d'une étape (côté membre, on parle toujours d'expérience, jamais de brique). */
const stepUrl = (moduleId: number, step: Step) => `/parcours/experiences/${moduleId}${step === "presentation" ? "" : `/${step}`}`;

/**
 * Une expérience du parcours (un module), en trois temps, une page chacun (demande de Laura) : la Présentation, puis
 * L'expérience (la principale, en grand, avec « Marquer comme terminée »), puis les félicitations et le miel gagné,
 * suivis de « Pour prolonger ». Une partie vide est sautée. Maquette « Une expérience · la constellation ».
 */
export default function BrickPage({ step: wanted }: { step: Step }) {
  const moduleId = Number(useParams().moduleId);
  const utils = trpc.useUtils();
  const navigate = useNavigate();
  const { state } = useLocation() as { state: { honey?: number; justDone?: boolean } | null };
  const q = trpc.courses.brick.useQuery({ moduleId }, { retry: false });
  const opened = trpc.courses.openBrick.useMutation({ onSuccess: (r) => { if (r.ok) utils.courses.paths.invalidate(); } });
  const marked = useRef(0);
  const live = !!q.data && !q.data.preview;
  useEffect(() => {
    if (live && marked.current !== moduleId) { marked.current = moduleId; opened.mutate({ moduleId }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, moduleId]);
  useEffect(() => { window.scrollTo(0, 0); }, [wanted, moduleId]);

  const back = <Link to="/parcours/formations" className="self-start inline-flex items-center gap-2 text-[14px] p-muted no-underline"><ArrowLeft size={15} /> {q.data?.context ? splitTitle(q.data.context.pathTitle).title : "Mes parcours"}</Link>;
  if (q.isLoading) return <p className="p-muted text-center py-10 m-0">Chargement…</p>;
  if (!q.data) return <div className="max-w-[760px] mx-auto flex flex-col gap-4">{back}<p className="p-soft p-6 m-0 text-center">{q.error?.message ?? "Cette expérience n’est pas accessible."}</p></div>;
  const x = q.data;
  const c = x.context;
  const hasPresentation = x.presentation.length > 0 || x.steps.length > 0 || !!x.takeaway;
  const steps: Step[] = [...(hasPresentation ? ["presentation" as const] : []), ...(x.experience.length ? ["experience" as const] : []), "prolonger"];
  if (!steps.includes(wanted)) return <Navigate to={stepUrl(moduleId, steps[0])} replace />;
  const index = steps.indexOf(wanted);
  const next = steps[index + 1];

  return (
    <div className="p-read max-w-[1180px] mx-auto flex flex-col gap-8" style={readingStyle(x.font, x.textSize) as CSSProperties}>
      {back}
      {x.preview && <p className="m-0 p-soft px-4 py-3 text-[13.5px] flex items-center gap-2"><Eye size={15} className="flex-none" /> Aperçu de l’administration : cette expérience n’est pas ouverte dans votre parcours. Rien n’est enregistré.</p>}

      <header className="flex flex-col gap-3 max-w-[760px]">
        <span className={eyebrow} style={{ color: axisColor(x.axis), letterSpacing: "0.22em" }}>{[x.axis, x.title !== x.name ? x.title : "", c?.position ? `Expérience ${c.position} sur ${c.total}` : ""].filter(Boolean).join(" · ")}</span>
        <h1 className="serif m-0 text-[clamp(40px,5vw,58px)] font-medium leading-[1.05]">{x.name}</h1>
        {x.intention && wanted === "presentation" && <p className="serif italic m-0 text-[clamp(20px,2.4vw,24px)] leading-snug p-muted">{x.intention}</p>}
      </header>

      {steps.length > 1 && (
        <nav aria-label="Les étapes de l’expérience">
          <ol className="list-none m-0 p-0 flex flex-wrap items-center gap-2">
            {steps.map((s, i) => {
              const on = s === wanted;
              const label = <><span className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[11.5px] font-semibold" style={on ? { background: "var(--p-surface)", color: "var(--p-ink)" } : { background: "var(--p-surface-2)" }}>{i + 1}</span>{STEP_LABEL[s]}</>;
              return (
                <li key={s} className="flex items-center gap-2">
                  {i > 0 && <span aria-hidden="true" className="w-5 h-px" style={{ background: "var(--p-line-2)" }} />}
                  {on
                    ? <span aria-current="step" className="inline-flex items-center gap-2 min-h-[38px] px-3.5 rounded-full text-[13.5px] font-medium" style={{ background: "var(--p-ink)", color: "var(--p-surface)" }}>{label}</span>
                    : <Link to={stepUrl(moduleId, s)} className="inline-flex items-center gap-2 min-h-[38px] px-3.5 rounded-full text-[13.5px] no-underline border" style={{ borderColor: "var(--p-line-2)", color: "var(--p-ink)" }}>{label}</Link>}
                </li>
              );
            })}
          </ol>
        </nav>
      )}

      {wanted === "presentation" && (
        <>
          <section aria-labelledby="t-presentation" className="flex flex-wrap gap-7">
            <div className="flex-[1_1_460px] min-w-0 flex flex-col gap-4">
              <h2 id="t-presentation" className={h2}>Présentation de l’expérience</h2>
              {x.presentation.map((p) => <div key={p.id} className="max-w-[680px]"><BlockList blocks={p.blocks} /></div>)}
            </div>
            {(x.steps.length > 0 || x.takeaway) && (
              <aside className="flex-[1_1_300px] self-start p-6 flex flex-col gap-[18px]" style={frame}>
                {x.steps.length > 0 && (
                  <div className="flex flex-col gap-2.5">
                    <span className="flex flex-col gap-1"><span className={eyebrow} style={{ color: "var(--p-gold)" }}>Ce que vous allez vivre</span>{x.minutes ? <span className="text-[13.5px] p-muted">{x.minutes} minutes, à votre rythme</span> : null}</span>
                    <ol className="m-0 pl-5 flex flex-col gap-2.5 text-[14.5px] leading-normal">{x.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                  </div>
                )}
                {x.takeaway && (
                  <div className={`flex flex-col gap-1 ${x.steps.length ? "pt-3.5 border-t" : ""}`} style={{ borderColor: "var(--p-line)" }}>
                    <span className={eyebrow} style={{ color: "var(--p-gold)" }}>Vous repartez avec</span>
                    <span className="text-[14.5px] leading-normal">{x.takeaway}</span>
                  </div>
                )}
              </aside>
            )}
          </section>
          {next && <Link to={stepUrl(moduleId, next)} className="p-btn-primary no-underline self-center h-12 px-6 rounded-[14px]">{next === "experience" ? "Continuer vers l’expérience" : "Continuer"} <ArrowRight size={16} /></Link>}
        </>
      )}

      {wanted === "experience" && (
        <>
          <section aria-labelledby="t-experience" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 id="t-experience" className={h2}>L’expérience</h2>
              <span className="text-[13px] p-muted">Vos réponses s’enregistrent au fil de l’eau et restent privées.</span>
            </div>
            {x.experience.map((l) => <Piece key={l.id} id={l.id} preview={x.preview} />)}
          </section>
          <Finish x={x} onDone={(honey) => navigate(stepUrl(moduleId, "prolonger"), { state: { honey, justDone: true } })} />
        </>
      )}

      {wanted === "prolonger" && (
        <>
          {c && (state?.justDone || c.done) && <Bravo x={x} honey={state?.justDone ? state.honey ?? 0 : null} />}
          <Prolonger x={x} />
          {c && <Footer x={x} />}
        </>
      )}
    </div>
  );
}

/** Sous l'expérience : « Marquer comme terminée », puis la page des félicitations. Déjà vécue : la suite, ou la décocher. */
function Finish({ x, onDone }: { x: X; onDone: (honey: number) => void }) {
  const utils = trpc.useUtils();
  const c = x.context;
  const finish = trpc.courses.finishBrick.useMutation({
    onSuccess: (r, v) => {
      utils.courses.brick.invalidate();
      utils.courses.paths.invalidate();
      utils.courses.current.invalidate();
      utils.honey.invalidate();
      if (v.done) onDone(r.honey);
    },
    onError: (e) => toast.error(e.message),
  });
  const toProlonger = <Link to={stepUrl(x.moduleId, "prolonger")} className="p-btn-primary no-underline h-12 px-6 rounded-[14px]">Continuer <ArrowRight size={16} /></Link>;
  if (!c || x.preview) return <div className="flex justify-center pt-2">{toProlonger}</div>;
  return (
    <section className="flex flex-col items-center gap-3 pt-4 pb-2 text-center" aria-label="Terminer l’expérience">
      {c.done ? (
        <>
          <span className="flex items-center gap-2 font-semibold"><Check size={18} style={{ color: "var(--p-accent-text)" }} /> Expérience vécue</span>
          {toProlonger}
          <button type="button" className="p-btn-ghost text-[13px]" disabled={finish.isPending} onClick={() => finish.mutate({ moduleId: x.moduleId, done: false })}>Marquer comme non terminée</button>
        </>
      ) : (
        <>
          <button type="button" className="p-btn-primary h-12 px-7 rounded-[14px] text-[15px]" disabled={finish.isPending} onClick={() => finish.mutate({ moduleId: x.moduleId, done: true })}><Check size={17} /> {finish.isPending ? "Un instant…" : "Marquer comme terminée"}</button>
          <span className="text-[13px] p-muted">Prenez le temps qu’il vous faut : vous pourrez y revenir à tout moment.</span>
        </>
      )}
    </section>
  );
}

/** Les félicitations : tout de suite après « Marquer comme terminée », avec le miel gagné. Plus tard : « Expérience vécue ». */
function Bravo({ x, honey }: { x: X; honey: number | null }) {
  if (honey === null) {
    return <p className="m-0 p-soft px-5 py-4 flex items-center gap-2.5 text-[15px]"><Check size={18} className="flex-none" style={{ color: "var(--p-accent-text)" }} /> Vous avez vécu cette expérience. Les exercices ci-dessous la prolongent dans votre semaine.</p>;
  }
  return (
    <section aria-label="Félicitations" className="rounded-[26px] text-white px-[clamp(24px,4vw,48px)] py-[clamp(28px,4vw,44px)] flex flex-wrap items-center justify-between gap-6" style={{ background: "radial-gradient(70% 80% at 40% 40%, #2A2420 0%, #141211 70%)" }}>
      <div className="flex-[1_1_420px] flex flex-col gap-2.5">
        <span className="text-[12px] font-semibold uppercase tracking-[0.16em]" style={{ color: "#C4A574" }}>Bravo</span>
        <h2 className="serif m-0 text-[clamp(30px,3.8vw,44px)] font-medium leading-[1.08]">Vous avez vécu « {x.name} »</h2>
        <p className="m-0 text-[15.5px] leading-relaxed text-white/80 max-w-[560px]">Ce que vous venez de traverser vous appartient. Pour le faire vivre dans votre semaine, des exercices vous attendent juste en dessous.</p>
      </div>
      {honey > 0 && (
        <div className="flex-none flex flex-col items-center gap-1 px-7 py-5 rounded-[20px]" style={{ background: "rgba(196,165,116,.16)", border: "1px solid rgba(196,165,116,.5)" }} role="status">
          <span aria-hidden="true" className="text-[30px] leading-none">🍯</span>
          <span className="serif text-[34px] leading-none">+{honey}</span>
          <span className="text-[13px] text-white/80">points de miel</span>
        </div>
      )}
    </section>
  );
}

/** « Pour prolonger » : les exercices en cartes, puis le défi dans le réseau. Les expériences sans partie, en liste. */
function Prolonger({ x }: { x: X }) {
  const exercises = x.prolonger.filter((l) => l.type !== "defi");
  const challenges = x.prolonger.filter((l) => l.type === "defi");
  const lessonHref = (id: number) => `/parcours/experiences/${x.moduleId}/${id}`;
  if (!x.prolonger.length && !x.others.length && !x.further.length) return null;
  return (
    <>
      {x.prolonger.length > 0 && (
        <section aria-labelledby="t-prolonger" className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <h2 id="t-prolonger" className={h2}>Pour prolonger</h2>
            {exercises.length > 0 && <p className="m-0 text-[14.5px] p-muted">{exercises.length > 1 ? `${inWords(exercises.length)} exercices pour faire vivre cette expérience dans votre semaine. Faites-les dans l’ordre qui vous parle.` : "Un exercice pour faire vivre cette expérience dans votre semaine."}</p>}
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
                <span className="text-[15px] leading-relaxed">{l.challenge || l.title}</span>
              </div>
              {l.done
                ? <Link to={lessonHref(l.id)} className="p-btn-outline no-underline" style={{ color: "var(--p-ink)" }}><Check size={16} /> Défi relevé</Link>
                : x.preview ? <span className="p-btn-primary opacity-60">Relever le défi</span> : <Link to={lessonHref(l.id)} className="p-btn-primary no-underline">Relever le défi</Link>}
            </div>
          ))}
          <p className="m-0 text-[13px] p-muted">Vos réponses restent privées et se retrouvent dans Mes réponses. Avec votre accord, le coach IA s’en souvient pour la suite de votre parcours.</p>
        </section>
      )}
      {x.others.length > 0 && (
        <section aria-label="Les autres exercices" className="flex flex-col gap-2.5">
          <h2 className={h2}>Les autres exercices</h2>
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
      <FurtherList items={x.further} preview={x.preview} titleClass={h2} />
    </>
  );
}

/** L'exercice intégré d'une expérience (la constellation…), s'il y en a un : il prend alors le grand panneau sombre. */
function embeddedExercise(m: { rubrics: Record<string, CourseBlock[] | undefined> }) {
  for (const list of [m.rubrics.exercice ?? [], m.rubrics.contenu ?? []]) {
    for (const b of list) if (b.type === "link") { const path = exercisePath(b.url); if (path) return { key: path.split("/").pop()!, id: b.id }; }
  }
  return null;
}

/**
 * L'expérience principale, au centre et en grand. Un exercice intégré (la constellation…) occupe le panneau sombre de la
 * maquette ; le reste de la page de l'expérience (texte, questions, défi), s'il y en a, suit dans une carte claire.
 */
function Piece({ id, preview }: { id: number; preview: boolean }) {
  const utils = trpc.useUtils();
  const live = trpc.courses.lesson.useQuery({ id }, { enabled: !preview, retry: false });
  const draft = trpc.build.preview.useQuery({ id }, { enabled: preview, retry: false });
  const opened = trpc.courses.markOpened.useMutation({ onSuccess: () => utils.courses.brick.invalidate() });
  const marked = useRef(0);
  const ready = !preview && !!live.data;
  useEffect(() => {
    if (ready && marked.current !== id) { marked.current = id; opened.mutate({ id }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, id]);
  const m = preview ? draft.data : live.data;
  const error = preview ? draft.error : live.error;
  // L'exercice choisi en propriété de l'expérience ; à défaut, un lien vers lui laissé dans son contenu
  const embedded = m ? (m.exerciseKey ? { key: m.exerciseKey } : embeddedExercise(m)) : null;
  if (m && embedded) {
    const without = (list: CourseBlock[] | undefined) => (list ?? []).filter((b) => !(b.type === "link" && exercisePath(b.url)));
    const rest = { ...m, intention: "", rubrics: { ...m.rubrics, intention: [], exercice: without(m.rubrics.exercice), contenu: without(m.rubrics.contenu) } };
    const r = rest.rubrics;
    const more = !!(r.contenu?.length || r.exercice?.length || r.defi?.length || r.plusLoin?.length || m.testUrl || m.test || m.videoUrl);
    return (
      <>
        <ExerciseFrame exerciseKey={embedded.key} stage />
        {more && (
          <div className="rounded-[26px] p-5 sm:p-8 flex flex-col gap-6" style={frame}>
            <LessonBody m={rest} hideSummary hideExercise />
          </div>
        )}
      </>
    );
  }
  return (
    <div className="rounded-[26px] p-5 sm:p-8 flex flex-col gap-6 min-h-[320px]" style={{ background: "var(--p-surface)", border: "1px solid var(--p-line)", boxShadow: "0 1px 3px rgba(0,0,0,.06)" }}>
      {m ? (
        <>
          <h3 className="serif m-0 text-[clamp(24px,2.8vw,30px)] font-medium leading-tight">{m.title}</h3>
          <LessonBody m={m} hideSummary />
        </>
      ) : error ? <p className="m-0 p-muted">{error.message}</p> : <p className="m-0 p-muted">Chargement de l’expérience…</p>}
    </div>
  );
}

function ExerciseCard({ l, n, href }: { l: Row; n: number; href: string | null }) {
  return (
    <article className="p-[22px] flex flex-col gap-3" style={frame}>
      <span className="text-[12px] p-muted flex items-center gap-2">Exercice {n}{l.durationMin ? ` · ${l.durationMin} min` : ""}{l.done && <span className="inline-flex items-center gap-1" style={{ color: "var(--p-accent-text)" }}><Check size={13} /> Fait</span>}</span>
      <span className="serif text-[25px] leading-[1.15]">{l.title}</span>
      {l.intention && <p className="m-0 text-[14px] leading-[1.55]" style={{ color: "var(--p-ink-2)" }}>{l.intention}</p>}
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

/** La prochaine expérience du chemin. */
function Footer({ x }: { x: X }) {
  const c = x.context!;
  const n = c.next;
  return (
    <section className="flex flex-col gap-1 px-[26px] py-[22px] rounded-[20px] border border-dashed" style={{ borderColor: "var(--p-line-2)" }}>
      {n ? (
        <>
          <span className="text-[12px] font-semibold tracking-[0.1em] uppercase" style={{ color: "var(--p-accent-text)" }}>Prochaine expérience</span>
          <span className="serif text-[26px] leading-tight">{n.name}</span>
          {n.open && n.moduleId
            ? <Link to={`/parcours/experiences/${n.moduleId}`} className="text-[13.5px] p-link">Elle est ouverte : la vivre maintenant</Link>
            : <span className="text-[13.5px] p-muted flex items-center gap-1.5"><Lock size={13} /> {n.hasExperiences ? opensLine(c.mode, n.afterSession, n.on) : "En préparation"}</span>}
        </>
      ) : <span className="serif text-[24px] leading-tight">C’est la dernière expérience de votre chemin.</span>}
    </section>
  );
}
