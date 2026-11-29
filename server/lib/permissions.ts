/**
 * Droits de la plateforme : la seule source de vérité, appliquée à toutes les routes (voir server/middleware.ts).
 * Les règles RLS (db/migrations/supabase/0008_rls_policies.sql) en sont le second rempart.
 */
export type MemberRole = "membre" | "organisateur" | "administrateur";
export type AccountStatus = "actif" | "suspendu" | "termine";
export type HiveRole = "founder" | "leader" | "member" | "pending" | "";

export type AccessType = "collectif" | "individuel" | "les_deux";
export type Actor = { id: number; role: MemberRole; status: AccountStatus; accessEndsAt: Date | null; accessType?: AccessType };

/** Ce sur quoi porte l'action : à qui appartient le contenu, mon rôle dans la ruche… */
export type Resource = { ownerId?: number; hiveId?: number | null; hiveRole?: HiveRole; status?: string };

export type AccountBlock = "suspendu" | "termine" | "expire";

/** Pourquoi un compte n'a plus accès (null : il a accès). */
export function accountBlock(m: Pick<Actor, "status" | "accessEndsAt">, now = new Date()): AccountBlock | null {
  if (m.status === "suspendu") return "suspendu";
  if (m.status === "termine") return "termine";
  if (m.accessEndsAt && m.accessEndsAt <= now) return "expire";
  return null;
}

/**
 * Le réseau (annuaire, profils des autres, messages, forum, événements, Talk Show, ruches, matching) n'est pas
 * pour un accès « individuel » (espace personnel seul : coaching, Mon parcours, son profil) : ce compte ne voit
 * pas le réseau, et le réseau ne le voit pas. Un administrateur est toujours dans le réseau.
 */
export const inNetwork = (m: Pick<Actor, "role"> & { accessType?: AccessType }) => m.role === "administrateur" || m.accessType !== "individuel";

const isOwner = (m: Actor, r: Resource) => r.ownerId === m.id;
const isAdmin = (m: Actor) => m.role === "administrateur";
const leads = (r: Resource) => r.hiveRole === "founder" || r.hiveRole === "leader";
const inside = (r: Resource) => leads(r) || r.hiveRole === "member";

const everyone = () => true;
const adminOnly = (m: Actor) => isAdmin(m);
const ownerOrAdmin = (m: Actor, r: Resource) => isOwner(m, r) || isAdmin(m);
const hiveManager = (m: Actor, r: Resource) => isAdmin(m) || leads(r);
/** Une action du réseau : la règle, et d'abord être dans le réseau. */
const network = (rule: (m: Actor, r: Resource) => boolean) => (m: Actor, r: Resource) => inNetwork(m) && rule(m, r);

const RULES = {
  // Tous les rôles, tous les accès : son espace personnel
  "profile.use": everyone,
  "coach.use": everyone,
  "speech.use": everyone,
  "dashboard.read": everyone,
  "uploads.use": everyone,
  "course.use": everyone,

  // Le réseau : tous les rôles, sauf un accès « individuel » (espace personnel seul)
  "network.use": network(everyone), // annuaire, profils des autres membres, relations
  "forum.use": network(everyone),
  "messages.use": network(everyone),
  "matching.use": network(everyone),
  "events.read": network(everyone),
  "events.register": network(everyone),
  "talks.use": network(everyone),

  // Contenus du forum : chacun les siens ; la suppression d'un autre relève de la modération
  "content.edit": network((m: Actor, r: Resource) => isOwner(m, r)),
  "content.delete": network(ownerOrAdmin),

  // Événements Présence
  "event.propose": network(everyone),
  "event.publish_directly": network((m: Actor) => m.role === "organisateur" || isAdmin(m)),
  // Réseau : celui qui l'a créé, administrateur tous. Ruche : le leader qui l'a créé, administrateur tous.
  "event.edit": network((m: Actor, r: Resource) => isAdmin(m) || (isOwner(m, r) && (r.hiveId ? leads(r) : true))),
  // Retirer sa propre proposition tant qu'elle n'est pas publiée
  "event.withdraw": network((m: Actor, r: Resource) => isOwner(m, r) && r.status !== "published"),

  // Ruches : tout membre en crée ; fondatrice, leaders et administrateur les gèrent
  "hive.read": network(everyone),
  "hive.create": network(everyone),
  "hive.join": network(everyone),
  "hive.read_private": network((m: Actor, r: Resource) => isAdmin(m) || inside(r)),
  "hive.contribute": network((_m: Actor, r: Resource) => inside(r)),
  "hive.manage": network(hiveManager),
  "hive.validate_member": network(hiveManager),
  "hive.create_event": network(hiveManager),
  "hive.name_leader": network(hiveManager),
  "hive.remove_leader": network((m: Actor, r: Resource) => isAdmin(m) || r.hiveRole === "founder"),
  "hive.announce": network(hiveManager),

  // Candidature organisateur
  "organizer.apply": network((m: Actor) => m.role === "membre"),

  // Administrateur seulement
  "event.validate": adminOnly,
  "talk.validate": adminOnly,
  "opportunity.validate": adminOnly,
  "organizer.validate": adminOnly,
  "members.manage": adminOnly,
  "admin.panel": adminOnly,
  moderate: adminOnly,
  "hive.delete": adminOnly,
  "course.build": adminOnly, // onglet Construire, attributions, accès complet
  "forum.manage": adminOnly, // espaces, hashtags, épingles
  "forum.post_restricted": adminOnly, // publier dans un espace réservé (Bienvenue, Annonces)
} satisfies Record<string, (m: Actor, r: Resource) => boolean>;

export type Action = keyof typeof RULES;

/** La question unique : ce membre peut-il faire cette action sur cette ressource ? */
export function can(member: Actor | null | undefined, action: Action, resource: Resource = {}): boolean {
  if (!member || accountBlock(member)) return false;
  return (RULES[action] as (m: Actor, r: Resource) => boolean)(member, resource);
}
