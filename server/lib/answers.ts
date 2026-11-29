import { eq } from "drizzle-orm";
import { getDb } from "../queries/connection";
import { courseLessons, journalEntries, methodModules, type Member } from "../../db/schema";
import { isQuestion, type CourseBlock } from "./courseBlocks";
import { brickName, isPart, memberPaths, PARTS, type MemberPath } from "./experiencePath";
import { open } from "./privateBox";

/**
 * « Mes réponses » : ce qu'une personne a écrit dans ses expériences, rangé comme son parcours
 * (formation, puis expérience du chemin, puis exercice, puis questions dans l'ordre de la page).
 *
 * Confidentialité : tout part du membre de la session. La requête ne filtre que sur son identifiant,
 * les lignes d'un autre membre sont écartées une seconde fois, et le déchiffrement est lié au même membre :
 * la réponse d'un autre ne s'ouvrirait pas.
 */

const NOTE = "note"; // « Mes réflexions » : la réflexion libre, après les questions

/** La seule lecture des réponses : celles du membre donné, jamais d'autres. */
export function answerRowsQuery(memberId: number) {
  return getDb()
    .select({
      id: journalEntries.id, memberId: journalEntries.memberId, lessonId: journalEntries.lessonId, questionId: journalEntries.questionId,
      questionText: journalEntries.questionText, kind: journalEntries.kind, answerEnc: journalEntries.answerEnc,
      sharedAt: journalEntries.sharedAt, discussedAt: journalEntries.coachingDiscussedAt, createdAt: journalEntries.createdAt, updatedAt: journalEntries.updatedAt,
      savedLesson: journalEntries.lessonTitle, savedModule: journalEntries.courseTitle,
      lessonTitle: courseLessons.title, lessonPart: courseLessons.experiencePart, lessonPosition: courseLessons.position, lessonContent: courseLessons.content,
      lessonStatus: courseLessons.status, lessonArchived: courseLessons.archivedAt,
      moduleId: methodModules.id, moduleTitle: methodModules.title, moduleName: methodModules.displayName, axis: methodModules.axis,
    })
    .from(journalEntries)
    .leftJoin(courseLessons, eq(courseLessons.id, journalEntries.lessonId))
    .leftJoin(methodModules, eq(methodModules.id, courseLessons.moduleId))
    .where(eq(journalEntries.memberId, memberId));
}

export type AnswerRow = Awaited<ReturnType<typeof answerRowsQuery>>[number];
export type OpenedRow = Omit<AnswerRow, "answerEnc"> & { answer: string | null };

/** Déchiffre pour ce membre seulement. Une ligne d'un autre membre n'arrive jamais ici ; si c'était le cas, elle serait écartée. */
export const openAnswers = (memberId: number, rows: AnswerRow[]): OpenedRow[] =>
  rows.filter((r) => r.memberId === memberId).map(({ answerEnc, ...r }) => ({ ...r, answer: open(memberId, answerEnc) }));

/** Le chemin de la personne, réduit à ce qui sert au rangement. */
export type Outline = { title: string; modules: { moduleId: number; lessonIds: number[] }[] }[];

export function outlineOf(paths: MemberPath[]): Outline {
  return paths.map((p) => ({
    title: p.title,
    modules: [...p.bricks, ...p.kept].flatMap((b) => (b.moduleId ? [{ moduleId: b.moduleId, lessonIds: PARTS.flatMap((k) => b.parts[k].map((l) => l.id)) }] : [])),
  }));
}

export type AnswerItem = { id: number; kind: string; question: string; answer: string | null; sharedAt: Date | null; discussedAt: Date | null; updatedAt: Date };
export type ExperienceAnswers = { lessonId: number | null; title: string; href: string | null; updatedAt: Date; answers: AnswerItem[] };
export type ModuleAnswers = { moduleId: number | null; name: string; axis: string; experiences: ExperienceAnswers[] };
export type AnswerBook = { formations: { title: string; modules: ModuleAnswers[] }[]; others: ModuleAnswers[]; count: number };

const flatten = (blocks: CourseBlock[]): CourseBlock[] => blocks.flatMap((b) => [b, ...("children" in b && b.children ? flatten(b.children) : [])]);

/** L'adresse d'un exercice : l'expérience principale se vit dans l'étape « L'expérience », les autres sur leur page. */
const hrefOf = (r: OpenedRow) => {
  if (!r.moduleId || !r.lessonId || r.lessonArchived || r.lessonStatus !== "publie") return null;
  if (r.lessonPart === "experience") return `/parcours/experiences/${r.moduleId}/experience`;
  if (r.lessonPart === "presentation") return `/parcours/experiences/${r.moduleId}`;
  return `/parcours/experiences/${r.moduleId}/${r.lessonId}`;
};

/** Questions dans l'ordre de la page, une question retirée ensuite après, « Mes réflexions » à la fin. */
function sortAnswers(rows: OpenedRow[]): OpenedRow[] {
  const order = (r: OpenedRow) => {
    if (r.questionId === NOTE) return Number.MAX_SAFE_INTEGER;
    const ids = flatten((r.lessonContent?.rubrics?.exercice ?? []) as CourseBlock[]).filter(isQuestion).map((b) => b.id);
    const i = ids.indexOf(r.questionId);
    return i >= 0 ? i : ids.length + 1;
  };
  return [...rows].sort((a, b) => order(a) - order(b) || a.createdAt.getTime() - b.createdAt.getTime());
}

function experienceOf(rows: OpenedRow[]): ExperienceAnswers {
  const sorted = sortAnswers(rows);
  const first = sorted[0];
  return {
    lessonId: first.lessonTitle !== null ? first.lessonId : null,
    title: first.lessonTitle || first.savedLesson || "Exercice",
    href: hrefOf(first),
    updatedAt: new Date(Math.max(...rows.map((r) => r.updatedAt.getTime()))),
    answers: sorted.map((r) => ({ id: r.id, kind: r.kind, question: r.questionId === NOTE ? "Mes réflexions" : r.questionText || "Question", answer: r.answer, sharedAt: r.sharedAt, discussedAt: r.discussedAt, updatedAt: r.updatedAt })),
  };
}

const moduleNameOf = (r: OpenedRow) => (r.moduleId ? brickName({ displayName: r.moduleName ?? "", title: r.moduleTitle ?? "" }) : r.savedModule) || "Expérience";

/** Regroupe par exercice, dans l'ordre donné (sinon : partie puis position). */
function experiencesOf(rows: OpenedRow[], lessonIds: number[] = []): ExperienceAnswers[] {
  const byLesson = new Map<string, OpenedRow[]>();
  for (const r of rows) {
    const k = r.lessonTitle !== null && r.lessonId ? `l${r.lessonId}` : `t${r.savedLesson}`;
    byLesson.set(k, [...(byLesson.get(k) ?? []), r]);
  }
  const rank = (list: OpenedRow[]) => {
    const r = list[0];
    const i = r.lessonId ? lessonIds.indexOf(r.lessonId) : -1;
    if (i >= 0) return i;
    const part = isPart(r.lessonPart ?? "") ? PARTS.indexOf(r.lessonPart as (typeof PARTS)[number]) : PARTS.length;
    return lessonIds.length + part * 10_000 + (r.lessonPosition ?? 9_999);
  };
  return [...byLesson.values()].sort((a, b) => rank(a) - rank(b)).map(experienceOf);
}

/**
 * Le rangement, sans base : les réponses (déjà celles du membre) et son chemin.
 * Un module présent dans deux parcours ne se range que dans le premier. Ce qui n'est plus dans un parcours
 * (module retiré, exercice supprimé) va dans « Autres réponses » : rien ne se perd.
 * `moduleId` ne fait que choisir parmi ces réponses-là.
 */
export function groupAnswers(rows: OpenedRow[], outline: Outline, opts: { moduleId?: number } = {}): AnswerBook {
  const keep = opts.moduleId === undefined ? rows : rows.filter((r) => r.moduleId === opts.moduleId);
  const placed = new Set<number>();
  const formations: AnswerBook["formations"] = [];
  for (const path of outline) {
    const modules: ModuleAnswers[] = [];
    for (const m of path.modules) {
      if (placed.has(m.moduleId)) continue;
      const own = keep.filter((r) => r.moduleId === m.moduleId);
      if (!own.length) continue;
      placed.add(m.moduleId);
      modules.push({ moduleId: m.moduleId, name: moduleNameOf(own[0]), axis: own[0].axis ?? "", experiences: experiencesOf(own, m.lessonIds) });
    }
    if (modules.length) formations.push({ title: path.title, modules });
  }
  const rest = keep.filter((r) => !r.moduleId || !placed.has(r.moduleId));
  const byModule = new Map<string, OpenedRow[]>();
  for (const r of rest) {
    const k = r.moduleId ? `m${r.moduleId}` : `n${r.savedModule}`;
    byModule.set(k, [...(byModule.get(k) ?? []), r]);
  }
  const others = [...byModule.values()].map((list) => ({ moduleId: list[0].moduleId, name: moduleNameOf(list[0]), axis: list[0].axis ?? "", experiences: experiencesOf(list) }));
  return { formations, others, count: keep.length };
}

/** Pour le PDF : seulement ce qui se lit (une réponse illisible n'y figure pas, ni l'exercice ou le module vidé). */
export function readableBook(book: AnswerBook): AnswerBook {
  const mod = (m: ModuleAnswers): ModuleAnswers => ({ ...m, experiences: m.experiences.map((e) => ({ ...e, answers: e.answers.filter((a) => a.answer?.trim()) })).filter((e) => e.answers.length) });
  const formations = book.formations.map((f) => ({ ...f, modules: f.modules.map(mod).filter((m) => m.experiences.length) })).filter((f) => f.modules.length);
  const others = book.others.map(mod).filter((m) => m.experiences.length);
  const count = [...formations.flatMap((f) => f.modules), ...others].reduce((n, m) => n + m.experiences.reduce((k, e) => k + e.answers.length, 0), 0);
  return { formations, others, count };
}

/** Les réponses du membre connecté, rangées. L'appelant passe toujours `ctx.member`, jamais un identifiant reçu. */
export async function answerBookFor(member: Pick<Member, "id" | "accessType" | "role">, moduleId?: number): Promise<AnswerBook> {
  const [rows, paths] = await Promise.all([answerRowsQuery(member.id), memberPaths(member)]);
  return groupAnswers(openAnswers(member.id, rows), outlineOf(paths), { moduleId });
}
