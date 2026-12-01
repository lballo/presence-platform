import { z } from "zod";
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { createRouter, procFor } from "../middleware";
import { getDb } from "../queries/connection";
import { courseEnrollments, courseLessons, courses, events, lessonComments, members, methodModules, workflows } from "../../db/schema";
import { notionKey } from "../lib/courseAccess";
import { brickName } from "../lib/experiencePath";
import { salesSince, stripeReady } from "../lib/stripe";
import { allExercises, loadExercises } from "../lib/exerciseList";
import { initialsOf } from "../lib/format";
import { workflowOverview } from "../lib/workflows";
import { listMailTypes, MAIL_STATUSES, writeMailType } from "../lib/mailTypes";
import { getPage, notionMessage } from "../lib/notion";
import { logAdmin } from "../lib/adminLog";
import { emailReady } from "../lib/email";
import { TRPCError } from "@trpc/server";

/**
 * L'Espace créatrice (maquette de Laura, 30 nov. 2026) : le tableau de bord et les commentaires à lire.
 * Réservé à l'administration, comme le reste de l'espace créateur (droit « course.build »).
 */
const proc = procFor("course.build");
const PILLARS = ["Enracinement", "Souveraineté", "Singularité", "Expression"] as const;
// Une leçon de test ou d'essai restée dans un module : à vérifier avant que les membres la voient
const TEST_TITLE = /\b(test|tests|essai|exemple|exemle|brouillon|todo)\b/i;

const monthStart = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
};

/** Les commentaires de membres que Laura n'a ni lus ni reçus d'une réponse. */
async function unreadComments(limit: number) {
  const db = getDb();
  const where = and(isNull(lessonComments.readByCoachAt), isNull(lessonComments.deletedAt), ne(members.role, "administrateur"));
  const [rows, [{ n }]] = await Promise.all([
    db.select({ c: lessonComments, firstName: members.firstName, lastName: members.lastName, lessonTitle: courseLessons.title, moduleId: courseLessons.moduleId, code: methodModules.code, moduleTitle: methodModules.title, displayName: methodModules.displayName })
      .from(lessonComments).innerJoin(members, eq(members.id, lessonComments.memberId)).innerJoin(courseLessons, eq(courseLessons.id, lessonComments.lessonId))
      .leftJoin(methodModules, eq(methodModules.id, courseLessons.moduleId)).where(where).orderBy(desc(lessonComments.createdAt)).limit(limit),
    db.select({ n: sql<number>`count(*)::int` }).from(lessonComments).innerJoin(members, eq(members.id, lessonComments.memberId)).where(where),
  ]);
  return {
    total: n,
    items: rows.map((r) => ({
      id: r.c.id, lessonId: r.c.lessonId, moduleId: r.moduleId, body: r.c.body, createdAt: r.c.createdAt, privateToCoach: r.c.privateToCoach, isReply: !!r.c.parentId,
      author: `${r.firstName} ${r.lastName.slice(0, 1)}.`.trim(), initials: initialsOf(r.firstName, r.lastName),
      where: [r.code, r.lessonTitle].filter(Boolean).join(" · "), read: false,
    })),
  };
}

export const creatriceRouter = createRouter({
  /**
   * E-mails automatiques : les relances de l'application (base Présence) et les mails du parcours d'entrée (Notion,
   * « Mails types », envoyés par n8n). Une base Notion illisible n'empêche pas d'afficher les relances.
   */
  mails: proc.query(async () => {
    const flows = await workflowOverview();
    let notion: Awaited<ReturnType<typeof listMailTypes>> = [];
    let notionError = "";
    try { notion = await listMailTypes(); } catch (e) { notionError = notionMessage(e); }
    return { flows, notion, notionError, emailReady: emailReady() };
  }),

  /** Un mail du parcours d'entrée : objet, corps et statut, dans sa page Notion. Refusé si la page a changé entre-temps. */
  saveMailType: proc.input(z.object({ pageId: z.string().min(8).max(64), editedAt: z.string().max(40), subject: z.string().trim().min(1, "Indiquez l’objet de l’e-mail.").max(300), body: z.string().trim().min(1, "Écrivez le texte de l’e-mail.").max(6000), status: z.enum(MAIL_STATUSES) })).mutation(async ({ ctx, input }) => {
    try {
      const page = await getPage(input.pageId);
      if (page.last_edited_time !== input.editedAt) throw new TRPCError({ code: "CONFLICT", message: "Ce mail a été modifié dans Notion entre-temps : rechargez la page." });
      await writeMailType(input.pageId, input);
    } catch (e) {
      if (e instanceof TRPCError) throw e;
      throw new TRPCError({ code: "BAD_GATEWAY", message: notionMessage(e) });
    }
    await logAdmin(ctx.member, { action: "Mail type modifié (Notion)", targetType: "relance", label: input.subject.slice(0, 120), detail: input.status });
    return { ok: true };
  }),

  /** Le tableau de bord : le contenu, les membres, ce qui attend Laura, la semaine, les piliers, les e-mails actifs. */
  dashboard: proc.query(async () => {
    const db = getDb();
    const since = monthStart();
    const now = new Date();
    const week = new Date(now.getTime() + 7 * 86400000);
    const [courseRows, moduleRows, lessonRows, [people], comments, upcoming, mails, weekly] = await Promise.all([
      db.select({ id: courses.id, title: courses.title, status: courses.status, rhythm: courses.rhythm, moduleNotionIds: courses.moduleNotionIds }).from(courses).where(isNull(courses.archivedAt)),
      db.select().from(methodModules).where(isNull(methodModules.archivedAt)).orderBy(asc(methodModules.code)),
      db.select({ id: courseLessons.id, moduleId: courseLessons.moduleId, title: courseLessons.title, status: courseLessons.status }).from(courseLessons).where(isNull(courseLessons.archivedAt)),
      db.select({
        active: sql<number>`count(*) filter (where ${members.status} = 'actif')::int`,
        fresh: sql<number>`count(*) filter (where ${members.status} = 'actif' and ${members.createdAt} >= ${since.toISOString()})::int`,
      }).from(members).where(isNull(members.deletedAt)),
      unreadComments(5),
      db.select({ id: events.id, title: events.title, startsAt: events.startsAt }).from(events).where(and(gte(events.startsAt, now), lt(events.startsAt, week), isNull(events.cancelledAt))).orderBy(asc(events.startsAt)).limit(6),
      db.select({ key: workflows.key, name: workflows.name }).from(workflows).where(and(eq(workflows.active, true), eq(workflows.emailEnabled, true))).orderBy(asc(workflows.name)),
      // Les formations au rythme d'un module par semaine qui ont des participants en cours : un module s'y ouvre chaque semaine
      db.select({ id: courses.id, title: courses.title }).from(courses).innerJoin(courseEnrollments, eq(courseEnrollments.courseId, courses.id))
        .where(and(eq(courses.rhythm, "hebdo"), eq(courses.status, "publie"), isNull(courses.archivedAt), isNull(courseEnrollments.finishedAt), isNull(courseEnrollments.fullAccessAt))).groupBy(courses.id, courses.title),
    ]);

    const inCourse = (m: { notionPageId: string }) => courseRows.filter((c) => c.moduleNotionIds.some((id) => notionKey(id) === notionKey(m.notionPageId)));
    const lessonsOf = (id: number) => lessonRows.filter((l) => l.moduleId === id);
    const label = (m: (typeof moduleRows)[number]) => [m.code, brickName(m)].filter(Boolean).join(" · ");

    // Contenu à compléter : modules sans expérience, modules hors formation, leçons d'essai ou en double
    const todo: { label: string; note: string; tone: "red" | "muted"; moduleId: number; lessonId?: number }[] = [];
    for (const m of moduleRows) {
      const empty = lessonsOf(m.id).length === 0;
      const orphan = inCourse(m).length === 0;
      if (empty) todo.push({ label: label(m), note: orphan ? "Ni expérience ni formation" : "Aucune expérience", tone: "red", moduleId: m.id });
      else if (orphan) todo.push({ label: label(m), note: "Dans aucune formation", tone: "muted", moduleId: m.id });
    }
    for (const m of moduleRows) {
      const own = lessonsOf(m.id);
      const seen = new Set<string>();
      for (const l of own) {
        const key = l.title.trim().toLowerCase();
        if (TEST_TITLE.test(l.title)) todo.push({ label: `« ${l.title} » ${l.status === "publie" ? "publiée" : "en brouillon"} dans ${m.code || brickName(m)}`, note: "À vérifier", tone: "muted", moduleId: m.id, lessonId: l.id });
        else if (seen.has(key)) todo.push({ label: `« ${l.title} » en double dans ${m.code || brickName(m)}`, note: "À vérifier", tone: "muted", moduleId: m.id, lessonId: l.id });
        seen.add(key);
      }
    }

    // Cette semaine : l'ouverture du lundi (formations hebdomadaires en cours) et les événements du réseau
    const monday = new Date(now);
    monday.setDate(now.getDate() + ((8 - now.getDay()) % 7 || 7));
    monday.setHours(8, 0, 0, 0);
    const thisWeek = [
      ...(weekly.length ? [{ at: monday, label: `Nouveau module ouvert dans ${weekly.map((c) => c.title).join(" et ")}`, kind: "module" as const }] : []),
      ...upcoming.map((e) => ({ at: e.startsAt, label: e.title, kind: "evenement" as const })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime());

    let sales: { count: number; amount: number; currency: string } | null = null;
    let salesError = "";
    if (stripeReady()) {
      try { sales = await salesSince(since); } catch (e) { salesError = e instanceof Error ? e.message : "Stripe ne répond pas."; }
    }

    const published = lessonRows.filter((l) => l.status === "publie");
    return {
      content: {
        formations: courseRows.filter((c) => c.status === "publie").length,
        modules: moduleRows.length,
        experiences: published.length,
        toComplete: moduleRows.filter((m) => lessonsOf(m.id).length === 0).length,
      },
      people: { active: people.active, fresh: people.fresh, sales, salesReady: stripeReady(), salesError },
      comments,
      todo: todo.slice(0, 12),
      thisWeek,
      pillars: PILLARS.map((p) => {
        const mods = moduleRows.filter((m) => m.axis === p);
        return { name: p, modules: mods.length, experiences: published.filter((l) => mods.some((m) => m.id === l.moduleId)).length };
      }),
      mails: mails.map((w) => w.name),
    };
  }),

  /** La page Commentaires : ceux à lire, ou tous les commentaires récents des membres. */
  comments: proc.input(z.object({ unreadOnly: z.boolean().default(true) })).query(async ({ input }) => {
    if (input.unreadOnly) return unreadComments(100);
    const db = getDb();
    const rows = await db.select({ c: lessonComments, firstName: members.firstName, lastName: members.lastName, role: members.role, lessonTitle: courseLessons.title, moduleId: courseLessons.moduleId, code: methodModules.code })
      .from(lessonComments).innerJoin(members, eq(members.id, lessonComments.memberId)).innerJoin(courseLessons, eq(courseLessons.id, lessonComments.lessonId))
      .leftJoin(methodModules, eq(methodModules.id, courseLessons.moduleId)).where(isNull(lessonComments.deletedAt)).orderBy(desc(lessonComments.createdAt)).limit(100);
    return {
      total: rows.length,
      items: rows.map((r) => ({
        id: r.c.id, lessonId: r.c.lessonId, moduleId: r.moduleId, body: r.c.body, createdAt: r.c.createdAt, privateToCoach: r.c.privateToCoach, isReply: !!r.c.parentId,
        author: r.role === "administrateur" ? `${r.firstName} (vous)` : `${r.firstName} ${r.lastName.slice(0, 1)}.`, initials: initialsOf(r.firstName, r.lastName),
        where: [r.code, r.lessonTitle].filter(Boolean).join(" · "), read: !!r.c.readByCoachAt,
      })),
    };
  }),

  /** La bibliothèque des exercices interactifs (fichiers HTML de Présence) et les leçons qui les utilisent. */
  exercises: proc.query(async () => {
    const db = getDb();
    const used = await db.select({ key: courseLessons.exerciseKey, lessonId: courseLessons.id, lessonTitle: courseLessons.title, moduleId: courseLessons.moduleId, code: methodModules.code, title: methodModules.title, displayName: methodModules.displayName })
      .from(courseLessons).leftJoin(methodModules, eq(methodModules.id, courseLessons.moduleId)).where(and(isNull(courseLessons.archivedAt), ne(courseLessons.exerciseKey, "")));
    await loadExercises();
    return allExercises().map((x) => ({
      key: x.key, title: x.title, imported: x.imported,
      usedIn: used.filter((u) => u.key === x.key).map((u) => ({ lessonId: u.lessonId, moduleId: u.moduleId, label: u.title ? brickName({ title: u.title, displayName: u.displayName ?? "" }) : u.lessonTitle })),
    }));
  }),

  /** « Marquer comme lu » : le commentaire sort de la liste à lire. */
  markRead: proc.input(z.object({ ids: z.array(z.number().int()).min(1).max(200) })).mutation(async ({ input }) => {
    await getDb().update(lessonComments).set({ readByCoachAt: new Date() }).where(and(inArray(lessonComments.id, input.ids), isNull(lessonComments.readByCoachAt)));
    return { ok: true };
  }),
});
