/**
 * Le bon rendez-vous à réserver, selon le moment de l'accompagnement. Les liens viennent de la base Notion
 * « 📅 Liens Calendly » (un lien par « Moment du parcours »). Pur : testé dans coachingBooking.test.ts.
 */

/** Seules les « Séance » terminées sont décomptées du forfait, comme dans Notion : le diagnostic, le bilan de mi-parcours et le point final n'en sont pas. */
export const counted = (m: { kind: string; state: string }) => m.kind === "Séance" && m.state === "Terminé";

export const MOMENTS = ["Avant l'achat", "Début du parcours", "Pendant le parcours", "Mi-parcours", "Fin du parcours"] as const;
export type Moment = (typeof MOMENTS)[number];
export const isMoment = (v: string): v is Moment => (MOMENTS as readonly string[]).includes(v);

export type Booking = { moment: Moment; title: string; label: string; url: string };

const TEXT: Record<Moment, { title: string; label: string }> = {
  "Avant l'achat": { title: "Réservez votre session exploratoire", label: "Réserver ma session exploratoire" },
  "Début du parcours": { title: "Votre session de diagnostic est à réserver", label: "Réserver ma session de diagnostic" },
  "Pendant le parcours": { title: "Votre prochaine séance est à réserver", label: "Réserver une séance" },
  "Mi-parcours": { title: "Votre bilan de mi-parcours est à réserver", label: "Réserver mon bilan de mi-parcours" },
  "Fin du parcours": { title: "Votre point final est à réserver", label: "Réserver mon point final" },
};

export const bookingFor = (moment: Moment, links: Partial<Record<Moment, string>>): Booking | null =>
  links[moment] ? { moment, ...TEXT[moment], url: links[moment]! } : null;

type Meeting = { kind: string; state: string };

/**
 * Ce que l'accompagnement propose de réserver, le plus urgent d'abord :
 * 1. la session de diagnostic, tant qu'elle n'a pas eu lieu (rien d'autre avant : ni séance, ni bilan) ;
 * 2. pendant le parcours, une séance du forfait ; à la moitié des séances faites, le bilan de mi-parcours en premier ;
 * 3. toutes les séances faites, le point final.
 * Un rendez-vous déjà planifié n'est pas proposé une seconde fois ; un accompagnement terminé ou abandonné ne propose rien.
 * Une séance déjà faite ou planifiée vaut diagnostic passé (accompagnements commencés avant ce suivi).
 */
export function nextBookings(e: { status: string; sessionsPlanned: number | null }, meetings: Meeting[], links: Partial<Record<Moment, string>>): Booking[] {
  if (e.status === "Terminé" || e.status === "Abandonné") return [];
  const has = (kind: string, states: string[]) => meetings.some((m) => m.kind === kind && states.includes(m.state));
  const offer = (moment: Moment) => { const b = bookingFor(moment, links); return b ? [b] : []; };
  if (has("Fin de parcours", ["Terminé", "Planifié"])) return [];
  const diagnosed = has("Diagnostic", ["Terminé"]) || has("Séance", ["Terminé", "Planifié"]);
  if (!diagnosed) return has("Diagnostic", ["Planifié"]) ? [] : offer("Début du parcours");
  const done = meetings.filter(counted).length;
  const planned = e.sessionsPlanned ?? 0;
  if (planned && done >= planned) return offer("Fin du parcours");
  const midpoint = planned >= 2 && done * 2 >= planned && !has("Mi-parcours", ["Terminé", "Planifié"]);
  return [...(midpoint ? offer("Mi-parcours") : []), ...offer("Pendant le parcours")];
}
