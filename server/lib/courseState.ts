import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { getDb } from "../queries/connection";
import { courseLessonHashtags, courseLessons, courses, hashtags, methodModules, testLessonLinks, tests, type Course, type CourseLesson, type Member, type MethodModule } from "../../db/schema";
import { testOpens } from "./testCatalog";
import { challengeBlocks, memberBlocks, STUDIO_SECTIONS, WRITTEN_RUBRICS, type LessonFont, type LessonSize, type Rubrics, type StudioSectionKey } from "./courseBlocks";
import { brickFor, brickName, brickOrder, memberPaths, stepsOf } from "./experiencePath";

const parisDay = (d: Date) => d.toLocaleDateString("fr-FR", { dateStyle: "long", timeZone: "Europe/Paris" });

/** Le contenu d'une expérience tel qu'un membre le lit : sans les textes provisoires. */
export async function lessonView(lesson: CourseLesson, module: Pick<MethodModule, "id" | "title" | "displayName"> | null, course: Pick<Course, "id" | "title" | "emoji"> | null) {
  const [tags, linked] = await Promise.all([
    getDb().select({ id: hashtags.id, name: hashtags.name, color: hashtags.color }).from(courseLessonHashtags).innerJoin(hashtags, eq(hashtags.id, courseLessonHashtags.hashtagId)).where(eq(courseLessonHashtags.lessonId, lesson.id)).orderBy(asc(hashtags.name)),
    // Le test du Catalogue des tests choisi pour l'expérience : publié et ouvrable seulement
    getDb().select({ id: tests.id, title: tests.title, description: tests.description, durationMin: tests.durationMin, status: tests.status, archivedAt: tests.archivedAt, htmlPath: tests.htmlPath, linkUrl: tests.linkUrl })
      .from(testLessonLinks).innerJoin(tests, eq(tests.id, testLessonLinks.testId)).where(eq(testLessonLinks.lessonId, lesson.id)).orderBy(asc(tests.title)),
  ]);
  const t = linked.find((x) => !x.archivedAt && x.status === "publie" && testOpens(x));
  // Contenu et Exercice de la page, le défi de la fiche ; les anciens titres (Intention, Pour aller plus loin) ne s'affichent plus
  const rubrics: Rubrics = {};
  for (const { key } of WRITTEN_RUBRICS) rubrics[key] = memberBlocks(lesson.content.rubrics?.[key] ?? []);
  rubrics.defi = memberBlocks(challengeBlocks(lesson));
  // Studio : Questions clés et Ressources, puis toutes les sections dans l'ordre exact de la page (texte, questions, texte…)
  rubrics.questions = memberBlocks(lesson.content.rubrics?.questions ?? []);
  rubrics.ressources = memberBlocks(lesson.content.rubrics?.ressources ?? []);
  // « Exercice » (les pages d'avant) s'affiche aussi, à sa place : ses puces sont des questions
  const sections = (lesson.content.sections ?? [])
    .filter((x): x is typeof x & { key: StudioSectionKey | "exercice" } => [...STUDIO_SECTIONS, "exercice"].includes(x.key))
    .map((x) => ({ key: x.key, id: x.heading, blocks: memberBlocks(x.blocks) }));
  return {
    id: lesson.id, title: lesson.title, position: lesson.position, type: lesson.type, intention: lesson.intention, durationMin: lesson.durationMin, videoUrl: lesson.videoUrl, testUrl: lesson.testUrl,
    format: lesson.format === "classique" ? ("classique" as const) : ("experience" as const), presentation: lesson.presentation, challenge: lesson.challenge, needs: lesson.needs, keeps: lesson.keeps,
    part: lesson.experiencePart, exerciseKey: lesson.exerciseKey, font: lesson.font as LessonFont, textSize: lesson.textSize as LessonSize,
    // L'encadré « Ce que vous allez vivre » / « Vous repartez avec », pris dans les champs de l'expérience
    steps: stepsOf(lesson.steps), takeaway: lesson.takeaway.trim(),
    module: module ? { id: module.id, title: brickName(module) } : null,
    course: course ? { id: course.id, title: course.title, emoji: course.emoji } : null,
    hashtags: tags, rubrics, sections, commentsEnabled: lesson.commentsEnabled,
    test: t ? { id: t.id, title: t.title, description: t.description, durationMin: t.durationMin } : null,
  };
}

/**
 * L'expérience, si ce membre peut la vivre aujourd'hui : sa brique doit être ouverte dans un de ses parcours
 * (toutes les expériences d'une brique s'ouvrent ensemble). Sinon, un refus clair.
 */
export async function readableLesson(member: Pick<Member, "id" | "accessType" | "role">, lessonId: number) {
  const db = getDb();
  const refused = () => new TRPCError({ code: "NOT_FOUND", message: "Cette expérience n’existe pas ou n’est pas dans votre parcours." });
  const [lesson] = await db.select().from(courseLessons).where(eq(courseLessons.id, lessonId)).limit(1);
  if (!lesson?.moduleId || lesson.archivedAt || lesson.status !== "publie") throw refused();
  const [module] = await db.select().from(methodModules).where(eq(methodModules.id, lesson.moduleId)).limit(1);
  if (!module) throw refused();
  const found = await brickFor(member, module.id);
  if (!found) throw refused();
  if (!found.brick.open) {
    const when = found.brick.opensOn ? `le ${parisDay(new Date(found.brick.opensOn))}` : found.brick.opensAfterSession ? `après votre séance ${found.brick.opensAfterSession}` : "bientôt";
    throw new TRPCError({ code: "FORBIDDEN", message: `Cette expérience s’ouvrira ${when}.` });
  }
  const [course] = await db.select().from(courses).where(eq(courses.id, found.path.courseId)).limit(1);
  // Les expériences de la brique, dans l'ordre de lecture : pour passer à la suivante
  const siblings = brickOrder(await db.select().from(courseLessons).where(and(eq(courseLessons.moduleId, module.id), eq(courseLessons.status, "publie"))).then((l) => l.filter((x) => !x.archivedAt)));
  return { lesson, module, course: course ?? null, path: found.path, brick: found.brick, siblings };
}

/**
 * « Pour aller plus loin » tel qu'un membre le voit : les expériences publiées reliées dans Notion, dans l'ordre de la
 * relation. Une expérience d'un module pas encore ouvert pour lui reste visible, sans lien (l'administration ouvre tout).
 */
export async function furtherFor(member: Pick<Member, "id" | "accessType" | "role">, pageIds: string[]) {
  if (!pageIds.length) return [];
  const db = getDb();
  const rows = await db.select({ id: courseLessons.id, title: courseLessons.title, moduleId: courseLessons.moduleId, durationMin: courseLessons.durationMin, notionPageId: courseLessons.notionPageId })
    .from(courseLessons).where(and(eq(courseLessons.status, "publie"), isNull(courseLessons.archivedAt)));
  const byKey = new Map(rows.map((r) => [r.notionPageId.replace(/-/g, "").toLowerCase(), r]));
  const linked = [...new Set(pageIds.map((id) => id.replace(/-/g, "").toLowerCase()))].flatMap((k) => { const r = byKey.get(k); return r?.moduleId ? [{ ...r, moduleId: r.moduleId }] : []; });
  if (!linked.length) return [];
  const admin = member.role === "administrateur";
  const paths = admin ? [] : await memberPaths(member);
  const open = (moduleId: number) => admin || paths.some((p) => p.bricks.some((b) => b.moduleId === moduleId && b.open));
  const names = await db.select({ id: methodModules.id, title: methodModules.title, displayName: methodModules.displayName }).from(methodModules).where(inArray(methodModules.id, linked.map((l) => l.moduleId)));
  return linked.map((l) => ({ id: l.id, moduleId: l.moduleId, title: l.title, durationMin: l.durationMin, module: brickName(names.find((n) => n.id === l.moduleId) ?? { displayName: "", title: "" }), open: open(l.moduleId) }));
}
