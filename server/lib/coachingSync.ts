import { and, desc, eq, isNull, notInArray } from "drizzle-orm";
import { getDb } from "../queries/connection";
import { coachingEngagements, coachingLinks, coachingMeetings, coachingOffers, coachingSyncRuns, courses, members, type CoachingEngagement } from "../../db/schema";
import { env } from "./env";
import { listPages, NotionError, notionMessage, updatePage, type NotionPage, type NotionProperty } from "./notion";
import { richTextToPlain } from "./notionBlocks";
import { open, seal } from "./privateBox";
import { notionKey, opensPresence } from "./courseAccess";
import { isMoment, type Moment } from "./coachingBooking";
import { awardFor } from "./honey";

/**
 * Le suivi du coaching individuel lit les bases Notion de Laura (Notion fait foi) :
 * Offres Accompagnements, CRM People, Inscriptions et Sessions. Seul le compte rendu d'une séance y est écrit.
 * Un client est relié à sa fiche Présence par l'adresse e-mail du CRM.
 */

const prop = (p: NotionPage, name: string): NotionProperty | undefined => p.properties[name];
const text = (p?: NotionProperty) => richTextToPlain(p?.title ?? p?.rich_text).trim();
const num = (p?: NotionProperty) => p?.number ?? p?.formula?.number ?? p?.rollup?.number ?? null;
const dateOf = (p?: NotionProperty) => p?.date ?? p?.formula?.date ?? p?.rollup?.date ?? null;
const choice = (p?: NotionProperty) => p?.select?.name ?? p?.status?.name ?? "";
const firstRel = (p?: NotionProperty) => p?.relation?.[0]?.id ?? null;
const allRel = (p?: NotionProperty) => (p?.relation ?? []).map((r) => r.id);
/** « Ouverture des expériences » sur l'offre : après la séance (par défaut), ou après l'expérience précédente. */
const openingOf = (name: string) => (/pr[ée]c[ée]dente/i.test(name) ? "precedente" : /s[ée]ance/i.test(name) ? "seance" : "");

/** Les textes d'un accompagnement sont scellés pour lui seul : déplacés, ils deviennent illisibles. */
export const scope = (engagementId: number) => `coaching:${engagementId}`;
export const reveal = (engagementId: number, sealed: string) => (sealed ? open(scope(engagementId), sealed) ?? "" : "");
export const hide = (engagementId: number, plain: string) => (plain.trim() ? seal(scope(engagementId), plain.trim()) : "");

export { counted } from "./coachingBooking";

const ACCESS_MONTHS = 6;
const plusMonths = (d: Date, n: number) => { const x = new Date(d); x.setMonth(x.getMonth() + n); return x; };

/**
 * La fin de l'accompagnement, d'où part la fin d'accès au réseau (6 mois après) : la séance de fin de parcours si elle
 * a eu lieu ; pour un accompagnement « Terminé », sa dernière séance faite (à défaut, la fin prévue) ; sinon la fin
 * prévue, ou la dernière séance faite si elle la dépasse. Une inscription non terminée ou abandonnée n'ouvre aucun accès.
 */
export function accompanimentEnd(e: Pick<CoachingEngagement, "status" | "inscriptionDone" | "plannedEndOn">, meetings: Pick<typeof coachingMeetings.$inferSelect, "kind" | "state" | "startsAt">[]): Date | null {
  if (!opensPresence(e)) return null;
  const done = meetings.filter((m) => m.state === "Terminé" && m.startsAt).sort((a, b) => b.startsAt!.getTime() - a.startsAt!.getTime());
  const final = done.find((m) => m.kind === "Fin de parcours");
  if (final) return final.startsAt;
  const last = done[0]?.startsAt ?? null;
  const planned = e.plannedEndOn ? new Date(`${e.plannedEndOn}T12:00:00Z`) : null;
  if (e.status === "Terminé") return last ?? planned;
  if (!planned) return null; // en cours, sans fin prévue : rien à fixer encore
  return last && last > planned ? last : planned;
}
export const accessEndFor = (end: Date | null) => (end ? plusMonths(end, ACCESS_MONTHS) : null);

let current: Promise<{ ok: boolean; detail: string }> | null = null;

export function syncCoaching(): Promise<{ ok: boolean; detail: string }> {
  current ??= run().finally(() => { current = null; });
  return current;
}

async function run(): Promise<{ ok: boolean; detail: string }> {
  const db = getDb();
  const [runRow] = await db.insert(coachingSyncRuns).values({}).returning();
  const finish = async (ok: boolean, detail: string) => {
    await db.update(coachingSyncRuns).set({ finishedAt: new Date(), status: ok ? "ok" : "erreur", detail }).where(eq(coachingSyncRuns.id, runRow.id));
    return { ok, detail };
  };
  // Une erreur en cours de lecture (base, Notion, donnée inattendue) est notée : sinon la ligne resterait
  // « en cours » pour toujours et l'administration n'en dirait rien.
  try {
    return await read(db, finish);
  } catch (e) {
    console.error("[coaching] lecture de Notion :", e);
    return finish(false, `La lecture de Notion s’est arrêtée en route (${e instanceof Error ? e.message.slice(0, 240) : "erreur inconnue"}). Relancez « Relire Notion » ; si l’erreur revient, transmettez ce message.`);
  }
}

type Finish = (ok: boolean, detail: string) => Promise<{ ok: boolean; detail: string }>;

async function read(db: ReturnType<typeof getDb>, finish: Finish): Promise<{ ok: boolean; detail: string }> {
  let offerPages: NotionPage[], clientPages: NotionPage[], enrollmentPages: NotionPage[], sessionPages: NotionPage[];
  try {
    [offerPages, clientPages, enrollmentPages, sessionPages] = [
      await listPages(env.notionCoachingOffers), await listPages(env.notionCoachingClients),
      await listPages(env.notionCoachingEnrollments), await listPages(env.notionCoachingSessions),
    ];
  } catch (e) {
    // Une base introuvable : c'est l'accès de l'intégration aux bases du coaching qui manque, pas « Formations Présence »
    const missing = e instanceof NotionError && e.status === 404;
    return finish(false, missing
      ? "Notion ne trouve pas une des bases du coaching. Dans Notion, ajoutez la connexion de l’intégration Présence aux bases Offres Accompagnements, CRM People, Inscriptions et Sessions."
      : `${notionMessage(e)} Les bases du coaching : Offres Accompagnements, CRM People, Inscriptions et Sessions.`);
  }

  // Offres
  const offerIds = new Map<string, typeof coachingOffers.$inferSelect>();
  for (const p of offerPages) {
    const formats = (prop(p, "format")?.multi_select ?? []).map((o) => o.name);
    const values = { title: text(prop(p, "Titre")), sessions: num(prop(p, "Nombre de sessions")), individual: !formats.length || formats.includes("individuel"), presenceAccess: !!prop(p, "Accès Présence inclus")?.checkbox, courseNotionIds: allRel(prop(p, "Formations Présence")),
      // Mon parcours : la règle d'ouverture des briques (la formation de l'offre est « Formations Présence »)
      experienceOpening: openingOf(choice(prop(p, "Ouverture des expériences"))),
      archivedAt: null, updatedAt: new Date() };
    const [row] = await db.insert(coachingOffers).values({ notionPageId: p.id, ...values }).onConflictDoUpdate({ target: coachingOffers.notionPageId, set: values }).returning();
    offerIds.set(p.id, row);
  }
  if (offerPages.length) await db.update(coachingOffers).set({ archivedAt: new Date() }).where(and(notInArray(coachingOffers.notionPageId, offerPages.map((p) => p.id)), isNull(coachingOffers.archivedAt)));

  // Le CRM ne sert qu'à relier : rien n'est gardé des personnes sans inscription
  const clients = new Map(clientPages.map((p) => {
    const first = text(prop(p, "Prénom")), last = text(prop(p, "Nom famille"));
    return [p.id, { email: (prop(p, "Email")?.email ?? "").trim().toLowerCase(), name: [first, last].filter(Boolean).join(" ") || text(prop(p, "Person")) }] as const;
  }));
  const people = await db.select({ id: members.id, email: members.email }).from(members).where(isNull(members.deletedAt));
  const memberByEmail = new Map(people.filter((m) => m.email).map((m) => [m.email!.toLowerCase(), m.id]));

  // Inscriptions : les accompagnements individuels seulement
  const kept: string[] = [];
  const byNotion = new Map<string, CoachingEngagement>();
  const before = new Map((await db.select({ notionPageId: coachingEngagements.notionPageId, modulesPrefilledAt: coachingEngagements.modulesPrefilledAt }).from(coachingEngagements)).map((e) => [e.notionPageId, e.modulesPrefilledAt]));
  // Le parcours type d'une offre : les modules de sa formation (« Formations Présence »), dans l'ordre
  const courseModules = new Map((await db.select({ notionPageId: courses.notionPageId, moduleNotionIds: courses.moduleNotionIds }).from(courses).where(isNull(courses.archivedAt))).map((c) => [notionKey(c.notionPageId), c.moduleNotionIds]));
  const formationModules = (offer: { courseNotionIds: string[] } | undefined) => (offer?.courseNotionIds?.[0] ? courseModules.get(notionKey(offer.courseNotionIds[0])) ?? [] : []);
  let unmatched = 0;
  let prefilled = 0;
  const prefillErrors: string[] = [];
  for (const p of enrollmentPages) {
    const offer = offerIds.get(firstRel(prop(p, "Programme")) ?? "");
    if (offer && !offer.individual) continue;
    const client = clients.get(firstRel(prop(p, "Client")) ?? "");
    const memberId = client?.email ? memberByEmail.get(client.email) ?? null : null;
    if (!memberId) unmatched++;
    const values = {
      memberId, clientPageId: firstRel(prop(p, "Client")) ?? "", clientName: client?.name ?? "", clientEmail: client?.email ?? "",
      offerId: offer?.id ?? null, title: offer?.title || text(prop(p, "Titre")),
      // « Statut coaching » (ancien nom : « Statut ») : la vie de l'accompagnement
      status: choice(prop(p, "Statut coaching") ?? prop(p, "Statut")),
      inscriptionDone: !!prop(p, "Inscription terminée")?.checkbox,
      startsOn: dateOf(prop(p, "Date début"))?.start.slice(0, 10) ?? null, plannedEndOn: dateOf(prop(p, "Date de fin prévue"))?.start.slice(0, 10) ?? null,
      sessionsPlanned: num(prop(p, "Séances prévues")) ?? num(prop(p, "Nombre de sessions")) ?? offer?.sessions ?? null,
      ...(await prefillModules(p, before.get(p.id) ?? null, formationModules(offer), () => prefilled++, (m) => prefillErrors.push(m))),
      notionEditedAt: new Date(p.last_edited_time), archivedAt: null, updatedAt: new Date(),
    };
    const [row] = await db.insert(coachingEngagements).values({ notionPageId: p.id, ...values }).onConflictDoUpdate({ target: coachingEngagements.notionPageId, set: values }).returning();
    kept.push(p.id);
    byNotion.set(p.id, row);
  }
  await db.update(coachingEngagements).set({ archivedAt: new Date() }).where(and(kept.length ? notInArray(coachingEngagements.notionPageId, kept) : undefined, isNull(coachingEngagements.archivedAt)));

  // Séances : par leur inscription, ou à défaut par la personne (son accompagnement le plus récent)
  const latestByClient = new Map<string, CoachingEngagement>();
  for (const e of [...byNotion.values()].sort((a, b) => (a.startsOn ?? "").localeCompare(b.startsOn ?? ""))) latestByClient.set(e.clientPageId, e);
  const existing = new Map((await db.select().from(coachingMeetings)).map((m) => [m.notionPageId, m]));
  const seen: string[] = [];
  for (const p of sessionPages) {
    const engagement = byNotion.get(firstRel(prop(p, "Inscription")) ?? "") ?? latestByClient.get(firstRel(prop(p, "Personne")) ?? "");
    if (!engagement) continue;
    seen.push(p.id);
    const before = existing.get(p.id);
    const edited = new Date(p.last_edited_time);
    // Rien n'a bougé dans Notion : pas de nouveau chiffrement à chaque passage
    if (before && before.engagementId === engagement.id && before.notionEditedAt?.getTime() === edited.getTime() && !before.archivedAt) continue;
    const when = dateOf(prop(p, "Date de la session"));
    const values = {
      engagementId: engagement.id, number: num(prop(p, "N°Session")), kind: choice(prop(p, "Type de session")), state: choice(prop(p, "État")) || "Non planifié",
      startsAt: when ? new Date(when.start) : null, endsAt: when?.end ? new Date(when.end) : null,
      keyPointsEnc: hide(engagement.id, text(prop(p, "Points clés travaillés"))), actionsEnc: hide(engagement.id, text(prop(p, "Actions pour le client"))),
      reportShared: !!prop(p, "Compte rendu validé")?.checkbox, notionEditedAt: edited, archivedAt: null, updatedAt: new Date(),
    };
    await db.insert(coachingMeetings).values({ notionPageId: p.id, ...values }).onConflictDoUpdate({ target: coachingMeetings.notionPageId, set: values });
    // Réserver sa prochaine séance (diagnostic, séance, bilan…) rapporte du miel, une fois par rendez-vous :
    // quand la séance apparaît « Planifié », à venir, pour un client dont l'inscription est terminée.
    if (values.state === "Planifié" && values.startsAt && values.startsAt > new Date() && engagement.memberId && opensPresence(engagement)) {
      await awardFor(engagement.memberId, "seance_reservee", `rdv:${p.id}`).catch(() => 0);
    }
  }
  await db.update(coachingMeetings).set({ archivedAt: new Date() }).where(and(seen.length ? notInArray(coachingMeetings.notionPageId, seen) : undefined, isNull(coachingMeetings.archivedAt)));

  const linksNote = await readLinks();
  const extended = await applyAccess([...byNotion.values()]);
  const parts = [`${byNotion.size} accompagnement${byNotion.size > 1 ? "s" : ""}`, `${seen.length} séance${seen.length > 1 ? "s" : ""}`];
  if (unmatched) parts.push(`${unmatched} client${unmatched > 1 ? "s" : ""} sans compte Présence à cette adresse`);
  if (extended) parts.push(`${extended} fin${extended > 1 ? "s" : ""} d’accès reportée${extended > 1 ? "s" : ""}`);
  if (prefilled) parts.push(`${prefilled} parcours prérempli${prefilled > 1 ? "s" : ""} depuis l’offre`);
  if (prefillErrors.length) parts.push(`parcours non prérempli : ${prefillErrors[0]}`);
  if (linksNote) parts.push(linksNote);
  return finish(true, parts.join(" · "));
}

/**
 * Parcours personnalisé (point 8 de Laura) : une inscription dont « Modules du parcours » est vide reçoit, une seule
 * fois, les modules de la formation de son offre dans le même ordre, écrits dans Notion. Ensuite Présence n'y touche plus : c'est le
 * parcours de la personne. Une inscription déjà remplie dans Notion est marquée aussi, pour ne jamais être remplie après coup.
 */
async function prefillModules(p: NotionPage, prefilledAt: Date | null, offerModules: string[], onPrefill: () => void, onError: (m: string) => void) {
  const current = allRel(prop(p, "Modules du parcours"));
  if (prefilledAt) return { moduleNotionIds: current, modulesPrefilledAt: prefilledAt };
  if (current.length) return { moduleNotionIds: current, modulesPrefilledAt: new Date() };
  if (!offerModules.length) return { moduleNotionIds: current, modulesPrefilledAt: null };
  try {
    await writeModules(p.id, offerModules);
    onPrefill();
    return { moduleNotionIds: [...offerModules], modulesPrefilledAt: new Date() };
  } catch (e) {
    onError(notionMessage(e));
    return { moduleNotionIds: current, modulesPrefilledAt: null };
  }
}

/** « Modules du parcours » de l'inscription, réécrit dans Notion dans l'ordre donné (seule écriture du parcours). */
export async function writeModules(inscriptionPageId: string, moduleNotionIds: string[]) {
  await updatePage(inscriptionPageId, { properties: { "Modules du parcours": { relation: moduleNotionIds.map((id) => ({ id })) } } });
}

/**
 * Les liens Calendly de la base « 📅 Liens Calendly » : un par « Moment du parcours ». Une base illisible
 * n'arrête pas la lecture du coaching : les derniers liens lus restent, et la lecture le signale.
 */
async function readLinks(): Promise<string> {
  let pages: NotionPage[];
  try { pages = await listPages(env.notionCoachingLinks); } catch (e) {
    return e instanceof NotionError && e.status === 404
      ? "liens Calendly non lus : ajoutez la connexion de l’intégration Présence à la base 📅 Liens Calendly"
      : `liens Calendly non lus (${notionMessage(e)})`;
  }
  const db = getDb();
  const seen: string[] = [];
  for (const p of pages) {
    const moment = choice(prop(p, "Moment du parcours"));
    const url = (prop(p, "Lien")?.url ?? "").trim();
    if (!isMoment(moment) || seen.includes(moment) || !/^https:\/\//.test(url)) continue;
    seen.push(moment);
    const values = { title: text(prop(p, "Rendez-vous")).slice(0, 200), url, updatedAt: new Date() };
    await db.insert(coachingLinks).values({ moment, ...values }).onConflictDoUpdate({ target: coachingLinks.moment, set: values });
  }
  await db.delete(coachingLinks).where(seen.length ? notInArray(coachingLinks.moment, seen) : undefined);
  return "";
}

/** Les liens à proposer : ceux de Notion ; avant leur première lecture, ceux de Render (séances, exploration). */
export async function bookingLinks(): Promise<Partial<Record<Moment, string>>> {
  const rows = await getDb().select().from(coachingLinks);
  const out: Partial<Record<Moment, string>> = {};
  for (const r of rows) if (isMoment(r.moment) && r.url) out[r.moment] = r.url;
  out["Pendant le parcours"] ??= env.calendlyUrl || undefined;
  out["Avant l'achat"] ??= env.calendlyExploUrl || undefined;
  return out;
}

/**
 * Accès au réseau pendant le coaching, puis 6 mois après, quand l'offre a « Accès Présence inclus ».
 * Jamais raccourci : une fin d'accès plus lointaine (abonnement au collectif) reste. Une fiche sans fin d'accès
 * n'en reçoit une que si son accès est seulement individuel.
 */
async function applyAccess(engagements: CoachingEngagement[]): Promise<number> {
  const db = getDb();
  let extended = 0;
  const offers = new Map((await db.select().from(coachingOffers)).map((o) => [o.id, o]));
  for (const e of engagements) {
    const meetings = await db.select().from(coachingMeetings).where(and(eq(coachingMeetings.engagementId, e.id), isNull(coachingMeetings.archivedAt)));
    const accessEndsAt = accessEndFor(accompanimentEnd(e, meetings));
    await db.update(coachingEngagements).set({ accessEndsAt }).where(eq(coachingEngagements.id, e.id));
    if (!accessEndsAt || !e.memberId || !offers.get(e.offerId ?? -1)?.presenceAccess) continue;
    const [m] = await db.select().from(members).where(eq(members.id, e.memberId));
    if (!m) continue;
    const later = m.accessEndsAt ? m.accessEndsAt < accessEndsAt : m.accessType === "individuel";
    if (!later) continue;
    await db.update(members).set({ accessEndsAt }).where(eq(members.id, m.id));
    await db.update(coachingEngagements).set({ accessAppliedAt: new Date() }).where(eq(coachingEngagements.id, e.id));
    extended++;
  }
  return extended;
}

export async function lastCoachingSync() {
  const [row] = await getDb().select().from(coachingSyncRuns).orderBy(desc(coachingSyncRuns.id)).limit(1);
  return row ?? null;
}

const STALE_MS = 15 * 60 * 1000;
const STUCK_MS = 5 * 60 * 1000;

/** La dernière lecture, telle que l'administration doit la montrer : une lecture restée « en cours » est une lecture interrompue. */
export function syncState(row: Awaited<ReturnType<typeof lastCoachingSync>>) {
  if (!row) return null;
  if (row.status === "en_cours" && Date.now() - row.startedAt.getTime() > STUCK_MS) {
    return { at: row.startedAt, status: "erreur", detail: "La dernière lecture s’est interrompue (serveur endormi ou redémarré pendant la lecture). Cliquez sur « Relire Notion »." };
  }
  return { at: row.finishedAt ?? row.startedAt, status: row.status, detail: row.detail };
}

/**
 * Relit Notion si la dernière lecture date de plus de 15 minutes. Sur l'offre gratuite de Render, le
 * serveur s'endort et le passage régulier n'a pas lieu : c'est la visite (ou un appel régulier de n8n)
 * qui déclenche la lecture. `waitMs` : attendre au plus ce temps que la lecture finisse.
 */
export async function refreshCoachingIfStale(opts: { waitMs?: number } = {}): Promise<boolean> {
  if (!env.notionToken) return false;
  const wait = (p: Promise<unknown>) => (opts.waitMs ? Promise.race([p, new Promise((r) => setTimeout(r, opts.waitMs))]) : Promise.resolve());
  if (current) { await wait(current); return true; }
  const last = await lastCoachingSync();
  const at = last ? (last.finishedAt ?? last.startedAt) : null;
  if (at && Date.now() - at.getTime() < STALE_MS) return false;
  await wait(syncCoaching());
  return true;
}

let lastNudge = 0;
/** Sans attendre ni bloquer la page : au plus une vérification par minute. */
export function nudgeCoachingSync() {
  if (Date.now() - lastNudge < 60_000) return;
  lastNudge = Date.now();
  refreshCoachingIfStale().catch((e) => console.error("[coaching] relecture :", e instanceof Error ? e.message : e));
}

/* ───────────── Écriture : le compte rendu d'une séance ───────────── */

// Notion limite un morceau de texte à 2 000 caractères
const richText = (s: string) => (s.match(/[\s\S]{1,1900}/g) ?? []).slice(0, 90).map((content) => ({ type: "text", text: { content } }));

/** Le compte rendu part dans la page Notion de la séance, puis la copie locale suit. */
export async function saveReport(meeting: typeof coachingMeetings.$inferSelect, r: { keyPoints: string; actions: string; shared: boolean }) {
  const page = await updatePage(meeting.notionPageId, { properties: {
    "Points clés travaillés": { rich_text: richText(r.keyPoints.trim()) },
    "Actions pour le client": { rich_text: richText(r.actions.trim()) },
    "Compte rendu validé": { checkbox: r.shared },
  } });
  const id = meeting.engagementId!;
  await getDb().update(coachingMeetings).set({ keyPointsEnc: hide(id, r.keyPoints), actionsEnc: hide(id, r.actions), reportShared: r.shared, notionEditedAt: new Date(page.last_edited_time), updatedAt: new Date() }).where(eq(coachingMeetings.id, meeting.id));
}

/** Les accompagnements qui ouvrent Présence à un membre (inscription terminée, pas abandonnés), le plus récent d'abord. */
export async function engagementsOf(memberId: number) {
  const rows = await getDb().select().from(coachingEngagements).where(and(eq(coachingEngagements.memberId, memberId), isNull(coachingEngagements.archivedAt))).orderBy(desc(coachingEngagements.startsOn), desc(coachingEngagements.id));
  return rows.filter(opensPresence);
}
