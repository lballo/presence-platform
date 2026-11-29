import { Link } from "react-router";
import { ArrowRight, Check, Lock } from "lucide-react";
import { type RouterOutputs } from "@/providers/trpc";
import { AXES, axisColor, moduleLine, opensLine, sessionDay, splitTitle } from "@/lib/experiences";

type Path = RouterOutputs["courses"]["paths"][number];
type Exp = Path["experiences"][number];

const href = (x: Exp) => (x.sectionId ? `/parcours/experiences/${x.sectionId}` : "");
const minutes = (list: { minutes: number | null }[]) => list.reduce((n, l) => n + (l.minutes ?? 0), 0);

/**
 * Mon parcours en expériences (maquette de Laura, écran 1) : l'expérience en cours en grand, puis le chemin,
 * une carte par module du parcours, dans l'ordre de l'inscription.
 */
export function ExperiencePath({ p }: { p: Path }) {
  const t = splitTitle(p.title);
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
  const next = p.nextOpening;
  return (
    <div className="flex flex-col gap-9">
      <header className="flex flex-wrap items-end justify-between gap-x-12 gap-y-6">
        <div className="flex-[1_1_520px] flex flex-col gap-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-[0.22em]" style={{ color: "var(--p-gold)" }}>Mon accompagnement{t.eyebrow ? ` · ${t.eyebrow}` : ""}</span>
          <h1 className="serif m-0 text-[clamp(40px,5vw,58px)] font-medium leading-[1.05]">{t.title}</h1>
          <p className="m-0 text-[16px] leading-relaxed p-muted max-w-[560px]">
            {p.mode === "precedente"
              ? "Votre chemin se construit en expériences. Chacune s’ouvre quand vous avez vécu la précédente : avancez à votre rythme."
              : "Votre chemin se construit en expériences. Chacune s’ouvre après la séance où nous l’avons travaillée ensemble, pour que vous la viviez à votre rythme."}
          </p>
        </div>
        <div className="flex-[0_1_300px] flex flex-col gap-2.5">
          <div className="flex justify-between text-[13px] p-muted"><span>{p.done} expérience{p.done > 1 ? "s" : ""} vécue{p.done > 1 ? "s" : ""} sur {p.total}</span><span>{pct} %</span></div>
          <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--p-track)" }} role="img" aria-label={`Progression : ${pct} %`}><div className="h-full" style={{ width: `${pct}%`, background: "var(--p-accent)" }} /></div>
          {next && <span className="text-[13px] p-muted">{p.mode === "precedente" ? `Prochaine ouverture : « ${next.name} », après l’expérience en cours` : `Prochaine ouverture après votre séance ${next.afterSession}${next.on ? `, le ${sessionDay(next.on)}` : ""}`}</span>}
        </div>
      </header>

      {p.current ? <Current x={p.current} mode={p.mode} /> : <Waiting p={p} />}

      <section aria-labelledby={`chemin-${p.engagementId}`} className="flex flex-col gap-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-7 gap-y-3">
          <h2 id={`chemin-${p.engagementId}`} className="serif m-0 text-[34px] font-medium">Mon chemin</h2>
          <div className="flex flex-wrap gap-4 text-[13px] p-muted">
            {AXES.filter((a) => p.experiences.some((x) => x.module?.axis === a)).map((a) => <span key={a} className="inline-flex items-center gap-2"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-[3px]" style={{ background: axisColor(a) }} />{a}</span>)}
          </div>
        </div>
        <ol className="list-none m-0 p-0 grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))" }}>
          {p.experiences.map((x) => <Step key={`${x.position}-${x.moduleNotionId}`} x={x} mode={p.mode} />)}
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

      <section className="p-soft px-6 py-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex-[1_1_420px] flex flex-col gap-1">
          <span className="serif text-[24px] leading-tight">Envie d’avancer plus vite sur une expérience ?</span>
          <span className="text-[14.5px] p-muted leading-relaxed">Parlez-en à Laura lors de votre prochaine séance : elle peut ajouter une expérience à votre chemin ou en changer l’ordre.</span>
        </div>
        {p.booking ? <a href={p.booking} target="_blank" rel="noopener" className="p-btn-primary no-underline">Réserver ma séance</a> : <Link to="/parcours/accompagnement" className="p-btn-primary no-underline">Mon accompagnement</Link>}
      </section>
    </div>
  );
}

/** L'expérience en cours, en grand : ses trois temps (entrer, vivre, intégrer) et le bouton pour y aller. */
function Current({ x, mode }: { x: Exp; mode: Path["mode"] }) {
  const steps = [
    { key: "presentation", label: "Entrer", list: x.parts.presentation },
    { key: "experience", label: "Vivre l’expérience", list: x.parts.experience },
    { key: "prolonger", label: "Intégrer", list: x.parts.prolonger },
  ].filter((s) => s.list.length > 0);
  const firstOpen = steps.findIndex((s) => !s.list.every((l) => l.done));
  return (
    <section aria-label="Expérience en cours" className="rounded-[26px] text-white flex flex-wrap overflow-hidden" style={{ background: "linear-gradient(135deg, #141211 0%, #221F1D 55%, #46403C 100%)" }}>
      <div className="flex-[1_1_520px] p-[clamp(24px,3.5vw,44px)] flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-2 h-7 px-3 rounded-full text-[12px] font-semibold uppercase tracking-[0.08em]" style={{ background: "rgba(196,165,116,.18)", color: "#E0D3BD" }}><span aria-hidden="true" className="w-[7px] h-[7px] rounded-full" style={{ background: "#C4A574" }} />{x.state === "en_cours" ? "En cours" : "À vivre"}</span>
          {x.module && <span className="text-[13px] text-white/70">{moduleLine(x.module)}</span>}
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
          <Link to={href(x)} className="inline-flex items-center gap-2.5 h-12 px-5 rounded-[14px] no-underline text-[15px] font-semibold" style={{ background: "#FFFFFF", color: "#141211" }}>{x.state === "en_cours" ? "Continuer l’expérience" : "Vivre l’expérience"} <ArrowRight size={16} /></Link>
          {mode === "seance" && x.opensAfterSession && <span className="text-[13px] text-white/70">Ouverte après votre séance {x.opensAfterSession}</span>}
        </div>
      </div>
      <Stars />
    </section>
  );
}

/** « 3 exercices et un défi » : ce qui attend la personne pour prolonger l'expérience. */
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
        <p className="m-0 text-[15.5px] text-white/80">{p.mode === "precedente" ? "Votre première expérience arrive." : `Votre première expérience s’ouvre après votre séance ${n.afterSession}${n.on ? `, le ${sessionDay(n.on)}` : ""}.`}</p>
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
  return (
    <li className="rounded-[20px] p-[22px] flex flex-col gap-3.5" style={style}>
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
      {x.state === "vecue" && <Link to={href(x)} className="text-[13.5px] font-medium p-link">Revivre l’expérience</Link>}
      {x.state === "en_cours" && (
        <>
          <div aria-hidden="true" className="h-1 rounded overflow-hidden" style={{ background: "var(--p-track)" }}><div className="h-full" style={{ width: `${pct}%`, background: "var(--p-gold)" }} /></div>
          <Link to={href(x)} className="text-[13.5px] font-medium p-link">Continuer</Link>
        </>
      )}
      {x.state === "a_vivre" && <Link to={href(x)} className="text-[13.5px] font-medium p-link">Commencer</Link>}
      {x.state === "a_venir" && <span className="text-[13px] p-muted">{x.sectionId ? opensLine(mode, x.opensAfterSession, x.opensOn) : "En préparation"}</span>}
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
