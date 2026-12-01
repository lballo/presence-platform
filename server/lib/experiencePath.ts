import { and, asc, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { getDb } from "../queries/connection";
import {
  coachingEngagements, coachingMeetings, coachingOffers, coachingPathOpened, courseAssignments, courseEnrollments, courseLessons, courses, lessonProgress, memberTagLinks,
  methodModules, moduleProgress, type Course, type CourseLesson, type Member, type MethodModule,
} from "../../db/schema";
import { courseIsVisible, isAssigned, moduleOpensAt, notionKey, opensPresence } from "./courseAccess";
import { counted, nextBookings } from "./coachingBooking";
import { bookingLinks } from "./coachingSync";
import { exerciseKeyIn, type CourseBlock } from "./courseBlocks";

/**
 * Mon parcours : FORMATIONS → MODULES → EXPÉRIENCES (décision de Laura, 29 nov. 2026).
 * - Une formation est un parcours type : ses modules (les briques), dans l'ordre.
 * - Un membre du réseau suit la formation « Tous les membres » (et celles qu'on lui attribue), au rythme de la formation :
 *   un module par semaine depuis son démarrage, ou tout ouvert (« Accès complet »).
 * - Un coaché suit à la place la formation de son offre, adaptée : les « Modules du parcours » de son inscription,
 *   ouverts selon « Ouverture des expériences » sur l'offre. L'accès s'ouvre avec « Inscription terminée ».
 * - Une brique ouvre ses expériences toutes ensemble : Présentation, L'expérience (la principale), Pour prolonger.
 * La partie pure est testée dans experiencePath.test.ts.
 */

export type Opening = "seance" | "precedente";
export type StepState = "vecue" | "en_cours" | "a_vivre" | "a_venir";
export type PathMode = Opening | "semaine" | "complet";

/** « Après l'expérience précédente » sur l'offre ; sinon, et par défaut, après la séance. */
export const openingMode = (v: string): Opening => (v === "precedente" ? "precedente" : "seance");

type Step = { done: boolean; opened: boolean; hasExperiences: boolean; remembered?: boolean };

const stateOf = (s: Step, open: boolean): StepState => (s.done ? "vecue" : !open ? "a_venir" : s.opened ? "en_cours" : "a_vivre");

/**
 * Coachés : l'ouverture de chaque brique, dans l'ordre du parcours.
 * - après la séance : la brique n s'ouvre une fois la séance n faite (seules les « Séance » terminées comptent,
 *   comme pour le forfait : ni le diagnostic, ni le bilan de mi-parcours, ni le point final) ;
 * - après l'expérience précédente : la première est ouverte, chacune s'ouvre quand la précédente est vécue
 *   (un module sans expérience ne bloque pas la suite).
 * Une brique vécue reste ouverte, comme une brique déjà ouverte une fois (`remembered`) : Laura peut déplacer ou retirer
 * son module, la personne la garde.
 */
export function pathStates(mode: Opening, steps: Step[], sessionsDone: number) {
  return steps.map((s, i) => {
    let open: boolean;
    if (mode === "precedente") {
      const before = steps.slice(0, i).filter((x) => x.hasExperiences);
      open = !before.length || before[before.length - 1].done;
    } else open = sessionsDone >= i + 1;
    open = open || s.done || !!s.remembered;
    return { open: open && s.hasExperiences, state: s.hasExperiences ? stateOf(s, open) : ("a_venir" as StepState), opensAfterSession: mode === "seance" ? i + 1 : null, opensOn: null as Date | null };
  });
}

/**
 * Membres du réseau : le rythme de la formation. « Un module par semaine » : le module n s'ouvre n−1 semaines après le
 * démarrage ; « Accès complet » (ou l'accès complet donné par l'administration) ouvre tout. Sans démarrage, rien n'est ouvert.
 */
export function weeklyStates(o: { rhythm: "hebdo" | "complet"; startedAt: Date | null; fullAccess: boolean }, steps: Step[], now = new Date()) {
  return steps.map((s, i) => {
    const opensOn = o.startedAt && o.rhythm === "hebdo" && !o.fullAccess ? moduleOpensAt(o.startedAt, i + 1) : null;
    const open = !!o.startedAt && (o.rhythm === "complet" || o.fullAccess || !opensOn || opensOn <= now || s.done);
    return { open: open && s.hasExperiences, state: s.hasExperiences ? stateOf(s, open) : ("a_venir" as StepState), opensAfterSession: null as number | null, opensOn: open ? null : opensOn };
  });
}

export const PARTS = ["presentation", "experience", "prolonger"] as const;
export type Part = (typeof PARTS)[number];
export const isPart = (v: string): v is Part => (PARTS as readonly string[]).includes(v);

/**
 * L'ordre des leçons d'un module (refonte du 30 nov. 2026) : l'« Ordre » de Notion, en entiers (1, 2, 3…), puis la date
 * d'entrée. La « Partie de l'expérience » ne compte plus : chaque leçon est une page à elle.
 */
export function brickOrder<T extends Pick<CourseLesson, "position" | "id">>(list: T[]): T[] {
  return [...list].sort((a, b) => a.position - b.position || a.id - b.id);
}

/** Ce que l'on vit au cœur de la brique, pour sa carte : « Exercice interactif », « Test »… */
export function pieceLabel(lesson: (Pick<CourseLesson, "type" | "testUrl" | "videoUrl" | "content"> & { exerciseKey?: string }) | undefined): string {
  if (!lesson) return "";
  const blocks = Object.values(lesson.content.rubrics ?? {}).flat() as CourseBlock[];
  const links = blocks.flatMap((b) => (b.type === "link" ? [b.url] : []));
  if (lesson.exerciseKey || exerciseKeyIn(blocks)) return "Exercice interactif";
  if (lesson.testUrl || lesson.type === "test") return "Test";
  if (links.some((u) => /\/parcours\/entrainement/.test(u))) return "Entraînement direct";
  if (links.some((u) => /\/parcours\/analyse-video/.test(u))) return "Analyse vidéo";
  return { contenu: "Lecture", video: "Vidéo", exercice: "Exercice", test: "Test", defi: "Défi dans le réseau" }[lesson.type];
}

/**
 * L'encadré de présentation d'une brique : « Ce que vous allez vivre », « Vous repartez avec » et la durée, pris dans
 * la première expérience principale qui les remplit ; à défaut, sur la fiche du module.
 */
export function brickSummary(module: Pick<MethodModule, "minutes">, mains: Pick<CourseLesson, "steps" | "takeaway" | "durationMin">[]) {
  const main = mains.find((l) => stepsOf(l.steps).length || l.takeaway.trim());
  return { steps: main ? stepsOf(main.steps) : [], takeaway: main ? main.takeaway.trim() : "", minutes: (main ?? mains[0])?.durationMin ?? module.minutes };
}

/** « Ce que vous allez vivre » : une étape par ligne, puces retirées. */
export const stepsOf = (s: string) => s.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, "").trim()).filter(Boolean);

/** Le nom d'une brique pour la personne : son « Nom affiché », sinon le nom du module (jamais son code). */
export const brickName = (m: Pick<MethodModule, "displayName" | "title">) => m.displayName || m.title;

/* ───────────── Lecture ───────────── */

const engagementRows = (where: SQL) => getDb().select({ e: coachingEngagements, offer: coachingOffers }).from(coachingEngagements)
  .leftJoin(coachingOffers, eq(coachingOffers.id, coachingEngagements.offerId))
  .where(and(where, isNull(coachingEngagements.archivedAt)))
  .orderBy(asc(coachingEngagements.startsOn), asc(coachingEngagements.id));

/** Les modules demandés, leurs expériences publiées et, pour un membre, sa progression. */
async function loadBricks(moduleIds: string[], memberId: number | null) {
  const db = getDb();
  const keys = new Set(moduleIds.map(notionKey));
  const modules = (await db.select().from(methodModules).where(isNull(methodModules.archivedAt))).filter((m) => keys.has(notionKey(m.notionPageId)));
  const lessons = modules.length ? await db.select().from(courseLessons)
    .where(and(inArray(courseLessons.moduleId, modules.map((m) => m.id)), eq(courseLessons.status, "publie"), isNull(courseLessons.archivedAt)))
    .orderBy(asc(courseLessons.position), asc(courseLessons.id)) : [];
  const [mProgress, lProgress] = await Promise.all([
    memberId && modules.length ? db.select().from(moduleProgress).where(and(eq(moduleProgress.memberId, memberId), inArray(moduleProgress.moduleId, modules.map((m) => m.id)))) : [],
    memberId && lessons.length ? db.select().from(lessonProgress).where(and(eq(lessonProgress.memberId, memberId), inArray(lessonProgress.lessonId, lessons.map((l) => l.id)))) : [],
  ]);
  return { byKey: new Map(modules.map((m) => [notionKey(m.notionPageId), m])), lessons, mProgress, lProgress };
}

type Loaded = Awaited<ReturnType<typeof loadBricks>>;
type StepInfo = Step & { id: string; mod: MethodModule | undefined };
type StateOf = ReturnType<typeof pathStates>[number];

function stepFor(id: string, l: Loaded, remembered = new Set<string>()): StepInfo {
  const mod = l.byKey.get(notionKey(id));
  const p = mod ? l.mProgress.find((x) => x.moduleId === mod.id) : undefined;
  return { id, mod, done: !!p?.completedAt, opened: !!p?.openedAt, hasExperiences: !!mod && l.lessons.some((x) => x.moduleId === mod.id), remembered: remembered.has(notionKey(id)) };
}

/** Une brique telle que la carte du chemin et la page de la brique la montrent. */
function brickView(st: StepInfo, i: number, state: StateOf, l: Loaded, extra: { added?: boolean } = {}) {
  const m = st.mod;
  const own = m ? brickOrder(l.lessons.filter((x) => x.moduleId === m.id)) : [];
  const done = (id: number) => !!l.lProgress.find((x) => x.lessonId === id)?.completedAt;
  const part = (k: Part) => own.filter((x) => x.experiencePart === k).map((x) => ({ id: x.id, title: x.title, type: x.type, minutes: x.durationMin, done: done(x.id) }));
  return {
    position: i + 1,
    moduleNotionId: st.id,
    moduleId: m?.id ?? null,
    // Les codes des modules (E1, X2…) restent entre Laura et Présence : la personne voit l'axe et le nom
    module: m ? { axis: m.axis, title: m.title, coverUrl: m.coverUrl, coverCredit: m.coverCredit } : null,
    added: !!extra.added,
    name: m ? brickName(m) : "Expérience",
    intention: m?.intention ?? "",
    minutes: m?.minutes ?? null,
    piece: pieceLabel(own.find((x) => x.experiencePart === "experience")),
    parts: { presentation: part("presentation"), experience: part("experience"), prolonger: part("prolonger") },
    // Les leçons du module, dans l'ordre : classique ou expérience, avec leur durée et ce qui est fait
    lessons: own.map((x) => ({ id: x.id, title: x.title, format: x.format === "classique" ? ("classique" as const) : ("experience" as const), minutes: x.durationMin, done: done(x.id) })),
    doneLessons: own.filter((x) => done(x.id)).length,
    totalLessons: own.length,
    ...state,
  };
}

export type Brick = ReturnType<typeof brickView>;

/** Le résumé commun à tous les parcours : avancement, brique en cours, prochaine ouverture. */
function summary(bricks: Brick[]) {
  const firstClosed = bricks.find((x) => !x.open && x.moduleId && x.totalLessons > 0);
  return {
    done: bricks.filter((x) => x.state === "vecue").length,
    total: bricks.length,
    current: bricks.find((x) => x.state === "en_cours") ?? bricks.find((x) => x.state === "a_vivre") ?? null,
    nextOpening: firstClosed ? { position: firstClosed.position, name: firstClosed.name, afterSession: firstClosed.opensAfterSession, on: firstClosed.opensOn } : null,
  };
}

/** Le parcours d'un coaché : la formation de son offre, adaptée par les « Modules du parcours » de son inscription. */
async function coachingPath({ e, offer }: Awaited<ReturnType<typeof engagementRows>>[number], memberId: number | null) {
  const db = getDb();
  const courseKey = offer?.courseNotionIds?.[0] ? notionKey(offer.courseNotionIds[0]) : "";
  const course = courseKey ? (await db.select().from(courses).where(isNull(courses.archivedAt))).find((c) => notionKey(c.notionPageId) === courseKey) : undefined;
  if (!course) return null; // une offre sans formation n'affiche rien (Suivi coaching le signale)
  const [remembered, meetings, links] = await Promise.all([
    db.select().from(coachingPathOpened).where(eq(coachingPathOpened.engagementId, e.id)),
    db.select().from(coachingMeetings).where(and(eq(coachingMeetings.engagementId, e.id), isNull(coachingMeetings.archivedAt))),
    bookingLinks().catch((): Awaited<ReturnType<typeof bookingLinks>> => ({})),
  ]);
  const known = new Set(remembered.map((r) => notionKey(r.moduleNotionId)));
  const loaded = await loadBricks([...e.moduleNotionIds, ...remembered.map((r) => r.moduleNotionId)], memberId);
  const sessionsDone = meetings.filter(counted).length;
  // La date de la séance n : la n-ième « Séance » du parcours (faite ou planifiée), dans l'ordre
  const seances = meetings.filter((m) => m.kind === "Séance" && m.state !== "Annulé" && m.state !== "Annulée" && m.startsAt).sort((a, b) => +a.startsAt! - +b.startsAt!);
  const mode = openingMode(offer?.experienceOpening ?? "");
  const steps = e.moduleNotionIds.map((id) => stepFor(id, loaded, known));
  const states = pathStates(mode, steps, sessionsDone).map((s) => {
    const seance = s.opensAfterSession ? seances[s.opensAfterSession - 1] : undefined;
    return { ...s, opensOn: !s.open && seance && seance.state !== "Terminé" ? seance.startsAt : null };
  });
  // Ce qui vient de s'ouvrir est retenu : la brique reste ouverte même si son module est retiré ou déplacé plus loin
  const fresh = steps.filter((st, i) => states[i].open && !st.remembered).map((st) => st.id);
  if (fresh.length && opensPresence(e)) await db.insert(coachingPathOpened).values(fresh.map((moduleNotionId) => ({ engagementId: e.id, moduleNotionId }))).onConflictDoNothing();
  const typical = new Set(course.moduleNotionIds.map(notionKey));
  const bricks = steps.map((st, i) => brickView(st, i, states[i], loaded, { added: !typical.has(notionKey(st.id)) }));
  // Retirées du parcours mais déjà ouvertes : toujours accessibles, hors du chemin
  const inPath = new Set(e.moduleNotionIds.map(notionKey));
  const kept = remembered.filter((r) => !inPath.has(notionKey(r.moduleNotionId))).map((r) => stepFor(r.moduleNotionId, loaded, known)).filter((st) => st.hasExperiences)
    .map((st) => brickView(st, -1, { open: true, state: st.done ? "vecue" : st.opened ? "en_cours" : "a_vivre", opensAfterSession: null, opensOn: null }, loaded));
  return {
    key: `c${e.id}`, kind: "coaching" as const, engagementId: e.id as number | null, courseId: course.id,
    title: offer?.title || e.title, tagline: course.tagline, coverUrl: course.coverUrl, mode: mode as PathMode, started: true, sessionsDone,
    bricks, kept, ...summary(bricks),
    booking: nextBookings({ status: e.status, sessionsPlanned: e.sessionsPlanned }, meetings, links)[0]?.url ?? links["Pendant le parcours"] ?? null,
    visible: opensPresence(e), // « Inscription terminée » : sinon la personne ne voit rien
  };
}

/** Le parcours d'un membre du réseau : une formation, au rythme de la formation. */
async function networkPath(course: Course, enrollment: typeof courseEnrollments.$inferSelect | null, memberId: number) {
  const loaded = await loadBricks(course.moduleNotionIds, memberId);
  const steps = course.moduleNotionIds.map((id) => stepFor(id, loaded));
  const states = weeklyStates({ rhythm: course.rhythm, startedAt: enrollment?.startedAt ?? null, fullAccess: !!enrollment?.fullAccessAt }, steps);
  const bricks = steps.map((st, i) => brickView(st, i, states[i], loaded));
  return {
    key: `f${course.id}`, kind: "reseau" as const, engagementId: null as number | null, courseId: course.id,
    title: course.title, tagline: course.tagline, coverUrl: course.coverUrl, mode: (course.rhythm === "complet" || enrollment?.fullAccessAt ? "complet" : "semaine") as PathMode,
    started: !!enrollment, sessionsDone: 0, bricks, kept: [] as Brick[], ...summary(bricks), booking: null as string | null, visible: true,
  };
}

/**
 * Les parcours d'un membre. Un coaché dont l'inscription est terminée suit la formation de son offre, à la place de la
 * formation de base ; sinon, un membre du réseau suit les formations publiées « Tous les membres » et celles qu'on lui
 * attribue. Un compte d'espace personnel seul n'a pas de formation du réseau.
 */
export async function memberPaths(member: Pick<Member, "id" | "accessType" | "role">) {
  const coaching = (await engagementRows(eq(coachingEngagements.memberId, member.id))).filter(({ e }) => opensPresence(e));
  if (coaching.length) return (await Promise.all(coaching.map((row) => coachingPath(row, member.id)))).filter((p) => p !== null);
  if (member.accessType === "individuel" && member.role !== "administrateur") return [];
  const db = getDb();
  const [list, enrollments, assignments, tags] = await Promise.all([
    db.select().from(courses).where(and(eq(courses.status, "publie"), isNull(courses.archivedAt))).orderBy(asc(courses.position), asc(courses.title)),
    db.select().from(courseEnrollments).where(eq(courseEnrollments.memberId, member.id)),
    db.select().from(courseAssignments),
    db.select({ tagId: memberTagLinks.tagId }).from(memberTagLinks).where(eq(memberTagLinks.memberId, member.id)),
  ]);
  const tagIds = tags.map((t) => t.tagId);
  const visible = list.filter((c) => {
    const enrollment = enrollments.find((x) => x.courseId === c.id);
    return c.moduleNotionIds.length > 0 && courseIsVisible(c, isAssigned(member, tagIds, assignments.filter((a) => a.courseId === c.id)), !!enrollment?.fullAccessAt);
  });
  return Promise.all(visible.map((c) => networkPath(c, enrollments.find((x) => x.courseId === c.id) ?? null, member.id)));
}

/** Le parcours d'un accompagnement tel que la personne le voit (ou le verrait) : pour la fiche du client dans Suivi coaching. */
export async function engagementPath(engagementId: number) {
  const [row] = await engagementRows(eq(coachingEngagements.id, engagementId));
  return row ? coachingPath(row, row.e.memberId) : null;
}

export type MemberPath = NonNullable<Awaited<ReturnType<typeof coachingPath>>> | Awaited<ReturnType<typeof networkPath>>;

/** Où se trouve une brique (un module) dans les parcours du membre : ouverte de préférence. */
export async function brickFor(member: Pick<Member, "id" | "accessType" | "role">, moduleId: number) {
  let found: { path: MemberPath; brick: Brick } | null = null;
  for (const path of await memberPaths(member)) {
    const brick = path.bricks.find((b) => b.moduleId === moduleId) ?? path.kept.find((b) => b.moduleId === moduleId);
    if (brick && (brick.open || !found)) found = { path, brick };
    if (found?.brick.open) break;
  }
  return found;
}

/** La formation de l'offre d'une inscription : ses modules, dans l'ordre (le pré-remplissage du parcours d'un coaché). */
export async function offerFormationModules(offer: { courseNotionIds: string[] } | null | undefined): Promise<string[]> {
  const key = offer?.courseNotionIds?.[0] ? notionKey(offer.courseNotionIds[0]) : "";
  if (!key) return [];
  const course = (await getDb().select().from(courses).where(isNull(courses.archivedAt))).find((c) => notionKey(c.notionPageId) === key);
  return course?.moduleNotionIds ?? [];
}
