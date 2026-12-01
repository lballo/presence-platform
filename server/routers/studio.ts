import { z } from "zod";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { createRouter, procFor } from "../middleware";
import { getDb } from "../queries/connection";
import { courseLessonHashtags, courseLessons, courses, honeyRules, importedExercises, testLessonLinks, tests } from "../../db/schema";
import { forgetExercisePage } from "../lib/exerciseHost";
import { looksLikeHtml } from "../lib/testHost";
import { logAdmin } from "../lib/adminLog";
import { notionKey } from "../lib/courseAccess";
import { LESSON_RUBRICS, STUDIO_SECTIONS, type PageContent, type PageSection, type RubricKey } from "../lib/courseBlocks";
import { brickName, brickOrder } from "../lib/experiencePath";
import { allExercises, exerciseTitleOf, loadExercises } from "../lib/exerciseList";
import { appendBlocks, getPage, updatePage } from "../lib/notion";
import { bullet, heading2 } from "../lib/notionBlocks";
import { lastSync, linkLessonTests, refreshLesson, refreshModule, syncLessonPage } from "../lib/notionSync";
import { asTrpcError, assertNotionReady, assertUnchanged, createLessonPage, lessonProperties, writeSections, type WantedSection } from "../lib/notionWrite";
import { downloadBuffer, isOurImage } from "../lib/storage";
import { copyImageFromUrl, isUnsplashPhoto, unsplashChosen, unsplashReady, unsplashSearch } from "../lib/imageSources";
import { badRequest, blockList, cleanList, refreshAfterFailure, requireLesson, requireModule, statusSchema, tagNames } from "./build";

/**
 * Le Studio de l'Espace créatrice (maquette de Laura, 30 nov. 2026) : la structure d'un module, l'édition d'une leçon en
 * mode page, et la colonne de réglages. Tout ce qui s'enregistre s'écrit d'abord dans Notion, qui reste la source du contenu ;
 * seul le réglage des commentaires reste dans Présence (choix de Laura).
 */
const proc = procFor("course.build");
const PILLARS = ["Enracinement", "Souveraineté", "Singularité", "Expression"] as const;
const titleOf = (key: RubricKey) => LESSON_RUBRICS.find((r) => r.key === key)?.title ?? key;
const studioKey = (key: RubricKey) => (STUDIO_SECTIONS as readonly string[]).includes(key);
const notionUrl = (id: string) => `https://www.notion.so/${id.replace(/-/g, "")}`;

/**
 * Les sections d'une leçon, dans l'ordre de sa page. Une page d'avant sans sections lues (synchronisée avant le Studio)
 * se recompose à partir de ses rubriques, dans l'ordre de la base.
 */
function sectionsOf(content: PageContent): PageSection[] {
  if (content.sections) return content.sections;
  return LESSON_RUBRICS.flatMap(({ key }) => (content.headings?.[key] ? [{ key, heading: content.headings[key]!, blocks: content.rubrics?.[key] ?? [] }] : []));
}

const sectionInput = z.object({ key: z.enum(LESSON_RUBRICS.map((r) => r.key) as [RubricKey, ...RubricKey[]]), heading: z.string().max(64).nullable(), blocks: blockList });

export const studioRouter = createRouter({
  /** Un module : sa structure (leçons numérotées 1, 2, 3…), sa couverture, son pilier, ses formations, l'état de Notion. */
  module: proc.input(z.object({ id: z.number().int() })).query(async ({ input }) => {
    const db = getDb();
    const m = await requireModule(input.id);
    const [lessons, formations, sync] = await Promise.all([
      db.select().from(courseLessons).where(and(eq(courseLessons.moduleId, m.id), isNull(courseLessons.archivedAt))),
      db.select({ id: courses.id, title: courses.title, moduleNotionIds: courses.moduleNotionIds }).from(courses).where(isNull(courses.archivedAt)).orderBy(asc(courses.position)),
      lastSync(),
    ]);
    return {
      id: m.id, code: m.code, axis: m.axis, name: brickName(m), title: m.title, displayName: m.displayName, coverUrl: m.coverUrl, coverCredit: m.coverCredit, notionUrl: notionUrl(m.notionPageId),
      lessons: brickOrder(lessons).map((l, i) => ({ id: l.id, number: i + 1, title: l.title, format: l.format as "classique" | "experience", status: l.status, durationMin: l.durationMin, commentsEnabled: l.commentsEnabled })),
      formations: formations.filter((f) => f.moduleNotionIds.some((id) => notionKey(id) === notionKey(m.notionPageId))).map((f) => ({ id: f.id, title: f.title })),
      lastSync: sync ? { at: sync.finishedAt ?? sync.startedAt, status: sync.status } : null,
    };
  }),

  /** Une leçon, telle que le Studio l'édite : ses champs Notion et ses sections, dans l'ordre de la page. */
  lesson: proc.input(z.object({ id: z.number().int() })).query(async ({ input }) => {
    const l = await requireLesson(input.id);
    await loadExercises();
    const db = getDb();
    const [tags, linked, catalog, [defi]] = await Promise.all([
      db.select({ id: courseLessonHashtags.hashtagId }).from(courseLessonHashtags).where(eq(courseLessonHashtags.lessonId, l.id)),
      db.select({ testId: testLessonLinks.testId }).from(testLessonLinks).where(eq(testLessonLinks.lessonId, l.id)),
      // Une ressource « Test » : un test du Catalogue des tests, relié par « Tests liés »
      db.select({ id: tests.id, title: tests.title, durationMin: tests.durationMin, status: tests.status }).from(tests).where(isNull(tests.archivedAt)).orderBy(asc(tests.title)),
      db.select({ amount: honeyRules.amount, active: honeyRules.active }).from(honeyRules).where(eq(honeyRules.action, "defi_releve")).limit(1),
    ]);
    return {
      id: l.id, moduleId: l.moduleId, title: l.title, format: l.format as "classique" | "experience", status: l.status, position: l.position, durationMin: l.durationMin,
      videoUrl: l.videoUrl, challenge: l.challenge, presentation: l.presentation, steps: l.steps, needs: l.needs, keeps: l.keeps, exerciseKey: l.exerciseKey, commentsEnabled: l.commentsEnabled,
      exercises: allExercises().map((x) => ({ key: x.key, title: x.title, imported: x.imported })), hashtagIds: tags.map((t) => t.id),
      testId: catalog.find((t) => linked.some((x) => x.testId === t.id))?.id ?? null, tests: catalog, defiHoney: defi?.active ? defi.amount : 0,
      sections: sectionsOf(l.content).map((s) => ({ key: s.key, title: titleOf(s.key), heading: s.heading, blocks: s.blocks, editable: studioKey(s.key) })),
      issues: l.issues, notionUrl: notionUrl(l.notionPageId), notionEditedAt: l.notionEditedAt,
    };
  }),

  /**
   * Enregistrer une leçon depuis le Studio. Notion d'abord (champs, puis la page section par section), relecture ensuite.
   * Refusé si la page a changé dans Notion entre-temps. Une section que le Studio ne sait pas modifier (rubrique d'avant)
   * garde ses blocs tels quels, à la place choisie.
   */
  save: proc.input(z.object({
    id: z.number().int(), format: z.enum(["classique", "experience"]), title: z.string().trim().min(1, "Indiquez un titre.").max(200), status: statusSchema,
    hashtagIds: z.array(z.number().int()).max(10), videoUrl: z.string().trim().max(1000), durationMin: z.number().int().min(0).max(1000).nullable(),
    challenge: z.string().max(2000), presentation: z.string().max(4000), steps: z.string().max(2000), needs: z.string().max(300), keeps: z.string().max(300), exerciseKey: z.string().max(40),
    sections: z.array(sectionInput).max(40), testId: z.number().int().nullable(),
  })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const l = await requireLesson(input.id);
    const [test] = input.testId ? await getDb().select().from(tests).where(and(eq(tests.id, input.testId), isNull(tests.archivedAt))).limit(1) : [];
    if (input.testId && !test) throw badRequest("Ce test n’existe plus dans le Catalogue des tests.");
    if (input.videoUrl && !/^https?:\/\/\S+$/i.test(input.videoUrl)) throw badRequest("Vidéo : indiquez une adresse complète (https://…).");
    await loadExercises();
    if (input.exerciseKey && !exerciseTitleOf(input.exerciseKey)) throw badRequest("Cet exercice n’existe pas.");
    const old = l.content;
    const oldSections = sectionsOf(old);
    const oldBlocks = oldSections.flatMap((s) => s.blocks);
    const byHeading = new Map(oldSections.map((s) => [s.heading, s]));
    const wanted: WantedSection[] = [];
    for (const s of input.sections) {
      const before = s.heading ? byHeading.get(s.heading) : undefined;
      if (studioKey(s.key)) wanted.push({ key: s.key, heading: before ? s.heading : null, blocks: cleanList(s.blocks, oldBlocks) });
      else if (before) wanted.push({ key: before.key, heading: before.heading, blocks: before.blocks }); // une rubrique d'avant : déplacée, jamais réécrite
    }
    // Une rubrique d'avant que le navigateur aurait oubliée reste dans la page, à la fin
    for (const s of oldSections) if (!studioKey(s.key) && !wanted.some((w) => w.heading === s.heading)) wanted.push({ key: s.key, heading: s.heading, blocks: s.blocks });
    try {
      await assertUnchanged(l.notionPageId, l.notionEditedAt);
      await updatePage(l.notionPageId, { properties: { ...(await lessonProperties({
        title: input.title, position: l.position, status: input.status, durationMin: input.durationMin, hashtags: await tagNames(input.hashtagIds),
        format: input.format, videoUrl: input.videoUrl, challenge: input.challenge, presentation: input.presentation, steps: input.steps, needs: input.needs, keeps: input.keeps, exerciseKey: input.exerciseKey,
      })), "Tests liés": { relation: test ? [{ id: test.notionPageId }] : [] } } });
      await writeSections(l.notionPageId, old, wanted);
    } catch (e) {
      await refreshAfterFailure(e, () => refreshLesson(l));
      throw asTrpcError(e);
    }
    const row = await refreshLesson(l);
    await linkLessonTests(row.id, test ? [test.notionPageId] : []);
    await logAdmin(ctx.member, { action: "Leçon modifiée (Studio)", targetType: "lecon", targetId: row.id, label: row.title });
    return { ok: true, issues: row.issues };
  }),

  /** « + Leçon classique » / « + Expérience » : une page Notion neuve, en brouillon, à la fin du module. */
  create: proc.input(z.object({ moduleId: z.number().int(), format: z.enum(["classique", "experience"]), title: z.string().trim().min(1).max(200) })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const m = await requireModule(input.moduleId);
    const [{ n }] = await getDb().select({ n: sql<number>`coalesce(max(${courseLessons.position}), 0)::int` }).from(courseLessons).where(and(eq(courseLessons.moduleId, m.id), isNull(courseLessons.archivedAt)));
    try {
      const page = await createLessonPage({ title: input.title, position: n + 1, status: "brouillon", durationMin: null, hashtags: [], format: input.format, modulePageId: m.notionPageId, part: "" }, { kind: "copie", content: {} });
      // La structure de départ : du texte pour une leçon classique, la question à garder pour une expérience
      await appendBlocks(page.id, input.format === "classique"
        ? [heading2("Contenu"), heading2("Questions clés")]
        : [heading2("Questions clés"), bullet("Qu’est-ce que vous retenez de cette expérience ?")]);
      const row = await syncLessonPage(await getPage(page.id), m);
      await logAdmin(ctx.member, { action: input.format === "classique" ? "Leçon classique créée (Studio)" : "Expérience créée (Studio)", targetType: "lecon", targetId: row.id, label: row.title, detail: m.title });
      return { id: row.id };
    } catch (e) { throw asTrpcError(e); }
  }),

  /** L'ordre des leçons d'un module, glissées dans la structure : « Ordre » 1, 2, 3… dans Notion (jamais de décimales). */
  reorder: proc.input(z.object({ moduleId: z.number().int(), lessonIds: z.array(z.number().int()).max(200) })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const db = getDb();
    const m = await requireModule(input.moduleId);
    const rows = input.lessonIds.length ? await db.select().from(courseLessons).where(and(inArray(courseLessons.id, input.lessonIds), eq(courseLessons.moduleId, m.id), isNull(courseLessons.archivedAt))) : [];
    if (rows.length !== input.lessonIds.length) throw badRequest("Cette liste ne correspond plus aux leçons du module : rechargez la page.");
    try {
      for (const [i, id] of input.lessonIds.entries()) {
        const l = rows.find((x) => x.id === id)!;
        if (l.position === i + 1) continue;
        await assertUnchanged(l.notionPageId, l.notionEditedAt);
        const page = await updatePage(l.notionPageId, { properties: { Ordre: { number: i + 1 } } });
        await db.update(courseLessons).set({ position: i + 1, notionEditedAt: new Date(page.last_edited_time), updatedAt: new Date() }).where(eq(courseLessons.id, l.id));
      }
    } catch (e) { throw asTrpcError(e); }
    await logAdmin(ctx.member, { action: "Ordre des leçons modifié (Studio)", targetType: "module", targetId: m.id, label: m.title });
    return { ok: true };
  }),

  /**
   * « + Importer un fichier HTML » : un nouvel exercice interactif. Le fichier a déjà été envoyé au stockage par le
   * navigateur ; il rejoint la bibliothèque, et devient un choix de « Exercice intégré » dans Notion dès qu'une expérience le prend.
   */
  importExercise: proc.input(z.object({ path: z.string().min(1).max(300), name: z.string().trim().min(1).max(200), title: z.string().trim().min(2, "Donnez un nom à l’exercice.").max(120) })).mutation(async ({ ctx, input }) => {
    if (!input.path.startsWith(`membre-${ctx.memberId}/`) || input.path.includes("..")) throw badRequest("Ce fichier n’a pas été envoyé par vous.");
    const data = await downloadBuffer("testFile", input.path);
    if (!data) throw badRequest("Le fichier n’a pas été reçu : renvoyez-le.");
    if (!looksLikeHtml(data.toString("utf8"))) throw badRequest("Ce fichier n’est pas une page HTML.");
    await loadExercises(true);
    if (allExercises().some((x) => x.title.toLowerCase() === input.title.toLowerCase())) throw badRequest("Un exercice porte déjà ce nom.");
    const base = input.title.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 34) || "exercice";
    let key = base;
    for (let i = 2; allExercises().some((x) => x.key === key); i++) key = `${base}-${i}`;
    await getDb().insert(importedExercises).values({ key, title: input.title, htmlPath: input.path, htmlName: input.name, createdBy: ctx.memberId });
    forgetExercisePage(key);
    await loadExercises(true);
    await logAdmin(ctx.member, { action: "Exercice importé (Studio)", targetType: "exercice", targetId: 0, label: input.title, detail: input.name });
    return { key, title: input.title };
  }),

  /** La banque de photos : une recherche Unsplash (photos sûres seulement). Sans clé, le Studio l'indique. */
  unsplash: proc.input(z.object({ query: z.string().trim().min(1).max(100), page: z.number().int().min(1).max(50).default(1) })).query(async ({ input }) => {
    if (!unsplashReady()) return { configured: false as const, photos: [], totalPages: 0 };
    try { return { configured: true as const, ...(await unsplashSearch(input.query, input.page)) }; } catch (e) { throw badRequest(e instanceof Error ? e.message : "Unsplash ne répond pas."); }
  }),

  /** Une photo Unsplash choisie : Unsplash en est prévenu (règle de son API). */
  unsplashChosen: proc.input(z.object({ downloadLocation: z.string().url().max(500) })).mutation(async ({ input }) => {
    if (unsplashReady()) await unsplashChosen(input.downloadLocation).catch(() => undefined);
    return { ok: true };
  }),

  /** Une image par son adresse (GitHub public, un site) : recopiée dans notre stockage. */
  imageFromUrl: proc.input(z.object({ url: z.string().trim().min(8).max(1000) })).mutation(async ({ ctx, input }) => {
    try { return { url: await copyImageFromUrl(input.url, ctx.memberId) }; } catch (e) { throw badRequest(e instanceof Error ? e.message : "L’image n’a pas pu être récupérée."); }
  }),

  /** Les commentaires d'une leçon, ouverts ou fermés : réglé dans Présence seulement. */
  setComments: proc.input(z.object({ lessonId: z.number().int(), enabled: z.boolean() })).mutation(async ({ ctx, input }) => {
    const l = await requireLesson(input.lessonId);
    await getDb().update(courseLessons).set({ commentsEnabled: input.enabled }).where(eq(courseLessons.id, l.id));
    await logAdmin(ctx.member, { action: input.enabled ? "Commentaires ouverts" : "Commentaires fermés", targetType: "lecon", targetId: l.id, label: l.title });
    return { ok: true };
  }),

  /** La couverture du module : la photo envoyée à notre stockage, écrite dans « Couverture » de Notion. Vide : retirée. */
  setCover: proc.input(z.object({ moduleId: z.number().int(), url: z.string().trim().max(1000), credit: z.string().trim().max(200).default("") })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const m = await requireModule(input.moduleId);
    // Notre stockage (ordinateur, adresse), ou une photo Unsplash affichée depuis Unsplash avec son crédit, comme ses règles le demandent
    const unsplash = isUnsplashPhoto(input.url);
    if (input.url && !isOurImage("courseImage", input.url) && !unsplash) throw badRequest("Importez la photo depuis le Studio.");
    const name = unsplash && /^Photo : .+ sur Unsplash \(@[\w-]+\)$/.test(input.credit) ? input.credit : "Couverture";
    try {
      await updatePage(m.notionPageId, { properties: { Couverture: { files: input.url ? [{ name, type: "external", external: { url: input.url } }] : [] } } });
      await refreshModule(m);
    } catch (e) { throw asTrpcError(e); }
    await logAdmin(ctx.member, { action: input.url ? "Couverture du module changée" : "Couverture du module retirée", targetType: "module", targetId: m.id, label: m.title });
    return { ok: true };
  }),

  /** Le pilier du module (« Axe » dans Notion) : il décide de sa section dans chaque formation. */
  setPillar: proc.input(z.object({ moduleId: z.number().int(), axis: z.enum(PILLARS) })).mutation(async ({ ctx, input }) => {
    assertNotionReady();
    const m = await requireModule(input.moduleId);
    try {
      await assertUnchanged(m.notionPageId, m.notionEditedAt);
      await updatePage(m.notionPageId, { properties: { Axe: { select: { name: input.axis } } } });
      await refreshModule(m);
    } catch (e) { throw asTrpcError(e); }
    await logAdmin(ctx.member, { action: "Pilier du module changé", targetType: "module", targetId: m.id, label: m.title, detail: input.axis });
    return { ok: true };
  }),
});

