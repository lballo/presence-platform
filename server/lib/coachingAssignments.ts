import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "../queries/connection";
import { courseLessons, courses, courseSections, tests, type CoachingAssignment } from "../../db/schema";
import { EXERCISES, isExerciseKey } from "./exerciseHost";
import { reveal } from "./coachingSync";

/**
 * Les défis et exercices donnés après une séance. Un défi est un texte libre ; un exercice intégré, une leçon
 * ou un test renvoient vers leur page dans Présence. Les textes restent scellés pour l'accompagnement.
 */
export const ASSIGNMENT_KINDS = ["defi", "exercice", "lecon", "test"] as const;
export type AssignmentKind = (typeof ASSIGNMENT_KINDS)[number];
export const isAssignmentKind = (k: string): k is AssignmentKind => (ASSIGNMENT_KINDS as readonly string[]).includes(k);

/** Ce que Laura peut donner : les exercices intégrés, les leçons publiées, les tests publiés. */
export async function assignmentChoices() {
  const db = getDb();
  const [lessonRows, testRows] = await Promise.all([
    db.select({ id: courseLessons.id, title: courseLessons.title, courseId: courses.id, courseTitle: courses.title })
      .from(courseLessons).innerJoin(courseSections, eq(courseSections.id, courseLessons.sectionId)).innerJoin(courses, eq(courses.id, courseSections.courseId))
      .where(and(eq(courseLessons.status, "publie"), isNull(courseLessons.archivedAt), isNull(courseSections.archivedAt), isNull(courses.archivedAt)))
      .orderBy(asc(courses.position), asc(courseSections.position), asc(courseLessons.position)),
    db.select({ id: tests.id, title: tests.title }).from(tests).where(and(eq(tests.status, "publie"), isNull(tests.archivedAt))).orderBy(asc(tests.title)),
  ]);
  return {
    exercises: Object.entries(EXERCISES).map(([key, x]) => ({ ref: key, title: x.title })),
    lessons: lessonRows.map((l) => ({ ref: String(l.id), title: l.title, group: l.courseTitle })),
    tests: testRows.map((t) => ({ ref: String(t.id), title: t.title })),
  };
}

/** Où mène un défi ou un exercice : sa page dans Présence (rien pour un défi libre). */
export async function assignmentLinks(list: Pick<CoachingAssignment, "kind" | "ref">[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const lessonIds = list.filter((a) => a.kind === "lecon" && /^\d+$/.test(a.ref)).map((a) => Number(a.ref));
  const lessons = lessonIds.length ? await getDb().select({ id: courseLessons.id, courseId: courseSections.courseId })
    .from(courseLessons).innerJoin(courseSections, eq(courseSections.id, courseLessons.sectionId)).where(inArray(courseLessons.id, lessonIds)) : [];
  for (const a of list) {
    const key = `${a.kind}:${a.ref}`;
    if (a.kind === "exercice" && isExerciseKey(a.ref)) out.set(key, `/parcours/exercices/${a.ref}`);
    if (a.kind === "test" && /^\d+$/.test(a.ref)) out.set(key, `/parcours/tests/${a.ref}`);
    const l = a.kind === "lecon" ? lessons.find((x) => String(x.id) === a.ref) : undefined;
    if (l) out.set(key, `/parcours/${l.courseId}/lecon/${l.id}`);
  }
  return out;
}

/** Un défi ou un exercice tel que l'écran l'affiche, déchiffré. */
export function assignmentView(a: CoachingAssignment, links: Map<string, string>) {
  return {
    id: a.id, meetingId: a.meetingId, kind: a.kind as AssignmentKind, ref: a.ref,
    title: reveal(a.engagementId, a.titleEnc), details: reveal(a.engagementId, a.detailsEnc),
    href: links.get(`${a.kind}:${a.ref}`) ?? null, dueOn: a.dueOn, sharedAt: a.sharedAt, doneAt: a.doneAt,
    clientNote: reveal(a.engagementId, a.clientNoteEnc), createdAt: a.createdAt,
  };
}
