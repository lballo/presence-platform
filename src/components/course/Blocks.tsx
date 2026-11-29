import { Download, ExternalLink, Headphones } from "lucide-react";
import { ExerciseFrame } from "./ExerciseFrame";
import { exercisePath } from "@/lib/exercises";
import { isAudio } from "@/lib/audio";
import type { ReactNode } from "react";
import { VideoEmbed } from "@/components/VideoEmbed";
import type { CourseBlock } from "../../../server/lib/courseBlocks";

/** Le texte vient du serveur : converti depuis Notion ou nettoyé à l'enregistrement. */
const Html = ({ html, as: Tag = "span" }: { html: string; as?: "span" | "p" | "li" | "h3" | "blockquote" | "summary" }) => <Tag dangerouslySetInnerHTML={{ __html: html }} />;

function Kids({ block }: { block: CourseBlock }) {
  return "children" in block && block.children?.length ? <BlockList blocks={block.children} nested /> : null;
}

function One({ b }: { b: CourseBlock }) {
  switch (b.type) {
    case "paragraph": return <><Html as="p" html={b.html} /><Kids block={b} /></>;
    case "heading": return <Html as="h3" html={b.html} />;
    case "quote": return <blockquote><span dangerouslySetInnerHTML={{ __html: b.html }} /><Kids block={b} /></blockquote>;
    case "callout": return <div className="not-prose flex gap-3 p-4 rounded-2xl" style={{ background: "var(--p-surface-2)" }}>{b.emoji && <span className="text-[20px] leading-tight flex-none" aria-hidden="true">{b.emoji}</span>}<div className="min-w-0 flex-1"><span dangerouslySetInnerHTML={{ __html: b.html }} /><Kids block={b} /></div></div>;
    case "toggle": return <details className="p-3 rounded-2xl border" style={{ borderColor: "var(--p-line)" }}><summary className="cursor-pointer font-medium"><span dangerouslySetInnerHTML={{ __html: b.html }} /></summary><div className="mt-2"><Kids block={b} /></div></details>;
    case "divider": return <hr />;
    case "image": return <figure className="m-0"><img src={b.url} alt={b.caption} loading="lazy" />{b.caption && <figcaption className="text-[13.5px] p-muted mt-1.5">{b.caption}</figcaption>}</figure>;
    case "video": return <figure className="m-0"><VideoEmbed url={b.url} title={b.caption || "Vidéo"} />{b.caption && <figcaption className="text-[13.5px] p-muted mt-1.5">{b.caption}</figcaption>}</figure>;
    case "file":
      // Un fichier son se lit dans la page, avec un lecteur ; le téléchargement reste possible
      if (isAudio(b)) return (
        <figure className="not-prose m-0 flex flex-col gap-2 p-3.5 rounded-2xl border" style={{ borderColor: "var(--p-line)" }}>
          <figcaption className="flex items-center gap-2 text-[14.5px] font-medium"><Headphones size={16} className="flex-none" style={{ color: "var(--p-accent-text)" }} /><span className="min-w-0 flex-1 break-words">{b.name}</span><a href={b.url} download className="p-faint flex-none" aria-label={`Télécharger ${b.name}`} title="Télécharger"><Download size={15} /></a></figcaption>
          <audio controls preload="metadata" src={b.url} className="w-full">Votre navigateur ne lit pas ce fichier : <a href={b.url}>téléchargez-le</a>.</audio>
        </figure>
      );
      return <a href={b.url} target="_blank" rel="noopener noreferrer" className="p-btn-outline p-btn-sm no-underline inline-flex" style={{ color: "var(--p-ink)" }}><Download size={15} /> {b.name}</a>;
    case "link": {
      // Un lien vers un exercice de Présence (…/parcours/exercices/constellation) : l'exercice s'ouvre
      // ici même, au fil de la leçon, et fait partie du programme ; il peut aussi s'agrandir en plein écran.
      const exercise = exercisePath(b.url);
      if (exercise) return <div className="p-card p-4 sm:p-5"><ExerciseFrame exerciseKey={exercise.split("/").pop()!} inline /></div>;
      return <a href={b.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 p-3.5 rounded-2xl border no-underline" style={{ borderColor: "var(--p-line)", color: "var(--p-ink)" }}><ExternalLink size={16} className="flex-none" style={{ color: "var(--p-accent-text)" }} /><span className="min-w-0 flex-1 break-words font-medium">{b.title || b.url}</span></a>;
    }
    default: return null;
  }
}

/** Affiche une liste de blocs : les puces et listes numérotées qui se suivent sont regroupées. */
export function BlockList({ blocks, nested }: { blocks: CourseBlock[]; nested?: boolean }) {
  const out: ReactNode[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type === "bullet" || b.type === "number") {
      const items: CourseBlock[] = [];
      while (i < blocks.length && blocks[i].type === b.type) items.push(blocks[i++]);
      i--;
      const lis = items.map((it) => <li key={it.id}><span dangerouslySetInnerHTML={{ __html: "html" in it ? it.html : "" }} /><Kids block={it} /></li>);
      out.push(b.type === "bullet" ? <ul key={b.id}>{lis}</ul> : <ol key={b.id}>{lis}</ol>);
    } else out.push(<One key={b.id} b={b} />);
  }
  return nested ? <div className="p-rich mt-2">{out}</div> : <div className="p-rich">{out}</div>;
}
