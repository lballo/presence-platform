import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { ArrowDown, ArrowRight, Check, Play } from "lucide-react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { VideoEmbed } from "@/components/VideoEmbed";
import { BlockList } from "@/components/course/Blocks";
import { exercisePath } from "@/lib/exercises";
import { Comments } from "@/components/formation/Comments";
import { ChallengeBlock } from "@/components/formation/Challenge";
import { KeyQuestions } from "@/components/formation/KeyQuestions";
import { Bar } from "@/components/formation/ui";
import { formatLabel, lessonUrl, minutes } from "@/lib/formation";
import { isAskedQuestion, isKeyQuestion, isQuestion, type CourseBlock } from "../../../../server/lib/courseBlocks";

type L = RouterOutputs["courses"]["lesson"];
type M = RouterOutputs["chemin"]["module"];

/** Un fichier, un son ou un lien externe du contenu : rangé dans « Ressources », à droite. */
const isResource = (b: CourseBlock) => b.type === "file" || b.type === "audio" || (b.type === "link" && !exercisePath(b.url));

/** Le fil d'Ariane : Mon chemin / module / leçon. */
export function Crumbs({ m, title }: { m: M; title: string }) {
  return (
    <nav aria-label="Fil d’Ariane" className="text-[12.5px] pf-muted flex flex-wrap gap-1.5">
      <Link to="/parcours/formations" className="no-underline">Mon chemin</Link><span>/</span>
      <Link to={`/parcours/formations#module-${m.id}`} className="no-underline">{m.name}</Link><span>/</span>
      <span style={{ color: "var(--pf-ink)" }}>{title}</span>
    </nav>
  );
}

/** Le plan du module, sur fond noir : les leçons numérotées, la leçon en cours surlignée. */
function ModulePlan({ m, current }: { m: M; current: number }) {
  return (
    <aside className="pf-black flex flex-col" aria-label="Plan du module">
      <div className="p-6 flex flex-col gap-3" style={{ borderBottom: "1px solid rgba(255,255,255,.1)" }}>
        <span className="pf-label pf-label-rose">{m.lessons.length} leçons</span>
        <span className="pf-serif text-[26px] leading-tight">{m.name}</span>
        <Bar value={m.done} total={m.lessons.length} />
        <span className="text-[12px] pf-muted">{m.done} sur {m.lessons.length} terminées</span>
      </div>
      <ol className="list-none m-0 p-0 flex flex-col">
        {m.lessons.map((l) => {
          const on = l.id === current;
          return (
            <li key={l.id}>
              <Link to={lessonUrl(m.id, l.id)} aria-current={on ? "page" : undefined} className="no-underline flex gap-4 px-6 py-4" style={{ background: on ? "rgba(255,255,255,.07)" : undefined, borderLeft: `2px solid ${on ? "var(--pf-red)" : "transparent"}` }}>
                <span className="pf-serif text-[22px] leading-none w-5 flex-none" style={{ color: l.done ? "var(--pf-gold)" : "#b9aea4" }}>{l.number}</span>
                <span className="flex flex-col gap-0.5 min-w-0">
                  <span className="text-[14px] leading-snug" style={{ color: "#fff" }}>{l.title}</span>
                  <span className="text-[11.5px] pf-muted">{[formatLabel(l.format), minutes(l.minutes)].filter(Boolean).join(" · ")}</span>
                  <span className="text-[11.5px] flex gap-3">
                    {l.done && <span style={{ color: "var(--pf-gold)" }}>✓ terminée</span>}
                    {l.comments > 0 && <span className="pf-muted">{l.comments} commentaire{l.comments > 1 ? "s" : ""}</span>}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}

/**
 * La leçon classique (maquette « Le non qui libère ») : la vidéo en grand et le plan du module à sa droite ; dessous, le
 * texte, les questions clés, le défi, la navigation et les commentaires ; à droite, les ressources et « Aller plus loin ».
 */
export function LeconClassique({ l, m }: { l: L; m: M }) {
  const utils = trpc.useUtils();
  const navigate = useNavigate();
  const honey = trpc.chemin.honey.useQuery({ lessonId: l.id });
  const index = m.lessons.findIndex((x) => x.id === l.id);
  const prev = m.lessons[index - 1];
  const next = m.lessons[index + 1];
  const [done, setDone] = useState(!!l.completedAt);
  const complete = trpc.courses.complete.useMutation({
    onSuccess: (r, v) => {
      setDone(v.done); utils.chemin.module.invalidate({ moduleId: m.id }); utils.courses.paths.invalidate();
      // La dernière leçon du module : c'est le module qui est terminé
      const last = v.done && m.lessons.every((x) => x.done || x.id === l.id);
      if (v.done) toast.success(`${last ? "Module terminé" : "Leçon terminée"}${r.honey ? ` · +${r.honey} miel` : ""}`);
      if (v.done && next) navigate(lessonUrl(m.id, next.id));
    },
    onError: (e) => toast.error(e.message),
  });
  // Les sections du Studio, dans l'ordre de la page : du texte, des questions, encore du texte… Les ressources vont à droite.
  // Une page d'avant (sans sections) : le contenu, puis ses questions en « ? ».
  const asQuestion = (b: CourseBlock) => ({ id: b.id, html: "html" in b ? b.html : "" });
  const sections = l.sections?.length ? l.sections : [{ key: "contenu" as const, id: "contenu", blocks: l.rubrics.contenu ?? [] }];
  const pieces = sections.flatMap((sec) => {
    if (sec.key === "ressources") return [];
    if (sec.key === "questions" || sec.key === "exercice") {
      // « Exercice » (pages d'avant) : ses puces et numéros sont des questions, le reste reste du texte
      const isQ = sec.key === "exercice" ? isQuestion : isKeyQuestion;
      const qs = sec.blocks.filter(isQ).map(asQuestion);
      const intro = sec.blocks.filter((b) => !isQ(b) && !isResource(b));
      return qs.length || intro.length ? [{ kind: "questions" as const, id: sec.id, qs, intro }] : [];
    }
    const text = sec.blocks.filter((b) => !isAskedQuestion(b) && !isResource(b));
    const qs = sec.blocks.filter(isAskedQuestion).map(asQuestion);
    return [...(text.length ? [{ kind: "text" as const, id: sec.id, text }] : []), ...(qs.length ? [{ kind: "questions" as const, id: `${sec.id}-q`, qs, intro: [] as CourseBlock[] }] : [])];
  });
  const resources = sections.flatMap((sec) => sec.blocks.filter(isResource));
  const resourceText = sections.filter((sec) => sec.key === "ressources").flatMap((sec) => sec.blocks.filter((b) => !isResource(b)));
  const defiHoney = honey.data?.rules.find((r) => r.action === "defi_releve")?.amount ?? 0;
  const number = index + 1;

  return (
    <div className="flex flex-col gap-8">
      <Crumbs m={m} title={l.title} />
      {/* Une vidéo renseignée : en grand, le plan du module à sa droite. Sans vidéo, rien d'affiché : le plan passe en haut de la colonne de droite */}
      {l.videoUrl.trim() && (
        <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_340px] items-start">
          <div className="pf-video"><div className="absolute inset-0"><VideoEmbed url={l.videoUrl} title={l.title} /></div></div>
          <ModulePlan m={m} current={l.id} />
        </div>
      )}

      <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_340px] items-start">
        <article className="flex flex-col gap-9 min-w-0">
          <header className="flex flex-col gap-3">
            <span className="pf-label pf-muted">Leçon {number}{l.durationMin ? ` · ${minutes(l.durationMin)}` : ""}</span>
            <h1>{l.title}</h1>
            {/* Le texte de présentation d'une leçon d'avant (champ « Présentation ») : en chapeau, sous le titre */}
            {l.presentation.trim() && <p className="pf-light text-[17px] leading-relaxed mt-1 whitespace-pre-line">{l.presentation}</p>}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] pf-muted">
              {l.hashtags.map((t) => <span key={t.id}>#{t.name.toLowerCase()}</span>)}
              <a href="#commentaires" className="no-underline">{m.lessons[index]?.comments ?? 0} commentaires</a>
            </div>
          </header>
          {l.steps.length > 0 && (
            <section className="pf-surface p-6 flex flex-col gap-3" aria-label="Au programme">
              <span className="pf-label pf-muted">Au programme</span>
              <ul className="m-0 pl-5 flex flex-col gap-1.5 pf-light">{l.steps.map((st, i) => <li key={i}>{st}</li>)}</ul>
            </section>
          )}
          {pieces.map((p, i) => p.kind === "text"
            ? <div key={p.id} className="pf-prose"><BlockList blocks={p.text} /></div>
            : (
              <div key={p.id} className="flex flex-col gap-4">
                {p.intro.length > 0 && <div className="pf-prose"><BlockList blocks={p.intro} /></div>}
                {p.qs.length > 0 && <KeyQuestions lessonId={l.id} questions={p.qs} answers={l.answers} title={pieces.slice(0, i).some((x) => x.kind === "questions") ? "Encore une question" : "Questions clés"} button="Enregistrer mes réponses" preview={l.preview} />}
              </div>
            ))}
          {l.challenge.trim() && <ChallengeBlock lessonId={l.id} text={l.challenge} title="Défi de la semaine" doneAt={l.challengeDoneAt} note={l.challengeNote} honey={defiHoney} preview={l.preview} />}

          <nav className="grid gap-3 sm:grid-cols-[1fr_auto_1fr] items-center py-6" style={{ borderTop: "1px solid var(--pf-line)", borderBottom: "1px solid var(--pf-line)" }} aria-label="Leçons voisines">
            {prev ? <Link to={lessonUrl(m.id, prev.id)} className="no-underline text-[13px] pf-muted">← {prev.title}</Link> : <span />}
            {done
              ? <button type="button" className="pf-btn pf-btn-line" disabled={complete.isPending} onClick={() => complete.mutate({ lessonId: l.id, done: false })}><Check size={15} /> Terminée</button>
              : <button type="button" className="pf-btn pf-btn-red" disabled={complete.isPending || l.preview} onClick={() => complete.mutate({ lessonId: l.id, done: true })}>Marquer comme terminée</button>}
            {next ? <Link to={lessonUrl(m.id, next.id)} className="no-underline text-[13px] sm:text-right">{next.title} →</Link> : <span />}
          </nav>

          {l.commentsEnabled === false ? <p className="text-[13px] pf-muted pf-light" id="commentaires">Les commentaires sont fermés pour cette leçon.</p> : <Comments lessonId={l.id} />}
        </article>

        <aside className="flex flex-col gap-8 lg:sticky lg:top-6">
          {!l.videoUrl.trim() && <ModulePlan m={m} current={l.id} />}
          {(resources.length > 0 || resourceText.length > 0 || l.test) && (
            <section className="flex flex-col gap-1" aria-label="Ressources">
              <span className="pf-label pf-muted pb-2">Ressources</span>
              {resourceText.length > 0 && <div className="pf-prose text-[14px] pb-2"><BlockList blocks={resourceText} /></div>}
              {resources.map((b) => <Resource key={b.id} b={b} />)}
              {l.test && <ResourceRow href={`/parcours/tests/${l.test.id}`} title={l.test.title} sub={`Test${l.test.durationMin ? ` · ${l.test.durationMin} min` : ""}`} icon={<ArrowRight size={15} />} internal />}
            </section>
          )}
          {m.formation && (
            <section className="pf-black p-7 flex flex-col gap-4" aria-label="Aller plus loin">
              <span className="pf-label pf-label-rose">Aller plus loin</span>
              <span className="pf-serif text-[26px] leading-tight">{m.formation.title}</span>
              <p className="text-[13.5px] pf-light pf-muted">Ce module fait partie du parcours complet, inclus dans le Réseau Présence avec les ruches, les événements et le suivi.</p>
              {m.callUrl && <a href={m.callUrl} target="_blank" rel="noopener" className="pf-btn pf-btn-red">Réserver mon appel de 15 min</a>}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

function ResourceRow({ href, title, sub, icon, internal }: { href: string; title: string; sub: string; icon: React.ReactNode; internal?: boolean }) {
  const inner = <><span className="flex flex-col min-w-0"><span className="text-[14px] leading-snug">{title}</span><span className="text-[11.5px] pf-muted">{sub}</span></span><span className="flex-none pf-muted">{icon}</span></>;
  const cls = "no-underline flex items-center justify-between gap-3 py-3.5";
  const style = { borderTop: "1px solid var(--pf-line)" };
  return internal ? <Link to={href} className={cls} style={style}>{inner}</Link> : <a href={href} target="_blank" rel="noopener noreferrer" className={cls} style={style}>{inner}</a>;
}

function Resource({ b }: { b: CourseBlock }) {
  if (b.type === "file") {
    const ext = b.name.split(".").pop()?.toUpperCase() ?? "";
    return <ResourceRow href={b.url} title={b.name.replace(/\.[a-z0-9]{2,5}$/i, "")} sub={ext.length <= 5 ? ext : "Fichier"} icon={<ArrowDown size={15} />} />;
  }
  if (b.type === "audio") return <ResourceRow href={b.url} title={b.title || "Audio"} sub="Audio" icon={<Play size={14} />} />;
  if (b.type === "link") return <ResourceRow href={b.url} title={b.title || b.url} sub="Lien" icon={<ArrowRight size={15} />} />;
  return null;
}
