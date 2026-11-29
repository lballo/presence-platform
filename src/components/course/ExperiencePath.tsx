import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { ArrowRight, Check, Lock } from "lucide-react";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { AXES, axisColor, opensLine, sessionDay, splitTitle } from "@/lib/experiences";

type Path = RouterOutputs["courses"]["paths"]["paths"][number];
type Exp = Path["bricks"][number];

// Une carte du chemin mène à L'expérience elle-même (demande de Laura) ; la Présentation reste à un clic, dans les étapes.
// Sans expérience principale, la page de l'expérience choisit la première étape qui existe.
const href = (x: Exp) => (!x.moduleId ? "" : x.parts.experience.length ? `/parcours/experiences/${x.moduleId}/experience` : `/parcours/experiences/${x.moduleId}`);
const minutes = (list: { minutes: number | null }[]) => list.reduce((n, l) => n + (l.minutes ?? 0), 0);

/**
 * Mon parcours (maquette de Laura, écran 1) : la brique en cours en grand, puis le chemin, une carte par module,
 * dans l'ordre de la formation (réseau) ou de l'inscription (coaché).
 */
export function ExperiencePath({ p, onStarted }: { p: Path; onStarted?: (firstModuleId: number | null) => void }) {
  const t = splitTitle(p.title);
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
  const next = p.nextOpening;
  return (
    <div className="flex flex-col gap-9">
      <header className="flex flex-wrap items-end justify-between gap-x-12 gap-y-6">
        <div className="flex-[1_1_520px] flex flex-col gap-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.22em]" style={{ color: "var(--p-gold)" }}>{p.kind === "coaching" ? "Mon accompagnement" : "Mon parcours"}{t.eyebrow ? ` · ${t.eyebrow}` : ""}</span>
          <h1 className="serif m-0 text-[clamp(40px,5vw,58px)] font-medium leading-[1.05]">{t.title}</h1>
          <p className="m-0 text-[16px] leading-relaxed p-muted max-w-[560px]">{intro(p)}</p>
        </div>
        <div className="flex-[0_1_300px] flex flex-col gap-2.5">
          <div className="flex justify-between text-[13px] p-muted"><span>{p.done} expérience{p.done > 1 ? "s" : ""} vécue{p.done > 1 ? "s" : ""} sur {p.total}</span><span>{pct} %</span></div>
          <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--p-track)" }} role="img" aria-label={`Progression : ${pct} %`}><div className="h-full" style={{ width: `${pct}%`, background: "var(--p-accent)" }} /></div>
          {next && p.started && <span className="text-[13px] p-muted">{nextLine(p.mode, next)}</span>}
        </div>
      </header>

      {!p.started ? <Start p={p} onStarted={onStarted} /> : p.current ? <Current x={p.current} mode={p.mode} /> : <Waiting p={p} />}

      <section aria-labelledby={`chemin-${p.engagementId}`} className="flex flex-col gap-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-7 gap-y-3">
          <h2 id={`chemin-${p.engagementId}`} className="serif m-0 text-[34px] font-medium">Mon chemin</h2>
          <div className="flex flex-wrap gap-4 text-[13px] p-muted">
            {AXES.filter((a) => p.bricks.some((x) => x.module?.axis === a)).map((a) => <span key={a} className="inline-flex items-center gap-2"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-[3px]" style={{ background: axisColor(a) }} />{a}</span>)}
          </div>
        </div>
        <ol className="list-none m-0 p-0 grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))" }}>
          {p.bricks.map((x) => <Step key={`${x.position}-${x.moduleNotionId}`} x={x} mode={p.mode} />)}
        </ol>
        {p.kept.length > 0 && (
          <>
            <span className="text-[14px] p-muted pt-2">Toujours ouvertes pour vous, en dehors de votre chemin</span>
            <ol className="list-none m-0 p-0 grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))" }}>
              {p.kept.map((x) => <Step key={`kept-${x.moduleNotionId}`} x={x} mode={p.mode} />)}
            </ol>
          </>
        )}
      </section>

      {p.kind === "coaching" && (
        <section className="p-soft px-6 py-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex-[1_1_420px] flex flex-col gap-1">
            <span className="serif text-[24px] leading-tight">Envie d’avancer plus vite sur une expérience ?</span>
            <span className="text-[14.5px] p-muted leading-relaxed">Parlez-en à Laura lors de votre prochaine séance : elle peut ajouter une expérience à votre chemin ou en changer l’ordre.</span>
          </div>
          {p.booking ? <a href={p.booking} target="_blank" rel="noopener" className="p-btn-primary no-underline">Réserver ma séance</a> : <Link to="/parcours/accompagnement" className="p-btn-primary no-underline">Mon accompagnement</Link>}
        </section>
      )}
    </div>
  );
}

/** Le texte d'accueil du chemin, selon la façon dont les briques s'ouvrent. */
function intro(p: Path) {
  if (p.mode === "precedente") return "Votre chemin se construit expérience après expérience. Chacune s’ouvre quand vous avez vécu la précédente : avancez à votre rythme.";
  if (p.mode === "seance") return "Votre chemin se construit expérience après expérience. Chacune s’ouvre après la séance où nous l’avons travaillée ensemble, pour que vous la viviez à votre rythme.";
  if (p.mode === "complet") return p.tagline || "Toutes les expériences de votre parcours sont ouvertes : vivez-les dans l’ordre qui vous parle.";
  return p.tagline || "Une expérience s’ouvre chaque semaine : prenez le temps de la vivre avant la suivante.";
}

function nextLine(mode: Path["mode"], n: NonNullable<Path["nextOpening"]>) {
  if (mode === "precedente") return `Prochaine ouverture : « ${n.name} », après l’expérience en cours`;
  if (mode === "seance") return `Prochaine ouverture après votre séance ${n.afterSession}${n.on ? `, le ${sessionDay(n.on)}` : ""}`;
  return n.on ? `Prochaine expérience le ${sessionDay(n.on)} : « ${n.name} »` : `Prochaine expérience : « ${n.name} »`;
}

/** Réseau, pas encore commencé : la première brique s'ouvre au clic, puis une chaque semaine. */
function Start({ p, onStarted }: { p: Path; onStarted?: (firstModuleId: number | null) => void }) {
  const utils = trpc.useUtils();
  const go = useNavigate();
  const first = p.bricks.find((b) => b.moduleId && b.totalLessons > 0);
  const start = trpc.courses.start.useMutation({
    onSuccess: async (r) => {
      await utils.courses.paths.invalidate();
      utils.courses.current.invalidate();
      if (onStarted) onStarted(r.firstModuleId);
      else if (r.firstModuleId) go(`/parcours/experiences/${r.firstModuleId}`);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <section aria-label="Commencer mon parcours" className="rounded-[26px] text-white flex flex-wrap overflow-hidden" style={{ background: "linear-gradient(135deg, #141211 0%, #221F1D 55%, #46403C 100%)" }}>
      <div className="flex-[1_1_520px] p-[clamp(24px,3.5vw,44px)] flex flex-col gap-4">
        <span className="text-[12px] font-semibold uppercase tracking-[0.08em]" style={{ color: "#E0D3BD" }}>Votre première expérience</span>
        <h2 className="serif m-0 text-[clamp(30px,3.6vw,42px)] font-medium leading-[1.05]">{first?.name ?? "Votre parcours se prépare"}</h2>
        {first?.intention && <p className="m-0 text-[15.5px] leading-relaxed text-white/80 max-w-[520px]">{first.intention}</p>}
        <p className="m-0 text-[14px] text-white/70">{p.mode === "complet" ? "Toutes les expériences s’ouvrent dès que vous commencez." : `${p.total} expériences, une par semaine à partir d’aujourd’hui.`}</p>
        {first && <button type="button" className="self-start inline-flex items-center gap-2.5 h-12 px-5 rounded-[14px] text-[15px] font-semibold" style={{ background: "#FFFFFF", color: "#141211" }} disabled={start.isPending} onClick={() => start.mutate({ courseId: p.courseId })}>Commencer mon parcours <ArrowRight size={16} /></button>}
      </div>
      <Stars />
    </section>
  );
}

/** La brique en cours, en grand : ses trois temps (entrer, vivre, prolonger) et le bouton pour y aller. */
function Current({ x, mode }: { x: Exp; mode: Path["mode"] }) {
  const steps = [
    { key: "presentation", label: "Entrer", list: x.parts.presentation },
    { key: "experience", label: "Vivre l’expérience", list: x.parts.experience },
    { key: "prolonger", label: "Prolonger", list: x.parts.prolonger },
  ].filter((s) => s.list.length > 0);
  const firstOpen = steps.findIndex((s) => !s.list.every((l) => l.done));
  return (
    <section aria-label="Expérience en cours" className="relative cr-path-card rounded-[26px] text-white flex flex-wrap overflow-hidden" style={{ background: "linear-gradient(135deg, #141211 0%, #221F1D 55%, #46403C 100%)" }}>
      <div className="flex-[1_1_520px] p-[clamp(24px,3.5vw,44px)] flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-2 h-7 px-3 rounded-full text-[12px] font-semibold uppercase tracking-[0.08em]" style={{ background: "rgba(196,165,116,.18)", color: "#E0D3BD" }}><span aria-hidden="true" className="w-[7px] h-[7px] rounded-full" style={{ background: "#C4A574" }} />{x.state === "en_cours" ? "En cours" : "À vivre"}</span>
          {x.module && <span className="text-[13px] text-white/70">{[x.module.axis, x.module.title !== x.name ? x.module.title : ""].filter(Boolean).join(" · ")}</span>}
        </div>
        <div className="flex flex-col gap-2">
          <h2 className="serif m-0 text-[clamp(34px,4vw,46px)] font-medium leading-[1.05]">{x.name}</h2>
          {x.intention && <p className="m-0 text-[15.5px] leading-relaxed text-white/80 max-w-[520px]">{x.intention}</p>}
        </div>
        {steps.length > 0 && (
          <ol className="list-none m-0 p-0 grid gap-2.5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))" }}>
            {steps.map((s, i) => {
              const done = s.list.every((l) => l.done);
              const now = i === firstOpen;
              const min = minutes(s.list);
              const title = s.key === "prolonger" ? describeProlonger(s.list) : s.list[0].title;
              return (
                <li key={s.key} className="px-4 py-3.5 rounded-2xl flex flex-col gap-1" style={now ? { background: "rgba(196,165,116,.16)", border: "1px solid rgba(196,165,116,.55)" } : { background: "rgba(255,255,255,.06)", border: "1px solid rgba(255,255,255,.12)" }}>
                  <span className="text-[11px] uppercase tracking-[0.14em]" style={{ color: now ? "#E0D3BD" : "#C4A574" }}>{s.label}</span>
                  <span className="text-[14.5px] font-medium leading-snug">{title}</span>
                  <span className="text-[12.5px] text-white/70">{done ? "Fait" : now ? "À vivre" : "Ensuite"}{min ? ` · ${min} min` : ""}</span>
                </li>
              );
            })}
          </ol>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Link to={href(x)} className="cr-stretch inline-flex items-center gap-2.5 h-12 px-5 rounded-[14px] no-underline text-[15px] font-semibold" style={{ background: "#FFFFFF", color: "#141211" }}>{x.state === "en_cours" ? "Continuer l’expérience" : "Vivre l’expérience"} <ArrowRight size={16} /></Link>
          {mode === "seance" && x.opensAfterSession && <span className="text-[13px] text-white/70">Ouverte après votre séance {x.opensAfterSession}</span>}
        </div>
      </div>
      <Stars />
    </section>
  );
}

/** « 3 exercices et un défi » : ce qui attend la personne pour prolonger l'expérience (les mêmes mots que sa page « Pour prolonger »). */
function describeProlonger(list: { type: string }[]) {
  const ex = list.filter((l) => l.type !== "defi").length;
  const defi = list.some((l) => l.type === "defi");
  const exercises = ex > 1 ? `${ex} exercices` : ex === 1 ? "Un exercice" : "";
  return exercises ? `${exercises}${defi ? " et un défi" : ""}` : defi ? "Un défi dans le réseau" : "";
}

/** Rien d'ouvert pour l'instant : la première ouverture, avec sa date si la séance est prévue. */
function Waiting({ p }: { p: Path }) {
  const n = p.nextOpening;
  if (!n) return null;
  return (
    <section className="rounded-[26px] text-white flex flex-wrap overflow-hidden" style={{ background: "linear-gradient(135deg, #141211 0%, #221F1D 55%, #46403C 100%)" }}>
      <div className="flex-[1_1_520px] p-[clamp(24px,3.5vw,44px)] flex flex-col gap-3">
        <span className="text-[12px] font-semibold uppercase tracking-[0.08em]" style={{ color: "#E0D3BD" }}>Bientôt</span>
        <h2 className="serif m-0 text-[clamp(30px,3.6vw,42px)] font-medium leading-[1.05]">{n.name}</h2>
        <p className="m-0 text-[15.5px] text-white/80">{p.mode === "precedente" ? "Votre prochaine expérience arrive." : p.mode === "seance" ? `Votre prochaine expérience s’ouvre après votre séance ${n.afterSession}${n.on ? `, le ${sessionDay(n.on)}` : ""}.` : n.on ? `Elle s’ouvre le ${sessionDay(n.on)}.` : "Elle s’ouvre bientôt."}</p>
      </div>
      <Stars />
    </section>
  );
}

/** Une étape du chemin : vécue, en cours, à vivre ou à venir. */
function Step({ x, mode }: { x: Exp; mode: Path["mode"] }) {
  const color = axisColor(x.module?.axis);
  const tag = x.position > 0 ? `Expérience ${x.position}` : "Toujours ouverte";
  const meta = [x.piece, x.minutes ? `${x.minutes} min` : ""].filter(Boolean).join(" · ");
  const style = x.state === "en_cours"
    ? { border: "2px solid var(--p-gold)", background: "var(--p-surface)", padding: 21 }
    : x.state === "a_venir" ? { border: "1px dashed var(--p-line-2)", background: "var(--p-surface-2)" } : { border: "1px solid var(--p-line)", background: "var(--p-surface)" };
  const pct = x.totalLessons ? Math.round((x.doneLessons / x.totalLessons) * 100) : 0;
  // Ouverte : toute la carte mène à l'expérience (le lien du bas s'étend à la carte), pas seulement le lien
  const open = x.state !== "a_venir" && !!href(x);
  return (
    <li className={`relative rounded-[20px] p-[22px] flex flex-col gap-3.5 ${open ? "cr-path-card" : ""}`} style={style}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold tracking-[0.1em]" style={{ color }}>{tag}</span>
        {x.added && x.state === "a_venir"
          ? <span className="inline-flex items-center h-6 px-2.5 rounded-full text-[11.5px] font-semibold" style={{ background: "var(--p-accent-soft)", color: "var(--p-accent-text)" }}>Ajoutée pour vous</span>
          : <State x={x} />}
      </div>
      <div className="flex flex-col gap-1">
        <span className="serif text-[25px] leading-[1.15]">{x.name}</span>
        {x.module?.title && x.module.title !== x.name && <span className="text-[13.5px] p-muted">{x.module.title}</span>}
      </div>
      {meta && <span className="self-start inline-flex items-center h-[30px] px-3 rounded-full text-[12.5px] p-muted" style={{ background: x.state === "a_venir" ? "var(--p-surface)" : "var(--p-surface-2)" }}>{meta}</span>}
      {x.added && x.state !== "a_venir" && <span className="self-start text-[12px] font-semibold" style={{ color: "var(--p-accent-text)" }}>Ajoutée pour vous</span>}
      {x.state === "vecue" && <Link to={href(x)} className="text-[13.5px] font-medium p-link cr-stretch">Revivre l’expérience</Link>}
      {x.state === "en_cours" && (
        <>
          <div aria-hidden="true" className="h-1 rounded overflow-hidden" style={{ background: "var(--p-track)" }}><div className="h-full" style={{ width: `${pct}%`, background: "var(--p-gold)" }} /></div>
          <Link to={href(x)} className="text-[13.5px] font-medium p-link cr-stretch">Continuer</Link>
        </>
      )}
      {x.state === "a_vivre" && <Link to={href(x)} className="text-[13.5px] font-medium p-link cr-stretch">Commencer</Link>}
      {x.state === "a_venir" && <span className="text-[13px] p-muted">{x.totalLessons > 0 ? opensLine(mode, x.opensAfterSession, x.opensOn) : "En préparation"}</span>}
    </li>
  );
}

function State({ x }: { x: Exp }) {
  if (x.state === "vecue") return <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium" style={{ color: "#2b7a4b" }}><Check size={14} strokeWidth={2.2} /> Vécue</span>;
  if (x.state === "en_cours") return <span className="text-[12.5px] font-semibold" style={{ color: "var(--p-gold)" }}>En cours</span>;
  if (x.state === "a_vivre") return <span className="text-[12.5px] font-semibold" style={{ color: "var(--p-accent-text)" }}>À vivre</span>;
  return <span className="inline-flex items-center gap-1.5 text-[12.5px] p-muted"><Lock size={13} /> À venir</span>;
}

/** Le ciel de la constellation, décoratif. */
function Stars() {
  return (
    <div aria-hidden="true" className="hidden sm:block flex-[1_1_320px] min-h-[240px] relative" style={{ background: "radial-gradient(60% 60% at 55% 45%, rgba(196,165,116,.22) 0%, rgba(196,165,116,0) 70%)" }}>
      <svg viewBox="0 0 400 340" className="absolute inset-0 w-full h-full" fill="none">
        <g stroke="rgba(224,211,189,.35)" strokeWidth="1"><path d="M90 230 L170 140 L265 175 L320 85" /><path d="M170 140 L150 60" /><path d="M265 175 L250 270" /></g>
        <g fill="#E0D3BD"><circle cx="90" cy="230" r="5" /><circle cx="170" cy="140" r="9" /><circle cx="265" cy="175" r="6" /><circle cx="320" cy="85" r="4" /><circle cx="150" cy="60" r="3.5" /><circle cx="250" cy="270" r="4.5" /></g>
        <g fill="rgba(224,211,189,.45)"><circle cx="40" cy="80" r="1.5" /><circle cx="360" cy="240" r="1.5" /><circle cx="210" cy="300" r="1.2" /><circle cx="350" cy="30" r="1.2" /><circle cx="60" cy="300" r="1.4" /></g>
      </svg>
    </div>
  );
}
