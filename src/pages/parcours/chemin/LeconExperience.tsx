import { useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { ArrowLeft, Play } from "lucide-react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { VideoEmbed } from "@/components/VideoEmbed";
import { BlockList } from "@/components/course/Blocks";
import { ExerciseFrame } from "@/components/course/ExerciseFrame";
import { IntegratedTest } from "@/pages/parcours/TestPage";
import { hiveLevel } from "@/lib/ruche";
import { Comments } from "@/components/formation/Comments";
import { ChallengeBlock } from "@/components/formation/Challenge";
import { KeyQuestions } from "@/components/formation/KeyQuestions";
import { Bar, Segments } from "@/components/formation/ui";
import { formatLabel, lessonUrl, minutes } from "@/lib/formation";
import { isAskedQuestion, isKeyQuestion, paragraphsOf } from "../../../../server/lib/courseBlocks";

type L = RouterOutputs["courses"]["lesson"];
type M = RouterOutputs["chemin"]["module"];
export type ExpStep = "presentation" | "experience" | "retenir";
const STEPS: { key: ExpStep; label: string }[] = [{ key: "presentation", label: "Présentation" }, { key: "experience", label: "Expérience" }, { key: "retenir", label: "Ce que je retiens" }];

const HONEY_LABEL: Record<string, string> = { experience_vecue: "Expérience vécue", question_gardee: "Répondre à la question à garder", defi_releve: "Relever le défi de la semaine", module_termine: "Terminer le module" };

/**
 * Une expérience, en pleine page et en trois temps (maquette « Mon cercle de limites ») : Présentation, Expérience
 * (l'exercice interactif choisi dans « Exercice intégré »), Ce que je retiens. Pas de plan latéral : une fine barre en haut.
 */
export function LeconExperience({ l, m, step }: { l: L; m: M; step: ExpStep }) {
  const index = m.lessons.findIndex((x) => x.id === l.id);
  useEffect(() => { window.scrollTo(0, 0); }, [step]);
  return (
    <div className="flex flex-col gap-10">
      <nav className="flex flex-wrap items-center justify-between gap-4 pb-4" style={{ borderBottom: "1px solid var(--pf-line)" }} aria-label="Étapes de l’expérience">
        <Link to={`/parcours/formations#module-${m.id}`} className="no-underline text-[13px] pf-muted inline-flex items-center gap-1.5"><ArrowLeft size={14} /> Mes modules · {m.name}</Link>
        <ol className="list-none m-0 p-0 flex flex-wrap gap-6">
          {STEPS.map((s, i) => {
            const on = s.key === step;
            return <li key={s.key}><Link to={lessonUrl(m.id, l.id, s.key)} aria-current={on ? "step" : undefined} className="pf-label no-underline pb-1" style={{ color: on ? "var(--pf-ink)" : "var(--pf-muted)", borderBottom: `1px solid ${on ? "var(--pf-red)" : "transparent"}` }}>{i + 1} {s.label}</Link></li>;
          })}
        </ol>
        <span className="text-[12.5px] pf-muted">Leçon {index + 1} sur {m.lessons.length}</span>
      </nav>
      {step === "presentation" && <Presentation l={l} m={m} />}
      {step === "experience" && <Vivre l={l} m={m} />}
      {step === "retenir" && <Retenir l={l} m={m} />}
    </div>
  );
}

function Presentation({ l, m }: { l: L; m: M }) {
  const text = paragraphsOf(l.presentation, `presentation-${l.id}`);
  return (
    <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_420px] items-start">
      <div className="flex flex-col gap-7">
        <span className="pf-label pf-muted">Expérience{l.durationMin ? ` · ${minutes(l.durationMin)}` : ""}</span>
        <h1>{l.title}</h1>
        {text.length > 0 && <div className="pf-prose"><BlockList blocks={text} /></div>}
        {l.steps.length > 0 && (
          <section className="flex flex-col gap-3" aria-label="Comment ça se passe">
            <span className="pf-label pf-muted">Comment ça se passe</span>
            <ul className="m-0 pl-5 flex flex-col gap-2 pf-light">{l.steps.map((s, i) => <li key={i}>{s}</li>)}</ul>
          </section>
        )}
        <Link to={lessonUrl(m.id, l.id, "experience")} className="pf-btn pf-btn-red self-start">Commencer l’expérience</Link>
      </div>
      <aside className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <span className="pf-label pf-muted">Le mot de Laura</span>
          <div className="pf-video">
            {l.videoUrl ? <div className="absolute inset-0"><VideoEmbed url={l.videoUrl} title={`Le mot de Laura : ${l.title}`} /></div>
              : <><span className="absolute top-3 right-4 text-[11px] pf-muted">[Vidéo à intégrer]</span><span className="pf-play"><Play size={20} fill="currentColor" /></span></>}
          </div>
        </div>
        <dl className="m-0 grid gap-4 pf-surface p-6">
          {[
            ["Durée", l.durationMin ? `Environ ${minutes(l.durationMin)}` : "À votre rythme"],
            ["Ce qu’il vous faut", l.needs?.trim() || "Un moment au calme"],
            ["Ce que vous gardez", l.keeps?.trim() || "Vos réponses, enregistrées dans votre journal"],
          ].map(([k, v]) => <div key={k} className="flex flex-col gap-0.5"><dt className="pf-label pf-muted">{k}</dt><dd className="m-0 text-[14px] pf-light">{v}</dd></div>)}
        </dl>
      </aside>
    </div>
  );
}

function Vivre({ l, m }: { l: L; m: M }) {
  const utils = trpc.useUtils();
  const navigate = useNavigate();
  const content = (l.rubrics.contenu ?? []).filter((b) => !isAskedQuestion(b));
  const complete = trpc.courses.complete.useMutation({
    onSuccess: (r) => {
      utils.chemin.module.invalidate({ moduleId: m.id }); utils.chemin.honey.invalidate({ lessonId: l.id }); utils.courses.paths.invalidate();
      navigate(lessonUrl(m.id, l.id, "retenir"), { state: { honey: r.honey } });
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="flex flex-col gap-8">
      <h1>{l.title}</h1>
      {l.exerciseKey && <div className="pf-card p-3 sm:p-5"><ExerciseFrame exerciseKey={l.exerciseKey} inline /></div>}
      {content.length > 0 && <div className="pf-prose max-w-[760px]"><BlockList blocks={content} /></div>}
      {l.test && <IntegratedTest id={l.test.id} />}
      {/* Une expérience sans exercice ni texte se vit hors écran : ses étapes servent de guide */}
      {!l.exerciseKey && !content.length && !l.test && (
        <div className="pf-surface p-8 sm:p-10 flex flex-col gap-4 max-w-[760px]">
          <span className="pf-label pf-muted">Comment ça se passe</span>
          {l.steps.length
            ? <ol className="m-0 pl-5 flex flex-col gap-2 pf-light text-[16px] leading-relaxed">{l.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            : <p className="pf-light text-[16px]">Prenez le temps de vivre cette expérience, à votre rythme. Quand vous le sentez, passez à ce que vous retenez.</p>}
        </div>
      )}
      <div className="flex flex-wrap gap-3 justify-end">
        <Link to={lessonUrl(m.id, l.id)} className="pf-btn pf-btn-line">Revoir la présentation</Link>
        <button type="button" className="pf-btn pf-btn-red" disabled={complete.isPending} onClick={() => (l.completedAt || l.preview ? navigate(lessonUrl(m.id, l.id, "retenir")) : complete.mutate({ lessonId: l.id, done: true }))}>Voir ce que je retiens</button>
      </div>
    </div>
  );
}

function Retenir({ l, m }: { l: L; m: M }) {
  const { state } = useLocation() as { state: { honey?: number } | null };
  const honey = trpc.chemin.honey.useQuery({ lessonId: l.id });
  const index = m.lessons.findIndex((x) => x.id === l.id);
  const next = m.lessons[index + 1];
  const left = m.lessons.length - m.done;
  // La question à garder : celle écrite dans le Studio (« Questions clés »), sinon une question en « ? » du contenu
  const asked = [...(l.rubrics.questions ?? []).filter(isKeyQuestion), ...(l.rubrics.contenu ?? []).filter(isAskedQuestion)].map((b) => ({ id: b.id, html: "html" in b ? b.html : "" }));
  // Sans question posée dans la page : un champ libre, rangé comme « Mes réflexions »
  const questions = asked.length ? asked.slice(0, 1) : [{ id: "note", html: "Qu’est-ce que vous retenez de cette expérience ?" }];
  const total = honey.data?.total ?? 0;
  const level = hiveLevel(total);
  const amount = (a: string) => honey.data?.rules.find((r) => r.action === a)?.amount ?? 0;
  // Tout le miel gagné sur cette expérience (vécue, question gardée, défi, module terminé), pas seulement la première ligne
  const earnedHere = (honey.data?.rules ?? []).reduce((sum, r) => sum + (r.earned ? r.amount : 0), 0);
  const gained = earnedHere || state?.honey || amount("experience_vecue");
  return (
    <div className="flex flex-col gap-12">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_380px] items-start">
        <div className="flex flex-col gap-4">
          <span className="pf-label pf-muted">Expérience terminée · leçon {index + 1} sur {m.lessons.length}</span>
          <h1>{l.title}</h1>
          <p className="pf-light text-[16px] max-w-[560px]">Prenez une minute pour noter ce que vous retenez : c’est ce qui fera la différence dans les jours qui viennent.</p>
        </div>
        <aside className="pf-black p-7 flex flex-col gap-4" aria-label="Miel gagné">
          <span className="flex items-baseline gap-3"><span className="pf-serif text-[48px] leading-none" style={{ color: "var(--pf-gold)" }}>+{gained}</span><span className="pf-label pf-label-rose">miel gagné</span></span>
          <span className="text-[13px]">Votre total : {total} miel</span>
          <Bar value={level.pct} total={100} gold />
          <span className="text-[12px] pf-muted">{level.next ? `Encore ${level.toNext} miel avant ${level.next.name}` : `Vous êtes ${level.current.name}`}</span>
          <ul className="list-none m-0 p-0 flex flex-col gap-2 pt-2" style={{ borderTop: "1px solid rgba(255,255,255,.1)" }}>
            {(honey.data?.rules ?? []).filter((r) => r.amount > 0 && (r.action !== "defi_releve" || !!l.challenge.trim())).map((r) => (
              <li key={r.action} className="flex justify-between gap-3 text-[13px]">
                <span style={{ color: r.earned ? "#fff" : "#b9aea4" }}>{r.earned ? "✓" : "○"} {HONEY_LABEL[r.action]}{r.action === "module_termine" && !r.earned && left > 0 ? ` · encore ${left} leçon${left > 1 ? "s" : ""}` : ""}</span>
                <span style={{ color: "var(--pf-gold)" }}>+{r.amount}</span>
              </li>
            ))}
          </ul>
        </aside>
      </div>

      <KeyQuestions lessonId={l.id} questions={questions} answers={l.answers} title="Une question à garder" intro="Votre réponse reste privée, dans votre journal." button={amount("question_gardee") && !honey.data?.rules.find((r) => r.action === "question_gardee")?.earned ? `Enregistrer · +${amount("question_gardee")} miel` : "Enregistrer"} preview={l.preview} />
      {l.challenge.trim() && <ChallengeBlock lessonId={l.id} text={l.challenge} title="Défi de la semaine" doneAt={l.challengeDoneAt} note={l.challengeNote} honey={amount("defi_releve")} preview={l.preview} />}

      <section className="flex flex-col gap-3" aria-label="Progression du module">
        <span className="flex justify-between text-[13px]"><span>Où vous en êtes dans {m.name}</span><span className="pf-muted">{m.done} leçon{m.done > 1 ? "s" : ""} sur {m.lessons.length}</span></span>
        <Segments done={m.lessons.map((x) => x.done)} />
      </section>

      {next
        ? <Link to={lessonUrl(m.id, next.id)} className="no-underline pf-surface p-7 sm:p-9 flex flex-wrap items-center justify-between gap-4">
            <span className="flex flex-col gap-1"><span className="pf-label pf-muted">Leçon suivante · {formatLabel(next.format)}{next.minutes ? ` · ${minutes(next.minutes)}` : ""}</span><span className="pf-serif text-[30px] leading-tight">{next.title}</span></span>
            <span className="pf-btn pf-btn-red">Continuer</span>
          </Link>
        : m.next && <Link to={m.next.open && m.next.moduleId ? `/parcours/modules/${m.next.moduleId}` : "/parcours/formations"} className="no-underline pf-surface p-7 sm:p-9 flex flex-wrap items-center justify-between gap-4">
            <span className="flex flex-col gap-1"><span className="pf-label pf-muted">Module suivant</span><span className="pf-serif text-[30px] leading-tight">{m.next.name}</span></span>
            <span className="pf-btn pf-btn-red">{m.next.open ? "Continuer" : "Voir mon chemin"}</span>
          </Link>}
      <Link to={lessonUrl(m.id, l.id, "experience")} className="text-[13px] pf-muted no-underline self-start">← Revoir l’expérience</Link>

      {l.commentsEnabled === false ? <p className="text-[13px] pf-muted pf-light" id="commentaires">Les commentaires sont fermés pour cette expérience.</p> : <Comments lessonId={l.id} prompt="Qu’avez-vous découvert pendant cette expérience ?" />}
    </div>
  );
}
