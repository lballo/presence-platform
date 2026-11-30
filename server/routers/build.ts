import { z } from "zod";
import { and, asc, desc, eq, inArray, isNull, isNotNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter, procFor } from "../middleware";
import { getDb } from "../queries/connection";
import {
  coachingEngagements, coachMemory, courseAssignments, courseEnrollments, courseHashtags, courseLessonHashtags, courseLessons, courses, emailSends, hashtags, journalEntries, lessonProgress, memberActivity, memberTagLinks, memberTags,
  members, methodModules, testLessonLinks, testResults, testThemeLinks, testThemes, tests, workflows, type Course, type CourseLesson, type Member, type MethodModule,
} from "../../db/schema";
import { ACTIVITY_LABEL, logActivity } from "../lib/activity";
import { logAdmin } from "../lib/adminLog";
import { notionKey, testUrlProblem } from "../lib/courseAccess";
import { LESSON_FONT_KEYS, LESSON_SIZE_KEYS, memberBlocks, plainOf, WRITTEN_RUBRICS, type CourseBlock, type LessonFont, type LessonSize, type PageContent, type Rubric, type Rubrics } from "../lib/courseBlocks";
import { brickName, brickOrder, PARTS } from "../lib/experiencePath";
import { furtherFor, lessonView } from "../lib/courseState";
import { EMAIL_CATEGORIES, emailReady, fillTemplate, memberPreferences } from "../lib/email";
import { env } from "../lib/env";
import { appendBlocks, getPage, listTemplates, notionReady, updatePage } from "../lib/notion";
import { cleanInline, heading2, plainToRichText } from "../lib/notionBlocks";
import { lastSync, linkLessonTests, refreshCourse, refreshLesson, refreshModule, syncAll, syncCoursePage, syncLessonPage, syncModulePage, syncRunning } from "../lib/notionSync";
import { asTrpcError, assertNotionReady, assertUnchanged, COURSE_STATUS, courseProperties, createCoursePage, createLessonPage, createModulePage, LESSON_STATUS, lessonProperties, moduleProperties, richProp, writeList, writeRubrics, type PartKey } from "../lib/notionWrite";
import { notify } from "../lib/notify";
import { open, privateBoxReady } from "../lib/privateBox";
import { reminderPlan, sendCourseReminder, sendMemberEmail, SKIP_LABEL } from "../lib/reminders";
import { downloadBuffer, isOurImage, storageReady } from "../lib/storage";
import { testIssues, testOpens } from "../lib/testCatalog";
import { hasResultBlock, hostedSrc, looksLikeHtml } from "../lib/testHost";
import { runWorkflows, workflowOverview } from "../lib/workflows";
import { parseResult } from "./courses";
import { EXERCISE_LIST, exerciseTitleOf } from "../lib/exerciseList";

const buildProc = procFor("course.build");
export const badRequest = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });
const fullName = (m: { firstName: string; lastName: string }) => `${m.firstName} ${m.lastName}`.trim();
export const statusSchema = z.enum(["brouillon", "relecture", "publie"]);
const DAY = 86400000;

/* ───────────── Blocs reçus de l'éditeur ───────────── */

const blockInput = z.object({
  id: z.string().max(64),
  type: z.enum(["paragraph", "bullet", "number", "quote", "heading", "callout", "toggle", "divider", "image", "video", "file", "audio", "link", "table", "unknown"]),
  html: z.string().max(20000).optional(),
  level: z.union([z.literal(2), z.literal(3)]).optional(),
  emoji: z.string().max(16).optional(),
  url: z.string().max(2000).optional(),
  caption: z.string().max(1000).optional(),
  name: z.string().max(200).optional(),
  title: z.string().max(500).optional(),
  notionType: z.string().max(60).optional(),
});
type BlockInput = z.infer<typeof blockInput>;

const webUrl = (u: string | undefined, what: string) => {
  const v = (u ?? "").trim();
  if (!/^https?:\/\/\S+$/i.test(v)) throw badRequest(`${what} : indiquez une adresse complète (https://…).`);
  return v;
};

/** Le texte vient du navigateur : il est nettoyé ici. Un bloc existant garde ses enfants et son identifiant Notion. */
function cleanBlock(input: BlockInput, old: Map<string, CourseBlock>): CourseBlock | null {
  const known = old.get(input.id);
  const id = known ? input.id : `nouveau-${input.id}`;
  const children = known && "children" in known && known.children ? { children: known.children } : {};
  const html = cleanInline(input.html ?? "");
  switch (input.type) {
    case "paragraph": case "bullet": case "number": case "quote": case "toggle":
      return html ? { id, type: input.type, html, ...children } as CourseBlock : null;
    case "heading":
      return html ? { id, type: "heading", html, level: input.level === 2 ? 2 : 3, ...children } : null;
    case "callout":
      return html ? { id, type: "callout", html, emoji: input.emoji ?? "", ...children } : null;
    case "divider": return { id, type: "divider" };
    case "image": case "video":
      return { id, type: input.type, url: webUrl(input.url, input.type === "image" ? "Image" : "Vidéo"), caption: input.caption ?? "", ...(known && "sourceKey" in known && known.sourceKey ? { sourceKey: known.sourceKey } : {}) };
    case "file":
      return { id, type: "file", url: webUrl(input.url, "Fichier"), name: input.name?.trim() || "Fichier", ...(known && "sourceKey" in known && known.sourceKey ? { sourceKey: known.sourceKey } : {}) };
    case "audio":
      return { id, type: "audio", url: webUrl(input.url, "Audio"), title: (input.title ?? "").trim().slice(0, 300), caption: (input.caption ?? "").trim().slice(0, 1000), ...(known && "sourceKey" in known && known.sourceKey ? { sourceKey: known.sourceKey } : {}) };
    case "link":
      return { id, type: "link", url: webUrl(input.url, "Lien"), title: input.title ?? "" };
    // Un tableau se modifie dans Notion : on garde le nôtre, jamais ce que le navigateur renvoie
    case "table":
      return known?.type === "table" ? known : null;
    default:
      return known?.type === "unknown" ? known : null; // jamais créé depuis l'application
  }
}

export const cleanList = (inputs: BlockInput[], oldList: CourseBlock[]) => {
  const old = new Map(oldList.map((b) => [b.id, b]));
  return inputs.flatMap((b) => cleanBlock(b, old) ?? []);
};

export const blockList = z.array(blockInput).max(300);
// Ce que l'éditeur écrit dans la page : Contenu et Exercice (le défi est le champ « Défi » de la fiche)
const lessonRubrics = z.object({ contenu: blockList, exercice: blockList });
const partSchema = z.enum(["presentation", "experience", "prolonger", ""]);

/** Nettoie les rubriques reçues de l'éditeur, en repartant de ce que la page contient. */
function cleanRubrics(input: Partial<Record<keyof Rubrics, BlockInput[]>>, old: PageContent, rubrics: readonly Rubric[]): Rubrics {
  const out: Rubrics = {};
  for (const { key } of rubrics) out[key] = cleanList(input[key] ?? [], old.rubrics?.[key] ?? []);
  return out;
}

/** Après un échec d'écriture, la copie reflète ce qui a vraiment été écrit. Pas après un conflit : elle doit rester en retard, pour qu'un second clic n'écrase rien. */
export const refreshAfterFailure = async (e: unknown, refresh: () => Promise<unknown>) => {
  if (!(e instanceof TRPCError && e.code === "CONFLICT")) await refresh().catch(() => undefined);
};

/** « Pour aller plus loin » : les pages Notion reliées, en expériences de l'application (dans l'ordre de la relation). */
async function furtherIdsOf(pageIds: string[]): Promise<number[]> {
  if (!pageIds.length) return [];
  const rows = await getDb().select({ id: courseLessons.id, notionPageId: courseLessons.notionPageId }).from(courseLessons).where(isNull(courseLessons.archivedAt));
  const byKey = new Map(rows.map((r) => [notionKey(r.notionPageId), r.id]));
  return pageIds.flatMap((id) => { const found = byKey.get(notionKey(id)); return found ? [found] : []; });
}

/* ───────────── Lecture ───────────── */

async function requireCourse(id: number): Promise<Course> {
  const [c] = await getDb().select().from(courses).where(eq(courses.id, id)).limit(1);
  if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Formation introuvable." });
  return c;
}

export async function requireModule(id: number): Promise<MethodModule> {
  const [m] = await getDb().select().from(methodModules).where(eq(methodModules.id, id)).limit(1);
  if (!m) throw new TRPCError({ code: "NOT_FOUND", message: "Module introuvable." });
  return m;
}

export async function requireLesson(id: number): Promise<CourseLesson> {
  const [l] = await getDb().select().from(courseLessons).where(eq(courseLessons.id, id)).limit(1);
  if (!l) throw new TRPCError({ code: "NOT_FOUND", message: "Expérience introuvable." });
  return l;
}

/** Les modules d'une formation, dans l'ordre, et leurs expériences (retirées exceptées). */
async function outline(courseId: number) {
  const db = getDb();
  const course = await requireCourse(courseId);
  const all = await db.select().from(methodModules).where(isNull(methodModules.archivedAt));
  const modules = course.moduleNotionIds.map((id) => all.find((m) => notionKey(m.notionPageId) === notionKey(id))).filter((m): m is MethodModule => !!m);
  const lessons = modules.length ? await db.select().from(courseLessons).where(and(inArray(courseLessons.moduleId, modules.map((m) => m.id)), isNull(courseLessons.archivedAt))).orderBy(asc(courseLessons.position), asc(courseLessons.id)) : [];
  return { modules, lessons };
}

/** Membres par brique et par expérience, et expériences où l'on décroche. Uniquement des nombres, jamais qui a écrit quoi. */
async function courseStats(courseId: number) {
  const db = getDb();
  const [{ modules, lessons }, enrollments] = await Promise.all([outline(courseId), db.select().from(courseEnrollments).where(eq(courseEnrollments.courseId, courseId))]);
  const progress = lessons.length ? await db.select().from(lessonProgress).where(inArray(lessonProgress.lessonId, lessons.map((l) => l.id))) : [];
  const shown = modules.map((m) => ({ ...m, lessons: brickOrder(lessons.filter((l) => l.moduleId === m.id && l.status === "publie")) })).filter((m) => m.lessons.length);
  const published = shown.flatMap((m) => m.lessons);
  const did = (memberId: number, lessonId: number) => progress.some((p) => p.memberId === memberId && p.lessonId === lessonId && p.completedAt);
  const now = Date.now();
  const stuck = new Map<number, number>();
  for (const e of enrollments) {
    if (e.finishedAt || now - e.lastActivityAt.getTime() < 14 * DAY) continue;
    const first = published.find((l) => !did(e.memberId, l.id));
    if (first) stuck.set(first.id, (stuck.get(first.id) ?? 0) + 1);
  }
  return {
    enrolled: enrollments.length,
    finished: enrollments.filter((e) => e.finishedAt).length,
    fullAccess: enrollments.filter((e) => e.fullAccessAt).length,
    inactive: enrollments.filter((e) => !e.finishedAt && now - e.lastActivityAt.getTime() >= 14 * DAY).length,
    modules: shown.map((m, i) => ({
      id: m.id, title: brickName(m), position: i + 1,
      opened: enrollments.filter((e) => m.lessons.some((l) => progress.some((p) => p.memberId === e.memberId && p.lessonId === l.id && p.openedAt))).length,
      completed: enrollments.filter((e) => m.lessons.every((l) => did(e.memberId, l.id))).length,
      stuck: m.lessons.reduce((n, l) => n + (stuck.get(l.id) ?? 0), 0),
      lessons: m.lessons.map((l) => {
        const rows = progress.filter((p) => p.lessonId === l.id);
        return { id: l.id, title: l.title, position: l.position, opened: rows.filter((r) => r.openedAt).length, completed: rows.filter((r) => r.completedAt).length, stuck: stuck.get(l.id) ?? 0 };
      }),
    })),
  };
}

/** La partie d'une brique (ancien constructeur) ne vit plus que chez nous : « Partie de l'expérience » a quitté Notion le 1er déc. 2026. */
const setPart = (lessonId: number, part: string) => getDb().update(courseLessons).set({ experiencePart: part }).where(eq(courseLessons.id, lessonId));

const lessonSummary = (l: CourseLesson) => ({ id: l.id, moduleId: l.moduleId, part: l.experiencePart, format: l.format, title: l.title, position: l.position, type: l.type, status: l.status, intention: l.intention, durationMin: l.durationMin, hasTest: !!l.testUrl, hasVideo: !!l.videoUrl, issues: l.issues, updatedAt: l.updatedAt });

export async function tagNames(ids: number[]): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await getDb().select({ name: hashtags.name }).from(hashtags).where(inArray(hashtags.id, ids));
  return rows.map((r) => r.name);
}

async function participants(courseId: number) {
  const db = getDb();
  const rows = await db.select({ e: courseEnrollments, m: members }).from(courseEnrollments).innerJoin(members, eq(members.id, courseEnrollments.memberId)).where(eq(courseEnrollments.courseId, courseId)).orderBy(desc(courseEnrollments.startedAt));
  const { lessons } = await outline(courseId);
  const published = lessons.filter((l) => l.status === "publie");
  const progress = published.length && rows.length ? await db.select().from(lessonProgress).where(and(inArray(lessonProgress.lessonId, published.map((l) => l.id)), inArray(lessonProgress.memberId, rows.map((r) => r.e.memberId)))) : [];
  const sends = rows.length ? await db.select({ memberId: emailSends.memberId, at: emailSends.createdAt }).from(emailSends).where(and(eq(emailSends.courseId, courseId), eq(emailSends.status, "envoye"), inArray(emailSends.memberId, rows.map((r) => r.e.memberId)))).orderBy(desc(emailSends.createdAt)) : [];
  const now = Date.now();
  return Promise.all(rows.map(async ({ e, m }) => ({
    memberId: m.id, name: fullName(m), photoUrl: m.photoUrl, initials: `${m.firstName[0] ?? ""}${m.lastName[0] ?? ""}`.toUpperCase(),
    startedAt: e.startedAt, lastActivityAt: e.lastActivityAt, finishedAt: e.finishedAt, fullAccess: !!e.fullAccessAt,
    done: progress.filter((p) => p.memberId === m.id && p.completedAt).length, total: published.length,
    inactive: !e.finishedAt && now - e.lastActivityAt.getTime() >= 14 * DAY,
    lastReminderAt: sends.find((x) => x.memberId === m.id)?.at ?? null,
    unsubscribed: !(await memberPreferences(m.id)).formations,
    reminder: (await reminderPlan(m, courseId))?.template ?? null,
  })));
}

/** Relancer par e-mail, après le clic de l'administration. Chaque personne écartée l'est pour une raison affichée. */
async function remind(actor: Member, courseId: number, memberIds: number[]) {
  const course = await requireCourse(courseId);
  const people = memberIds.length ? await getDb().select().from(members).where(inArray(members.id, memberIds)) : [];
  const results = [];
  for (const m of people) {
    const plan = await reminderPlan(m, courseId);
    const r = plan ? await sendCourseReminder(m, course, plan, { kind: "manuel", sentBy: actor.id }) : { status: "ignore" as const, reason: "a_jour" };
    results.push({ memberId: m.id, name: fullName(m), status: r.status, reason: r.reason, reasonLabel: SKIP_LABEL[r.reason] ?? "" });
    if (r.status === "envoye") await logAdmin(actor, { action: "Relance envoyée par e-mail", targetType: "membre", targetId: m.id, label: fullName(m), detail: course.title });
  }
  return { sent: results.filter((r) => r.status === "envoye").length, results };
}

/** Donner ou retirer l'accès complet : réversible, le journal et les réponses restent. */
async function setFullAccess(actor: Parameters<typeof logAdmin>[0], courseId: number, memberId: number, on: boolean) {
  const db = getDb();
  const course = await requireCourse(courseId);
  const [m] = await db.select().from(members).where(eq(members.id, memberId)).limit(1);
  if (!m || m.deletedAt) throw new TRPCError({ code: "NOT_FOUND", message: "Membre introuvable." });
  if (on) {
    await db.insert(courseEnrollments).values({ courseId, memberId, fullAccessAt: new Date(), fullAccessBy: actor.id }).onConflictDoUpdate({ target: [courseEnrollments.courseId, courseEnrollments.memberId], set: { fullAccessAt: new Date(), fullAccessBy: actor.id } });
    await notify([memberId], { title: `Toutes les expériences de « ${course.title} » sont ouvertes pour vous`, href: "/parcours/formations" }, "formations");
  } else {
    await db.update(courseEnrollments).set({ fullAccessAt: null, fullAccessBy: null }).where(and(eq(courseEnrollments.courseId, courseId), eq(courseEnrollments.memberId, memberId)));
  }
  await logActivity(memberId, on ? "acces_complet_donne" : "acces_complet_retire", { courseId, label: course.title });
  await logAdmin(actor, { action: on ? "Accès complet donné" : "Accès complet retiré", targetType: "formation", targetId: courseId, label: course.title, detail: fullName(m) });
}

export const buildRouter = createRouter({
  /** L'état de la liaison avec Notion. */
  /** Le catalogue de tests, copié de Notion. Les chiffres sont des totaux par test : aucun résultat, aucun nom. */
  tests: buildProc.query(async () => {
    const db = getDb();
    const [list, themes, links, stats] = await Promise.all([
      db.select().from(tests).where(isNull(tests.archivedAt)).orderBy(asc(tests.title)),
      db.select().from(testThemes).where(isNull(testThemes.archivedAt)).orderBy(asc(testThemes.position), asc(testThemes.id)),
      db.select().from(testThemeLinks),
      db.select({ testId: testResults.testId, passages: sql<number>`count(*)::int`, people: sql<number>`count(distinct ${testResults.memberId})::int`, lastAt: sql<string>`max(${testResults.passedAt})` }).from(testResults).where(isNotNull(testResults.testId)).groupBy(testResults.testId),
    ]);
    return {
      themes: themes.map((t) => ({ id: t.id, name: t.name, title: t.title, status: t.status, profileLabel: t.profileLabel, testCount: links.filter((l) => l.themeId === t.id).length })),
      tests: list.map((t) => {
        const ids = links.filter((l) => l.testId === t.id).map((l) => l.themeId);
        const s = stats.find((x) => x.testId === t.id);
        return {
          id: t.id, notionPageId: t.notionPageId, title: t.title, description: t.description, durationMin: t.durationMin, resultType: t.resultType, canRetake: t.canRetake, status: t.status, linkUrl: t.linkUrl,
          themes: themes.filter((x) => ids.includes(x.id)).map((x) => x.name),
          file: t.htmlPath ? { name: t.htmlName, updatedAt: t.htmlUpdatedAt, sendsResult: t.htmlHasResultBlock } : null,
          opens: testOpens(t), issues: testIssues(t, ids.length),
          stats: { people: s?.people ?? 0, passages: s?.passages ?? 0, lastAt: s?.lastAt ? new Date(s.lastAt) : null },
        };
      }),
    };
  }),

  /** Déposer ou remplacer le fichier HTML d'un test, sans passer par GitHub. Le fichier a déjà été envoyé au stockage par le navigateur. */
  setTestFile: buildProc.input(z.object({ id: z.number().int(), path: z.string().min(1).max(300), name: z.string().trim().min(1).max(200) })).mutation(async ({ ctx, input }) => {
    const db = getDb();
    if (!input.path.startsWith(`membre-${ctx.memberId}/`) || input.path.includes("..")) throw new TRPCError({ code: "FORBIDDEN", message: "Ce fichier n’a pas été envoyé par vous." });
    const [test] = await db.select({ id: tests.id, title: tests.title }).from(tests).where(eq(tests.id, input.id)).limit(1);
    if (!test) throw new TRPCError({ code: "NOT_FOUND", message: "Ce test n’existe plus." });
    const data = await downloadBuffer("testFile", input.path);
    if (!data) throw new TRPCError({ code: "BAD_REQUEST", message: "Le fichier n’a pas été reçu : renvoyez-le." });
    const html = data.toString("utf8");
    if (!looksLikeHtml(html)) throw new TRPCError({ code: "BAD_REQUEST", message: "Ce fichier n’est pas une page HTML." });
    const sendsResult = hasResultBlock(html);
    await db.update(tests).set({ htmlPath: input.path, htmlName: input.name, htmlUpdatedAt: new Date(), htmlHasResultBlock: sendsResult, updatedAt: new Date() }).where(eq(tests.id, test.id));
    await logAdmin(ctx.member, { action: "Fichier de test déposé", targetType: "test", targetId: test.id, label: test.title, detail: input.name });
    return { sendsResult };
  }),

  /** Essayer un test tel que les membres le verront, même en brouillon. Aucun résultat n'est gardé. */
  testPreview: buildProc.input(z.object({ id: z.number().int() })).query(async ({ ctx, input }) => {
    const [test] = await getDb().select().from(tests).where(eq(tests.id, input.id)).limit(1);
    if (!test) throw new TRPCError({ code: "NOT_FOUND", message: "Ce test n’existe plus." });
    return { title: test.title, frame: test.htmlPath ? { kind: "hosted" as const, src: hostedSrc(test.id, ctx.memberId, true) } : test.linkUrl ? { kind: "link" as const, url: test.linkUrl } : null };
  }),

  status: buildProc.query(async () => ({
    notionReady: notionReady(), storageReady: storageReady(), privateBoxReady: privateBoxReady(), aiReady: !!env.geminiApiKey, emailReady: emailReady(),
    running: syncRunning(), lastSync: await lastSync(),
  })),

  /** Synchroniser maintenant. « full » relit tout, même ce qui ne semble pas avoir changé. */
  syncNow: buildProc.input(z.object({ full: z.boolean().default(false) })).mutation(async ({ input }) => {
    if (!notionReady()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La clé Notion (NOTION_TOKEN) n’est pas encore configurée." });
    return syncAll({ trigger: "manuel", full: input.full });
  }),

  courses: buildProc.query(async () => {
    const db = getDb();
    const [rows, modules, lessons, counts] = await Promise.all([
      db.select().from(courses).where(isNull(courses.archivedAt)).orderBy(asc(courses.position), asc(courses.title)),
      db.select({ id: methodModules.id, notionPageId: methodModules.notionPageId }).from(methodModules).where(isNull(methodModules.archivedAt)),
      db.select({ id: courseLessons.id, moduleId: courseLessons.moduleId, status: courseLessons.status, issues: courseLessons.issues, durationMin: courseLessons.durationMin, part: courseLessons.experiencePart, position: courseLessons.position }).from(courseLessons).where(isNull(courseLessons.archivedAt)),
      db.select({ courseId: courseEnrollments.courseId, n: sql<number>`count(*)::int` }).from(courseEnrollments).groupBy(courseEnrollments.courseId),
    ]);
    return rows.map((c) => {
      const own = c.moduleNotionIds.map((id) => modules.find((m) => notionKey(m.notionPageId) === notionKey(id))).filter((m) => !!m);
      const ownLessons = own.flatMap((m) => brickOrder(lessons.filter((l) => l.moduleId === m.id).map((l) => ({ ...l, experiencePart: l.part }))));
      return {
        id: c.id, title: c.title, tagline: c.tagline, emoji: c.emoji, coverUrl: c.coverUrl, public: c.public, rhythm: c.rhythm, status: c.status, position: c.position,
        moduleCount: own.length, lessonCount: ownLessons.length, publishedCount: ownLessons.filter((l) => l.status === "publie").length, participants: counts.find((x) => x.courseId === c.id)?.n ?? 0,
        totalMin: ownLessons.reduce((n, l) => n + (l.durationMin ?? 0), 0), firstModuleId: own[0]?.id ?? null,
        issueCount: c.issues.length + ownLessons.reduce((n, l) => n + l.issues.length, 0),
      };
    });
  }),

  course: buildProc.input(z.object({ id: z.number().int() })).query(async ({ input }) => {
    const db = getDb();
    const c = await requireCourse(input.id);
    const [{ modules, lessons }, tags, assignments, people, stats] = await Promise.all([
      outline(c.id),
      db.select({ id: courseHashtags.hashtagId }).from(courseHashtags).where(eq(courseHashtags.courseId, c.id)),
      db.select({ a: courseAssignments, name: sql<string | null>`${members.firstName} || ' ' || ${members.lastName}`, tag: memberTags.name }).from(courseAssignments).leftJoin(members, eq(members.id, courseAssignments.memberId)).leftJoin(memberTags, eq(memberTags.id, courseAssignments.tagId)).where(eq(courseAssignments.courseId, c.id)).orderBy(asc(courseAssignments.id)),
      participants(c.id),
      courseStats(c.id),
    ]);
    return {
      id: c.id, title: c.title, tagline: c.tagline, emoji: c.emoji, coverUrl: c.coverUrl, public: c.public, rhythm: c.rhythm, status: c.status, position: c.position,
      description: c.content.description ?? [], hashtagIds: tags.map((t) => t.id), issues: c.issues, notionPageId: c.notionPageId, notionEditedAt: c.notionEditedAt, archived: !!c.archivedAt,
      // Le parcours type : ses modules, dans l'ordre, avec leurs expériences
      modules: modules.map((m) => ({ id: m.id, code: m.code, axis: m.axis, title: m.title, name: brickName(m), lessons: brickOrder(lessons.filter((l) => l.moduleId === m.id)).map(lessonSummary) })),
      assignments: assignments.map(({ a, name, tag }) => ({ id: a.id, memberId: a.memberId, accessType: a.accessType, tagId: a.tagId, label: name ?? tag ?? "" })),
      participants: people, stats,
    };
  }),

  /** Les modules d'une formation, dans l'ordre : réécrits dans la relation « Modules » de Notion. */
  setCourseModules: buildProc.input(z.object({ courseId: z.number().int(), moduleIds: z.array(z.number().int()).max(60) })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const c = await requireCourse(input.courseId);
    const all = await getDb().select().from(methodModules).where(isNull(methodModules.archivedAt));
    const chosen = [...new Set(input.moduleIds)].map((id) => all.find((m) => m.id === id));
    if (chosen.some((m) => !m)) throw badRequest("Un de ces modules n’existe plus : rechargez la page.");
    try {
      await updatePage(c.notionPageId, { properties: { Modules: { relation: chosen.map((m) => ({ id: m!.notionPageId })) } } });
      await refreshCourse(c);
    } catch (e) { throw asTrpcError(e); }
    await logAdmin(ctx.member, { action: "Modules de la formation modifiés", targetType: "formation", targetId: c.id, label: c.title, detail: `${chosen.length} module(s)` });
    return { ok: true };
  }),

  /** Créer une formation : d'abord dans Notion, puis copie ici. */
  createCourse: buildProc
    .input(z.object({ title: z.string().trim().min(1, "Indiquez un titre.").max(200), tagline: z.string().trim().max(400).default(""), description: z.string().trim().max(2000).default(""), coverUrl: z.string().trim().max(1000).default(""), public: z.enum(["tous", "attribution"]), rhythm: z.enum(["hebdo", "complet"]).default("hebdo"), hashtagIds: z.array(z.number().int()).max(10).default([]) }))
    .mutation(async ({ ctx, input }) => {
      assertNotionReady();
      if (input.coverUrl && !isOurImage("courseImage", input.coverUrl)) throw badRequest("Importez la couverture depuis ce formulaire.");
      const [{ n }] = await getDb().select({ n: sql<number>`coalesce(max(${courses.position}), 0)::int` }).from(courses);
      try {
        const page = await createCoursePage({ ...input, status: "brouillon", position: n + 1, hashtags: await tagNames(input.hashtagIds) });
        const row = await syncCoursePage(await getPage(page.id));
        await logAdmin(ctx.member, { action: "Formation créée", targetType: "formation", targetId: row.id, label: row.title });
        return { id: row.id };
      } catch (e) { throw asTrpcError(e); }
    }),

  updateCourse: buildProc
    .input(z.object({ id: z.number().int(), title: z.string().trim().min(1, "Indiquez un titre.").max(200), tagline: z.string().trim().max(400), coverUrl: z.string().trim().max(1000), public: z.enum(["tous", "attribution"]), rhythm: z.enum(["hebdo", "complet"]), status: statusSchema, position: z.number().int(), hashtagIds: z.array(z.number().int()).max(10), description: z.array(blockInput).max(100) }))
    .mutation(async ({ ctx, input }) => {
      assertNotionReady();
      const c = await requireCourse(input.id);
      const coverChanged = input.coverUrl !== c.coverUrl;
      if (coverChanged && input.coverUrl && !isOurImage("courseImage", input.coverUrl)) throw badRequest("Importez la couverture depuis ce formulaire.");
      try {
        await assertUnchanged(c.notionPageId, c.notionEditedAt);
        await updatePage(c.notionPageId, { properties: await courseProperties({ ...input, hashtags: await tagNames(input.hashtagIds) }, { coverChanged }) });
        const oldList = c.content.description ?? [];
        const heading = c.content.descriptionHeading;
        const wanted = cleanList(input.description, oldList);
        if (heading) await writeList(c.notionPageId, oldList, wanted, heading);
        else if (wanted.length) { const [h] = await appendBlocks(c.notionPageId, [heading2("Présentation de la formation")]); await writeList(c.notionPageId, [], wanted, h.id); }
      } catch (e) {
        await refreshAfterFailure(e, () => refreshCourse(c));
        throw asTrpcError(e);
      }
      const row = await refreshCourse(c);
      await logAdmin(ctx.member, { action: "Formation modifiée", targetType: "formation", targetId: row.id, label: row.title });
      return { ok: true };
    }),

  /** Les modèles de la base Leçons de Notion, s'il y en a. */
  templates: buildProc.query(async () => {
    if (!notionReady()) return [];
    try { return await listTemplates(env.notionLecons); } catch { return []; }
  }),

  /* ───────────── Modules (la bibliothèque des briques) ───────────── */

  /** La bibliothèque : tous les modules, rangés par axe, avec leurs expériences et les formations qui les utilisent. */
  modules: buildProc.query(async () => {
    const db = getDb();
    const [list, lessons, formations] = await Promise.all([
      db.select().from(methodModules).where(isNull(methodModules.archivedAt)).orderBy(asc(methodModules.code)),
      db.select({ id: courseLessons.id, moduleId: courseLessons.moduleId, title: courseLessons.title, position: courseLessons.position, status: courseLessons.status, experiencePart: courseLessons.experiencePart, format: courseLessons.format, exerciseKey: courseLessons.exerciseKey }).from(courseLessons).where(isNull(courseLessons.archivedAt)),
      db.select({ id: courses.id, title: courses.title, moduleNotionIds: courses.moduleNotionIds }).from(courses).where(isNull(courses.archivedAt)),
    ]);
    return list.map((m) => {
      const own = brickOrder(lessons.filter((l) => l.moduleId === m.id));
      return {
        id: m.id, code: m.code, axis: m.axis, title: m.title, displayName: m.displayName, name: brickName(m), intention: m.intention,
        lessonCount: own.length, publishedCount: own.filter((l) => l.status === "publie").length, hasMain: own.some((l) => l.experiencePart === "experience" && l.status === "publie"),
        // Les expériences du module, dans l'ordre où la personne les vit : leur nom se lit sur la carte de la bibliothèque
        lessons: own.map((l) => ({ id: l.id, title: l.title, part: l.experiencePart, published: l.status === "publie", format: l.format, exerciseKey: l.exerciseKey })),
        formations: formations.filter((f) => f.moduleNotionIds.some((id) => notionKey(id) === notionKey(m.notionPageId))).map((f) => ({ id: f.id, title: f.title })),
      };
    });
  }),

  /** Un module : sa fiche, puis ses expériences rangées en trois parties (et celles sans partie). */
  module: buildProc.input(z.object({ id: z.number().int() })).query(async ({ input }) => {
    const db = getDb();
    const m = await requireModule(input.id);
    const [lessons, formations] = await Promise.all([
      db.select().from(courseLessons).where(and(eq(courseLessons.moduleId, m.id), isNull(courseLessons.archivedAt))).orderBy(asc(courseLessons.position), asc(courseLessons.id)),
      db.select({ id: courses.id, title: courses.title, public: courses.public, moduleNotionIds: courses.moduleNotionIds }).from(courses).where(isNull(courses.archivedAt)),
    ]);
    const ordered = brickOrder(lessons);
    return {
      id: m.id, code: m.code, axis: m.axis, title: m.title, displayName: m.displayName, name: brickName(m), intention: m.intention, steps: m.steps, takeaway: m.takeaway, minutes: m.minutes,
      problems: m.problems, objective: m.objective, notionPageId: m.notionPageId, notionEditedAt: m.notionEditedAt,
      parts: Object.fromEntries([...PARTS, ""].map((k) => [k || "sans", ordered.filter((l) => l.experiencePart === k).map(lessonSummary)])) as Record<"presentation" | "experience" | "prolonger" | "sans", ReturnType<typeof lessonSummary>[]>,
      formations: formations.filter((f) => f.moduleNotionIds.some((id) => notionKey(id) === notionKey(m.notionPageId))).map((f) => ({ id: f.id, title: f.title, public: f.public })),
    };
  }),

  /** Créer un module : d'abord dans Notion (base « 🧱 Modules Présence »), puis copie ici. */
  createModule: buildProc
    .input(z.object({ code: z.string().trim().max(16).default(""), axis: z.enum(["Enracinement", "Souveraineté", "Singularité", "Expression"]), title: z.string().trim().min(1, "Indiquez un nom.").max(280) }))
    .mutation(async ({ ctx, input }) => {
      assertNotionReady();
      try {
        const page = await createModulePage({ ...input, displayName: "", intention: "", steps: "", takeaway: "", minutes: null, problems: [], objective: "" });
        const row = await syncModulePage(await getPage(page.id));
        await logAdmin(ctx.member, { action: "Module créé", targetType: "module", targetId: row.id, label: row.title });
        return { id: row.id };
      } catch (e) { throw asTrpcError(e); }
    }),

  /** La fiche d'un module : ce que voit la personne sur sa brique. Notion d'abord, relecture ensuite. */
  saveModule: buildProc
    .input(z.object({
      id: z.number().int(), code: z.string().trim().max(16), axis: z.enum(["Enracinement", "Souveraineté", "Singularité", "Expression"]), title: z.string().trim().min(1, "Indiquez un nom.").max(280),
      displayName: z.string().trim().max(300), intention: z.string().trim().max(2000), steps: z.string().trim().max(4000), takeaway: z.string().trim().max(2000),
      minutes: z.number().int().min(0).max(1000).nullable(), problems: z.array(z.string().trim().min(1).max(100)).max(20), objective: z.string().trim().max(2000),
    }))
    .mutation(async ({ ctx, input }) => {
      assertNotionReady();
      const m = await requireModule(input.id);
      try {
        await assertUnchanged(m.notionPageId, m.notionEditedAt);
        await updatePage(m.notionPageId, { properties: await moduleProperties(input) });
      } catch (e) {
        await refreshAfterFailure(e, () => refreshModule(m));
        throw asTrpcError(e);
      }
      const row = await refreshModule(m);
      await logAdmin(ctx.member, { action: "Module modifié", targetType: "module", targetId: row.id, label: row.title });
      return { ok: true };
    }),

  /** Renommer un module : son nom dans Notion (le code reste devant) et, s'il le faut, le nom affiché aux membres. */
  renameModule: buildProc
    .input(z.object({ id: z.number().int(), title: z.string().trim().min(1, "Indiquez un nom.").max(280), displayName: z.string().trim().max(300) }))
    .mutation(async ({ ctx, input }) => {
      assertNotionReady();
      const m = await requireModule(input.id);
      try {
        await assertUnchanged(m.notionPageId, m.notionEditedAt);
        await updatePage(m.notionPageId, { properties: { title: { title: plainToRichText(m.code ? `${m.code} · ${input.title}` : input.title) }, "Nom affiché": richProp(input.displayName) } });
      } catch (e) {
        await refreshAfterFailure(e, () => refreshModule(m));
        throw asTrpcError(e);
      }
      const row = await refreshModule(m);
      await logAdmin(ctx.member, { action: "Module renommé", targetType: "module", targetId: row.id, label: row.title, detail: m.title });
      return { ok: true };
    }),

  /**
   * Supprimer un module : sa page et celles de ses expériences vont à la corbeille de Notion. Refusé tant qu'une formation
   * ou le parcours d'un coaché l'utilise : son retrait décalerait le calendrier des membres sans prévenir.
   */
  archiveModule: buildProc.input(z.object({ id: z.number().int() })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const db = getDb();
    const m = await requireModule(input.id);
    const key = notionKey(m.notionPageId);
    const [formations, paths, lessons] = await Promise.all([
      db.select({ title: courses.title, moduleNotionIds: courses.moduleNotionIds }).from(courses).where(isNull(courses.archivedAt)),
      db.select({ title: coachingEngagements.title, moduleNotionIds: coachingEngagements.moduleNotionIds }).from(coachingEngagements),
      db.select().from(courseLessons).where(and(eq(courseLessons.moduleId, m.id), isNull(courseLessons.archivedAt))),
    ]);
    const uses = (ids: string[]) => ids.some((id) => notionKey(id) === key);
    const inFormations = formations.filter((f) => uses(f.moduleNotionIds)).map((f) => `« ${f.title} »`);
    const inPaths = paths.filter((p) => uses(p.moduleNotionIds)).length;
    if (inFormations.length || inPaths) {
      const where = [inFormations.length ? `de ${inFormations.length > 1 ? "ces formations" : "la formation"} ${inFormations.join(", ")}` : "", inPaths ? `du parcours de ${inPaths} coaché${inPaths > 1 ? "s" : ""} (Suivi coaching, « Modules du parcours »)` : ""].filter(Boolean).join(" et ");
      throw badRequest(`Ce module est encore utilisé : retirez-le d’abord ${where}. Son retrait décale le calendrier des membres.`);
    }
    try {
      for (const l of lessons) await updatePage(l.notionPageId, { in_trash: true });
      await updatePage(m.notionPageId, { in_trash: true });
    } catch (e) { throw asTrpcError(e); }
    const now = new Date();
    if (lessons.length) await db.update(courseLessons).set({ archivedAt: now, updatedAt: now }).where(inArray(courseLessons.id, lessons.map((l) => l.id)));
    await db.update(methodModules).set({ archivedAt: now, updatedAt: now }).where(eq(methodModules.id, m.id));
    await logAdmin(ctx.member, { action: "Module supprimé", targetType: "module", targetId: m.id, label: m.title, detail: `${lessons.length} expérience${lessons.length > 1 ? "s" : ""} à la corbeille de Notion` });
    return { ok: true, lessons: lessons.length };
  }),

  /* ───────────── Leçons ───────────── */

  /** Créer une expérience dans une brique, à la fin d'une partie : structure de la base, ou modèle de Notion. */
  createLesson: buildProc
    .input(z.object({ moduleId: z.number().int(), part: partSchema, title: z.string().trim().min(1, "Indiquez un titre.").max(200), source: z.discriminatedUnion("kind", [z.object({ kind: z.literal("structure") }), z.object({ kind: z.literal("notion"), templateId: z.string().max(64) })]) }))
    .mutation(async ({ ctx, input }) => {
      assertNotionReady();
      const m = await requireModule(input.moduleId);
      const [{ n }] = await getDb().select({ n: sql<number>`coalesce(max(${courseLessons.position}), 0)::int` }).from(courseLessons).where(and(eq(courseLessons.moduleId, m.id), eq(courseLessons.experiencePart, input.part), isNull(courseLessons.archivedAt)));
      try {
        const page = await createLessonPage({ title: input.title, position: n + 1, status: "brouillon", durationMin: null, hashtags: [], modulePageId: m.notionPageId, part: input.part }, input.source);
        const row = await syncLessonPage(await getPage(page.id), m);
        await setPart(row.id, input.part);
        await logAdmin(ctx.member, { action: "Expérience créée", targetType: "lecon", targetId: row.id, label: row.title, detail: m.title });
        return { id: row.id };
      } catch (e) { throw asTrpcError(e); }
    }),

  lesson: buildProc.input(z.object({ id: z.number().int() })).query(async ({ input }) => {
    const l = await requireLesson(input.id);
    const [tags, m, formations, catalog, linked] = await Promise.all([
      getDb().select({ id: courseLessonHashtags.hashtagId }).from(courseLessonHashtags).where(eq(courseLessonHashtags.lessonId, l.id)),
      l.moduleId ? requireModule(l.moduleId) : Promise.resolve(null),
      getDb().select({ id: courses.id, title: courses.title, public: courses.public, moduleNotionIds: courses.moduleNotionIds }).from(courses).where(isNull(courses.archivedAt)).orderBy(asc(courses.position), asc(courses.title)),
      // « Test intégré » : un test du Catalogue des tests, relié par « Tests liés »
      getDb().select({ id: tests.id, title: tests.title, status: tests.status }).from(tests).where(isNull(tests.archivedAt)).orderBy(asc(tests.title)),
      getDb().select({ testId: testLessonLinks.testId }).from(testLessonLinks).where(eq(testLessonLinks.lessonId, l.id)),
    ]);
    const r = l.content.rubrics ?? {};
    // « Pour aller plus loin » : toutes les autres expériences de la base, avec leur module, pour la liste de choix
    const [others, moduleNames, furtherIds] = await Promise.all([
      getDb().select({ id: courseLessons.id, title: courseLessons.title, moduleId: courseLessons.moduleId, status: courseLessons.status }).from(courseLessons).where(isNull(courseLessons.archivedAt)).orderBy(asc(courseLessons.title)),
      getDb().select({ id: methodModules.id, title: methodModules.title, displayName: methodModules.displayName }).from(methodModules).where(isNull(methodModules.archivedAt)),
      furtherIdsOf(l.further),
    ]);
    const moduleName = new Map(moduleNames.map((x) => [x.id, brickName(x)]));
    // Le défi d'une page d'avant, encore écrit sous « Défi dans le réseau », est proposé dans le champ pour y passer
    const legacyChallenge = memberBlocks(r.defi ?? []).flatMap((b) => ("html" in b ? [plainOf(b.html)] : [])).join("\n\n");
    return {
      id: l.id, moduleId: l.moduleId, moduleCode: m?.code ?? "", moduleTitle: m?.title ?? "", part: l.experiencePart, exerciseKey: l.exerciseKey, exercises: EXERCISE_LIST.map((x) => ({ key: x.key, title: x.title })),
      testId: catalog.find((t) => linked.some((x) => x.testId === t.id))?.id ?? null, tests: catalog,
      // Les formations qui contiennent son module : une modification ici vaut pour toutes
      formations: m ? formations.filter((f) => f.moduleNotionIds.some((id) => notionKey(id) === notionKey(m.notionPageId))).map((f) => ({ id: f.id, title: f.title, public: f.public })) : [], title: l.title, position: l.position, type: l.type, status: l.status, durationMin: l.durationMin, testUrl: l.testUrl,
      presentation: l.presentation, steps: l.steps, challenge: l.challenge || legacyChallenge, font: l.font as LessonFont, textSize: l.textSize as LessonSize, furtherIds,
      furtherChoices: others.filter((x) => x.id !== l.id).map((x) => ({ id: x.id, title: x.title, module: x.moduleId ? moduleName.get(x.moduleId) ?? "" : "", published: x.status === "publie" })),
      rubrics: { contenu: r.contenu ?? [], exercice: r.exercice ?? [] }, headings: l.content.headings ?? {}, before: l.content.before ?? [], hashtagIds: tags.map((t) => t.id), issues: l.issues, notionPageId: l.notionPageId, notionEditedAt: l.notionEditedAt, archived: !!l.archivedAt,
    };
  }),

  /** Enregistrer une leçon : Notion d'abord, relecture ensuite. Refusé si la page a changé dans Notion entre-temps. */
  saveLesson: buildProc
    .input(z.object({ id: z.number().int(), title: z.string().trim().min(1, "Indiquez un titre.").max(200), position: z.number().int().min(0), status: statusSchema, durationMin: z.number().int().min(0).max(1000).nullable(), testUrl: z.string().trim().max(1000), hashtagIds: z.array(z.number().int()).max(10), rubrics: lessonRubrics, exerciseKey: z.string().max(40).optional(), part: partSchema.optional(), testId: z.number().int().nullable().optional(),
      presentation: z.string().max(4000).optional(), steps: z.string().max(2000).optional(), challenge: z.string().max(2000).optional(), font: z.enum(LESSON_FONT_KEYS).optional(), textSize: z.enum(LESSON_SIZE_KEYS).optional(), furtherIds: z.array(z.number().int()).max(20).optional() }))
    .mutation(async ({ ctx, input }) => {
      assertNotionReady();
      const l = await requireLesson(input.id);
      // Le test choisi dans le Catalogue des tests : écrit dans « Tests liés » (undefined : on n'y touche pas)
      const [test] = input.testId ? await getDb().select().from(tests).where(and(eq(tests.id, input.testId), isNull(tests.archivedAt))).limit(1) : [];
      if (input.testId && !test) throw badRequest("Ce test n’existe plus dans le Catalogue des tests.");
      const testRelation = input.testId === undefined ? {} : { "Tests liés": { relation: test ? [{ id: test.notionPageId }] : [] } };
      if (input.exerciseKey && !exerciseTitleOf(input.exerciseKey)) throw badRequest("Cet exercice n’existe pas.");
      // Une autre place dans la brique : l'expérience arrive à la fin de cette partie
      let position = input.position;
      if (input.part !== undefined && input.part !== l.experiencePart && l.moduleId) {
        const [{ n }] = await getDb().select({ n: sql<number>`coalesce(max(${courseLessons.position}), 0)::int` }).from(courseLessons).where(and(eq(courseLessons.moduleId, l.moduleId), eq(courseLessons.experiencePart, input.part), isNull(courseLessons.archivedAt)));
        position = n + 1;
      }
      const problem = testUrlProblem(input.testUrl, env.appUrl);
      if (problem) throw badRequest(problem);
      const old = l.content;
      const rubrics = cleanRubrics(input.rubrics, old, WRITTEN_RUBRICS);
      // « Pour aller plus loin » : des expériences de la base, jamais elle-même
      const furtherPageIds = input.furtherIds === undefined ? undefined : await (async () => {
        const wanted = [...new Set(input.furtherIds)].filter((id) => id !== l.id);
        const rows = wanted.length ? await getDb().select({ id: courseLessons.id, notionPageId: courseLessons.notionPageId }).from(courseLessons).where(and(inArray(courseLessons.id, wanted), isNull(courseLessons.archivedAt))) : [];
        return wanted.flatMap((id) => rows.filter((r) => r.id === id).map((r) => r.notionPageId));
      })();
      try {
        await assertUnchanged(l.notionPageId, l.notionEditedAt);
        await updatePage(l.notionPageId, { properties: { ...(await lessonProperties({ ...input, position, furtherPageIds, hashtags: await tagNames(input.hashtagIds) })), ...testRelation } });
        await writeRubrics(l.notionPageId, old, rubrics, WRITTEN_RUBRICS);
      } catch (e) {
        await refreshAfterFailure(e, () => refreshLesson(l));
        throw asTrpcError(e);
      }
      const row = await refreshLesson(l);
      if (input.part !== undefined) await setPart(row.id, input.part);
      if (input.testId !== undefined) await linkLessonTests(row.id, test ? [test.notionPageId] : []);
      await logAdmin(ctx.member, { action: "Expérience modifiée", targetType: "lecon", targetId: row.id, label: row.title });
      return { ok: true, issues: row.issues };
    }),

  /**
   * L'ordre d'une partie de brique (Présentation, L'expérience, Pour prolonger). Une expérience peut venir d'une autre
   * partie, ou d'un autre module : sa partie et son module changent aussi dans Notion.
   */
  reorderLessons: buildProc.input(z.object({ moduleId: z.number().int(), part: partSchema, lessonIds: z.array(z.number().int()).max(200) })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const db = getDb();
    const target = await requireModule(input.moduleId);
    const moved = input.lessonIds.length ? await db.select().from(courseLessons).where(and(inArray(courseLessons.id, input.lessonIds), isNull(courseLessons.archivedAt))) : [];
    if (moved.length !== input.lessonIds.length) throw badRequest("Cette liste ne correspond plus aux expériences : rechargez la page.");
    try {
      for (const [i, id] of input.lessonIds.entries()) {
        const l = moved.find((x) => x.id === id)!;
        const changesModule = l.moduleId !== target.id;
        const changesPart = l.experiencePart !== input.part;
        if (l.position === i + 1 && !changesModule && !changesPart) continue;
        await assertUnchanged(l.notionPageId, l.notionEditedAt);
        const page = await updatePage(l.notionPageId, { properties: {
          Ordre: { number: i + 1 },
          ...(changesModule ? { Module: { relation: [{ id: target.notionPageId }] } } : {}),
        } });
        await db.update(courseLessons).set({ position: i + 1, experiencePart: input.part, moduleId: target.id, notionEditedAt: new Date(page.last_edited_time), updatedAt: new Date() }).where(eq(courseLessons.id, l.id));
      }
    } catch (e) { throw asTrpcError(e); }
    await logAdmin(ctx.member, { action: "Ordre des expériences modifié", targetType: "module", targetId: target.id, label: target.title });
    return { ok: true };
  }),

  /** Publier ou dépublier une leçon en un clic : le statut change dans Notion, puis la page est relue. */
  setLessonStatus: buildProc.input(z.object({ id: z.number().int(), status: statusSchema })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const l = await requireLesson(input.id);
    try {
      await assertUnchanged(l.notionPageId, l.notionEditedAt);
      await updatePage(l.notionPageId, { properties: { Statut: { status: { name: LESSON_STATUS[input.status] } } } });
      await refreshLesson(l);
    } catch (e) { throw asTrpcError(e); }
    await logAdmin(ctx.member, { action: input.status === "publie" ? "Expérience publiée" : "Expérience dépubliée", targetType: "lecon", targetId: l.id, label: l.title });
    return { ok: true };
  }),

  /** Dupliquer une expérience : « Copie de… », en brouillon, à la fin de sa partie. */
  duplicateLesson: buildProc.input(z.object({ id: z.number().int() })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const db = getDb();
    const l = await requireLesson(input.id);
    if (!l.moduleId) throw badRequest("Cette expérience n’est rattachée à aucun module.");
    const m = await requireModule(l.moduleId);
    const [{ n }] = await db.select({ n: sql<number>`coalesce(max(${courseLessons.position}), 0)::int` }).from(courseLessons).where(and(eq(courseLessons.moduleId, m.id), eq(courseLessons.experiencePart, l.experiencePart), isNull(courseLessons.archivedAt)));
    const tags = await db.select({ id: courseLessonHashtags.hashtagId }).from(courseLessonHashtags).where(eq(courseLessonHashtags.lessonId, l.id));
    try {
      const page = await createLessonPage({ title: `Copie de ${l.title}`.slice(0, 200), position: n + 1, status: "brouillon", durationMin: l.durationMin, hashtags: await tagNames(tags.map((t) => t.id)), modulePageId: m.notionPageId, part: (l.experiencePart || "") as PartKey | "", presentation: l.presentation, steps: l.steps, challenge: l.challenge, font: l.font, textSize: l.textSize, furtherPageIds: l.further }, { kind: "copie", content: l.content });
      const row = await syncLessonPage(await getPage(page.id), m);
      await setPart(row.id, l.experiencePart);
      await logAdmin(ctx.member, { action: "Expérience dupliquée", targetType: "lecon", targetId: row.id, label: l.title });
      return { id: row.id };
    } catch (e) { throw asTrpcError(e); }
  }),

  /** Retirer une leçon : elle part à la corbeille de Notion. La progression et le journal des membres restent. */
  archiveLesson: buildProc.input(z.object({ id: z.number().int() })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const l = await requireLesson(input.id);
    try { await updatePage(l.notionPageId, { in_trash: true }); } catch (e) { throw asTrpcError(e); }
    await getDb().update(courseLessons).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(courseLessons.id, l.id));
    await logAdmin(ctx.member, { action: "Expérience retirée", targetType: "lecon", targetId: l.id, label: l.title });
    return { ok: true };
  }),

  /** Aperçu comme un membre : même affichage, quel que soit le statut, sans rien enregistrer. */
  preview: buildProc.input(z.object({ id: z.number().int() })).query(async ({ ctx, input }) => {
    const l = await requireLesson(input.id);
    const m = l.moduleId ? await requireModule(l.moduleId) : null;
    return { ...(await lessonView(l, m, null)), preview: true, status: l.status, further: await furtherFor(ctx.member, l.further) };
  }),

  setCourseStatus: buildProc.input(z.object({ id: z.number().int(), status: statusSchema })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const c = await requireCourse(input.id);
    try {
      await assertUnchanged(c.notionPageId, c.notionEditedAt);
      await updatePage(c.notionPageId, { properties: { Statut: { status: { name: COURSE_STATUS[input.status] } } } });
      await refreshCourse(c);
    } catch (e) { throw asTrpcError(e); }
    await logAdmin(ctx.member, { action: input.status === "publie" ? "Formation publiée" : "Formation dépubliée", targetType: "formation", targetId: c.id, label: c.title });
    return { ok: true };
  }),

  /** Renommer une formation : son titre dans Notion, puis relu ici. */
  renameCourse: buildProc.input(z.object({ id: z.number().int(), title: z.string().trim().min(1, "Indiquez un titre.").max(280) })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const c = await requireCourse(input.id);
    try {
      await assertUnchanged(c.notionPageId, c.notionEditedAt);
      await updatePage(c.notionPageId, { properties: { Formation: { title: plainToRichText(input.title) } } });
    } catch (e) {
      await refreshAfterFailure(e, () => refreshCourse(c));
      throw asTrpcError(e);
    }
    const row = await refreshCourse(c);
    await logAdmin(ctx.member, { action: "Formation renommée", targetType: "formation", targetId: row.id, label: row.title, detail: c.title });
    return { ok: true };
  }),

  /** Supprimer une formation : sa page va à la corbeille de Notion. Ses modules restent dans la bibliothèque (ils servent ailleurs). */
  archiveCourse: buildProc.input(z.object({ id: z.number().int() })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const c = await requireCourse(input.id);
    try { await updatePage(c.notionPageId, { in_trash: true }); } catch (e) { throw asTrpcError(e); }
    await getDb().update(courses).set({ archivedAt: new Date(), updatedAt: new Date() }).where(eq(courses.id, c.id));
    await logAdmin(ctx.member, { action: "Formation supprimée", targetType: "formation", targetId: c.id, label: c.title, detail: "Ses modules restent dans la bibliothèque" });
    return { ok: true };
  }),

  /* ───────────── Attributions, étiquettes, accès complet ───────────── */

  assign: buildProc
    .input(z.object({ courseId: z.number().int(), memberId: z.number().int().optional(), accessType: z.enum(["collectif", "individuel", "les_deux"]).optional(), tagId: z.number().int().optional() }).refine((i) => [i.memberId, i.accessType, i.tagId].filter((x) => x !== undefined).length === 1, "Choisissez un membre, un type d’accès ou une étiquette."))
    .mutation(async ({ ctx, input }) => {
      const course = await requireCourse(input.courseId);
      const [row] = await getDb().insert(courseAssignments).values({ courseId: input.courseId, memberId: input.memberId ?? null, accessType: input.accessType ?? null, tagId: input.tagId ?? null, createdBy: ctx.memberId }).onConflictDoNothing().returning();
      if (row) {
        if (input.memberId && course.status === "publie") await notify([input.memberId], { title: `Un parcours vous est ouvert : ${course.title}`, href: "/parcours/formations" }, "formations");
        await logAdmin(ctx.member, { action: "Formation attribuée", targetType: "formation", targetId: course.id, label: course.title, detail: input.memberId ? `Membre n° ${input.memberId}` : input.accessType ? `Accès ${input.accessType}` : `Étiquette n° ${input.tagId}` });
      }
      return { ok: true };
    }),

  unassign: buildProc.input(z.object({ id: z.number().int() })).mutation(async ({ ctx, input }) => {
    const [row] = await getDb().delete(courseAssignments).where(eq(courseAssignments.id, input.id)).returning();
    if (row) await logAdmin(ctx.member, { action: "Attribution retirée", targetType: "formation", targetId: row.courseId });
    return { ok: true };
  }),

  tags: buildProc.query(() =>
    getDb().select({ id: memberTags.id, name: memberTags.name, members: sql<number>`count(${memberTagLinks.memberId})::int` }).from(memberTags).leftJoin(memberTagLinks, eq(memberTagLinks.tagId, memberTags.id)).groupBy(memberTags.id, memberTags.name).orderBy(asc(memberTags.name))
  ),

  createTag: buildProc.input(z.object({ name: z.string().trim().min(1).max(60) })).mutation(async ({ ctx, input }) => {
    const db = getDb();
    const [same] = await db.select().from(memberTags).where(eq(sql`lower(${memberTags.name})`, input.name.toLowerCase())).limit(1);
    if (same) return same;
    const [row] = await db.insert(memberTags).values({ name: input.name }).returning();
    await logAdmin(ctx.member, { action: "Étiquette créée", targetType: "etiquette", targetId: row.id, label: row.name });
    return row;
  }),

  removeTag: buildProc.input(z.object({ id: z.number().int() })).mutation(async ({ ctx, input }) => {
    const [row] = await getDb().delete(memberTags).where(eq(memberTags.id, input.id)).returning();
    if (row) await logAdmin(ctx.member, { action: "Étiquette supprimée", targetType: "etiquette", targetId: row.id, label: row.name });
    return { ok: true };
  }),

  setMemberTag: buildProc.input(z.object({ memberId: z.number().int(), tagId: z.number().int(), on: z.boolean() })).mutation(async ({ input }) => {
    const db = getDb();
    if (input.on) await db.insert(memberTagLinks).values({ memberId: input.memberId, tagId: input.tagId }).onConflictDoNothing();
    else await db.delete(memberTagLinks).where(and(eq(memberTagLinks.memberId, input.memberId), eq(memberTagLinks.tagId, input.tagId)));
    return { ok: true };
  }),

  setFullAccess: buildProc.input(z.object({ courseId: z.number().int(), memberId: z.number().int(), on: z.boolean() })).mutation(async ({ ctx, input }) => {
    await setFullAccess(ctx.member, input.courseId, input.memberId, input.on);
    return { ok: true };
  }),

  /* ───────────── Fiche d'un membre ───────────── */

  /** Ses formations, ses étiquettes et son activité : des faits, jamais ce qu'il a écrit. */
  memberFile: buildProc.input(z.object({ memberId: z.number().int() })).query(async ({ input }) => {
    const db = getDb();
    const [list, enrollments, tags, activity] = await Promise.all([
      db.select().from(courses).where(isNull(courses.archivedAt)).orderBy(asc(courses.position)),
      db.select().from(courseEnrollments).where(eq(courseEnrollments.memberId, input.memberId)),
      db.select({ id: memberTags.id, name: memberTags.name }).from(memberTagLinks).innerJoin(memberTags, eq(memberTags.id, memberTagLinks.tagId)).where(eq(memberTagLinks.memberId, input.memberId)),
      db.select().from(memberActivity).where(eq(memberActivity.memberId, input.memberId)).orderBy(desc(memberActivity.createdAt), desc(memberActivity.id)).limit(40),
    ]);
    const allModules = await db.select({ id: methodModules.id, notionPageId: methodModules.notionPageId }).from(methodModules).where(isNull(methodModules.archivedAt));
    const lessons = await db.select({ id: courseLessons.id, moduleId: courseLessons.moduleId }).from(courseLessons).where(and(eq(courseLessons.status, "publie"), isNull(courseLessons.archivedAt)));
    const published = list.flatMap((c) => {
      const ids = new Set(c.moduleNotionIds.map((id) => allModules.find((m) => notionKey(m.notionPageId) === notionKey(id))?.id).filter((x) => x !== undefined));
      return lessons.filter((l) => l.moduleId !== null && ids.has(l.moduleId)).map((l) => ({ id: l.id, courseId: c.id }));
    });
    const progress = await db.select({ lessonId: lessonProgress.lessonId }).from(lessonProgress).where(and(eq(lessonProgress.memberId, input.memberId), isNotNull(lessonProgress.completedAt)));
    const [prefs, sends] = await Promise.all([memberPreferences(input.memberId), db.select().from(emailSends).where(eq(emailSends.memberId, input.memberId)).orderBy(desc(emailSends.createdAt)).limit(10)]);
    return {
      courses: list.map((c) => {
        const e = enrollments.find((x) => x.courseId === c.id);
        const own = published.filter((l) => l.courseId === c.id);
        return { id: c.id, title: c.title, status: c.status, startedAt: e?.startedAt ?? null, fullAccess: !!e?.fullAccessAt, finishedAt: e?.finishedAt ?? null, total: own.length, done: own.filter((l) => progress.some((p) => p.lessonId === l.id)).length };
      }),
      tags,
      activity: activity.map((a) => ({ id: a.id, type: a.type, typeLabel: ACTIVITY_LABEL[a.type] ?? a.type, label: a.label, at: a.createdAt })),
      emailPrefs: Object.entries(prefs).map(([key, enabled]) => ({ key, label: EMAIL_CATEGORIES[key as keyof typeof EMAIL_CATEGORIES].label, enabled })),
      emailSends: sends.map((x) => ({ id: x.id, subject: x.subject, status: x.status, reasonLabel: SKIP_LABEL[x.reason] ?? "", kind: x.kind, at: x.createdAt })),
    };
  }),

  /** Ce que ce membre a choisi de partager, et rien d'autre : le serveur ne lit jamais les éléments non partagés. */
  memberShared: buildProc.input(z.object({ memberId: z.number().int() })).query(async ({ input }) => {
    const db = getDb();
    const [entries, tests, memory] = await Promise.all([
      db.select().from(journalEntries).where(and(eq(journalEntries.memberId, input.memberId), isNotNull(journalEntries.sharedAt))).orderBy(desc(journalEntries.sharedAt)),
      db.select().from(testResults).where(and(eq(testResults.memberId, input.memberId), isNotNull(testResults.sharedAt))).orderBy(desc(testResults.sharedAt)),
      db.select().from(coachMemory).where(and(eq(coachMemory.memberId, input.memberId), isNotNull(coachMemory.sharedAt))).orderBy(desc(coachMemory.sharedAt)),
    ]);
    return {
      entries: entries.map((e) => ({ id: e.id, lessonTitle: e.lessonTitle, question: e.questionText, answer: open(input.memberId, e.answerEnc), sharedAt: e.sharedAt })),
      tests: tests.map((t) => ({ id: t.id, lessonTitle: t.lessonTitle, result: parseResult(open(input.memberId, t.resultEnc)), sharedAt: t.sharedAt })),
      memory: memory.map((m) => ({ id: m.id, sourceLabel: m.sourceLabel, text: open(input.memberId, m.contentEnc), sharedAt: m.sharedAt })),
    };
  }),

  /* ───────────── Relances ───────────── */

  workflows: buildProc.query(() => workflowOverview()),

  updateWorkflow: buildProc
    .input(z.object({ key: z.string().max(60), active: z.boolean(), title: z.string().trim().min(1).max(200), body: z.string().trim().max(600), emailEnabled: z.boolean(), emailSubject: z.string().trim().min(1, "Indiquez l’objet de l’e-mail.").max(200), emailBody: z.string().trim().min(1, "Écrivez le texte de l’e-mail.").max(4000) }))
    .mutation(async ({ ctx, input }) => {
      const { key, ...set } = input;
      const [row] = await getDb().update(workflows).set({ ...set, updatedAt: new Date() }).where(eq(workflows.key, key)).returning();
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Modèle introuvable." });
      await logAdmin(ctx.member, { action: "Relance modifiée", targetType: "relance", label: row.name, detail: `Notification ${input.active ? "active" : "désactivée"} · e-mail automatique ${input.emailEnabled ? "actif" : "désactivé"}` });
      return { ok: true };
    }),

  /** Relancer par e-mail un ou plusieurs participants, au clic. */
  sendReminders: buildProc.input(z.object({ courseId: z.number().int(), memberIds: z.array(z.number().int()).min(1).max(500) })).mutation(({ ctx, input }) => remind(ctx.member, input.courseId, input.memberIds)),

  /** Recevoir soi-même un exemple d'un modèle, pour le relire ou vérifier que l'envoi fonctionne. */
  sendTestEmail: buildProc.input(z.object({ key: z.string().max(60) })).mutation(async ({ ctx, input }) => {
    const [model] = await getDb().select().from(workflows).where(eq(workflows.key, input.key)).limit(1);
    if (!model) throw new TRPCError({ code: "NOT_FOUND", message: "Modèle introuvable." });
    if (!emailReady()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: SKIP_LABEL.sans_cle });
    const values = { prenom: ctx.member.firstName, brique: "Exemple d’expérience", section: "Exemple d’expérience", experience: "Exemple d’expérience", lecon: "Exemple d’expérience", formation: "Exemple de parcours" };
    const r = await sendMemberEmail(ctx.member, { category: "formations", kind: "essai", template: model.key, subject: `[Essai] ${fillTemplate(model.emailSubject, values)}`, body: fillTemplate(model.emailBody, values), cta: { label: "Voir mes parcours", href: `${env.appUrl}/parcours/formations` } });
    if (r.status !== "envoye") throw new TRPCError({ code: "BAD_GATEWAY", message: SKIP_LABEL[r.reason] ?? "L’envoi a échoué." });
    return { to: ctx.member.email };
  }),

  /** Lancer les relances sans attendre. */
  runWorkflows: buildProc.mutation(() => runWorkflows()),
});

