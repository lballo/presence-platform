import { useEffect, useRef } from "react";
import { Link, useParams } from "react-router";
import { ArrowLeft } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { LessonReader } from "@/components/course/LessonReader";
import { lessonBackHref } from "@/lib/experiences";

/** Une expérience sur une page à part (/parcours/experiences/:moduleId/:lessonId), avec le retour à l’étape d’où l’on vient. */
export default function LessonPage() {
  const { moduleId, lessonId } = useParams();
  const id = Number(lessonId);
  const utils = trpc.useUtils();
  const q = trpc.courses.lesson.useQuery({ id }, { retry: false });
  const opened = trpc.courses.markOpened.useMutation({ onSuccess: () => { utils.courses.brick.invalidate(); utils.courses.paths.invalidate(); } });
  const marked = useRef(0);
  const readable = !!q.data;
  useEffect(() => {
    // Expérience ouverte : inscrite une fois, à la première lecture
    if (readable && marked.current !== id) { marked.current = id; opened.mutate({ id }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readable, id]);
  const back = <Link to={lessonBackHref(q.data?.module?.id ?? moduleId ?? "", q.data?.part)} className="p-btn-ghost no-underline self-start"><ArrowLeft size={15} /> Retour à l’expérience</Link>;
  if (q.isLoading) return <p className="p-muted text-center py-10 m-0">Chargement…</p>;
  if (!q.data) return <div className="max-w-[760px] mx-auto flex flex-col gap-4">{back}<p className="p-soft p-6 m-0 text-center">{q.error?.message ?? "Cette expérience n’est pas accessible."}</p></div>;
  return <div className="flex flex-col gap-5"><div className="max-w-[760px] w-full mx-auto">{back}</div><LessonReader key={q.data.id} m={q.data} /></div>;
}
