import { z } from "zod";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter, procFor } from "../middleware";
import { getDb } from "../queries/connection";
import { commentLikes, courseLessons, honeyLedger, honeyRules, lessonComments, lessonProgress, members, methodModules, type Member } from "../../db/schema";
import { brickFor, brickName, brickOrder } from "../lib/experiencePath";
import { readableLesson } from "../lib/courseState";
import { honeyTotal } from "../lib/honey";
import { notify } from "../lib/notify";
import { initialsOf } from "../lib/format";
import { env } from "../lib/env";

/**
 * « Mon chemin » (refonte du 30 nov. 2026, maquette de Laura) : le plan d'un module, les commentaires de chaque leçon
 * et le miel de la formation. Côté membre on dit « module », jamais « brique ».
 */
const proc = procFor("course.use");
const isAdmin = (m: { role: string }) => m.role === "administrateur";

/** Le barème de la formation, dans l'ordre où « Ce que je retiens » l'affiche. */
const HONEY_ACTIONS = ["experience_vecue", "question_gardee", "defi_releve", "module_termine"] as const;

/** Les commentaires visibles d'une leçon : les privés seulement pour leur auteur et l'administration. */
const visibleTo = (memberId: number, admin: boolean) =>
  admin ? sql`true` : sql`(${lessonComments.privateToCoach} = false or ${lessonComments.memberId} = ${memberId})`;

async function commentCounts(lessonIds: number[], memberId: number, admin: boolean) {
  if (!lessonIds.length) return new Map<number, number>();
  const rows = await getDb().select({ lessonId: lessonComments.lessonId, n: sql<number>`count(*)::int` }).from(lessonComments)
    .where(and(inArray(lessonComments.lessonId, lessonIds), isNull(lessonComments.deletedAt), visibleTo(memberId, admin)))
    .groupBy(lessonComments.lessonId);
  return new Map(rows.map((r) => [r.lessonId, r.n]));
}

/** Une leçon que ce membre peut lire (l'administration lit tout, même hors parcours). */
async function lessonFor(member: Pick<Member, "id" | "role" | "accessType">, lessonId: number) {
  if (isAdmin(member)) {
    const [lesson] = await getDb().select().from(courseLessons).where(and(eq(courseLessons.id, lessonId), isNull(courseLessons.archivedAt))).limit(1);
    if (!lesson) throw new TRPCError({ code: "NOT_FOUND", message: "Cette leçon n’existe plus." });
    return lesson;
  }
  return (await readableLesson(member, lessonId)).lesson;
}

export const cheminRouter = createRouter({
  /**
   * Le plan d'un module : ses leçons numérotées (1, 2, 3…), leur format, leur durée, ce qui est terminé et le nombre de
   * commentaires ; la progression, la formation et le module suivant. L'administration le voit en aperçu.
   */
  module: proc.input(z.object({ moduleId: z.number().int() })).query(async ({ ctx, input }) => {
    const db = getDb();
    const admin = isAdmin(ctx.member);
    const found = await brickFor(ctx.member, input.moduleId);
    if (!found && !admin) throw new TRPCError({ code: "NOT_FOUND", message: "Ce module n’est pas dans votre parcours." });
    if (found && !found.brick.open && !admin) {
      const on = found.brick.opensOn ? ` le ${new Date(found.brick.opensOn).toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "Europe/Paris" })}` : "";
      throw new TRPCError({ code: "FORBIDDEN", message: `Ce module s’ouvrira${on || " bientôt"}.` });
    }
    const [module] = await db.select().from(methodModules).where(and(eq(methodModules.id, input.moduleId), isNull(methodModules.archivedAt))).limit(1);
    if (!module) throw new TRPCError({ code: "NOT_FOUND", message: "Ce module n’existe plus." });
    const lessons = brickOrder(await db.select().from(courseLessons).where(and(eq(courseLessons.moduleId, module.id), eq(courseLessons.status, "publie"), isNull(courseLessons.archivedAt))));
    const ids = lessons.map((l) => l.id);
    const [progress, counts] = await Promise.all([
      ids.length ? db.select().from(lessonProgress).where(and(eq(lessonProgress.memberId, ctx.memberId), inArray(lessonProgress.lessonId, ids))) : [],
      commentCounts(ids, ctx.memberId, admin),
    ]);
    const done = (id: number) => !!progress.find((p) => p.lessonId === id)?.completedAt;
    const { path, brick } = found ?? {};
    const next = path && brick ? path.bricks.slice(brick.position).find((b) => b.moduleId && b.totalLessons > 0) : undefined;
    return {
      preview: !found?.brick.open,
      id: module.id, name: brickName(module), axis: module.axis, intention: module.intention,
      formation: path ? { title: path.title, courseId: path.courseId } : null,
      lessons: lessons.map((l, i) => ({ id: l.id, number: i + 1, title: l.title, format: l.format === "classique" ? ("classique" as const) : ("experience" as const), minutes: l.durationMin, done: done(l.id), comments: counts.get(l.id) ?? 0 })),
      done: lessons.filter((l) => done(l.id)).length,
      next: next ? { moduleId: next.moduleId, name: next.name, open: next.open, opensOn: next.opensOn } : null,
      // « Réserver mon appel de 15 min » : la session exploratoire de Laura
      callUrl: env.calendlyExploUrl || env.calendlyUrl,
    };
  }),

  /** Le miel d'une leçon : le total du membre, le barème, et ce qui est déjà gagné pour cette leçon et son module. */
  honey: proc.input(z.object({ lessonId: z.number().int() })).query(async ({ ctx, input }) => {
    const db = getDb();
    const lesson = await lessonFor(ctx.member, input.lessonId);
    const refs = [`lecon:${lesson.id}`, `module:${lesson.moduleId}`];
    const [rules, earned, total] = await Promise.all([
      db.select().from(honeyRules).where(inArray(honeyRules.action, [...HONEY_ACTIONS])),
      db.select({ action: honeyLedger.action, ref: honeyLedger.ref, amount: honeyLedger.amount }).from(honeyLedger).where(and(eq(honeyLedger.memberId, ctx.memberId), inArray(honeyLedger.action, [...HONEY_ACTIONS]), inArray(honeyLedger.ref, refs))),
      honeyTotal(ctx.memberId),
    ]);
    return {
      total,
      rules: HONEY_ACTIONS.map((action) => {
        const rule = rules.find((r) => r.action === action);
        const got = earned.find((e) => e.action === action && e.ref === (action === "module_termine" ? `module:${lesson.moduleId}` : `lecon:${lesson.id}`));
        return { action, amount: rule?.active ? rule.amount : 0, earned: !!got };
      }),
    };
  }),

  /* ───────────── Commentaires ───────────── */

  /** Les commentaires d'une leçon, réponses sur un niveau. « Récents » ou « Utiles » (les plus aimés d'abord). */
  comments: proc.input(z.object({ lessonId: z.number().int(), sort: z.enum(["recents", "utiles"]).default("recents") })).query(async ({ ctx, input }) => {
    const db = getDb();
    await lessonFor(ctx.member, input.lessonId);
    const admin = isAdmin(ctx.member);
    const rows = await db.select({
      c: lessonComments, firstName: members.firstName, lastName: members.lastName, photoUrl: members.photoUrl, role: members.role,
      likes: sql<number>`(select count(*)::int from ${commentLikes} where ${commentLikes.commentId} = ${lessonComments.id})`,
      liked: sql<boolean>`exists(select 1 from ${commentLikes} where ${commentLikes.commentId} = ${lessonComments.id} and ${commentLikes.memberId} = ${ctx.memberId})`,
    }).from(lessonComments).innerJoin(members, eq(members.id, lessonComments.memberId))
      .where(and(eq(lessonComments.lessonId, input.lessonId), visibleTo(ctx.memberId, admin)))
      .orderBy(desc(lessonComments.createdAt));
    const view = (r: (typeof rows)[number]) => ({
      id: r.c.id, parentId: r.c.parentId, body: r.c.deletedAt ? "" : r.c.body, deleted: !!r.c.deletedAt, private: r.c.privateToCoach, createdAt: r.c.createdAt,
      author: { name: `${r.firstName} ${r.lastName.slice(0, 1)}${r.lastName ? "." : ""}`.trim(), fullName: `${r.firstName} ${r.lastName}`.trim(), initials: initialsOf(r.firstName, r.lastName), photoUrl: r.photoUrl, coach: r.role === "administrateur" },
      mine: r.c.memberId === ctx.memberId, likes: r.likes, liked: r.liked,
    });
    const replies = rows.filter((r) => r.c.parentId && !r.c.deletedAt).map(view).reverse();
    let top = rows.filter((r) => !r.c.parentId).map(view).map((c) => ({ ...c, replies: replies.filter((x) => x.parentId === c.id) }))
      // Un commentaire retiré reste seulement s'il a des réponses, pour garder le fil
      .filter((c) => !c.deleted || c.replies.length);
    if (input.sort === "utiles") top = [...top].sort((a, b) => b.likes - a.likes || +new Date(b.createdAt) - +new Date(a.createdAt));
    return { comments: top, total: top.filter((c) => !c.deleted).length + top.reduce((n, c) => n + c.replies.length, 0) };
  }),

  /** Publier un commentaire, ou répondre (un seul niveau : répondre à une réponse répond au commentaire d'origine). */
  comment: proc.input(z.object({ lessonId: z.number().int(), parentId: z.number().int().nullable().default(null), body: z.string().trim().min(1).max(4000), privateToCoach: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
    const db = getDb();
    const lesson = await lessonFor(ctx.member, input.lessonId);
    // Commentaires fermés dans le Studio : seule Laura peut encore écrire
    if (!lesson.commentsEnabled && !isAdmin(ctx.member)) throw new TRPCError({ code: "FORBIDDEN", message: "Les commentaires sont fermés pour cette leçon." });
    let parentId: number | null = null;
    let parentAuthor: number | null = null;
    if (input.parentId) {
      const [parent] = await db.select().from(lessonComments).where(and(eq(lessonComments.id, input.parentId), eq(lessonComments.lessonId, lesson.id))).limit(1);
      if (!parent) throw new TRPCError({ code: "NOT_FOUND", message: "Ce commentaire n’existe plus." });
      parentId = parent.parentId ?? parent.id;
      parentAuthor = parent.memberId;
    }
    const [row] = await db.insert(lessonComments).values({ lessonId: lesson.id, memberId: ctx.memberId, parentId, body: input.body, privateToCoach: input.privateToCoach && !parentId,
      readByCoachAt: isAdmin(ctx.member) ? new Date() : null }).returning({ id: lessonComments.id });
    // Laura répond : le commentaire d'origine est lu (il sort de « Commentaires à lire »)
    if (isAdmin(ctx.member) && parentId) await db.update(lessonComments).set({ readByCoachAt: new Date() }).where(and(eq(lessonComments.id, parentId), isNull(lessonComments.readByCoachAt)));
    const who = `${ctx.member.firstName} ${ctx.member.lastName}`.trim();
    const href = `/parcours/modules/${lesson.moduleId}/lecons/${lesson.id}#commentaires`;
    if (parentAuthor && parentAuthor !== ctx.memberId) await notify([parentAuthor], { title: `${who} a répondu à votre commentaire`, body: lesson.title, href });
    if (!isAdmin(ctx.member)) {
      const admins = await db.select({ id: members.id }).from(members).where(and(eq(members.role, "administrateur"), eq(members.status, "actif"), isNull(members.deletedAt)));
      await notify(admins.map((a) => a.id), { title: `${who} a commenté « ${lesson.title} »${input.privateToCoach ? " (pour vous seule)" : ""}`, href });
    }
    return { id: row.id };
  }),

  /** J'aime / je n'aime plus. */
  like: proc.input(z.object({ commentId: z.number().int(), liked: z.boolean() })).mutation(async ({ ctx, input }) => {
    const db = getDb();
    const [c] = await db.select({ lessonId: lessonComments.lessonId }).from(lessonComments).where(and(eq(lessonComments.id, input.commentId), isNull(lessonComments.deletedAt))).limit(1);
    if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Ce commentaire n’existe plus." });
    await lessonFor(ctx.member, c.lessonId);
    if (input.liked) await db.insert(commentLikes).values({ commentId: input.commentId, memberId: ctx.memberId }).onConflictDoNothing();
    else await db.delete(commentLikes).where(and(eq(commentLikes.commentId, input.commentId), eq(commentLikes.memberId, ctx.memberId)));
    return { ok: true };
  }),

  /** Retirer mon commentaire (l'administration peut retirer tous les commentaires). */
  removeComment: proc.input(z.object({ commentId: z.number().int() })).mutation(async ({ ctx, input }) => {
    const db = getDb();
    const where = isAdmin(ctx.member) ? eq(lessonComments.id, input.commentId) : and(eq(lessonComments.id, input.commentId), eq(lessonComments.memberId, ctx.memberId));
    const [row] = await db.update(lessonComments).set({ deletedAt: new Date() }).where(where).returning({ id: lessonComments.id });
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Ce commentaire n’existe plus." });
    return { ok: true };
  }),
});
