import { Link, Navigate, useNavigate } from "react-router";
import { useInNetwork } from "@/lib/network";
import { trpc } from "@/providers/trpc";
import { Avatar } from "@/components/Avatar";
import { PinnedAnnouncements } from "@/components/forum/PinnedAnnouncements";
import { CurrentBrick } from "@/components/course/CurrentBrick";
import { CoachingBand, MiracleRoutine } from "@/pages/Dashboard";
import { HIVE_RANKS, hiveLevel } from "@/lib/ruche";
import { ago } from "@/lib/format";

/**
 * Actualité : ce que je vis dans Présence, de façon personnelle (demande de Laura, 29 nov. 2026) : le prochain coaching,
 * mon expérience en cours, ma vie dans la ruche, mes messages, mes notifications, mes proches, Miracle Routine.
 */
export default function Actualite() {
  // L'actualité du réseau : un accès « individuel » arrive sur son profil
  const inNetwork = useInNetwork();
  if (inNetwork === false) return <Navigate to="/profil" replace />;
  if (inNetwork === undefined) return <p className="p-muted py-20 text-center m-0">Chargement…</p>;
  return <NetworkNews />;
}

function NetworkNews() {
  const coaching = trpc.dashboard.coaching.useQuery().data;
  return (
    <div className="flex flex-col">
      <PinnedAnnouncements />
      {coaching && <CoachingBand c={coaching} />}
      <section className="mt-6 flex flex-wrap gap-[22px] items-start">
        <div className="flex-[1.45_1_460px] min-w-0 flex flex-col">
          <CurrentBrick />
          <HiveLife />
        </div>
        <div className="flex-[1_1_300px] min-w-0 flex flex-col gap-[22px]">
          <LastMessages />
          <Notifications />
        </div>
      </section>
      <People />
      <div className="mt-[22px]"><MiracleRoutine /></div>
      <p className="mt-[52px] mb-0 text-center font-['Newsreader'] italic text-[18px]" style={{ color: "var(--p-ink-warm)" }}>Bienveillance, courtoisie et confidentialité.</p>
    </div>
  );
}

/* ───────────── Ma vie dans la ruche ───────────── */

type Geste = { label: string; cta: string; to: string };
// Les gestes qui rapportent du miel, et où les faire. Ceux qui se répètent restent toujours proposés.
const REPEATED = ["experience_vecue", "seance_reservee", "defi_releve"];
const NOT_SHOWN = ["accueil", "tuto", "bienvenue_presence"]; // rien à faire soi-même : le coach ou l'équipe les valident

function gestes(rules: { action: string; amount: number }[], done: string[], o: { experience: string; coaching: boolean }) {
  const where: Record<string, Geste> = {
    experience_vecue: { label: "Vivre une expérience de mon parcours", cta: "Continuer", to: o.experience },
    seance_reservee: { label: "Réserver une séance avec Laura", cta: "Réserver", to: "/profil/coaching" },
    presentation: { label: "Me présenter au réseau", cta: "Me présenter", to: "/forum/presentations" },
    presentation_video: { label: "Me présenter en vidéo", cta: "Enregistrer", to: "/forum/presentations" },
    profil: { label: "Compléter mon profil", cta: "Compléter", to: "/profil?modifier=1" },
    premier_message: { label: "Écrire à un membre", cta: "Voir les membres", to: "/membres" },
    premier_evenement: { label: "M’inscrire à un premier événement", cta: "Voir", to: "/evenements" },
    bienvenue_inscription: { label: "M’inscrire à une réunion de bienvenue", cta: "Voir les dates", to: "/evenements" },
    defi_releve: { label: "Relever un défi ou un exercice de coaching", cta: "Relever", to: "/parcours/accompagnement" },
  };
  const open = rules.filter((r) => where[r.action] && !NOT_SHOWN.includes(r.action)
    && (REPEATED.includes(r.action) ? r.action !== "defi_releve" || o.coaching : !done.includes(r.action))
    // La vidéo de présentation complète la présentation : on la propose une fois la présentation faite
    && (r.action !== "presentation_video" || done.includes("presentation")));
  // Comme la maquette : l'expérience, puis une séance avec Laura, puis ce qui reste (dans l'ordre du barème)
  const rank = (a: string) => (a === "experience_vecue" ? 0 : a === "seance_reservee" ? 1 : 2);
  return open.sort((a, b) => rank(a.action) - rank(b.action)).slice(0, 3).map((r) => ({ action: r.action, amount: r.amount, ...where[r.action] }));
}

const HONEY = "#C4A574"; // le miel de la maquette, plus clair que l'or des titres

/** Un alvéole de la ruche : passé (miel), le rang actuel (rouge), à venir (contour), titre d'honneur (pointillés). */
function Cell({ state }: { state: "past" | "current" | "future" | "honour" }) {
  const fill = state === "past" ? HONEY : state === "current" ? "var(--p-accent)" : "none";
  return (
    <svg viewBox="0 0 100 100" className="w-[clamp(40px,5vw,56px)] h-[clamp(40px,5vw,56px)]" aria-hidden="true">
      <polygon points="50,3 93,27 93,73 50,97 7,73 7,27" fill={fill} stroke={state === "future" || state === "honour" ? "var(--p-line-2)" : fill} strokeWidth="3" strokeDasharray={state === "honour" ? "7 6" : undefined} strokeLinejoin="round" />
    </svg>
  );
}

/** « Ma vie dans la ruche » : mon rang, mon miel, ce qu'il manque pour le suivant, et mes prochains gestes (maquette de Laura). */
function HiveLife() {
  const hive = trpc.honey.hive.useQuery().data;
  const me = trpc.members.me.useQuery().data;
  const current = trpc.courses.current.useQuery().data;
  if (!hive) return null;
  const l = hiveLevel(hive.total);
  const experience = current?.kind === "brique" ? `/parcours/experiences/${current.moduleId}${current.fresh ? "" : "/experience"}` : "/parcours/formations";
  const next = gestes(hive.rules, hive.done, { experience, coaching: !!me?.coachingClient });
  return (
    <section className="rounded-[26px] border px-[clamp(20px,3vw,30px)] pt-[clamp(20px,3vw,28px)] pb-[clamp(16px,2.4vw,22px)] flex flex-col gap-6" style={{ borderColor: "var(--p-line)", background: "var(--p-surface)" }} aria-label="Ma vie dans la ruche">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="flex flex-col gap-2 min-w-0">
          <p className="m-0 p-kicker">Ma vie dans la ruche</p>
          <h2 className="m-0 font-['Newsreader'] font-normal text-[clamp(30px,3.6vw,40px)] leading-[1.1] tracking-[-0.02em]" style={{ color: "var(--p-ink)" }}>Vous êtes <em className="p-title-em">{l.current.name}</em></h2>
        </div>
        <div className="flex flex-col items-end">
          <span className="font-['Newsreader'] text-[clamp(46px,5.4vw,64px)] leading-none" style={{ color: "var(--p-accent-text)" }}>{hive.total}</span>
          <span className="text-[13px] p-muted">miels</span>
        </div>
      </header>
      <ol className="list-none m-0 p-0 grid grid-cols-3 sm:grid-cols-6 gap-x-1.5 gap-y-4" aria-label="Les rangs de la ruche">
        {HIVE_RANKS.map((r, i) => {
          const state = r.min === null ? "honour" : i < l.rank ? "past" : i === l.rank ? "current" : "future";
          return (
            <li key={r.name} title={`${r.name}, ${r.role}`} className="flex flex-col items-center gap-1 text-center" aria-current={state === "current" ? "step" : undefined}>
              <Cell state={state} />
              <span className={`text-[13.5px] leading-tight ${state === "current" ? "font-semibold" : ""}`} style={{ color: state === "future" || state === "honour" ? "var(--p-ink-2)" : "var(--p-ink)" }}>{r.name}</span>
              <span className="text-[12px] p-muted">{r.min === null ? "titre d’honneur" : `${r.min} miels`}</span>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-col gap-2.5">
        <div className="h-[7px] rounded-full overflow-hidden" style={{ background: "var(--p-track)" }} role="img" aria-label={l.next ? `${l.pct} % du chemin vers ${l.next.name}` : "Dernier rang atteint"}>
          <div className="h-full rounded-full" style={{ width: `${l.pct}%`, background: HONEY }} />
        </div>
        <p className="m-0 text-[14.5px] p-muted leading-snug">{l.next
          ? <>Encore <strong style={{ color: "var(--p-ink)" }}>{l.toNext} miels</strong> pour devenir {l.next.name}, {l.next.role}.</>
          : "Vous êtes au plus haut de la ruche par le miel. Le sommet, Reine mère, est un titre d’honneur remis par Laura."}</p>
      </div>
      {next.length > 0 && (
        <div className="flex flex-col">
          <p className="m-0 mb-1 text-[11.5px] font-semibold uppercase tracking-[0.18em]" style={{ color: "var(--p-gold)" }}>Vos prochains gestes</p>
          <ul className="list-none m-0 p-0 flex flex-col">
            {next.map((g) => (
              <li key={g.action} className="flex items-center gap-3 py-3 border-t" style={{ borderColor: "var(--p-line)" }}>
                <span aria-hidden="true" className="w-[22px] h-[22px] flex-none rounded-full border-2" style={{ borderColor: "var(--p-line-2)" }} />
                <span className="flex-1 min-w-0 text-[15px] leading-snug" style={{ color: "var(--p-ink)" }}>{g.label}</span>
                <span className="flex-none text-[14px] font-semibold" style={{ color: "var(--p-gold)" }}>+{g.amount}</span>
                <Link to={g.to} className="p-btn-outline p-btn-sm no-underline flex-none" style={{ color: "var(--p-ink)" }}>{g.cta}</Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Mes notifications : ce que l'équipe ou les organisateurs ont à me dire, comme la cloche, mais à portée de main. */
function Notifications() {
  const utils = trpc.useUtils();
  const navigate = useNavigate();
  const list = trpc.notifications.list.useQuery().data;
  const unread = trpc.notifications.unreadCount.useQuery().data ?? 0;
  const mark = trpc.notifications.markRead.useMutation({ onSuccess: () => { utils.notifications.invalidate(); } });
  return (
    <aside className="rounded-[26px] p-[22px] border" style={{ borderColor: "var(--p-line)" }} aria-label="Mes notifications">
      <div className="flex items-center justify-between gap-2">
        <p className="m-0 p-kicker">Mes notifications</p>
        {unread > 0 && <span className="h-5 px-2 rounded-full text-[10.5px] font-semibold flex items-center" style={{ background: "var(--p-accent)", color: "#FFFFFF" }}>{unread} non lue{unread > 1 ? "s" : ""}</span>}
      </div>
      <h2 className="mt-2 mb-3 font-['Newsreader'] font-normal text-[26px] leading-[1.1] tracking-[-0.02em]" style={{ color: "var(--p-ink)" }}>Ce qui <em className="p-title-em">me concerne</em></h2>
      <div className="flex flex-col">
        {list?.slice(0, 5).map((n) => (
          <button key={n.id} type="button" className="w-full flex gap-2.5 py-2.5 text-left border-t first:border-t-0" style={{ borderColor: "var(--p-line)" }} onClick={() => { if (!n.readAt) mark.mutate({ id: n.id }); if (n.href) navigate(n.href); }}>
            <span aria-label={n.readAt ? undefined : "Non lue"} className="w-[7px] h-[7px] rounded-full mt-[7px] flex-none" style={{ background: n.readAt ? "transparent" : "var(--p-accent)" }} />
            <span className="flex-1 min-w-0 flex flex-col gap-0.5">
              <span className={`text-[13.5px] leading-snug ${n.readAt ? "" : "font-semibold"}`} style={{ color: "var(--p-ink)" }}>{n.title}</span>
              {n.body && <span className="text-[12.5px] p-muted leading-snug line-clamp-2">{n.body}</span>}
              <span className="text-[11.5px] p-faint">{ago(new Date(n.createdAt))}</span>
            </span>
          </button>
        ))}
        {list?.length === 0 && <p className="m-0 py-4 text-center text-[13.5px] p-muted">Rien de nouveau pour l’instant.</p>}
      </div>
      {unread > 0 && <button type="button" className="mt-2 text-[13px] font-medium" style={{ color: "var(--p-accent-text)" }} disabled={mark.isPending} onClick={() => mark.mutate({})}>Tout marquer comme lu</button>}
    </aside>
  );
}

/** Mes derniers messages reçus, comme une boîte de réception. */
function LastMessages() {
  const navigate = useNavigate();
  const conv = trpc.messages.conversations.useQuery().data;
  const unread = trpc.messages.unreadCount.useQuery().data ?? 0;
  return (
    <aside className="flex-[1_1_300px] min-w-0 rounded-[26px] p-[22px]" style={{ background: "var(--p-surface-2)" }} aria-label="Mes derniers messages reçus">
      <div className="flex items-center justify-between gap-2">
        <p className="m-0 p-kicker">Mes messages</p>
        {unread > 0 && <span className="h-5 px-2 rounded-full text-[10.5px] font-semibold flex items-center" style={{ background: "var(--p-accent)", color: "#FFFFFF" }}>{unread} non lu{unread > 1 ? "s" : ""}</span>}
      </div>
      <h2 className="mt-2 mb-4 font-['Newsreader'] font-normal text-[26px] leading-[1.1] tracking-[-0.02em]" style={{ color: "var(--p-ink)" }}>Mes derniers <em className="p-title-em">messages reçus</em></h2>
      <div className="flex flex-col gap-2">
        {conv?.slice(0, 5).map((c) => (
          <button key={c.peer.id} type="button" onClick={() => navigate(`/messages?to=${c.peer.id}`)} className="w-full flex items-center gap-3 rounded-[16px] px-3 py-2.5 text-left" style={{ background: "var(--p-surface)" }}>
            <Avatar m={c.peer} size={34} />
            <span className="flex-1 min-w-0">
              <span className="flex items-baseline justify-between gap-2"><span className={`truncate text-[13px] ${c.unread ? "font-semibold" : "font-medium"}`} style={{ color: "var(--p-ink)" }}>{c.peer.name}</span><span className="text-[10.5px] p-muted flex-none">{c.lastAt ? ago(new Date(c.lastAt)) : ""}</span></span>
              <span className="flex items-center gap-2"><span className="flex-1 truncate text-[12px] p-muted">{c.lastMine ? "Vous : " : ""}{c.lastText}</span>{!!c.unread && <span aria-label="Non lu" className="w-[7px] h-[7px] rounded-full flex-none" style={{ background: "var(--p-accent)" }} />}</span>
            </span>
          </button>
        ))}
        {conv?.length === 0 && <p className="m-0 py-4 text-center text-[13.5px] p-muted">Aucun message pour l’instant.</p>}
      </div>
      <Link to="/messages" className="inline-block mt-3.5 text-[13px] font-medium no-underline" style={{ color: "var(--p-accent-text)" }}>Ouvrir ma messagerie →</Link>
    </aside>
  );
}

/** Les personnes qui comptent pour moi ici, et de quoi élargir mon réseau. */
function People() {
  const me = trpc.members.me.useQuery().data;
  const rels = trpc.members.relations.useQuery().data ?? [];
  const dir = trpc.members.directory.useQuery().data ?? [];
  const mine = new Set((me?.values ?? []).map((v) => v.toLowerCase()));
  const known = new Set(rels.map((r) => r.id));
  const alike = dir.filter((m) => !known.has(m.id) && (m.values ?? []).some((v: string) => mine.has(v.toLowerCase())));
  const week = Date.now() - 7 * 86400000;
  const fresh = alike.filter((m) => new Date(m.createdAt).getTime() >= week);
  const line = fresh.length ? `${fresh.length} nouveau${fresh.length > 1 ? "x" : ""} profil${fresh.length > 1 ? "s" : ""} partage${fresh.length > 1 ? "nt" : ""} vos valeurs cette semaine.`
    : alike.length ? `${alike.length} profil${alike.length > 1 ? "s" : ""} partage${alike.length > 1 ? "nt" : ""} vos valeurs.`
    : "Des membres qui vous ressemblent vous attendent.";
  return (
    <section className="mt-[22px] rounded-[26px] border px-7 py-[26px] flex flex-wrap gap-[26px] items-center" style={{ borderColor: "var(--p-line)" }} aria-label="Mes proches">
      <div className="flex-[1.5_1_440px] min-w-0">
        <p className="m-0 p-kicker">Mes amis · {rels.length}</p>
        <h2 className="mt-2 mb-4 font-['Newsreader'] font-normal text-[30px] leading-[1.1] tracking-[-0.02em]" style={{ color: "var(--p-ink)" }}>Les personnes <em className="p-title-em">qui comptent pour moi ici</em></h2>
        <div className="flex flex-wrap gap-4">
          {rels.slice(0, 5).map((r) => (
            <Link key={r.id} to={`/membres/${r.id}`} className="w-[74px] flex flex-col items-center gap-1.5 text-[12px] text-center no-underline" style={{ color: "var(--p-ink)" }}>
              <Avatar m={r} size={58} /><span className="truncate w-full">{r.firstName}</span>
            </Link>
          ))}
          {rels.length === 0 && <p className="m-0 text-[14px] p-muted max-w-[380px]">Les membres avec qui vous échangez ou avez matché apparaîtront ici.</p>}
          <Link to="/membres" className="w-[74px] flex flex-col items-center gap-1.5 text-[12px] text-center no-underline p-muted">
            <span className="w-14 h-14 rounded-full border border-dashed flex items-center justify-center text-[20px]" style={{ borderColor: "var(--p-ink-3)", color: "var(--p-ink-3)" }}>→</span>Tous
          </Link>
        </div>
      </div>
      <div className="flex-[1_1_300px] min-w-0 rounded-[22px] px-6 pt-6 pb-[22px] flex flex-col gap-2" style={{ background: "linear-gradient(115deg, #4A3B30 0%, #2A211B 55%, #1A1A1A 100%)", color: "#E8DDD6" }}>
        <p className="m-0 text-[10px] font-semibold uppercase tracking-[0.22em]" style={{ color: "#AFA098" }}>Élargir mon réseau</p>
        <p className="m-0 font-['Newsreader'] text-[21px] leading-[1.3]" style={{ color: "#FFFFFF" }}>{line}</p>
        <Link to="/membres/binome" className="self-start mt-2 inline-flex items-center h-10 px-4 rounded-full text-[13px] font-medium no-underline" style={{ background: "#F3ECE8", color: "#1A1A1A" }}>Découvrir des membres</Link>
      </div>
    </section>
  );
}
