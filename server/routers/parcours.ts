import { TRPCError } from "@trpc/server";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../queries/connection";
import { courseLessons, lessonProgress, methodModules } from "../../db/schema";
import { createRouter, procFor } from "../middleware";
import { EXERCISES, MAX_STATE_BYTES, constellationSummary, exerciseItems, exerciseSrc, exerciseTitle, saveExerciseItems } from "../lib/exerciseHost";

const proc = procFor("course.use");
const exerciseKey = z.string().max(40);
/** Un exercice du code ou importé depuis le Studio : son titre, sinon « introuvable ». */
async function known(key: string): Promise<{ key: string; title: string }> {
  const title = await exerciseTitle(key);
  if (!title) throw new TRPCError({ code: "NOT_FOUND", message: "Cet exercice n’existe pas." });
  return { key, title };
}

/** Mon parcours : le tableau de bord et les exercices intégrés (la constellation de valeurs…). */
export const parcoursRouter = createRouter({
  /** Ouvrir un exercice : son titre et l'adresse signée de sa page isolée. */
  exercise: proc.input(z.object({ key: exerciseKey })).query(async ({ ctx, input }) => {
    const { key, title } = await known(input.key);
    const src = exerciseSrc(key, ctx.memberId);
    if (!src) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Les exercices ne sont pas encore activés : la clé de chiffrement manque sur le serveur." });
    const { updatedAt } = await exerciseItems(ctx.memberId, key);
    return { key, title, src, updatedAt };
  }),

  /** Ce que l'exercice garde : chiffré pour le seul membre. */
  saveExercise: proc
    .input(z.object({ key: exerciseKey, items: z.record(z.string().max(80), z.string().max(MAX_STATE_BYTES)), base: z.date().nullable() }))
    .mutation(async ({ ctx, input }) => {
      const { key } = await known(input.key);
      const entries = Object.entries(input.items);
      const size = entries.reduce((n, [k, v]) => n + k.length + v.length, 0);
      if (entries.length > 20 || size > MAX_STATE_BYTES) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "Ces réponses sont trop volumineuses pour être enregistrées." });
      const r = await saveExerciseItems(ctx.memberId, key, input.items, input.base);
      if (r === "conflict") throw new TRPCError({ code: "CONFLICT", message: "Cet exercice a été modifié ailleurs (un autre onglet ou un autre appareil)." });
      return { updatedAt: r.updatedAt };
    }),

  /** Le tableau de bord : valeurs clés et besoins (constellation), défis relevés. */
  dashboard: proc.query(async ({ ctx }) => {
    const db = getDb();
    const [constellation, lessons] = await Promise.all([
      // Sans la table (migration 0026 pas encore passée), le reste du tableau de bord s'affiche quand même.
      exerciseItems(ctx.memberId, "constellation").catch(() => ({ items: {} as Record<string, string>, updatedAt: null })),
      db.select({ doneAt: lessonProgress.challengeDoneAt, title: courseLessons.title, lessonId: courseLessons.id, moduleId: methodModules.id, moduleTitle: methodModules.title, moduleName: methodModules.displayName })
        .from(lessonProgress)
        .innerJoin(courseLessons, eq(courseLessons.id, lessonProgress.lessonId))
        .innerJoin(methodModules, eq(methodModules.id, courseLessons.moduleId))
        .where(and(eq(lessonProgress.memberId, ctx.memberId), isNotNull(lessonProgress.challengeDoneAt)))
        .orderBy(desc(lessonProgress.challengeDoneAt)),
    ]);
    const { values, total } = constellationSummary(constellation.items[EXERCISES.constellation.storageKey]);
    const challenges = lessons.map((l) => ({ title: l.title, where: l.moduleName || l.moduleTitle, doneAt: l.doneAt!, href: `/parcours/experiences/${l.moduleId}/${l.lessonId}` }));
    return {
      values: values.slice(0, 3),
      needs: values.filter((v) => v.need).slice(0, 6).map((v) => ({ value: v.name, need: v.need })),
      valueCount: total,
      constellationAt: constellation.updatedAt,
      challenges: challenges.slice(0, 8),
      challengeCount: challenges.length,
    };
  }),
});
