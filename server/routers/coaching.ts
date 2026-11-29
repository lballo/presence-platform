import { z } from "zod";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter, procFor } from "../middleware";
import { getDb } from "../queries/connection";
import { coachingAssignments, coachingEngagements, coachingGoals, coachingJournal, coachingMeetings, coachingNotes, coachingOffers, courseLessons, courses, journalEntries, members, methodModules, workflows, type CoachingEngagement, type CoachingMeeting } from "../../db/schema";
import { publicMember } from "../lib/format";
import { open } from "../lib/privateBox";
import { env } from "../lib/env";
import { notionMessage } from "../lib/notion";
import { bookingLinks, counted, engagementsOf, hide, lastCoachingSync, refreshCoachingIfStale, reveal, saveReport, syncCoaching, syncState, writeModules } from "../lib/coachingSync";
import { notionKey, opensPresence } from "../lib/courseAccess";
import { engagementPath } from "../lib/experiencePath";
import { nextBookings } from "../lib/coachingBooking";
import { awardFor, honeyFor } from "../lib/honey";
import { notify } from "../lib/notify";
import { assignmentChoices, assignmentLinks, assignmentView, isAssignmentKind } from "../lib/coachingAssignments";
import { MIDPOINT, runCoachingMidpoint } from "../lib/coachingMidpoint";
import { satisfactionFor, satisfactionUrl } from "../lib/coachingSatisfaction";

const adminProc = procFor("admin.panel");
const memberProc = procFor("profile.use");

/**
 * Le journal n'est lu pour Laura que si le membre a marqué une réponse « À travailler en coaching » :
 * sans marque, une réponse n'est jamais lue ni déchiffrée pour l'administration.
 */
const isMarked = isNotNull(journalEntries.sharedAt);

const live = (m: CoachingMeeting) => !m.archivedAt;
const upcoming = (meetings: CoachingMeeting[]) => meetings.filter((m) => live(m) && m.state === "Planifié" && m.startsAt && m.startsAt.getTime() >= Date.now() - 3 * 3600 * 1000).sort((a, b) => a.startsAt!.getTime() - b.startsAt!.getTime())[0] ?? null;
const notionUrl = (id: string) => `https://www.notion.so/${id.replace(/-/g, "")}`;

type Step = { key: string; label: string; state: "fait" | "prevu" | "a_venir"; date: Date | null };

/** Les jalons de l'accompagnement, tels que Notion les connaît : diagnostic, séances, mi-parcours, fin de parcours, suivi. */
function milestones(e: CoachingEngagement, meetings: CoachingMeeting[]): Step[] {
  const of = (kind: string): Step["state"] => (meetings.some((m) => m.kind === kind && m.state === "Terminé") ? "fait" : meetings.some((m) => m.kind === kind && m.state === "Planifié") ? "prevu" : "a_venir");
  const dateOf = (kind: string) => meetings.filter((m) => m.kind === kind && m.startsAt && ["Terminé", "Planifié"].includes(m.state)).sort((a, b) => b.startsAt!.getTime() - a.startsAt!.getTime())[0]?.startsAt ?? null;
  const done = meetings.filter(counted).length;
  const planned = e.sessionsPlanned ?? 0;
  return [
    { key: "diagnostic", label: "Diagnostic", state: of("Diagnostic"), date: dateOf("Diagnostic") },
    { key: "seances", label: planned ? `Séances · ${done} sur ${planned}` : `Séances · ${done}`, state: planned && done >= planned ? "fait" : done > 0 ? "prevu" : "a_venir", date: null },
    { key: "mi", label: "Mi-parcours", state: of("Mi-parcours"), date: dateOf("Mi-parcours") },
    { key: "fin", label: "Fin de parcours", state: of("Fin de parcours"), date: dateOf("Fin de parcours") },
    { key: "suivi", label: "Suivi après l’accompagnement", state: of("Suivi après accompagnement"), date: dateOf("Suivi après accompagnement") },
  ];
}

/** Les défis et exercices d'un accompagnement, déchiffrés ; pour le client, seulement ceux que Laura a partagés. */
async function assignmentsOf(engagementId: number, sharedOnly: boolean) {
  const rows = await getDb().select().from(coachingAssignments).where(eq(coachingAssignments.engagementId, engagementId)).orderBy(asc(coachingAssignments.createdAt), asc(coachingAssignments.id));
  const list = sharedOnly ? rows.filter((a) => a.sharedAt) : rows;
  const links = await assignmentLinks(list);
  return list.map((a) => assignmentView(a, links));
}

/**
 * Ce que Laura a déjà donné à la même personne lors de ses autres accompagnements (même compte Présence
 * ou même fiche client dans Notion), le plus récent d'abord : chaque texte reste scellé pour son accompagnement.
 */
async function pastAssignmentsOf(e: CoachingEngagement) {
  const db = getDb();
  const same = [e.memberId ? eq(coachingEngagements.memberId, e.memberId) : undefined, e.clientPageId ? eq(coachingEngagements.clientPageId, e.clientPageId) : undefined].filter((c) => c !== undefined);
  if (!same.length) return [];
  const others = await db.select({ id: coachingEngagements.id, title: coachingEngagements.title }).from(coachingEngagements).where(and(or(...same), ne(coachingEngagements.id, e.id)));
  if (!others.length) return [];
  const rows = await db.select().from(coachingAssignments).where(inArray(coachingAssignments.engagementId, others.map((o) => o.id))).orderBy(desc(coachingAssignments.createdAt));
  const links = await assignmentLinks(rows);
  return rows.map((a) => ({ ...assignmentView(a, links), engagementTitle: others.find((o) => o.id === a.engagementId)?.title ?? "" }));
}

const meetingsOf = (engagementId: number) => getDb().select().from(coachingMeetings).where(and(eq(coachingMeetings.engagementId, engagementId), isNull(coachingMeetings.archivedAt))).orderBy(asc(coachingMeetings.startsAt), asc(coachingMeetings.number));
const goalsOf = (engagementId: number) => getDb().select().from(coachingGoals).where(eq(coachingGoals.engagementId, engagementId)).orderBy(asc(coachingGoals.position), asc(coachingGoals.id));

async function requireEngagement(id: number) {
  const [e] = await getDb().select().from(coachingEngagements).where(and(eq(coachingEngagements.id, id), isNull(coachingEngagements.archivedAt)));
  if (!e) throw new TRPCError({ code: "NOT_FOUND", message: "Cet accompagnement n’est plus dans vos bases Notion." });
  return e;
}

/** Le résumé que voient le client, son tableau de bord et Laura. */
/** Les formations existantes (clé Notion courte), pour savoir si une offre en désigne une. */
const formationKeys = async () => new Set((await getDb().select({ id: courses.notionPageId }).from(courses).where(isNull(courses.archivedAt))).map((c) => notionKey(c.id)));
const hasFormation = (offer: { courseNotionIds: string[] }, keys: Set<string>) => offer.courseNotionIds.some((id) => keys.has(notionKey(id)));

/** La formation d'une offre (« Formations Présence ») : son parcours type. */
async function formationOf(offer: { courseNotionIds: string[] }) {
  const key = offer.courseNotionIds[0] ? notionKey(offer.courseNotionIds[0]) : "";
  if (!key) return null;
  return (await getDb().select().from(courses).where(isNull(courses.archivedAt))).find((c) => notionKey(c.notionPageId) === key) ?? null;
}

function summary(e: CoachingEngagement, meetings: CoachingMeeting[]) {
  const done = meetings.filter(counted).length;
  const next = upcoming(meetings);
  return {
    id: e.id, title: e.title, status: e.status, inscriptionDone: e.inscriptionDone, startsOn: e.startsOn, plannedEndOn: e.plannedEndOn,
    planned: e.sessionsPlanned, done, remaining: e.sessionsPlanned ? Math.max(0, e.sessionsPlanned - done) : null,
    next: next ? { kind: next.kind, number: next.number, startsAt: next.startsAt!, endsAt: next.endsAt } : null,
  };
}

/** Ce que le client voit de son accompagnement (le plus récent). Jamais les notes privées de Laura. */
export async function clientView(memberId: number) {
  const [e] = await engagementsOf(memberId);
  if (!e) return null;
  const [meetings, goals, journal, [member], assignments] = await Promise.all([
    meetingsOf(e.id), goalsOf(e.id),
    getDb().select().from(coachingJournal).where(and(eq(coachingJournal.engagementId, e.id), eq(coachingJournal.memberId, memberId))).orderBy(desc(coachingJournal.createdAt)),
    getDb().select({ accessEndsAt: members.accessEndsAt, firstName: members.firstName }).from(members).where(eq(members.id, memberId)),
    assignmentsOf(e.id, true),
  ]);
  return {
    ...summary(e, meetings),
    accessEndsAt: member?.accessEndsAt ?? null,
    // Le bon rendez-vous selon le moment : diagnostic, séance, bilan de mi-parcours, point final
    bookings: nextBookings(e, meetings, await bookingLinks()),
    bookingHoney: await honeyFor("seance_reservee"),
    milestones: milestones(e, meetings),
    meetings: meetings.filter((m) => m.state !== "Annulée").map((m) => ({ id: m.id, kind: m.kind, number: m.number, state: m.state, startsAt: m.startsAt })),
    goals: goals.map((g) => ({ id: g.id, text: reveal(e.id, g.textEnc), done: !!g.doneAt })),
    reports: meetings.filter((m) => m.reportShared).reverse().map((m) => ({ id: m.id, kind: m.kind, number: m.number, startsAt: m.startsAt, keyPoints: reveal(e.id, m.keyPointsEnc), actions: reveal(e.id, m.actionsEnc) })),
    inspiration: reveal(e.id, e.inspirationEnc),
    // Les défis et exercices partagés par Laura, à relever ; le mot laissé pour Laura
    assignments: assignments.map((a) => ({ id: a.id, kind: a.kind, ref: a.ref, title: a.title, details: a.details, href: a.href, dueOn: a.dueOn, sharedAt: a.sharedAt, doneAt: a.doneAt, clientNote: a.clientNote })),
    defiHoney: await honeyFor("defi_releve"),
    journal: journal.map((j) => ({ id: j.id, text: reveal(e.id, j.textEnc), createdAt: j.createdAt, updatedAt: j.updatedAt })),
    // Le questionnaire de satisfaction, proposé une fois l'accompagnement terminé
    satisfactionUrl: e.status === "Terminé" ? satisfactionUrl(e, member?.firstName) : null,
  };
}

async function myEngagement(memberId: number) {
  const [e] = await engagementsOf(memberId);
  if (!e) throw new TRPCError({ code: "FORBIDDEN", message: "Cet espace est réservé aux clients du coaching individuel." });
  return e;
}

const text = z.string().trim().max(8000);

export const coachingRouter = createRouter({
  /* ───────────── Le client ───────────── */

  // À l'ouverture de Mon coaching : si Notion n'a pas été relu depuis 15 minutes, il l'est d'abord (8 s au plus).
  mine: memberProc.query(async ({ ctx }) => {
    await refreshCoachingIfStale({ waitMs: 8000 }).catch(() => false);
    return clientView(ctx.memberId);
  }),

  /** Le carnet d'introspection, partagé avec Laura. */
  addJournal: memberProc.input(z.object({ text: text.min(1, "Écrivez quelques mots.") })).mutation(async ({ ctx, input }) => {
    const e = await myEngagement(ctx.memberId);
    await getDb().insert(coachingJournal).values({ engagementId: e.id, memberId: ctx.memberId, textEnc: hide(e.id, input.text) });
    return { ok: true };
  }),
  updateJournal: memberProc.input(z.object({ id: z.number().int(), text: text.min(1, "Écrivez quelques mots, ou effacez cette page.") })).mutation(async ({ ctx, input }) => {
    const e = await myEngagement(ctx.memberId);
    const [row] = await getDb().update(coachingJournal).set({ textEnc: hide(e.id, input.text), updatedAt: new Date() }).where(and(eq(coachingJournal.id, input.id), eq(coachingJournal.memberId, ctx.memberId), eq(coachingJournal.engagementId, e.id))).returning({ id: coachingJournal.id });
    if (!row) throw new TRPCError({ code: "NOT_FOUND" });
    return { ok: true };
  }),
  removeJournal: memberProc.input(z.object({ id: z.number().int() })).mutation(async ({ ctx, input }) => {
    await getDb().delete(coachingJournal).where(and(eq(coachingJournal.id, input.id), eq(coachingJournal.memberId, ctx.memberId)));
    return { ok: true };
  }),

  /** « J'ai relevé ce défi » : une seule fois, avec un mot pour Laura si on veut. Rapporte du miel ; Laura est prévenue. */
  doneAssignment: memberProc.input(z.object({ id: z.number().int(), note: z.string().trim().max(4000).default("") })).mutation(async ({ ctx, input }) => {
    const e = await myEngagement(ctx.memberId);
    const db = getDb();
    const [a] = await db.update(coachingAssignments).set({ doneAt: new Date(), clientNoteEnc: hide(e.id, input.note), updatedAt: new Date() })
      .where(and(eq(coachingAssignments.id, input.id), eq(coachingAssignments.engagementId, e.id), isNotNull(coachingAssignments.sharedAt), isNull(coachingAssignments.doneAt)))
      .returning();
    if (!a) throw new TRPCError({ code: "NOT_FOUND", message: "Ce défi n’est plus disponible, ou il est déjà relevé." });
    const gained = await awardFor(ctx.memberId, "defi_releve", `defi:${a.id}`).catch(() => 0);
    const admins = await db.select({ id: members.id }).from(members).where(and(eq(members.role, "administrateur"), eq(members.status, "actif"), isNull(members.deletedAt)));
    const [me] = await db.select({ firstName: members.firstName, lastName: members.lastName }).from(members).where(eq(members.id, ctx.memberId));
    const who = me ? `${me.firstName} ${me.lastName}`.trim() : "Un client";
    await notify(admins.map((x) => x.id), { title: `${who} a relevé un défi ou un exercice${input.note ? " et vous a laissé un mot" : ""}`, href: `/admin/coaching/${e.id}?onglet=client` });
    return { gained };
  }),
  /** Modifier le mot laissé pour Laura sur un défi relevé. */
  noteAssignment: memberProc.input(z.object({ id: z.number().int(), note: z.string().trim().max(4000) })).mutation(async ({ ctx, input }) => {
    const e = await myEngagement(ctx.memberId);
    const [a] = await getDb().update(coachingAssignments).set({ clientNoteEnc: hide(e.id, input.note), updatedAt: new Date() })
      .where(and(eq(coachingAssignments.id, input.id), eq(coachingAssignments.engagementId, e.id), isNotNull(coachingAssignments.doneAt))).returning({ id: coachingAssignments.id });
    if (!a) throw new TRPCError({ code: "NOT_FOUND" });
    return { ok: true };
  }),

  /* ───────────── L'outil de suivi de Laura ───────────── */

  /** Le lien du questionnaire à envoyer au client, et ses réponses (lues dans Notion). */
  satisfaction: adminProc.input(z.object({ id: z.number().int() })).query(async ({ input }) => satisfactionFor(await requireEngagement(input.id))),

  overview: adminProc.query(async () => {
    const db = getDb();
    const [engagements, sync, [model]] = await Promise.all([
      db.select({ e: coachingEngagements, member: members, offer: coachingOffers }).from(coachingEngagements).leftJoin(members, eq(members.id, coachingEngagements.memberId)).leftJoin(coachingOffers, eq(coachingOffers.id, coachingEngagements.offerId)).where(isNull(coachingEngagements.archivedAt)).orderBy(desc(coachingEngagements.startsOn)),
      lastCoachingSync(),
      db.select().from(workflows).where(eq(workflows.key, MIDPOINT)),
    ]);
    const ids = engagements.map((x) => x.e.id);
    const meetings = ids.length ? await db.select().from(coachingMeetings).where(and(inArray(coachingMeetings.engagementId, ids), isNull(coachingMeetings.archivedAt))) : [];
    const memberIds = engagements.map((x) => x.member?.id).filter((x): x is number => !!x);
    const marked = memberIds.length ? await db.select({ memberId: journalEntries.memberId, discussedAt: journalEntries.coachingDiscussedAt }).from(journalEntries).where(and(isMarked, inArray(journalEntries.memberId, memberIds))) : [];
    const formations = await formationKeys();
    return {
      sync: syncState(sync),
      notionReady: !!env.notionToken,
      midpoint: { active: !!model?.active, email: !!model?.emailEnabled },
      // Une offre sans formation (« Formations Présence ») : la personne ne voit aucun parcours, Laura le voit ici
      noFormation: [...new Map(engagements.filter(({ offer }) => offer && !hasFormation(offer, formations)).map(({ offer }) => [offer!.id, offer!.title])).values()],
      clients: engagements.map(({ e, member, offer }) => ({
        ...summary(e, meetings.filter((m) => m.engagementId === e.id)),
        clientName: e.clientName || (member ? `${member.firstName} ${member.lastName}`.trim() : "Client"),
        member: member && !member.deletedAt ? { id: member.id, initials: publicMember(member).initials, photoUrl: member.photoUrl } : null,
        midpointEmailAt: e.midpointEmailAt,
        toDiscuss: member ? marked.filter((x) => x.memberId === member.id && !x.discussedAt).length : 0,
        noFormation: !!offer && !hasFormation(offer, formations),
      })),
    };
  }),

  sync: adminProc.mutation(async () => {
    if (!env.notionToken) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La clé Notion manque sur le serveur." });
    const r = await syncCoaching();
    // Ce que Notion vient d'apprendre peut déclencher l'invitation de mi-parcours, sans attendre le passage régulier
    if (r.ok) await runCoachingMidpoint();
    return r;
  }),

  /** L'e-mail de mi-parcours : automatique par défaut, Laura peut le couper. */
  setMidpointEmail: adminProc.input(z.object({ enabled: z.boolean() })).mutation(async ({ input }) => {
    await getDb().update(workflows).set({ emailEnabled: input.enabled, updatedAt: new Date() }).where(eq(workflows.key, MIDPOINT));
    return { ok: true };
  }),

  /** La fiche d'un accompagnement : tout ce que Laura sait et écrit, notes privées comprises. */
  engagement: adminProc.input(z.object({ id: z.number().int() })).query(async ({ input }) => {
    const db = getDb();
    const e = await requireEngagement(input.id);
    const [meetings, goals, notes, journal, [offer], member, assignments, pastAssignments] = await Promise.all([
      meetingsOf(e.id), goalsOf(e.id),
      db.select().from(coachingNotes).where(eq(coachingNotes.engagementId, e.id)).orderBy(desc(coachingNotes.createdAt)),
      db.select().from(coachingJournal).where(eq(coachingJournal.engagementId, e.id)).orderBy(desc(coachingJournal.createdAt)),
      e.offerId ? db.select().from(coachingOffers).where(eq(coachingOffers.id, e.offerId)) : Promise.resolve([]),
      e.memberId ? db.query.members.findFirst({ where: and(eq(members.id, e.memberId), isNull(members.deletedAt)) }) : Promise.resolve(undefined),
      assignmentsOf(e.id, false),
      pastAssignmentsOf(e),
    ]);
    const marked = member ? await db.select({ e: journalEntries, sectionTitle: methodModules.title }).from(journalEntries)
      .leftJoin(courseLessons, eq(courseLessons.id, journalEntries.lessonId)).leftJoin(methodModules, eq(methodModules.id, courseLessons.moduleId))
      .where(and(eq(journalEntries.memberId, member.id), isMarked)).orderBy(desc(journalEntries.sharedAt)) : [];
    return {
      ...summary(e, meetings),
      clientName: e.clientName || (member ? `${member.firstName} ${member.lastName}`.trim() : "Client"),
      clientEmail: e.clientEmail,
      member: member ? { id: member.id, name: `${member.firstName} ${member.lastName}`.trim(), firstName: member.firstName, initials: publicMember(member).initials, photoUrl: member.photoUrl, jobTitle: member.jobTitle, accessEndsAt: member.accessEndsAt } : null,
      offer: offer ? { title: offer.title, presenceAccess: offer.presenceAccess } : null,
      accessEndsAt: e.accessEndsAt, accessAppliedAt: e.accessAppliedAt, midpointEmailAt: e.midpointEmailAt,
      notionUrl: notionUrl(e.notionPageId),
      milestones: milestones(e, meetings),
      meetings: meetings.map((m) => ({ id: m.id, kind: m.kind, number: m.number, state: m.state, startsAt: m.startsAt, endsAt: m.endsAt, keyPoints: reveal(e.id, m.keyPointsEnc), actions: reveal(e.id, m.actionsEnc), shared: m.reportShared, notionUrl: notionUrl(m.notionPageId) })),
      goals: goals.map((g) => ({ id: g.id, text: reveal(e.id, g.textEnc), done: !!g.doneAt })),
      notes: notes.map((n) => ({ id: n.id, meetingId: n.meetingId, text: reveal(e.id, n.textEnc), createdAt: n.createdAt, updatedAt: n.updatedAt })),
      inspiration: reveal(e.id, e.inspirationEnc),
      assignments,
      pastAssignments,
      journal: journal.map((j) => ({ id: j.id, text: reveal(e.id, j.textEnc), createdAt: j.createdAt })),
      marked: marked.map(({ e: j, sectionTitle }) => ({ id: j.id, courseTitle: j.courseTitle, sectionTitle: sectionTitle ?? "", lessonTitle: j.lessonTitle, question: j.questionText, isNote: j.kind === "reflexion", answer: member ? open(member.id, j.answerEnc) : null, markedAt: j.sharedAt, discussedAt: j.coachingDiscussedAt })),
    };
  }),

  /** Le compte rendu d'une séance : écrit dans la page Notion de la séance ; « partagé », il devient visible du client. */
  saveReport: adminProc.input(z.object({ meetingId: z.number().int(), keyPoints: text, actions: text, shared: z.boolean() })).mutation(async ({ input }) => {
    const [m] = await getDb().select().from(coachingMeetings).where(and(eq(coachingMeetings.id, input.meetingId), isNull(coachingMeetings.archivedAt)));
    if (!m?.engagementId) throw new TRPCError({ code: "NOT_FOUND", message: "Cette séance n’est plus dans Notion." });
    try { await saveReport(m, input); } catch (e) { throw new TRPCError({ code: "BAD_GATEWAY", message: notionMessage(e) }); }
    return { ok: true };
  }),

  addGoal: adminProc.input(z.object({ engagementId: z.number().int(), text: text.min(1) })).mutation(async ({ input }) => {
    const e = await requireEngagement(input.engagementId);
    const goals = await goalsOf(e.id);
    await getDb().insert(coachingGoals).values({ engagementId: e.id, textEnc: hide(e.id, input.text), position: goals.length });
    return { ok: true };
  }),
  updateGoal: adminProc.input(z.object({ id: z.number().int(), text: text.min(1).optional(), done: z.boolean().optional() })).mutation(async ({ input }) => {
    const [g] = await getDb().select().from(coachingGoals).where(eq(coachingGoals.id, input.id));
    if (!g) throw new TRPCError({ code: "NOT_FOUND" });
    await getDb().update(coachingGoals).set({ ...(input.text !== undefined ? { textEnc: hide(g.engagementId, input.text) } : {}), ...(input.done !== undefined ? { doneAt: input.done ? new Date() : null } : {}), updatedAt: new Date() }).where(eq(coachingGoals.id, g.id));
    return { ok: true };
  }),
  removeGoal: adminProc.input(z.object({ id: z.number().int() })).mutation(async ({ input }) => {
    await getDb().delete(coachingGoals).where(eq(coachingGoals.id, input.id));
    return { ok: true };
  }),

  /** Notes privées : chiffrées, jamais montrées au client. */
  addNote: adminProc.input(z.object({ engagementId: z.number().int(), meetingId: z.number().int().nullable().default(null), text: text.min(1) })).mutation(async ({ input }) => {
    const e = await requireEngagement(input.engagementId);
    await getDb().insert(coachingNotes).values({ engagementId: e.id, meetingId: input.meetingId, textEnc: hide(e.id, input.text) });
    return { ok: true };
  }),
  updateNote: adminProc.input(z.object({ id: z.number().int(), text: text.min(1) })).mutation(async ({ input }) => {
    const [n] = await getDb().select().from(coachingNotes).where(eq(coachingNotes.id, input.id));
    if (!n) throw new TRPCError({ code: "NOT_FOUND" });
    await getDb().update(coachingNotes).set({ textEnc: hide(n.engagementId, input.text), updatedAt: new Date() }).where(eq(coachingNotes.id, n.id));
    return { ok: true };
  }),
  removeNote: adminProc.input(z.object({ id: z.number().int() })).mutation(async ({ input }) => {
    await getDb().delete(coachingNotes).where(eq(coachingNotes.id, input.id));
    return { ok: true };
  }),

  /** Pour le client : une inspiration (les défis et exercices ont leur propre liste). */
  setForClient: adminProc.input(z.object({ engagementId: z.number().int(), inspiration: text })).mutation(async ({ input }) => {
    const e = await requireEngagement(input.engagementId);
    await getDb().update(coachingEngagements).set({ inspirationEnc: hide(e.id, input.inspiration), updatedAt: new Date() }).where(eq(coachingEngagements.id, e.id));
    return { ok: true };
  }),

  /** Mes notes pendant la séance : une note privée par séance, enregistrée au fil de l'eau (vide : effacée). */
  saveSessionNote: adminProc.input(z.object({ meetingId: z.number().int(), text: z.string().max(20000) })).mutation(async ({ input }) => {
    const db = getDb();
    const [m] = await db.select().from(coachingMeetings).where(and(eq(coachingMeetings.id, input.meetingId), isNull(coachingMeetings.archivedAt)));
    if (!m?.engagementId) throw new TRPCError({ code: "NOT_FOUND", message: "Cette séance n’est plus dans Notion." });
    const [note] = await db.select().from(coachingNotes).where(and(eq(coachingNotes.engagementId, m.engagementId), eq(coachingNotes.meetingId, m.id))).orderBy(asc(coachingNotes.createdAt), asc(coachingNotes.id)).limit(1);
    const textEnc = hide(m.engagementId, input.text);
    if (!textEnc) { if (note) await db.delete(coachingNotes).where(eq(coachingNotes.id, note.id)); return { savedAt: new Date() }; }
    if (note) await db.update(coachingNotes).set({ textEnc, updatedAt: new Date() }).where(eq(coachingNotes.id, note.id));
    else await db.insert(coachingNotes).values({ engagementId: m.engagementId, meetingId: m.id, textEnc });
    return { savedAt: new Date() };
  }),

  /** Ce que Laura peut donner après une séance : exercices intégrés, leçons et tests publiés. */
  assignmentChoices: adminProc.query(() => assignmentChoices()),

  /* ───────────── Son parcours (point 8) : les modules de la personne, dans l'ordre ───────────── */

  /** La banque de modules, le parcours type de l'offre, celui de la personne, et son chemin tel qu'elle le voit. */
  pathEditor: adminProc.input(z.object({ engagementId: z.number().int() })).query(async ({ input }) => {
    const db = getDb();
    const e = await requireEngagement(input.engagementId);
    const [[offer], modules, path] = await Promise.all([
      e.offerId ? db.select().from(coachingOffers).where(eq(coachingOffers.id, e.offerId)) : Promise.resolve([]),
      db.select().from(methodModules).where(isNull(methodModules.archivedAt)).orderBy(asc(methodModules.code)),
      engagementPath(e.id),
    ]);
    const formation = offer ? await formationOf(offer) : null;
    return {
      modules: modules.map((m) => ({ id: m.notionPageId, code: m.code, axis: m.axis, title: m.title })),
      // Le parcours type : les modules de la formation de l'offre
      typical: formation?.moduleNotionIds ?? [],
      formationTitle: formation?.title ?? "",
      current: e.moduleNotionIds,
      offerTitle: offer?.title ?? "",
      hasMember: !!e.memberId,
      visible: opensPresence(e),
      path,
    };
  }),

  /**
   * Le parcours de la personne, réécrit dans « Modules du parcours » de son inscription Notion (seule écriture du parcours),
   * puis gardé ici sans attendre la prochaine lecture. « Revenir au parcours type » envoie la liste de l'offre.
   */
  savePath: adminProc.input(z.object({ engagementId: z.number().int(), moduleNotionIds: z.array(z.string().min(1).max(64)).max(60) })).mutation(async ({ input }) => {
    const db = getDb();
    const e = await requireEngagement(input.engagementId);
    const bank = new Map((await db.select({ id: methodModules.notionPageId }).from(methodModules).where(isNull(methodModules.archivedAt))).map((m) => [notionKey(m.id), m.id]));
    const ids: string[] = [];
    for (const raw of input.moduleNotionIds) {
      const id = bank.get(notionKey(raw));
      if (!id) throw new TRPCError({ code: "BAD_REQUEST", message: "Un de ces modules n’est plus dans la banque Notion. Rechargez la page." });
      if (!ids.includes(id)) ids.push(id);
    }
    try { await writeModules(e.notionPageId, ids); } catch (err) { throw new TRPCError({ code: "BAD_GATEWAY", message: `Notion n’a pas enregistré le parcours : ${notionMessage(err)}` }); }
    await db.update(coachingEngagements).set({ moduleNotionIds: ids, modulesPrefilledAt: e.modulesPrefilledAt ?? new Date(), updatedAt: new Date() }).where(eq(coachingEngagements.id, e.id));
    return { ok: true, count: ids.length };
  }),

  /** Un défi ou un exercice, pour une séance (ou pour tout l'accompagnement). Invisible du client tant qu'il n'est pas partagé. */
  addAssignment: adminProc.input(z.object({
    engagementId: z.number().int(), meetingId: z.number().int().nullable().default(null),
    kind: z.string(), ref: z.string().max(80).default(""), title: z.string().trim().min(1, "Donnez un titre.").max(300), details: text.default(""),
    dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  })).mutation(async ({ input }) => {
    const e = await requireEngagement(input.engagementId);
    if (!isAssignmentKind(input.kind)) throw new TRPCError({ code: "BAD_REQUEST", message: "Type inconnu." });
    if (input.kind !== "defi" && !input.ref) throw new TRPCError({ code: "BAD_REQUEST", message: "Choisissez l’exercice, l’expérience ou le test." });
    if (input.meetingId) {
      const [m] = await getDb().select({ id: coachingMeetings.id }).from(coachingMeetings).where(and(eq(coachingMeetings.id, input.meetingId), eq(coachingMeetings.engagementId, e.id)));
      if (!m) throw new TRPCError({ code: "BAD_REQUEST", message: "Cette séance n’appartient pas à cet accompagnement." });
    }
    const [row] = await getDb().insert(coachingAssignments).values({
      engagementId: e.id, meetingId: input.meetingId, kind: input.kind, ref: input.kind === "defi" ? "" : input.ref,
      titleEnc: hide(e.id, input.title), detailsEnc: hide(e.id, input.details), dueOn: input.dueOn,
    }).returning({ id: coachingAssignments.id });
    return { id: row.id };
  }),
  updateAssignment: adminProc.input(z.object({ id: z.number().int(), title: z.string().trim().min(1).max(300), details: text, dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() })).mutation(async ({ input }) => {
    const [a] = await getDb().select().from(coachingAssignments).where(eq(coachingAssignments.id, input.id));
    if (!a) throw new TRPCError({ code: "NOT_FOUND" });
    await getDb().update(coachingAssignments).set({ titleEnc: hide(a.engagementId, input.title), detailsEnc: hide(a.engagementId, input.details), dueOn: input.dueOn, updatedAt: new Date() }).where(eq(coachingAssignments.id, a.id));
    return { ok: true };
  }),
  removeAssignment: adminProc.input(z.object({ id: z.number().int() })).mutation(async ({ input }) => {
    await getDb().delete(coachingAssignments).where(eq(coachingAssignments.id, input.id));
    return { ok: true };
  }),

  /** Partager avec la personne les défis et exercices pas encore partagés (d'une séance, ou de tout l'accompagnement). */
  shareAssignments: adminProc.input(z.object({ engagementId: z.number().int(), meetingId: z.number().int().nullable().default(null) })).mutation(async ({ input }) => {
    const e = await requireEngagement(input.engagementId);
    const rows = await getDb().update(coachingAssignments).set({ sharedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(coachingAssignments.engagementId, e.id), isNull(coachingAssignments.sharedAt), input.meetingId ? eq(coachingAssignments.meetingId, input.meetingId) : undefined))
      .returning({ id: coachingAssignments.id });
    if (rows.length && e.memberId) {
      await notify([e.memberId], { title: rows.length > 1 ? `Laura vous a confié ${rows.length} défis ou exercices` : "Laura vous a confié un défi ou un exercice", href: "/parcours/accompagnement" });
    }
    return { shared: rows.length };
  }),

  /** « Abordée en séance », ou de nouveau à aborder. Une réponse que le membre a retirée ne se touche plus. */
  setDiscussed: adminProc.input(z.object({ id: z.number().int(), discussed: z.boolean() })).mutation(async ({ input }) => {
    const [row] = await getDb().update(journalEntries).set({ coachingDiscussedAt: input.discussed ? new Date() : null }).where(and(eq(journalEntries.id, input.id), isMarked)).returning({ id: journalEntries.id });
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Cette réponse n’est plus partagée avec vous." });
    return { ok: true };
  }),
});
