import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { getDb } from "../queries/connection";
import {
  coachingEngagements, coachingMeetings, coachingOffers, coachingPathOpened, courseEnrollments, courseLessons, courseSections, courses, lessonProgress, methodModules, sectionProgress,
  type Course, type CourseLesson, type CourseSection, type Member,
} from "../../db/schema";
import { notionKey, opensPresence } from "./courseAccess";
import { counted, nextBookings } from "./coachingBooking";
import { bookingLinks } from "./coachingSync";
import { exerciseKeyIn, type CourseBlock } from "./courseBlocks";
import type { MemberCourse } from "./courseState";

/**
 * Mon parcours en expériences (spécification de Laura, 29 nov. 2026). Le parcours d'un client, ce sont les
 * « Modules du parcours » de son inscription, dans l'ordre. Chaque module est une expérience, vécue dans la
 * section en ligne reliée au module (base Sections). L'accès s'ouvre avec « Inscription terminée » ; l'ouverture
 * de chaque expérience suit « Ouverture des expériences » sur l'offre. La partie pure est testée dans experiencePath.test.ts.
 */

export type Opening = "seance" | "precedente";
export type StepState = "vecue" | "en_cours" | "a_vivre" | "a_venir";

/** « Après l'expérience précédente » sur l'offre ; sinon, et par défaut, après la séance. */
export const openingMode = (v: string): Opening => (v === "precedente" ? "precedente" : "seance");

/**
 * L'ouverture de chaque expérience, dans l'ordre du parcours :
 * - après la séance : l'expérience n s'ouvre une fois la séance n faite (seules les « Séance » terminées comptent,
 *   comme pour le forfait : ni le diagnostic, ni le bilan de mi-parcours, ni le point final) ;
 * - après l'expérience précédente : la première est ouverte, chacune s'ouvre quand la précédente est vécue
 *   (un module sans section en ligne ne bloque pas la suite).
 * Une expérience vécue reste ouverte, comme une expérience déjà ouverte une fois (`remembered`) : Laura peut déplacer
 * ou retirer son module, la personne la garde.
 */
export function pathStates(mode: Opening, steps: { done: boolean; opened: boolean; hasSection: boolean; remembered?: boolean }[], sessionsDone: number) {
  return steps.map((s, i) => {
    let open: boolean;
    if (mode === "precedente") {
      const before = steps.slice(0, i).filter((x) => x.hasSection);
      open = !before.length || before[before.length - 1].done;
    } else open = sessionsDone >= i + 1;
    open = open || s.done || !!s.remembered;
    const state: StepState = s.done ? "vecue" : !open ? "a_venir" : s.opened ? "en_cours" : "a_vivre";
    return { open: open && s.hasSection, state: s.hasSection ? state : "a_venir" as StepState, opensAfterSession: mode === "seance" ? i + 1 : null };
  });
}

type SectionChoice = Pick<CourseSection, "id" | "position" | "experienceName" | "moduleNotionIds"> & { courseNotionId: string; lessonCount: number };

/**
 * La section en ligne d'un module. Un module peut être relié à plusieurs sections : on préfère celle qui porte un
 * « Nom de l'expérience », puis une section d'une formation de l'offre, puis la plus précise (le moins de modules).
 */
export function sectionForModule(moduleId: string, sections: SectionChoice[], offerCourses: Set<string>): SectionChoice | null {
  const key = notionKey(moduleId);
  const list = sections.filter((s) => s.lessonCount > 0 && s.moduleNotionIds.some((m) => notionKey(m) === key));
  const rank = (s: SectionChoice) => [s.experienceName ? 0 : 1, offerCourses.has(notionKey(s.courseNotionId)) ? 0 : 1, s.moduleNotionIds.length, s.position, s.id];
  list.sort((a, b) => { const ra = rank(a), rb = rank(b); for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i]; return 0; });
  return list[0] ?? null;
}

export const PARTS = ["presentation", "experience", "prolonger"] as const;
export type Part = (typeof PARTS)[number];
export const isPart = (v: string): v is Part => (PARTS as readonly string[]).includes(v);

/** Ce que l'on vit au cœur de l'expérience, pour la carte du chemin : « Exercice interactif », « Test »… */
export function pieceLabel(lesson: Pick<CourseLesson, "type" | "testUrl" | "videoUrl" | "content"> | undefined): string {
  if (!lesson) return "";
  const blocks = Object.values(lesson.content.rubrics ?? {}).flat() as CourseBlock[];
  const links = blocks.flatMap((b) => (b.type === "link" ? [b.url] : []));
  if (exerciseKeyIn(blocks)) return "Exercice interactif";
  if (lesson.testUrl || lesson.type === "test") return "Test";
  if (links.some((u) => /\/parcours\/entrainement/.test(u))) return "Entraînement direct";
  if (links.some((u) => /\/parcours\/analyse-video/.test(u))) return "Analyse vidéo";
  return { contenu: "Lecture", video: "Vidéo", exercice: "Exercice", test: "Test", defi: "Défi dans le réseau" }[lesson.type];
}

const lines = (s: string) => s.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, "").trim()).filter(Boolean);

const engagementRows = (where: SQL) => getDb().select({ e: coachingEngagements, offer: coachingOffers }).from(coachingEngagements)
  .leftJoin(coachingOffers, eq(coachingOffers.id, coachingEngagements.offerId))
  .where(and(where, isNull(coachingEngagements.archivedAt)))
  .orderBy(asc(coachingEngagements.startsOn), asc(coachingEngagements.id));

/** Les parcours en expériences d'un membre : un par accompagnement ouvert (« Inscription terminée ») qui a des expériences. */
export async function memberPaths(member: Pick<Member, "id">) {
  const rows = (await engagementRows(eq(coachingEngagements.memberId, member.id))).filter(({ e }) => opensPresence(e));
  return (await buildPaths(rows, member.id)).filter((p) => p.experiences.length > 0 || p.kept.length > 0);
}

/** Le parcours d'un accompagnement tel que la personne le voit (ou le verrait) : pour la fiche du client dans Suivi coaching. */
export async function engagementPath(engagementId: number) {
  const rows = await engagementRows(eq(coachingEngagements.id, engagementId));
  if (!rows.length) return null;
  return (await buildPaths(rows, rows[0].e.memberId))[0] ?? null;
}

async function buildPaths(open: Awaited<ReturnType<typeof engagementRows>>, memberId: number | null) {
  const db = getDb();
  if (!open.length) return [];
  const remembered = await db.select().from(coachingPathOpened).where(inArray(coachingPathOpened.engagementId, open.map(({ e }) => e.id)));
  const moduleKeys = [...new Set([...open.flatMap(({ e }) => e.moduleNotionIds), ...remembered.map((r) => r.moduleNotionId)].map(notionKey))];
  const [modules, sectionRows, meetings, links] = await Promise.all([
    db.select().from(methodModules),
    db.select({ s: courseSections, courseNotionId: courses.notionPageId, course: courses }).from(courseSections)
      .innerJoin(courses, eq(courses.id, courseSections.courseId))
      .where(and(isNull(courseSections.archivedAt), isNull(courses.archivedAt), eq(courses.status, "publie"), sql`${courseSections.moduleNotionIds} <> '[]'::jsonb`)),
    db.select().from(coachingMeetings).where(and(inArray(coachingMeetings.engagementId, open.map(({ e }) => e.id)), isNull(coachingMeetings.archivedAt))),
    bookingLinks().catch((): Awaited<ReturnType<typeof bookingLinks>> => ({})),
  ]);
  const moduleByKey = new Map(modules.filter((m) => moduleKeys.includes(notionKey(m.notionPageId))).map((m) => [notionKey(m.notionPageId), m]));
  const lessons = sectionRows.length ? await db.select().from(courseLessons)
    .where(and(inArray(courseLessons.sectionId, sectionRows.map((r) => r.s.id)), eq(courseLessons.status, "publie"), isNull(courseLessons.archivedAt)))
    .orderBy(asc(courseLessons.position), asc(courseLessons.id)) : [];
  const choices: SectionChoice[] = sectionRows.map(({ s, courseNotionId }) => ({ ...s, courseNotionId, lessonCount: lessons.filter((l) => l.sectionId === s.id).length }));
  const sectionIds = sectionRows.map((r) => r.s.id);
  const [sProgress, lProgress] = await Promise.all([
    memberId && sectionIds.length ? db.select().from(sectionProgress).where(and(eq(sectionProgress.memberId, memberId), inArray(sectionProgress.sectionId, sectionIds))) : [],
    memberId && lessons.length ? db.select().from(lessonProgress).where(and(eq(lessonProgress.memberId, memberId), inArray(lessonProgress.lessonId, lessons.map((l) => l.id)))) : [],
  ]);

  return Promise.all(open.map(async ({ e, offer }) => {
    const offerCourses = new Set((offer?.courseNotionIds ?? []).map(notionKey));
    const offerModules = new Set((offer?.moduleNotionIds ?? []).map(notionKey));
    const own = meetings.filter((m) => m.engagementId === e.id);
    const sessionsDone = own.filter(counted).length;
    // La date de la séance n : la n-ième « Séance » du parcours (faite ou planifiée), dans l'ordre
    const seances = own.filter((m) => m.kind === "Séance" && m.state !== "Annulé" && m.state !== "Annulée" && m.startsAt).sort((a, b) => +a.startsAt! - +b.startsAt!);
    const mode = openingMode(offer?.experienceOpening ?? "");
    const known = new Set(remembered.filter((r) => r.engagementId === e.id).map((r) => notionKey(r.moduleNotionId)));
    const step = (id: string) => {
      const mod = moduleByKey.get(notionKey(id));
      const choice = sectionForModule(id, choices, offerCourses);
      const row = choice ? sectionRows.find((r) => r.s.id === choice.id)! : null;
      const p = row ? sProgress.find((x) => x.sectionId === row.s.id) : undefined;
      return { id, mod, row, p, done: !!p?.completedAt, opened: !!p?.openedAt, hasSection: !!row, remembered: known.has(notionKey(id)) };
    };
    const steps = e.moduleNotionIds.map(step);
    const states = pathStates(mode, steps, sessionsDone);
    // Ce qui vient de s'ouvrir est retenu : l'expérience reste ouverte même si son module est retiré ou déplacé plus loin
    const fresh = steps.filter((st, i) => states[i].open && !st.remembered).map((st) => st.id);
    if (fresh.length && opensPresence(e)) await db.insert(coachingPathOpened).values(fresh.map((moduleNotionId) => ({ engagementId: e.id, moduleNotionId }))).onConflictDoNothing();
    const inPath = new Set(e.moduleNotionIds.map(notionKey));
    const keptSteps = remembered.filter((r) => r.engagementId === e.id && !inPath.has(notionKey(r.moduleNotionId))).map((r) => step(r.moduleNotionId)).filter((st) => st.hasSection);
    const view = (st: ReturnType<typeof step>, i: number, state: ReturnType<typeof pathStates>[number]) => {
      const s = st.row?.s;
      const own = s ? lessons.filter((l) => l.sectionId === s.id) : [];
      const part = (k: Part) => own.filter((l) => l.experiencePart === k).map((l) => ({ id: l.id, title: l.title, type: l.type, minutes: l.durationMin, done: !!lProgress.find((x) => x.lessonId === l.id)?.completedAt }));
      const parts = { presentation: part("presentation"), experience: part("experience"), prolonger: part("prolonger") };
      const seance = state.opensAfterSession ? seances[state.opensAfterSession - 1] : undefined;
      return {
        position: i + 1,
        moduleNotionId: st.id,
        // Les codes des modules (E1, X2…) restent entre Laura et Présence : la personne ne voit que l'axe et le nom
        module: st.mod ? { axis: st.mod.axis, title: st.mod.title } : null,
        added: offerModules.size > 0 && !offerModules.has(notionKey(st.id)), // « Ajoutée pour vous » : hors du parcours type de l'offre
        sectionId: s?.id ?? null,
        courseId: s?.courseId ?? null,
        name: s ? s.experienceName || s.title : st.mod?.title || "Expérience",
        intention: s?.intention ?? "",
        minutes: s?.experienceMinutes ?? null,
        piece: pieceLabel(own.find((l) => l.experiencePart === "experience")),
        parts,
        doneLessons: own.filter((l) => lProgress.find((x) => x.lessonId === l.id)?.completedAt).length,
        totalLessons: own.length,
        ...state,
        opensOn: !state.open && seance && seance.state !== "Terminé" ? seance.startsAt : null,
      };
    };
    const experiences = steps.map((st, i) => view(st, i, states[i]));
    // Retirées du parcours mais déjà ouvertes : toujours accessibles, hors du chemin
    const kept = keptSteps.map((st) => view(st, -1, { open: true, state: st.done ? "vecue" as StepState : st.opened ? "en_cours" as StepState : "a_vivre" as StepState, opensAfterSession: null }));
    const firstClosed = experiences.find((x) => !x.open && x.sectionId);
    const booking = nextBookings({ status: e.status, sessionsPlanned: e.sessionsPlanned }, own, links)[0]?.url ?? links["Pendant le parcours"] ?? null;
    return {
      engagementId: e.id,
      title: offer?.title || e.title,
      mode,
      sessionsDone,
      experiences,
      done: experiences.filter((x) => x.state === "vecue").length,
      total: experiences.length,
      current: experiences.find((x) => x.state === "en_cours") ?? experiences.find((x) => x.state === "a_vivre") ?? null,
      nextOpening: firstClosed ? { position: firstClosed.position, name: firstClosed.name, afterSession: firstClosed.opensAfterSession, on: firstClosed.opensOn } : null,
      kept,
      booking,
      visible: opensPresence(e), // « Inscription terminée » : sinon la personne ne voit rien
    };
  }));
}

export type MemberPath = Awaited<ReturnType<typeof memberPaths>>[number];
export type PathExperience = MemberPath["experiences"][number];

/** Où se trouve une section dans les parcours du membre : la première expérience qui la porte. */
export async function experienceOf(member: Pick<Member, "id">, sectionId: number) {
  for (const path of await memberPaths(member)) {
    const x = path.experiences.find((e) => e.sectionId === sectionId) ?? path.kept.find((e) => e.sectionId === sectionId);
    if (x) return { path, experience: x };
  }
  return null;
}

/**
 * Une expérience ouverte donne accès à ses leçons, même si la formation n'est pas ouverte au membre (ou pas encore
 * à cette semaine-là) : l'état renvoyé a la forme de celui d'une formation, réduit à cette seule section.
 */
export async function pathCourseState(member: Pick<Member, "id">, sectionId: number): Promise<MemberCourse | null> {
  const found = await experienceOf(member, sectionId);
  if (!found?.experience.open) return null;
  const db = getDb();
  const [section] = await db.select().from(courseSections).where(eq(courseSections.id, sectionId)).limit(1);
  const [course]: Course[] = section ? await db.select().from(courses).where(eq(courses.id, section.courseId)).limit(1) : [];
  if (!section || !course) return null;
  const list = await db.select().from(courseLessons).where(and(eq(courseLessons.sectionId, sectionId), eq(courseLessons.status, "publie"), isNull(courseLessons.archivedAt))).orderBy(asc(courseLessons.position), asc(courseLessons.id));
  const [lp, [sp], [enrollment]] = await Promise.all([
    list.length ? db.select().from(lessonProgress).where(and(eq(lessonProgress.memberId, member.id), inArray(lessonProgress.lessonId, list.map((l) => l.id)))) : [],
    db.select().from(sectionProgress).where(and(eq(sectionProgress.memberId, member.id), eq(sectionProgress.sectionId, sectionId))).limit(1),
    db.select().from(courseEnrollments).where(and(eq(courseEnrollments.memberId, member.id), eq(courseEnrollments.courseId, course.id))).limit(1),
  ]);
  const lessons = list.map((l) => {
    const p = lp.find((x) => x.lessonId === l.id);
    return {
      id: l.id, title: l.title, position: l.position, type: l.type, intention: l.intention, durationMin: l.durationMin, hasTest: !!l.testUrl, hasVideo: !!l.videoUrl,
      sectionId: section.id, sectionTitle: section.title, open: true, opensAt: null as Date | null, opened: !!p?.openedAt, done: !!p?.completedAt,
    };
  });
  const entry = {
    id: section.id, title: section.title, position: section.position, intention: section.intention, content: section.content, opensAt: null as Date | null, open: true, opened: !!sp?.openedAt,
    done: !!sp?.completedAt, doneCount: lessons.filter((l) => l.done).length, total: lessons.length,
    challengeDoneAt: sp?.challengeDoneAt ?? null, challengeNoteEnc: sp?.challengeNoteEnc ?? "", lessons,
  };
  return { course, enrollment: enrollment ?? null, sections: [entry], lessons, done: entry.doneCount, total: lessons.length, next: lessons.find((l) => !l.done) ?? null, viaPath: true };
}

export const stepsOf = lines;
