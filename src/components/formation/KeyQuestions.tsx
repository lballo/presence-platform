import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";

type Answer = RouterOutputs["courses"]["lesson"]["answers"][number];
export type Question = { id: string; html: string };

/**
 * Les questions d'une leçon, avec une zone de réponse chacune. Les réponses vont dans le journal du membre (Mes réponses) ;
 * la case « À travailler en coaching avec Laura » (clients du coaching seulement) les rend lisibles par Laura.
 * Pour une expérience, c'est « la question à garder » : la première réponse rapporte du miel.
 */
export function KeyQuestions({ lessonId, questions, answers, title, intro, button, preview, onSaved }: {
  lessonId: number; questions: Question[]; answers: Answer[]; title: string; intro?: string; button: string; preview?: boolean; onSaved?: (honey: number) => void;
}) {
  const utils = trpc.useUtils();
  const client = !!trpc.members.me.useQuery().data?.coachingClient;
  const saved = (id: string) => answers.find((a) => a.questionId === id);
  const [texts, setTexts] = useState<Record<string, string>>(() => Object.fromEntries(questions.map((q) => [q.id, saved(q.id)?.answer ?? ""])));
  const [coaching, setCoaching] = useState(questions.some((q) => !!saved(q.id)?.sharedAt));
  const [busy, setBusy] = useState(false);
  const save = trpc.courses.saveAnswer.useMutation();
  const share = trpc.courses.shareAnswer.useMutation();
  const submit = async () => {
    setBusy(true);
    try {
      let honey = 0;
      for (const q of questions) {
        const answer = (texts[q.id] ?? "").trim();
        if (answer === (saved(q.id)?.answer ?? "") && !!saved(q.id)?.sharedAt === coaching) continue;
        const r = await save.mutateAsync({ lessonId, questionId: q.id, answer });
        honey += r.honey;
        if (r.id && client) await share.mutateAsync({ id: r.id, shared: coaching });
      }
      await Promise.all([utils.courses.lesson.invalidate({ id: lessonId }), utils.courses.answers.invalidate(), utils.chemin.honey.invalidate({ lessonId })]);
      toast.success(honey ? `Enregistré dans Mes réponses · +${honey} miel` : "Enregistré dans Mes réponses");
      onSaved?.(honey);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "L’enregistrement n’a pas abouti");
    } finally { setBusy(false); }
  };
  return (
    <section className="pf-surface p-7 sm:p-9 flex flex-col gap-6" aria-label={title}>
      <div className="flex flex-col gap-1">
        <h3>{title}</h3>
        <p className="text-[13px] pf-muted pf-light">{intro ?? <>Vos réponses restent privées, dans <Link to="/parcours/reponses" className="pf-link">votre journal</Link>.</>}</p>
      </div>
      {questions.map((q) => (
        <label key={q.id} className="flex flex-col gap-2">
          <span className="text-[15px] font-medium leading-snug" dangerouslySetInnerHTML={{ __html: q.html }} />
          <textarea className="pf-field" rows={3} maxLength={8000} disabled={preview} placeholder={preview ? "Aperçu : rien n’est enregistré" : "Avec vos mots…"}
            value={texts[q.id] ?? ""} onChange={(e) => setTexts({ ...texts, [q.id]: e.target.value })} />
        </label>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {client ? <label className="pf-check"><input type="checkbox" checked={coaching} onChange={(e) => setCoaching(e.target.checked)} /> À travailler en coaching avec Laura</label> : <span />}
        <button type="button" className="pf-btn pf-btn-red" disabled={preview || busy} onClick={submit}>{button}</button>
      </div>
    </section>
  );
}
