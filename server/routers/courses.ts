import { z } from "zod";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter, procFor } from "../middleware";
import { getDb } from "../queries/connection";
import { courseEnrollments, courseLessonHashtags, courseLessons, journalEntries, lessonProgress, members, methodModules, moduleProgress, testResults } from "../../db/schema";
import { logActivity, touchEnrollment } from "../lib/activity";
import { answerMemory, challengeMemory, testMemory } from "../lib/coach";
import { consentNeeded, forget, memoryLabel, memoryOrigin, memorySettings, remember } from "../lib/coachMemory";
import { challengeBlocks, exerciseKeyIn, lessonQuestions, paragraphsOf, plainOf, type CourseBlock, type LessonFont, type LessonSize } from "../lib/courseBlocks";
import { brickFor, brickName, brickOrder, brickSummary, memberPaths, type Brick, type MemberPath } from "../lib/experiencePath";
import { furtherFor, lessonView, readableLesson } from "../lib/courseState";
import { isCoachingClient } from "../lib/coachingClient";
import { bookingLinks } from "../lib/coachingSync";
import { notify } from "../lib/notify";
import { open, seal } from "../lib/privateBox";
import { awardFor } from "../lib/honey";
import { answerBookFor, readableBook } from "../lib/answers";
import { answersFileName, answersPdf } from "../lib/answersPdf";

const courseProc = procFor("course.use");
const NOTE = "note"; // une réflexion libre, en plus des questions de l'exercice
const fullName = (m: { firstName: string; lastName: string }) => `${m.firstName} ${m.lastName}`.trim();

/** Prévenir l'administration qu'un membre vient de lui partager quelque chose. */
async function notifyShared(member: { id: number; firstName: string; lastName: string }, title: string, href: string) {
  const admins = await getDb().select({ id: members.id }).from(members).where(and(eq(members.role, "administrateur"), eq(members.status, "actif"), isNull(members.deletedAt)));
  await notify(admins.map((a) => a.id).filter((id) => id !== member.id), { title, href });
}


/** L'adresse d'un exercice, dans son expérience (côté membre, jamais le mot « brique »). */
export const experienceHref = (moduleId: number, lessonId: number) => `/parcours/experiences/${moduleId}/${lessonId}`;

/** Pourquoi une expérience n'est pas encore ouverte, avec les mots du parcours. */
function notYet(path: MemberPath, b: Brick) {
  if (path.kind === "reseau" && !path.started) return "Commencez d’abord votre parcours.";
  if (path.mode === "precedente") return "Cette expérience s’ouvrira quand vous aurez vécu la précédente.";
  if (b.opensAfterSession) return `Cette expérience s’ouvrira après votre séance ${b.opensAfterSession}.`;
  if (b.opensOn) return `Cette expérience s’ouvrira le ${new Date(b.opensOn).toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "Europe/Paris" })}.`;
  return "Cette expérience n’est pas encore ouverte.";
}

/** La brique est vécue quand la personne le dit, ou quand toutes ses expériences sont terminées. Une expérience décochée ne la défait pas. */
async function markBrickDone(memberId: number, moduleId: number, courseId: number, name: string): Promise<number> {
  const db = getDb();
  const [before] = await db.select({ completedAt: moduleProgress.completedAt }).from(moduleProgress).where(and(eq(moduleProgress.memberId, memberId), eq(moduleProgress.moduleId, moduleId))).limit(1);
  if (before?.completedAt) return 0;
  await db.insert(moduleProgress).values({ memberId, moduleId, openedAt: new Date(), completedAt: new Date() })
    .onConflictDoUpdate({ target: [moduleProgress.memberId, moduleProgress.moduleId], set: { completedAt: new Date(), openedAt: sql`coalesce(${moduleProgress.openedAt}, now())` } });
  await logActivity(memberId, "brique_vecue", { courseId, moduleId, label: name });
  // Le miel du module terminé, une seule fois : décocher puis recocher n'en redonne pas
  return awardFor(memberId, "module_termine", `module:${moduleId}`).catch(() => 0);
}

export const resultSchema = z.object({
  label: z.string().trim().max(200).default(""),
  summary: z.string().trim().max(4000).default(""),
  score: z.union([z.number(), z.string().max(40)]).nullable().optional(),
  details: z.record(z.string(), z.union([z.string().max(1000), z.number(), z.boolean()])).optional(),
});

export const coursesRouter = createRouter({
  /** Mes parcours : la formation de mon offre (coaché) ou celles du réseau, en chemin de briques. */
  paths: courseProc.query(async ({ ctx }) => {
    const [paths, settings] = await Promise.all([memberPaths(ctx.member), memorySettings(ctx.memberId)]);
    return { paths, consentNeeded: consentNeeded(settings) };
  }),

  /** Commencer mon parcours (réseau) : la première brique s'ouvre aujourd'hui, puis une chaque semaine. */
  start: courseProc.input(z.object({ courseId: z.number().int() })).mutation(async ({ ctx, input }) => {
    const path = (await memberPaths(ctx.member)).find((p) => p.kind === "reseau" && p.courseId === input.courseId);
    if (!path) throw new TRPCError({ code: "NOT_FOUND", message: "Ce parcours n’est pas accessible." });
    const [row] = await getDb().insert(courseEnrollments).values({ courseId: input.courseId, memberId: ctx.memberId }).onConflictDoNothing().returning();
    if (row) await logActivity(ctx.memberId, "formation_commencee", { courseId: input.courseId, label: path.title });
    const first = path.bricks.find((b) => b.moduleId && b.totalLessons > 0);
    return { ok: true, firstModuleId: first?.moduleId ?? null };
  }),

  /**
   * La page d'une brique : Présentation, L'expérience (la principale, mise en avant), Pour prolonger (les autres).
   * L'administration peut l'ouvrir en aperçu, hors de tout parcours, pour relire son contenu.
   */
  brick: courseProc.input(z.object({ moduleId: z.number().int() })).query(async ({ ctx, input }) => {
    const db = getDb();
    const found = await brickFor(ctx.member, input.moduleId);
    const admin = ctx.member.role === "administrateur";
    if (!found && !admin) throw new TRPCError({ code: "NOT_FOUND", message: "Cette expérience n’est pas dans votre parcours." });
    if (found && !found.brick.open && !admin) throw new TRPCError({ code: "FORBIDDEN", message: notYet(found.path, found.brick) });
    const [module] = await db.select().from(methodModules).where(and(eq(methodModules.id, input.moduleId), isNull(methodModules.archivedAt))).limit(1);
    if (!module) throw new TRPCError({ code: "NOT_FOUND", message: "Cette expérience n’existe plus." });
    const lessons = brickOrder(await db.select().from(courseLessons).where(and(eq(courseLessons.moduleId, module.id), eq(courseLessons.status, "publie"), isNull(courseLessons.archivedAt))));
    const live = !!found && found.brick.open;
    const progress = live && lessons.length ? await db.select().from(lessonProgress).where(and(eq(lessonProgress.memberId, ctx.memberId), inArray(lessonProgress.lessonId, lessons.map((l) => l.id)))) : [];
    const done = (id: number) => !!progress.find((p) => p.lessonId === id)?.completedAt;
    const of = (part: string) => lessons.filter((l) => l.experiencePart === part);
    // Un défi seul (dans Pour prolonger) se lit par son texte : le champ « Défi » de la fiche
    const row = (l: (typeof lessons)[number]) => ({ id: l.id, title: l.title, type: l.type, intention: l.intention, challenge: plainOf(challengeBlocks(l).map((b) => ("html" in b ? b.html : "")).join(" ")).slice(0, 300), durationMin: l.durationMin, done: done(l.id) });
    const pieces = of("experience");
    // Page 1 : le champ « Présentation » des expériences principales, puis d'éventuelles fiches « Présentation » d'avant
    const presentation = [
      ...pieces.flatMap((l) => {
        const blocks = paragraphsOf(l.presentation, `presentation-${l.id}`);
        return blocks.length ? [{ id: l.id, title: "", blocks }] : [];
      }),
      ...await Promise.all(of("presentation").map(async (l) => {
        const view = await lessonView(l, module, null);
        // Pas de vidéo de présentation (demande de Laura) : le texte seul
        return { id: l.id, title: l.title, blocks: [...(view.rubrics.intention ?? []), ...(view.rubrics.contenu ?? [])].filter((b) => b.type !== "video") };
      })),
    ];
    const { path, brick } = found ?? {};
    const next = path && brick && brick.position > 0 ? path.bricks[brick.position] : undefined;
    const further = await furtherFor(ctx.member, pieces.flatMap((l) => l.further));
    // Une expérience du module déjà proposée dans « Pour aller plus loin » n'est pas répétée dans « Les autres exercices »
    const linked = new Set(further.map((x) => x.id));
    return {
      preview: !live,
      moduleId: module.id,
      name: brickName(module),
      axis: module.axis,
      title: module.title,
      // Sans intention sur la fiche du module, celle de l'expérience principale (maquette : sous le titre, en italique)
      intention: module.intention || pieces[0]?.intention || "",
      ...brickSummary(module, pieces),
      context: path && brick ? {
        pathTitle: path.title, kind: path.kind, position: brick.position > 0 ? brick.position : null, total: path.total, done: brick.state === "vecue", mode: path.mode,
        next: next ? { position: next.position, name: next.name, open: next.open, moduleId: next.moduleId, hasExperiences: next.totalLessons > 0, afterSession: next.opensAfterSession, on: next.opensOn } : null,
      } : null,
      presentation,
      // La police et « Pour aller plus loin » de l'expérience principale (la première qui en a)
      font: (pieces.find((l) => l.font)?.font ?? "") as LessonFont,
      textSize: (pieces.find((l) => l.textSize)?.textSize ?? "") as LessonSize,
      further,
      experience: pieces.map(row),
      prolonger: of("prolonger").map(row),
      others: lessons.filter((l) => !l.experiencePart && !linked.has(l.id)).map(row),
      constellation: pieces.some((l) => (l.exerciseKey || exerciseKeyIn(Object.values(l.content.rubrics ?? {}).flat() as CourseBlock[])) === "constellation"),
    };
  }),

  /** La brique est commencée : elle passe « en cours » sur le chemin. */
  openBrick: courseProc.input(z.object({ moduleId: z.number().int() })).mutation(async ({ ctx, input }) => {
    const found = await brickFor(ctx.member, input.moduleId);
    if (!found?.brick.open) return { ok: false };
    await getDb().insert(moduleProgress).values({ memberId: ctx.memberId, moduleId: input.moduleId, openedAt: new Date() })
      .onConflictDoUpdate({ target: [moduleProgress.memberId, moduleProgress.moduleId], set: { openedAt: sql`coalesce(${moduleProgress.openedAt}, now())` } });
    return { ok: true };
  }),

  /** « J'ai terminé cette brique » : elle est vécue, et selon le parcours la suivante s'ouvre. Décoché : elle redevient en cours. */
  finishBrick: courseProc.input(z.object({ moduleId: z.number().int(), done: z.boolean() })).mutation(async ({ ctx, input }) => {
    const found = await brickFor(ctx.member, input.moduleId);
    if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "Cette expérience n’est pas dans votre parcours." });
    if (!found.brick.open) throw new TRPCError({ code: "FORBIDDEN", message: notYet(found.path, found.brick) });
    let honey = 0;
    if (input.done) honey = await markBrickDone(ctx.memberId, input.moduleId, found.path.courseId, found.brick.name);
    else await getDb().update(moduleProgress).set({ completedAt: null }).where(and(eq(moduleProgress.memberId, ctx.memberId), eq(moduleProgress.moduleId, input.moduleId)));
    await touchEnrollment(ctx.memberId, found.path.courseId);
    const after = await brickFor(ctx.member, input.moduleId);
    const next = after && after.brick.position > 0 ? after.path.bricks[after.brick.position] : undefined;
    return { nextOpen: !!next?.open, nextModuleId: next?.moduleId ?? null, honey };
  }),

  /** La lecture d'une expérience, avec mes réponses. */
  lesson: courseProc.input(z.object({ id: z.number().int() })).query(async ({ ctx, input }) => {
    const db = getDb();
    const { lesson, module, course, siblings } = await readableLesson(ctx.member, input.id);
    const [view, answers, tests, [progress]] = await Promise.all([
      lessonView(lesson, module, course),
      db.select().from(journalEntries).where(and(eq(journalEntries.memberId, ctx.memberId), eq(journalEntries.lessonId, lesson.id))),
      db.select().from(testResults).where(and(eq(testResults.memberId, ctx.memberId), eq(testResults.lessonId, lesson.id))).orderBy(desc(testResults.passedAt)),
      db.select().from(lessonProgress).where(and(eq(lessonProgress.memberId, ctx.memberId), eq(lessonProgress.lessonId, lesson.id))).limit(1),
    ]);
    const index = siblings.findIndex((l) => l.id === lesson.id);
    const next = siblings[index + 1];
    const prev = siblings[index - 1];
    return {
      ...view,
      preview: false,
      answers: answers.map((a) => ({ id: a.id, questionId: a.questionId, answer: open(ctx.memberId, a.answerEnc), sharedAt: a.sharedAt, updatedAt: a.updatedAt })),
      testResults: tests.map((t) => ({ id: t.id, result: parseResult(open(ctx.memberId, t.resultEnc)), passedAt: t.passedAt, sharedAt: t.sharedAt })),
      challengeDoneAt: progress?.challengeDoneAt ?? null,
      challengeNote: progress?.challengeNoteEnc ? (open(ctx.memberId, progress.challengeNoteEnc) ?? "") : "",
      completedAt: progress?.completedAt ?? null,
      next: next ? { id: next.id, title: next.title } : null,
      prev: prev ? { id: prev.id, title: prev.title } : null,
      further: await furtherFor(ctx.member, lesson.further),
    };
  }),

  /** Expérience ouverte : inscrite une fois au journal d'activité. La brique est commencée avec elle. */
  markOpened: courseProc.input(z.object({ id: z.number().int() })).mutation(async ({ ctx, input }) => {
    const db = getDb();
    const { lesson, module, path } = await readableLesson(ctx.member, input.id);
    await db.insert(moduleProgress).values({ memberId: ctx.memberId, moduleId: module.id, openedAt: new Date() })
      .onConflictDoUpdate({ target: [moduleProgress.memberId, moduleProgress.moduleId], set: { openedAt: sql`coalesce(${moduleProgress.openedAt}, now())` } });
    const [row] = await db.insert(lessonProgress).values({ memberId: ctx.memberId, lessonId: lesson.id, openedAt: new Date() }).onConflictDoNothing().returning();
    if (!row) return { first: false };
    await logActivity(ctx.memberId, "lecon_ouverte", { courseId: path.courseId, moduleId: module.id, lessonId: lesson.id, label: lesson.title });
    await touchEnrollment(ctx.memberId, path.courseId);
    return { first: true };
  }),

  /** Une réponse dans mon journal privé. Vide : la réponse est retirée. Avec l'accord du membre, elle entre dans la mémoire du coach. */
  saveAnswer: courseProc
    .input(z.object({ lessonId: z.number().int(), questionId: z.string().min(1).max(64), answer: z.string().max(8000) }))
    .mutation(async ({ ctx, input }) => {
      const db = getDb();
      const { lesson, module, path } = await readableLesson(ctx.member, input.lessonId);
      // Une question de l'Exercice, ou une question posée au fil du contenu (une puce qui finit par « ? »)
      const question = input.questionId === NOTE ? null : lessonQuestions(lesson.content.rubrics).find((b) => b.id === input.questionId);
      if (input.questionId !== NOTE && !question) throw new TRPCError({ code: "BAD_REQUEST", message: "Cette question n’existe plus dans l’expérience." });
      const where = and(eq(journalEntries.memberId, ctx.memberId), eq(journalEntries.lessonId, lesson.id), eq(journalEntries.questionId, input.questionId));
      const answer = input.answer.trim();
      if (!answer) {
        const removed = await db.delete(journalEntries).where(where).returning({ id: journalEntries.id });
        for (const r of removed) await forget(ctx.memberId, memoryOrigin.answer(r.id));
        await touchEnrollment(ctx.memberId, path.courseId);
        return { id: null, honey: 0 };
      }
      const answerEnc = seal(ctx.memberId, answer);
      const questionText = question && "html" in question ? plainOf(question.html) : "";
      const [row] = await db.insert(journalEntries)
        .values({ memberId: ctx.memberId, lessonId: lesson.id, courseTitle: brickName(module), lessonTitle: lesson.title, questionId: input.questionId, questionText, answerEnc, kind: input.questionId === NOTE ? "reflexion" : "exercice" })
        .onConflictDoUpdate({ target: [journalEntries.memberId, journalEntries.lessonId, journalEntries.questionId], set: { answerEnc, questionText, courseTitle: brickName(module), lessonTitle: lesson.title, updatedAt: new Date() } })
        .returning({ id: journalEntries.id });
      await remember(ctx.memberId, { origin: memoryOrigin.answer(row.id), source: questionText ? "exercice" : "reflexion", sourceLabel: memoryLabel(brickName(module), lesson.title), courseId: path.courseId, moduleId: module.id, lessonId: lesson.id, text: answerMemory(questionText, answer) });
      await touchEnrollment(ctx.memberId, path.courseId);
      // La question à garder d'une expérience (« Ce que je retiens ») : +5 miel, une fois par expérience
      const honey = lesson.format !== "classique" ? await awardFor(ctx.memberId, "question_gardee", `lecon:${lesson.id}`).catch(() => 0) : 0;
      return { id: row.id, honey };
    }),

  /** « À travailler en coaching avec Laura » : la seule porte par laquelle une réponse devient lisible de l'administration. Retirée, elle redevient privée. */
  shareAnswer: courseProc.input(z.object({ id: z.number().int(), shared: z.boolean() })).mutation(async ({ ctx, input }) => {
    const db = getDb();
    const [entry] = await db.select({ sharedAt: journalEntries.sharedAt, lessonId: journalEntries.lessonId, lessonTitle: journalEntries.lessonTitle, moduleId: courseLessons.moduleId })
      .from(journalEntries).leftJoin(courseLessons, eq(courseLessons.id, journalEntries.lessonId))
      .where(and(eq(journalEntries.id, input.id), eq(journalEntries.memberId, ctx.memberId))).limit(1);
    if (!entry) throw new TRPCError({ code: "NOT_FOUND", message: "Cette réponse n’existe plus." });
    if (input.shared === !!entry.sharedAt) return { ok: true };
    await db.update(journalEntries).set({ sharedAt: input.shared ? new Date() : null, coachingDiscussedAt: null }).where(and(eq(journalEntries.id, input.id), eq(journalEntries.memberId, ctx.memberId)));
    if (input.shared) {
      await logActivity(ctx.memberId, "coaching_marque", { moduleId: entry.moduleId, lessonId: entry.lessonId, label: entry.lessonTitle });
      await notifyShared(ctx.member, `${fullName(ctx.member)} a marqué une réponse à travailler en coaching`, `/admin/coaching/${ctx.memberId}`);
    }
    return { ok: true };
  }),

  shareTest: courseProc.input(z.object({ id: z.number().int(), shared: z.boolean() })).mutation(async ({ ctx, input }) => {
    const [row] = await getDb().update(testResults).set({ sharedAt: input.shared ? new Date() : null }).where(and(eq(testResults.id, input.id), eq(testResults.memberId, ctx.memberId))).returning({ id: testResults.id });
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Ce résultat n’existe plus." });
    if (input.shared) await notifyShared(ctx.member, `${fullName(ctx.member)} a partagé un résultat de test avec vous`, `/admin/membres/${ctx.memberId}`);
    return { ok: true };
  }),

  /**
   * Le défi d'une leçon : relevé ou non, avec une note facultative, privée (chiffrée comme le journal). Le défi reste
   * personnel (Laura, 30 nov. 2026) : rien ne part dans une ruche. Le miel est crédité la première fois, une seule fois.
   */
  saveChallenge: courseProc.input(z.object({ lessonId: z.number().int(), done: z.boolean(), note: z.string().max(4000).default("") })).mutation(async ({ ctx, input }) => {
    const db = getDb();
    const { lesson, module, path } = await readableLesson(ctx.member, input.lessonId);
    const note = input.note.trim();
    const set = { challengeDoneAt: input.done ? new Date() : null, challengeNoteEnc: input.done && note ? seal(ctx.memberId, note) : "" };
    const [before] = await db.select({ done: lessonProgress.challengeDoneAt }).from(lessonProgress).where(and(eq(lessonProgress.memberId, ctx.memberId), eq(lessonProgress.lessonId, lesson.id))).limit(1);
    await db.insert(lessonProgress).values({ memberId: ctx.memberId, lessonId: lesson.id, openedAt: new Date(), ...set }).onConflictDoUpdate({ target: [lessonProgress.memberId, lessonProgress.lessonId], set });
    if (input.done && !before?.done) await logActivity(ctx.memberId, "defi_releve", { courseId: path.courseId, moduleId: module.id, lessonId: lesson.id, label: lesson.title });
    const origin = memoryOrigin.lessonChallenge(lesson.id);
    if (input.done) await remember(ctx.memberId, { origin, source: "defi", sourceLabel: memoryLabel(brickName(module), lesson.title), courseId: path.courseId, moduleId: module.id, lessonId: lesson.id, text: challengeMemory(lesson.title, note) });
    else await forget(ctx.memberId, origin);
    await touchEnrollment(ctx.memberId, path.courseId);
    const honey = input.done && !before?.done ? await awardFor(ctx.memberId, "defi_releve", `lecon:${lesson.id}`).catch(() => 0) : 0;
    return { ok: true, honey };
  }),

  /** Le résultat d'un test intégré, reçu par la page. L'interface a déjà vérifié son origine. */
  saveTestResult: courseProc.input(z.object({ lessonId: z.number().int(), result: resultSchema })).mutation(async ({ ctx, input }) => {
    const db = getDb();
    const { lesson, module, path } = await readableLesson(ctx.member, input.lessonId);
    if (!lesson.testUrl) throw new TRPCError({ code: "BAD_REQUEST", message: "Cette expérience n’a pas de test." });
    const raw = JSON.stringify(input.result);
    const [row] = await db.insert(testResults).values({ memberId: ctx.memberId, lessonId: lesson.id, courseTitle: brickName(module), lessonTitle: lesson.title, resultEnc: seal(ctx.memberId, raw) }).returning({ id: testResults.id });
    await logActivity(ctx.memberId, "test_passe", { courseId: path.courseId, moduleId: module.id, lessonId: lesson.id, label: lesson.title });
    await remember(ctx.memberId, { origin: memoryOrigin.test(row.id), source: "test", sourceLabel: memoryLabel(brickName(module), lesson.title), courseId: path.courseId, moduleId: module.id, lessonId: lesson.id, text: testMemory(raw) });
    await touchEnrollment(ctx.memberId, path.courseId);
    return { id: row.id };
  }),

  /** « J'ai terminé cette expérience ». Toutes celles de la brique terminées : la brique est vécue. */
  complete: courseProc.input(z.object({ lessonId: z.number().int(), done: z.boolean() })).mutation(async ({ ctx, input }) => {
    const db = getDb();
    const { lesson, module, path, siblings } = await readableLesson(ctx.member, input.lessonId);
    const [before] = await db.select().from(lessonProgress).where(and(eq(lessonProgress.memberId, ctx.memberId), eq(lessonProgress.lessonId, lesson.id))).limit(1);
    const set = { completedAt: input.done ? (before?.completedAt ?? new Date()) : null };
    await db.insert(lessonProgress).values({ memberId: ctx.memberId, lessonId: lesson.id, openedAt: new Date(), ...set }).onConflictDoUpdate({ target: [lessonProgress.memberId, lessonProgress.lessonId], set });
    await touchEnrollment(ctx.memberId, path.courseId);
    if (input.done && !before?.completedAt) await logActivity(ctx.memberId, "lecon_terminee", { courseId: path.courseId, moduleId: module.id, lessonId: lesson.id, label: lesson.title });
    const done = siblings.length ? await db.select({ id: lessonProgress.lessonId }).from(lessonProgress).where(and(eq(lessonProgress.memberId, ctx.memberId), inArray(lessonProgress.lessonId, siblings.map((l) => l.id)), sql`${lessonProgress.completedAt} is not null`)) : [];
    const brickDone = siblings.length > 0 && siblings.every((l) => done.some((d) => d.id === l.id));
    // Le miel : une expérience vécue (+10), puis le module terminé (+30), chacun une seule fois
    let honey = input.done && lesson.format !== "classique" ? await awardFor(ctx.memberId, "experience_vecue", `lecon:${lesson.id}`).catch(() => 0) : 0;
    if (brickDone) honey += await markBrickDone(ctx.memberId, module.id, path.courseId, brickName(module));
    return { brickDone, honey };
  }),

  /**
   * Mon journal personnel : les réponses aux exercices et aux questions des expériences. Visible de moi seul·e.
   * `kind` prépare les entrées libres et les questions du jour : elles viendront sans expérience, donc sans brique.
   */
  /**
   * « Mes réponses » : les réponses du membre connecté, rangées comme son parcours. Aucun identifiant de membre
   * n'est accepté (entrée stricte) : seul celui de la session compte.
   */
  answers: courseProc.input(z.object({}).strict().optional()).query(async ({ ctx }) => {
    const [book, client] = await Promise.all([answerBookFor(ctx.member), isCoachingClient(ctx.memberId)]);
    return {
      book,
      // « À travailler en coaching » : pour les clients du coaching individuel ; les autres se voient proposer l'appel découverte
      coaching: { active: client, discoveryUrl: client ? "" : (await bookingLinks())["Avant l'achat"] ?? "" },
    };
  }),

  /** Le PDF de mes réponses : toutes, ou celles d'une expérience du chemin (choisie parmi les miennes seulement). */
  answersPdf: courseProc.input(z.object({ moduleId: z.number().int().positive().optional() }).strict()).mutation(async ({ ctx, input }) => {
    const book = readableBook(await answerBookFor(ctx.member, input.moduleId));
    if (!book.count) throw new TRPCError({ code: "NOT_FOUND", message: "Aucune réponse à télécharger pour le moment." });
    const scope = input.moduleId ? [...book.formations.flatMap((f) => f.modules), ...book.others][0]?.name : undefined;
    const date = new Date();
    const person = [ctx.member.firstName, ctx.member.lastName].filter(Boolean).join(" ");
    const pdf = await answersPdf({ person, date, book, scope });
    return { fileName: answersFileName(ctx.member.firstName || "membre", date, scope), base64: pdf.toString("base64") };
  }),

  /** Le tableau de bord annonce la brique en cours, la prochaine ouverture, ou invite à commencer son parcours. */
  current: courseProc.query(async ({ ctx }) => {
    const paths = await memberPaths(ctx.member);
    const live = paths.find((p) => p.current);
    if (live?.current?.moduleId) {
      const lesson = [...live.current.parts.presentation, ...live.current.parts.experience, ...live.current.parts.prolonger].find((l) => !l.done);
      return { kind: "brique" as const, pathTitle: live.title, moduleId: live.current.moduleId, name: live.current.name, intention: live.current.intention, fresh: live.current.state === "a_vivre", nextLesson: lesson ? { id: lesson.id, title: lesson.title } : null };
    }
    const coming = paths.find((p) => p.started && p.nextOpening);
    if (coming?.nextOpening) return { kind: "next" as const, pathTitle: coming.title, name: coming.nextOpening.name, on: coming.nextOpening.on, afterSession: coming.nextOpening.afterSession };
    const waiting = paths.find((p) => !p.started);
    if (waiting) return { kind: "start" as const, courseId: waiting.courseId, pathTitle: waiting.title, tagline: waiting.tagline };
    return null;
  }),

  /** Les expériences ouvertes qui portent ce hashtag : le panneau les montre avec les publications du forum. */
  byHashtag: courseProc.input(z.object({ hashtagId: z.number().int() })).query(async ({ ctx, input }) => {
    const db = getDb();
    const links = await db.select({ id: courseLessonHashtags.lessonId }).from(courseLessonHashtags).where(eq(courseLessonHashtags.hashtagId, input.hashtagId));
    if (!links.length) return [];
    const ids = new Set(links.map((l) => l.id));
    const paths = await memberPaths(ctx.member);
    const seen = new Set<number>();
    return paths.flatMap((p) => [...p.bricks, ...p.kept].filter((b) => b.open && b.moduleId).flatMap((b) => [...b.parts.presentation, ...b.parts.experience, ...b.parts.prolonger]
      .filter((l) => ids.has(l.id) && !seen.has(l.id) && seen.add(l.id))
      .map((l) => ({ key: `experience-${l.id}`, title: l.title, courseTitle: b.name, href: experienceHref(b.moduleId!, l.id) }))));
  }),
});

export function parseResult(raw: string | null) {
  if (!raw) return null;
  try { return resultSchema.parse(JSON.parse(raw)); } catch { return null; }
}
