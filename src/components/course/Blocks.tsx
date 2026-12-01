import { Download, ExternalLink } from "lucide-react";
import { AudioPlayer } from "./AudioPlayer";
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
    case "table": return <Table b={b} />;
    case "image": return <figure className="m-0"><img src={b.url} alt={b.caption} loading="lazy" />{b.caption && <figcaption className="text-[13.5px] p-muted mt-1.5"><Caption text={b.caption} /></figcaption>}</figure>;
    case "video": return <figure className="m-0"><VideoEmbed url={b.url} title={b.caption || "Vidéo"} />{b.caption && <figcaption className="text-[13.5px] p-muted mt-1.5">{b.caption}</figcaption>}</figure>;
    case "audio": return <AudioPlayer url={b.url} title={b.title} caption={b.caption} />;
    case "file":
      // Un fichier son déposé comme fichier : lu dans la page aussi
      if (isAudio(b)) return <AudioPlayer url={b.url} title={b.name.replace(/\.[a-z0-9]{2,5}$/i, "")} />;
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

/** Un tableau Notion : la première ligne en en-tête si Notion le dit ; il défile de côté sur un petit écran. */
function Table({ b }: { b: Extract<CourseBlock, { type: "table" }> }) {
  const head = b.header ? b.rows[0] : null;
  const body = b.header ? b.rows.slice(1) : b.rows;
  const cell = (html: string, j: number, header: boolean) => {
    const Tag = header || (b.rowHeader && j === 0) ? "th" : "td";
    return <Tag key={j} scope={header ? "col" : b.rowHeader && j === 0 ? "row" : undefined} dangerouslySetInnerHTML={{ __html: html }} />;
  };
  return (
    <div className="p-table-wrap" role="region" aria-label="Tableau" tabIndex={0}>
      <table className="p-table">
        {head && <thead><tr>{head.map((c, j) => cell(c, j, true))}</tr></thead>}
        <tbody>{body.map((r, i) => <tr key={i}>{r.map((c, j) => cell(c, j, false))}</tr>)}</tbody>
      </table>
    </div>
  );
}

/**
 * Affiche une liste de blocs : les puces et listes numérotées qui se suivent sont regroupées.
 * `question` : une puce qui est une question devient ce qu'il renvoie (un champ de réponse) à sa place dans le texte.
 */
export function BlockList({ blocks, nested, question }: { blocks: CourseBlock[]; nested?: boolean; question?: (b: CourseBlock) => ReactNode }) {
  const out: ReactNode[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type === "bullet" || b.type === "number") {
      const items: CourseBlock[] = [];
      while (i < blocks.length && blocks[i].type === b.type) items.push(blocks[i++]);
      i--;
      // Les puces d'une suite qui sont des questions coupent la liste : la question prend sa place, avec son champ
      let run: CourseBlock[] = [];
      const flush = () => {
        if (!run.length) return;
        const lis = run.map((it) => <li key={it.id}><span dangerouslySetInnerHTML={{ __html: "html" in it ? it.html : "" }} /><Kids block={it} /></li>);
        out.push(b.type === "bullet" ? <ul key={run[0].id}>{lis}</ul> : <ol key={run[0].id}>{lis}</ol>);
        run = [];
      };
      for (const it of items) {
        const asked = question?.(it);
        if (asked) { flush(); out.push(<div key={it.id} className="p-asked">{asked}</div>); } else run.push(it);
      }
      flush();
    } else out.push(<One key={b.id} b={b} />);
  }
  return nested ? <div className="p-rich mt-2">{out}</div> : <div className="p-rich">{out}</div>;
}

/** « Photo : Nom sur Unsplash (@profil) » : le crédit demandé par Unsplash, avec ses liens ; toute autre légende reste du texte. */
export function Caption({ text }: { text: string }) {
  const m = text.match(/^Photo : (.+) sur Unsplash \(@([\w-]+)\)$/);
  if (!m) return <>{text}</>;
  const utm = "utm_source=presence&utm_medium=referral";
  return <>Photo : <a href={`https://unsplash.com/@${m[2]}?${utm}`} target="_blank" rel="noopener noreferrer">{m[1]}</a> sur <a href={`https://unsplash.com/?${utm}`} target="_blank" rel="noopener noreferrer">Unsplash</a></>;
}
