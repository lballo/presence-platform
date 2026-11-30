import { useEffect, useRef } from "react";
import { Link, Navigate, useParams } from "react-router";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { PfPage } from "@/components/formation/ui";
import { lessonUrl } from "@/lib/formation";
import { LeconClassique } from "./LeconClassique";
import { LeconExperience, type ExpStep } from "./LeconExperience";

const Message = ({ text }: { text: string }) => (
  <PfPage><div className="max-w-[640px] mx-auto py-16 flex flex-col gap-4 items-center text-center"><p className="pf-muted">{text}</p><Link to="/parcours/formations" className="pf-btn pf-btn-line">Retour à mon chemin</Link></div></PfPage>
);

/** /parcours/modules/:moduleId : on reprend à la première leçon pas encore terminée. */
export function ModuleIndex() {
  const moduleId = Number(useParams().moduleId);
  const q = trpc.chemin.module.useQuery({ moduleId }, { retry: false });
  if (q.isLoading) return <PfPage><p className="pf-muted text-center py-16">Chargement…</p></PfPage>;
  if (!q.data) return <Message text={q.error?.message ?? "Ce module n’est pas accessible."} />;
  const l = q.data.lessons.find((x) => !x.done) ?? q.data.lessons[0];
  if (!l) return <Message text="Ce module n’a pas encore de leçon publiée." />;
  return <Navigate to={lessonUrl(moduleId, l.id)} replace />;
}

/** /parcours/modules/:moduleId/lecons/:lessonId(/experience|/retenir) : leçon classique ou expérience en trois temps. */
export function LeconRoute({ step = "presentation" }: { step?: ExpStep }) {
  const moduleId = Number(useParams().moduleId);
  const lessonId = Number(useParams().lessonId);
  const m = trpc.chemin.module.useQuery({ moduleId }, { retry: false });
  const l = trpc.courses.lesson.useQuery({ id: lessonId }, { retry: false });
  // L'administration hors parcours : l'aperçu de l'espace créateur (rien n'est enregistré), pour lire et répondre aux commentaires
  const p = trpc.build.preview.useQuery({ id: lessonId }, { retry: false, enabled: !!m.data?.preview && !!l.error });
  const opened = trpc.courses.markOpened.useMutation();
  const marked = useRef(0);
  const live = !!m.data && !m.data.preview && !!l.data;
  // La leçon ouverte : inscrite une fois (le module passe « en cours »)
  useEffect(() => {
    if (live && marked.current !== lessonId) { marked.current = lessonId; opened.mutate({ id: lessonId }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, lessonId]);
  if (m.isLoading || l.isLoading || p.isLoading) return <PfPage><p className="pf-muted text-center py-16">Chargement…</p></PfPage>;
  const data = l.data ?? (m.data && p.data ? asLesson(p.data, m.data.lessons, lessonId) : undefined);
  if (!m.data || !data) return <Message text={m.error?.message ?? l.error?.message ?? "Cette leçon n’est pas accessible."} />;
  return (
    <PfPage>
      {data.format === "classique"
        ? <LeconClassique key={lessonId} l={data} m={m.data} />
        : <LeconExperience key={`${lessonId}-${step}`} l={data} m={m.data} step={step} />}
    </PfPage>
  );
}

type Lesson = RouterOutputs["courses"]["lesson"];
/** L'aperçu de l'espace créateur, sous la forme d'une leçon lue par un membre qui n'a encore rien fait. */
function asLesson(view: RouterOutputs["build"]["preview"], plan: { id: number; title: string }[], id: number): Lesson {
  const i = plan.findIndex((x) => x.id === id);
  const near = (x?: { id: number; title: string }) => (x ? { id: x.id, title: x.title } : null);
  return { ...view, preview: true, answers: [], testResults: [], challengeDoneAt: null, challengeNote: "", completedAt: null, next: near(plan[i + 1]), prev: near(plan[i - 1]) } as unknown as Lesson;
}

/** Les anciennes adresses (/parcours/experiences/…) mènent aux nouvelles. */
export function OldExperience() {
  const { moduleId, lessonId } = useParams();
  const id = Number(lessonId);
  return <Navigate to={Number.isFinite(id) && id > 0 ? lessonUrl(Number(moduleId), id) : `/parcours/modules/${moduleId}`} replace />;
}
