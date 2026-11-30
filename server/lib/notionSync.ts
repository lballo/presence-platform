import { createHash } from "node:crypto";
import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { getDb } from "../queries/connection";
import { courseHashtags, courseLessonHashtags, courseLessons, courses, hashtags, methodModules, notionSyncRuns, testHashtags, testLessonLinks, testThemeLinks, testThemes, tests, type Course, type CourseLesson, type MethodModule, type Test, type TestTheme } from "../../db/schema";
import { env } from "./env";
import { getBlocks, getPage, listPages, notionMessage, notionReady, type NotionPage, type NotionProperty } from "./notion";
import { courseContentFromBlocks, courseIssues, lessonContentFromBlocks, lessonIssues, lessonTypeOf, normalizeTag, richTextToPlain, themeIntroFromBlocks } from "./notionBlocks";
import { storageReady, uploadBuffer, type UploadKind } from "./storage";
import { moduleTitle, testUrlProblem } from "./courseAccess";
import { exerciseKeyIn, fontOfLabel, LESSON_RUBRICS, sizeOfLabel, type CourseBlock, type PageContent, type Rubric } from "./courseBlocks";
import { exerciseKeyOfTitle, loadExercises } from "./exerciseList";
import { hasResultBlock, looksLikeHtml } from "./testHost";

type Status = "brouillon" | "relecture" | "publie";

const prop = (p: NotionPage, name: string): NotionProperty | undefined => p.properties[name];
const text = (p: NotionPage, name: string) => { const v = prop(p, name); return richTextToPlain(v?.title ?? v?.rich_text); };
const num = (p: NotionPage, name: string) => prop(p, name)?.number ?? null;
const url = (p: NotionPage, name: string) => prop(p, name)?.url ?? "";
const choice = (p: NotionPage, name: string) => { const v = prop(p, name); return v?.status?.name ?? v?.select?.name ?? ""; };
const labels = (p: NotionPage, name: string) => (prop(p, name)?.multi_select ?? []).map((o) => o.name);
const relations = (p: NotionPage, name: string) => (prop(p, name)?.relation ?? []).map((r) => r.id);

/** Seul « Publiée » ou « Publié » est visible des membres. */
const statusOf = (name: string): Status => (/^publi/i.test(name) ? "publie" : /relecture/i.test(name) ? "relecture" : "brouillon");

/* ───────────── Fichiers : les liens de Notion expirent, ils sont recopiés dans notre stockage ───────────── */

const MAX_COPY = 100 * 1024 * 1024;
const extOf = (u: string) => (u.split("?")[0].split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";

async function copyFile(kind: UploadKind, key: string, source: string): Promise<string> {
  const res = await fetch(source);
  if (!res.ok) throw new Error(`Téléchargement impossible (${res.status})`);
  const size = Number(res.headers.get("content-length"));
  if (size > MAX_COPY) throw new Error("Fichier trop lourd : utilisez plutôt un lien.");
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_COPY) throw new Error("Fichier trop lourd : utilisez plutôt un lien.");
  const name = createHash("sha256").update(key).digest("hex").slice(0, 32);
  return uploadBuffer(kind, `notion/${name}.${extOf(source)}`, data, res.headers.get("content-type") ?? "application/octet-stream");
}

const KIND_OF = { image: "courseImage", video: "courseVideo", file: "courseFile", audio: "courseFile" } as const;

/** Recopie les fichiers Notion d'une liste de blocs. Déjà recopié : l'adresse connue est réutilisée. */
async function copyBlockFiles(blocks: CourseBlock[], known: Map<string, string>, issues: string[]): Promise<CourseBlock[]> {
  const out: CourseBlock[] = [];
  for (const b of blocks) {
    if ("children" in b && b.children) { out.push({ ...b, children: await copyBlockFiles(b.children, known, issues) } as CourseBlock); continue; }
    if (!("sourceKey" in b) || !b.sourceKey) { out.push(b); continue; }
    const seen = known.get(b.sourceKey);
    if (seen) { out.push({ ...b, url: seen }); continue; }
    if (!storageReady()) { issues.push("Un fichier Notion n’a pas pu être recopié : son lien expirera."); out.push(b); continue; }
    try {
      const copied = await copyFile(KIND_OF[b.type], b.sourceKey, b.url);
      known.set(b.sourceKey, copied);
      out.push({ ...b, url: copied });
    } catch (e) {
      issues.push(`Un fichier Notion n’a pas pu être recopié : ${e instanceof Error ? e.message : "erreur"}`);
      out.push(b);
    }
  }
  return out;
}

function knownFiles(content: PageContent | undefined, rubrics: readonly Rubric[]): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (blocks: CourseBlock[]) => { for (const b of blocks) { if ("sourceKey" in b && b.sourceKey) map.set(b.sourceKey, b.url); if ("children" in b && b.children) walk(b.children); } };
  for (const { key } of rubrics) walk(content?.rubrics?.[key] ?? []);
  return map;
}

async function copyPageFiles(content: PageContent, existing: PageContent | undefined, rubrics: readonly Rubric[]): Promise<string[]> {
  const issues: string[] = [];
  const known = knownFiles(existing, rubrics);
  if (content.sections) {
    // Les sections portent les blocs dans l'ordre de la page : on les copie une fois, puis les rubriques se recomposent
    for (const sec of content.sections) sec.blocks = await copyBlockFiles(sec.blocks, known, issues);
    for (const { key } of rubrics) content.rubrics![key] = content.sections.filter((x) => x.key === key).flatMap((x) => x.blocks);
    return issues;
  }
  for (const { key } of rubrics) content.rubrics![key] = await copyBlockFiles(content.rubrics![key] ?? [], known, issues);
  return issues;
}

/* ───────────── Hashtags : reliés par nom à la liste de la communauté ───────────── */

async function hashtagIdsFor(names: string[]): Promise<number[]> {
  const wanted = [...new Set(names.map(normalizeTag).filter(Boolean))];
  if (!wanted.length) return [];
  const db = getDb();
  await db.insert(hashtags).values(wanted.map((name) => ({ name }))).onConflictDoNothing();
  const rows = await db.select({ id: hashtags.id }).from(hashtags).where(inArray(sql`lower(${hashtags.name})`, wanted.map((w) => w.toLowerCase())));
  return rows.map((r) => r.id);
}

/* ───────────── Lecture d'une page ───────────── */

/**
 * `readAt` : la synchronisation a lu cette page à ce moment-là. Si Construire y a écrit depuis, notre lecture est plus ancienne :
 * la copie ne bouge pas. Sans cela, déplacer ou publier pendant une synchronisation serait annulé quelques secondes plus tard.
 */
export async function syncCoursePage(page: NotionPage, existing?: Course, readAt?: Date): Promise<Course> {
  const db = getDb();
  const content = courseContentFromBlocks(await getBlocks(page.id));
  const issues = courseIssues(content);
  // La couverture : le champ de la base, sinon la couverture de la page
  const file = prop(page, "Couverture")?.files?.[0] ?? page.cover ?? null;
  const source = file?.file?.url ?? file?.external?.url ?? "";
  const key = file?.file?.url ? file.file.url.split("?")[0] : "";
  let coverUrl = source;
  let coverKey = key;
  if (key && existing?.coverKey === key) coverUrl = existing.coverUrl;
  else if (key && storageReady()) {
    try { coverUrl = await copyFile("courseImage", key, source); } catch (e) { issues.push(`La couverture n’a pas pu être recopiée : ${e instanceof Error ? e.message : "erreur"}`); }
  } else if (key) { issues.push("La couverture n’a pas pu être recopiée : son lien expirera."); coverKey = ""; }
  const values = {
    notionPageId: page.id, title: text(page, "Formation").slice(0, 200) || "Sans titre", tagline: text(page, "Accroche"), emoji: page.icon?.emoji ?? "",
    coverUrl, coverKey, public: choice(page, "Public") === "Sur attribution" ? ("attribution" as const) : ("tous" as const),
    rhythm: choice(page, "Rythme") === "Accès complet" ? ("complet" as const) : ("hebdo" as const), status: statusOf(choice(page, "Statut")),
    position: num(page, "Ordre d'affichage") ?? 0, content, issues, moduleNotionIds: relations(page, "Modules"),
    notionEditedAt: new Date(page.last_edited_time), archivedAt: null, updatedAt: new Date(),
  };
  const [row] = await db.insert(courses).values(values).onConflictDoUpdate({ target: courses.notionPageId, set: values, ...(readAt ? { setWhere: lte(courses.updatedAt, readAt) } : {}) }).returning();
  if (!row) return (await db.select().from(courses).where(eq(courses.notionPageId, page.id)))[0];
  const ids = await hashtagIdsFor(labels(page, "Hashtags"));
  await db.delete(courseHashtags).where(eq(courseHashtags.courseId, row.id));
  if (ids.length) await db.insert(courseHashtags).values(ids.map((hashtagId) => ({ courseId: row.id, hashtagId }))).onConflictDoNothing();
  return row;
}

/** « Partie de l'expérience » : où la leçon s'affiche dans la page de l'expérience. Vide : comme aujourd'hui. */
const PART_OF: Record<string, string> = { "Présentation": "presentation", "L'expérience": "experience", "L’expérience": "experience", "Pour prolonger": "prolonger" };

/** Les tests d'une expérience, lus de son côté (« Tests liés ») : la relation est la même que « Leçons liées » côté catalogue. */
export async function linkLessonTests(lessonId: number, testPageIds: string[]) {
  const db = getDb();
  const found = testPageIds.length ? await db.select({ id: tests.id }).from(tests).where(inArray(tests.notionPageId, testPageIds)) : [];
  await db.delete(testLessonLinks).where(eq(testLessonLinks.lessonId, lessonId));
  if (found.length) await db.insert(testLessonLinks).values(found.map((t) => ({ testId: t.id, lessonId }))).onConflictDoNothing();
}

export async function syncLessonPage(page: NotionPage, module: Pick<MethodModule, "id">, existing?: CourseLesson, readAt?: Date): Promise<CourseLesson> {
  const db = getDb();
  const content = lessonContentFromBlocks(await getBlocks(page.id));
  const testUrl = url(page, "Test intégré");
  // « Tests liés » : le test du Catalogue des tests choisi dans l'éditeur (le lien « Test intégré » reste pour les anciens tests)
  const testPages = relations(page, "Tests liés");
  const copyIssues = await copyPageFiles(content, existing?.content, LESSON_RUBRICS);
  // « Exercice intégré » ; à défaut, un lien vers l'exercice laissé dans le contenu (les pages d'avant)
  await loadExercises();
  const exerciseKey = exerciseKeyOfTitle(choice(page, "Exercice intégré")) || exerciseKeyIn(LESSON_RUBRICS.flatMap(({ key }) => content.rubrics?.[key] ?? [])) || "";
  // Le défi : le champ « Défi » de la fiche (Laura, 30 nov. 2026)
  const challenge = text(page, "Défi");
  const values = {
    moduleId: module.id, notionPageId: page.id, title: (text(page, "Expérience") || text(page, "Leçon")).slice(0, 200) || "Sans titre", position: num(page, "Ordre") ?? 0, status: statusOf(choice(page, "Statut")),
    // « Type », « Intention », « Vidéo » et « Vous repartez avec » ont quitté la base (30 nov. 2026) : le type se déduit du
    // contenu, la Présentation tient lieu d'intention, une vidéo se met dans la page
    type: lessonTypeOf(content, { challenge, exerciseKey, linkedTest: testPages.length > 0 }), intention: "", takeaway: "",
    // Refonte du 30 nov. 2026 : « Type de leçon » (Leçon classique / Expérience, vide = Expérience) et « Vidéo » reviennent
    format: choice(page, "Type de leçon") === "Leçon classique" ? "classique" : "experience", videoUrl: url(page, "Vidéo"),
    durationMin: num(page, "Durée estimée (min)"), testUrl, content, experiencePart: PART_OF[choice(page, "Partie de l'expérience")] ?? "", exerciseKey,
    // La fiche de l'expérience : la page 1 côté membre et son encadré, le défi, la police, « Pour aller plus loin »
    presentation: text(page, "Présentation"), steps: text(page, "Ce que vous allez vivre"), needs: text(page, "Ce qu'il vous faut"), keeps: text(page, "Ce que vous gardez"), challenge, font: fontOfLabel(choice(page, "Police")), textSize: sizeOfLabel(choice(page, "Taille du texte")), further: relations(page, "Pour aller plus loin"),
    issues: [...lessonIssues(content, { challenge, testProblem: testUrlProblem(testUrl, env.appUrl) }), ...copyIssues],
    notionEditedAt: new Date(page.last_edited_time), archivedAt: null, updatedAt: new Date(),
  };
  const [row] = await db.insert(courseLessons).values(values).onConflictDoUpdate({ target: courseLessons.notionPageId, set: values, ...(readAt ? { setWhere: lte(courseLessons.updatedAt, readAt) } : {}) }).returning();
  if (!row) return (await db.select().from(courseLessons).where(eq(courseLessons.notionPageId, page.id)))[0];
  const ids = await hashtagIdsFor(labels(page, "Hashtags"));
  await db.delete(courseLessonHashtags).where(eq(courseLessonHashtags.lessonId, row.id));
  if (ids.length) await db.insert(courseLessonHashtags).values(ids.map((hashtagId) => ({ lessonId: row.id, hashtagId }))).onConflictDoNothing();
  await linkLessonTests(row.id, testPages);
  return row;
}

/** Après une écriture : on relit la page, Notion reste la référence. */
export async function refreshCourse(course: Course): Promise<Course> {
  return syncCoursePage(await getPage(course.notionPageId), course);
}

export async function refreshLesson(lesson: CourseLesson): Promise<CourseLesson> {
  const page = await getPage(lesson.notionPageId);
  const parent = prop(page, "Module")?.relation?.[0]?.id;
  const [mod] = parent ? await getDb().select({ id: methodModules.id }).from(methodModules).where(eq(methodModules.notionPageId, parent)).limit(1) : [];
  return syncLessonPage(page, mod ?? { id: lesson.moduleId ?? 0 }, lesson);
}

export async function refreshModule(module: MethodModule): Promise<MethodModule> {
  return syncModulePage(await getPage(module.notionPageId));
}

/* ───────────── Catalogue de tests : lu seulement, Notion fait foi ───────────── */

async function syncThemePage(page: NotionPage, existing?: TestTheme): Promise<{ row: TestTheme; issues: string[] }> {
  const issues: string[] = [];
  const known = new Map<string, string>();
  const walk = (blocks: CourseBlock[]) => { for (const b of blocks) { if ("sourceKey" in b && b.sourceKey) known.set(b.sourceKey, b.url); if ("children" in b && b.children) walk(b.children); } };
  walk(existing?.intro ?? []);
  const intro = await copyBlockFiles(themeIntroFromBlocks(await getBlocks(page.id)), known, issues);
  const values = {
    notionPageId: page.id, name: text(page, "Thème").slice(0, 120) || "Sans titre", title: text(page, "Titre dans l'app").slice(0, 200), profileLabel: text(page, "Dans le profil").slice(0, 120),
    emoji: page.icon?.emoji ?? "", position: num(page, "Ordre") ?? 0, status: statusOf(choice(page, "Statut")), intro, notionEditedAt: new Date(page.last_edited_time), archivedAt: null, updatedAt: new Date(),
  };
  const [row] = await getDb().insert(testThemes).values(values).onConflictDoUpdate({ target: testThemes.notionPageId, set: values }).returning();
  return { row, issues };
}

/** Le fichier de Notion est recopié une fois, puis seulement s'il change. Un fichier déposé depuis Construire reste tant qu'un nouveau n'arrive pas dans Notion. */
async function copyTestFile(page: NotionPage, existing: Test | undefined, issues: string[]) {
  const file = prop(page, "Fichier HTML")?.files?.[0];
  const source = file?.file?.url ?? file?.external?.url ?? "";
  const key = source.split("?")[0];
  if (!key || key === existing?.notionFileKey) return {};
  if (!storageReady()) { issues.push("Le fichier HTML de Notion n’a pas pu être recopié : le stockage n’est pas configuré."); return {}; }
  try {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`téléchargement impossible (${res.status})`);
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > MAX_COPY) throw new Error("fichier trop lourd");
    const html = data.toString("utf8");
    if (!looksLikeHtml(html)) throw new Error("ce fichier n’est pas une page HTML");
    const path = `notion/${createHash("sha256").update(key).digest("hex").slice(0, 32)}.html`;
    await uploadBuffer("testFile", path, data, "text/html");
    return { htmlPath: path, htmlName: (file?.name ?? "").slice(0, 200), htmlUpdatedAt: new Date(), htmlHasResultBlock: hasResultBlock(html), notionFileKey: key };
  } catch (e) {
    issues.push(`Le fichier HTML de Notion n’a pas pu être recopié : ${e instanceof Error ? e.message : "erreur"}`);
    return {};
  }
}

async function syncTestPage(page: NotionPage, existing: Test | undefined, themeIdByPage: Map<string, number>, lessonIdByPage: Map<string, number>) {
  const db = getDb();
  const issues: string[] = [];
  const duration = num(page, "Durée estimée (min)");
  const values = {
    notionPageId: page.id, title: text(page, "Test").slice(0, 200) || "Sans titre", description: text(page, "Description"), durationMin: duration === null ? null : Math.round(duration),
    resultType: choice(page, "Type de résultat").slice(0, 40), canRetake: !!prop(page, "Peut être refait")?.checkbox, savesResult: !!prop(page, "Résultat enregistré")?.checkbox, linkUrl: url(page, "Lien"),
    status: statusOf(choice(page, "Statut")), notionEditedAt: new Date(page.last_edited_time), archivedAt: null, updatedAt: new Date(),
    ...(await copyTestFile(page, existing, issues)),
  };
  const [row] = await db.insert(tests).values({ ...values, issues }).onConflictDoUpdate({ target: tests.notionPageId, set: { ...values, issues } }).returning({ id: tests.id });
  const themeIds = (prop(page, "Thèmes")?.relation ?? []).flatMap((r) => themeIdByPage.get(r.id) ?? []);
  const lessonIds = (prop(page, "Leçons liées")?.relation ?? []).flatMap((r) => lessonIdByPage.get(r.id) ?? []);
  const tagIds = await hashtagIdsFor(labels(page, "Hashtags"));
  await db.delete(testThemeLinks).where(eq(testThemeLinks.testId, row.id));
  await db.delete(testLessonLinks).where(eq(testLessonLinks.testId, row.id));
  await db.delete(testHashtags).where(eq(testHashtags.testId, row.id));
  if (themeIds.length) await db.insert(testThemeLinks).values(themeIds.map((themeId) => ({ testId: row.id, themeId }))).onConflictDoNothing();
  if (lessonIds.length) await db.insert(testLessonLinks).values(lessonIds.map((lessonId) => ({ testId: row.id, lessonId }))).onConflictDoNothing();
  if (tagIds.length) await db.insert(testHashtags).values(tagIds.map((hashtagId) => ({ testId: row.id, hashtagId }))).onConflictDoNothing();
  return issues;
}

/** Thèmes puis tests, après les leçons : un test se relie aux deux. Aucune écriture vers Notion. */
async function syncCatalog(since: Date | null, full: boolean | undefined, notes: string[]): Promise<number> {
  const db = getDb();
  const [themePages, testPages] = [await listPages(env.notionThemes), await listPages(env.notionTests)];
  const [knownThemes, knownTests, lessons] = await Promise.all([db.select().from(testThemes), db.select().from(tests), db.select({ id: courseLessons.id, notionPageId: courseLessons.notionPageId }).from(courseLessons)]);
  const themeByPage = new Map(knownThemes.map((t) => [t.notionPageId, t]));
  const testByPage = new Map(knownTests.map((t) => [t.notionPageId, t]));
  const themeIdByPage = new Map(knownThemes.map((t) => [t.notionPageId, t.id]));
  const lessonIdByPage = new Map(lessons.map((l) => [l.notionPageId, l.id]));
  const edited = (page: NotionPage, row: { notionEditedAt: Date | null } | undefined) => !row?.notionEditedAt || new Date(page.last_edited_time) > row.notionEditedAt;
  let changed = 0;
  let themesChanged = false;
  for (const page of themePages) {
    const row = themeByPage.get(page.id);
    if (!full && !needsRead(page, row, since)) continue;
    const made = await syncThemePage(page, row);
    themeIdByPage.set(page.id, made.row.id);
    for (const i of made.issues) notes.push(`Thème « ${made.row.name} » : ${i}`);
    if (!row) themesChanged = true;
    if (edited(page, row)) changed++;
  }
  for (const page of testPages) {
    const row = testByPage.get(page.id);
    if (!full && !themesChanged && !needsRead(page, row, since)) continue;
    await syncTestPage(page, row, themeIdByPage, lessonIdByPage);
    if (edited(page, row)) changed++;
  }
  // Disparu de Notion : caché, jamais supprimé (les résultats des membres restent)
  const themesSeen = new Set(themePages.map((p) => p.id));
  const testsSeen = new Set(testPages.map((p) => p.id));
  const now = new Date();
  for (const t of knownThemes) if (!themesSeen.has(t.notionPageId) && !t.archivedAt) { await db.update(testThemes).set({ archivedAt: now }).where(eq(testThemes.id, t.id)); changed++; }
  for (const t of knownTests) if (!testsSeen.has(t.notionPageId) && !t.archivedAt) { await db.update(tests).set({ archivedAt: now }).where(eq(tests.id, t.id)); changed++; }
  return changed;
}

/* ───────────── Modules Présence : lus seulement, Notion fait foi ───────────── */

/** Un module (une brique) : code, axe, nom, objectif, et ce que voit la personne (nom affiché, intention, étapes…). */
export async function syncModulePage(page: NotionPage): Promise<MethodModule> {
  const code = text(page, "Code").slice(0, 16);
  const minutes = num(page, "Durée (min)");
  // « Couverture » (ajoutée le 30 nov. 2026) : un fichier Notion est recopié chez nous une fois ; un lien externe (notre stockage, posé par le Studio) reste tel quel
  const [existing] = await getDb().select({ coverUrl: methodModules.coverUrl, coverKey: methodModules.coverKey }).from(methodModules).where(eq(methodModules.notionPageId, page.id)).limit(1);
  const file = prop(page, "Couverture")?.files?.[0] ?? null;
  const source = file?.file?.url ?? file?.external?.url ?? "";
  const key = file?.file?.url ? file.file.url.split("?")[0] : "";
  let coverUrl = source;
  let coverKey = key;
  if (key && existing?.coverKey === key) coverUrl = existing.coverUrl;
  else if (key && storageReady()) {
    try { coverUrl = await copyFile("courseImage", key, source); } catch { coverUrl = ""; coverKey = ""; }
  } else if (key) { coverUrl = ""; coverKey = ""; }
  const values = {
    coverUrl, coverKey,
    code, axis: choice(page, "Axe").slice(0, 40), title: moduleTitle(text(page, "Module"), code).slice(0, 300) || "Sans titre", objective: text(page, "Objectif"),
    displayName: text(page, "Nom affiché").slice(0, 300), intention: text(page, "Intention"), steps: text(page, "Ce que vous allez vivre"),
    takeaway: text(page, "Vous repartez avec"), minutes: minutes === null ? null : Math.round(minutes), problems: labels(page, "Problématiques"),
    notionEditedAt: new Date(page.last_edited_time), archivedAt: null, updatedAt: new Date(),
  };
  const [row] = await getDb().insert(methodModules).values({ notionPageId: page.id, ...values }).onConflictDoUpdate({ target: methodModules.notionPageId, set: values }).returning();
  return row;
}

/* ───────────── Synchronisation ───────────── */

/**
 * La date de modification de Notion est arrondie à la minute : une page modifiée peu avant
 * la dernière synchronisation est relue, pour ne pas manquer une modification de la même minute.
 */
const MARGIN_MS = 3 * 60 * 1000;

function needsRead(page: NotionPage, row: { notionEditedAt: Date | null; archivedAt: Date | null } | undefined, lastOk: Date | null): boolean {
  if (!row?.notionEditedAt || row.archivedAt) return true;
  const edited = new Date(page.last_edited_time);
  if (edited > row.notionEditedAt) return true;
  return !lastOk || edited.getTime() >= lastOk.getTime() - MARGIN_MS;
}

let current: Promise<SyncResult> | null = null;
export type SyncResult = { ok: boolean; changed: number; detail: string };

/** Notion fait foi : ce qui a changé remonte, ce qui a disparu de Notion est caché (la progression des membres reste). */
export function syncAll(opts: { trigger: "auto" | "manuel" | "demarrage"; full?: boolean }): Promise<SyncResult> {
  if (current) return current;
  current = run(opts).finally(() => { current = null; });
  return current;
}

export const syncRunning = () => !!current;

async function run({ trigger, full }: { trigger: string; full?: boolean }): Promise<SyncResult> {
  if (!notionReady()) return { ok: false, changed: 0, detail: "La clé NOTION_TOKEN n’est pas encore configurée." };
  const db = getDb();
  const [lastOk] = await db.select({ startedAt: notionSyncRuns.startedAt }).from(notionSyncRuns).where(eq(notionSyncRuns.status, "ok")).orderBy(desc(notionSyncRuns.startedAt)).limit(1);
  const [runRow] = await db.insert(notionSyncRuns).values({ trigger }).returning({ id: notionSyncRuns.id });
  const finish = async (status: string, changed: number, detail: string) => {
    await db.update(notionSyncRuns).set({ status, finishedAt: new Date(), pagesChanged: changed, detail }).where(eq(notionSyncRuns.id, runRow.id));
    return { ok: status === "ok", changed, detail };
  };
  try {
    const readAt = new Date();
    const [coursePages, modulePages, lessonPages] = [await listPages(env.notionFormations), await listPages(env.notionModules), await listPages(env.notionLecons)];
    const knownCourses = new Map((await db.select().from(courses)).map((c) => [c.notionPageId, c]));
    const knownModules = new Map((await db.select().from(methodModules)).map((m) => [m.notionPageId, m]));
    const knownLessons = new Map((await db.select().from(courseLessons)).map((l) => [l.notionPageId, l]));
    const since = lastOk?.startedAt ?? null;
    let changed = 0;
    const notes: string[] = [];
    const isNew = (page: NotionPage, row: { notionEditedAt: Date | null } | undefined) => !row?.notionEditedAt || new Date(page.last_edited_time) > row.notionEditedAt;
    for (const page of coursePages) {
      const row = knownCourses.get(page.id);
      if (full || needsRead(page, row, since)) {
        await syncCoursePage(page, row, readAt);
        if (isNew(page, row)) changed++;
      }
    }
    // Les modules (les briques) : petite base, relue en entier ; avant les expériences, qui s'y rattachent
    const moduleByPage = new Map<string, Pick<MethodModule, "id">>();
    for (const page of modulePages) {
      const row = knownModules.get(page.id);
      moduleByPage.set(page.id, await syncModulePage(page));
      if (isNew(page, row)) changed++;
    }
    for (const page of lessonPages) {
      const parent = prop(page, "Module")?.relation?.[0]?.id;
      const module = parent ? moduleByPage.get(parent) : undefined;
      const row = knownLessons.get(page.id);
      if (!module) { notes.push(`Expérience sans module : « ${text(page, "Expérience") || text(page, "Leçon")} »`); continue; }
      if (full || needsRead(page, row, since) || row?.moduleId !== module.id) {
        await syncLessonPage(page, module, row, readAt);
        if (isNew(page, row)) changed++;
      }
    }
    // Disparu de Notion : caché, jamais supprimé (la progression et le journal des membres restent)
    // Une page créée depuis Construire pendant la lecture n'a pas disparu : elle est simplement trop récente pour la liste
    const coursesSeen = new Set(coursePages.map((p) => p.id));
    const modulesSeen = new Set(modulePages.map((p) => p.id));
    const lessonsSeen = new Set(lessonPages.map((p) => p.id));
    const now = new Date();
    for (const c of knownCourses.values()) if (!coursesSeen.has(c.notionPageId) && !c.archivedAt && c.updatedAt <= readAt) { await db.update(courses).set({ archivedAt: now }).where(eq(courses.id, c.id)); changed++; }
    for (const m of knownModules.values()) if (!modulesSeen.has(m.notionPageId) && !m.archivedAt && m.updatedAt <= readAt) { await db.update(methodModules).set({ archivedAt: now }).where(eq(methodModules.id, m.id)); changed++; }
    for (const l of knownLessons.values()) if (!lessonsSeen.has(l.notionPageId) && !l.archivedAt && l.updatedAt <= readAt) { await db.update(courseLessons).set({ archivedAt: now }).where(eq(courseLessons.id, l.id)); changed++; }
    // Le catalogue a sa propre lecture : si Notion en refuse l'accès, les formations restent à jour
    try { changed += await syncCatalog(since, full, notes); } catch (e) { notes.push(`Catalogue de tests non lu : ${notionMessage(e)}`); }
    return await finish("ok", changed, notes.join(" · "));
  } catch (e) {
    return finish("erreur", 0, notionMessage(e));
  }
}

export async function lastSync() {
  const [row] = await getDb().select().from(notionSyncRuns).where(and(sql`${notionSyncRuns.status} <> 'en_cours'`)).orderBy(desc(notionSyncRuns.startedAt)).limit(1);
  return row ?? null;
}
