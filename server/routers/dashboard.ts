import { eq, and, asc, desc, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import { createRouter, procFor } from "../middleware";
import { getDb } from "../queries/connection";
import { events, talks, forumPosts, hiveMembers, hivePosts } from "../../db/schema";
import { inNetwork } from "../lib/permissions";
import { publicMember } from "../lib/format";
import { isLive } from "../lib/forumAccess";
import { bookingFor } from "../lib/coachingBooking";
import { bookingLinks } from "../lib/coachingSync";
import { clientView } from "./coaching";

const dashProc = procFor("dashboard.read");

export const dashboardRouter = createRouter({
  /** Bandeau coaching : prochaine séance, séances restantes, liens Calendly. */
  coaching: dashProc.query(async ({ ctx }) => {
    const c = await clientView(ctx.memberId);
    const durationMin = c?.next?.endsAt ? Math.round((new Date(c.next.endsAt).getTime() - new Date(c.next.startsAt).getTime()) / 60000) : 60;
    return {
      isCoached: !!c,
      next: c?.next ? { title: c.next.number ? `${c.next.kind || "Séance"} n° ${c.next.number}` : c.next.kind || "Séance", startsAt: c.next.startsAt, durationMin, format: "Visio", number: c.next.number ?? 0 } : null,
      done: c?.done ?? 0, total: c?.planned ?? 0, remaining: c?.remaining ?? 0,
      // Coaché : le rendez-vous du moment (diagnostic, séance, bilan…) ; sinon la session exploratoire
      bookings: c ? c.bookings : [bookingFor("Avant l'achat", await bookingLinks())].filter((b) => !!b),
    };
  }),

  /** « Cette semaine dans Présence » : actualités du cercle. */
  news: dashProc.query(async ({ ctx }) => {
    // Les actualités du réseau : rien pour un accès « individuel » (espace personnel seul)
    if (!inNetwork(ctx.member)) return [];
    const db = getDb();
    const now = new Date();
    const talk = await db.query.talks.findFirst({ where: eq(talks.status, "published"), with: { speaker: true }, orderBy: [desc(talks.publishedAt)] });
    const post = await db.query.forumPosts.findFirst({ where: and(isNotNull(forumPosts.spaceId), isLive(), eq(forumPosts.audience, "tous")), with: { author: true }, orderBy: [desc(forumPosts.likes)] });
    // Ruches : seulement celles dont je fais partie, et jamais un message masqué par la modération
    const myHives = db.select({ id: hiveMembers.hiveId }).from(hiveMembers).where(and(eq(hiveMembers.memberId, ctx.memberId), inArray(hiveMembers.role, ["founder", "leader", "member"])));
    const hivePost = await db.query.hivePosts.findFirst({ where: and(inArray(hivePosts.hiveId, myHives), isNull(hivePosts.hiddenAt)), with: { author: true, hive: true }, orderBy: [desc(hivePosts.createdAt)] });
    const live = await db.query.events.findFirst({ where: and(eq(events.kind, "salon"), eq(events.status, "published"), isNull(events.hiveId), isNull(events.cancelledAt), gte(events.startsAt, new Date(now.getTime() - 60 * 60 * 1000))), with: { host: true, registrations: true }, orderBy: [asc(events.startsAt)] });
    const upcomingNetwork = and(eq(events.status, "published"), isNull(events.hiveId), isNull(events.cancelledAt), gte(events.startsAt, now));
    // À la une : l'événement mis en avant, sinon le prochain du réseau
    const featured = (await db.query.events.findFirst({ where: and(eq(events.featured, true), upcomingNetwork), orderBy: [asc(events.startsAt)] }))
      ?? (await db.query.events.findFirst({ where: upcomingNetwork, orderBy: [asc(events.startsAt)] }));
    // photoUrl : la personne (petit rond) ; image : la photo d'un événement, pour « À la une »
    const items: { cat: string; title: string; sub: string; href: string; photoUrl?: string | null; image?: string | null; imagePosition?: string; date?: Date }[] = [];
    if (talk) items.push({ cat: "Talk Show", title: `Nouveau talk : « ${talk.title} »`, sub: `${publicMember(talk.speaker).name} partage ${talk.summary.slice(0, 90)}…`, href: "/talk-show", photoUrl: talk.speaker.photoUrl });
    if (post) items.push({ cat: "Forum", title: `${post.author.firstName} : ${post.title || `${post.text.slice(0, 50)}…`}`, sub: `Déjà ${post.likes} applaudissements.`, href: `/forum/publication/${post.id}`, photoUrl: post.author.photoUrl });
    if (hivePost) items.push({ cat: "Ruches", title: `Chez ${hivePost.hive.name}`, sub: hivePost.text.slice(0, 110), href: `/ruches/${hivePost.hiveId}` });
    if (live) items.push({ cat: "Salons live", title: live.live ? `Un salon en direct : ${live.title}` : `Prochain salon : ${live.title}`, sub: `Animé par ${publicMember(live.host).name}${live.maxSeats ? ` · ${Math.max(0, live.maxSeats - live.registrations.length)} places` : ""}`, href: `/e/${live.slug}` });
    if (featured) items.unshift({ cat: "Événements", title: featured.title, sub: featured.tagline || featured.where, href: `/e/${featured.slug}`, image: featured.photoUrl, imagePosition: featured.photoPosition, date: featured.startsAt });
    items.push({ cat: "Matching", title: "Vos affinités de la semaine", sub: "De nouveaux profils correspondent à ce que vous cherchez.", href: "/membres/binome" });
    return items.slice(0, 6);
  }),
});
