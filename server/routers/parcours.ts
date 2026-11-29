import { TRPCError } from "@trpc/server";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../queries/connection";
import { courseLessons, courseSections, courses, lessonProgress, sectionProgress } from "../../db/schema";
import { createRouter, procFor } from "../middleware";
import { EXERCISES, MAX_STATE_BYTES, constellationSummary, exerciseItems, exerciseSrc, isExerciseKey, saveExerciseItems } from "../lib/exerciseHost";

const proc = procFor("course.use");
const exerciseKey = z.string().max(40);
function known(key: string): keyof typeof EXERCISES {
  if (!isExerciseKey(key)) throw new TRPCError({ code: "NOT_FOUND", message: "Cet exercice n’existe pas." });
  return key;
}

/** Mon parcours : le tableau de bord et les exercices intégrés (la constellation de valeurs…). */
export const parcoursRouter = createRouter({
  /** Ouvrir un exercice : son titre et l'adresse signée de sa page isolée. */
  exercise: proc.input(z.object({ key: exerciseKey })).query(async ({ ctx, input }) => {
    const key = known(input.key);
    const src = exerciseSrc(key, ctx.memberId);
    if (!src) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Les exercices ne sont pas encore activés : la clé de chiffrement manque sur le serveur." });
    const { updatedAt } = await exerciseItems(ctx.memberId, key);
    return { key, title: EXERCISES[key].title, src, updatedAt };
  }),

  /** Ce que l'exercice garde : chiffré pour le seul membre. */
  saveExercise: proc
    .input(z.object({ key: exerciseKey, items: z.record(z.string().max(80), z.string().max(MAX_STATE_BYTES)), base: z.date().nullable() }))
    .mutation(async ({ ctx, input }) => {
      const key = known(input.key);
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
    const [constellation, lessons, sections] = await Promise.all([
      // Sans la table (migration 0026 pas encore passée), le reste du tableau de bord s'affiche quand même.
      exerciseItems(ctx.memberId, "constellation").catch(() => ({ items: {} as Record<string, string>, updatedAt: null })),
      db.select({ doneAt: lessonProgress.challengeDoneAt, title: courseLessons.title, lessonId: courseLessons.id, sectionTitle: courseSections.title, courseId: courses.id, courseTitle: courses.title })
        .from(lessonProgress)
        .innerJoin(courseLessons, eq(courseLessons.id, lessonProgress.lessonId))
        .innerJoin(courseSections, eq(courseSections.id, courseLessons.sectionId))
        .innerJoin(courses, eq(courses.id, courseSections.courseId))
        .where(and(eq(lessonProgress.memberId, ctx.memberId), isNotNull(lessonProgress.challengeDoneAt)))
        .orderBy(desc(lessonProgress.challengeDoneAt)),
      db.select({ doneAt: sectionProgress.challengeDoneAt, title: courseSections.title, courseId: courses.id, courseTitle: courses.title })
        .from(sectionProgress)
        .innerJoin(courseSections, eq(courseSections.id, sectionProgress.sectionId))
        .innerJoin(courses, eq(courses.id, courseSections.courseId))
        .where(and(eq(sectionProgress.memberId, ctx.memberId), isNotNull(sectionProgress.challengeDoneAt)))
        .orderBy(desc(sectionProgress.challengeDoneAt)),
    ]);
    const { values, total } = constellationSummary(constellation.items[EXERCISES.constellation.storageKey]);
    const challenges = [
      ...lessons.map((l) => ({ title: l.title, where: `${l.courseTitle} · ${l.sectionTitle}`, doneAt: l.doneAt!, href: `/parcours/${l.courseId}/lecon/${l.lessonId}` })),
      ...sections.map((s) => ({ title: s.title, where: s.courseTitle, doneAt: s.doneAt!, href: `/parcours/${s.courseId}` })),
    ].sort((a, b) => b.doneAt.getTime() - a.doneAt.getTime());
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
