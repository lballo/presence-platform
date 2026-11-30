import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { membershipUrl } from "@/lib/supabase";
import { ConsentDialog } from "@/components/course/ConsentDialog";
import { Bar, Cover, PfPage } from "@/components/formation/ui";
import { formatLabel, lessonUrl, minutes, PILLARS, plural } from "@/lib/formation";

type Path = RouterOutputs["courses"]["paths"]["paths"][number];
type Brick = Path["bricks"][number];

const DAY = 86400000;
/** « S'ouvre lundi », « Dans 2 semaines », « Après la séance 3 ». */
function opensLabel(b: Brick): string {
  if (b.opensAfterSession) return `Après la séance ${b.opensAfterSession}`;
  if (!b.opensOn) return "Bientôt";
  const days = Math.ceil((new Date(b.opensOn).getTime() - Date.now()) / DAY);
  if (days <= 1) return "S’ouvre demain";
  if (days <= 7) return `S’ouvre ${new Date(b.opensOn).toLocaleDateString("fr-FR", { weekday: "long", timeZone: "Europe/Paris" })}`;
  return `Dans ${Math.round(days / 7)} semaines`;
}

/** La leçon où reprendre : la première pas encore terminée, sinon la première. */
const resumeOf = (b: Brick) => b.lessons.find((l) => !l.done) ?? b.lessons[0];

/**
 * Mon chemin · Mes modules (maquette « Mes modules ») : le module en cours en grand, les modules de la formation en
 * cartes filtrables par pilier, puis « À découvrir » (les modules et expériences vendus seuls, dès que les offres existent).
 */
export default function MesModules() {
  const q = trpc.courses.paths.useQuery();
  const me = trpc.members.me.useQuery().data;
  const navigate = useNavigate();
  const utils = trpc.useUtils();
  const [consent, setConsent] = useState<{ thenGo?: number | null } | null>(null);
  const start = trpc.courses.start.useMutation({
    onSuccess: (r) => { utils.courses.paths.invalidate(); if (q.data?.consentNeeded) setConsent({ thenGo: r.firstModuleId }); else if (r.firstModuleId) navigate(`/parcours/modules/${r.firstModuleId}`); },
    onError: (e) => toast.error(e.message),
  });
  const paths = q.data?.paths ?? [];
  // Retour depuis une leçon (« ← Mes modules ») : la page s'ouvre sur la carte du module quitté
  const loaded = !!q.data;
  useEffect(() => {
    if (!loaded || !location.hash.startsWith("#module-")) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [loaded]);
  const join = me?.accessType === "individuel" ? membershipUrl() : "";
  return (
    <PfPage>
      {join && (
        <a href={join} target="_blank" rel="noopener" className="pf-black pf-label no-underline flex justify-center gap-2 py-2.5 mb-8" style={{ color: "#fff" }}>
          Réseau Présence · 14 jours d’essai offerts · <span className="underline">Découvrir</span>
        </a>
      )}
      <header className="flex flex-col gap-3 mb-10 max-w-[680px]">
        <span className="pf-label pf-muted">Mon chemin</span>
        <h1>Mes modules</h1>
        <p className="pf-light text-[15.5px] pf-muted">Un nouveau module s’ouvre chaque semaine. Reprenez là où vous en étiez, ou avancez à votre rythme.</p>
      </header>
      {q.isLoading && <p className="pf-muted">Chargement…</p>}
      {q.data && !paths.length && <p className="pf-surface p-10 text-center pf-muted">Votre chemin arrive bientôt.</p>}
      {paths.map((p) => <Formation key={p.key} p={p} starting={start.isPending} onStart={() => start.mutate({ courseId: p.courseId })} />)}
      <ConsentDialog open={!!consent} onDone={() => { const go = consent?.thenGo; setConsent(null); if (go) navigate(`/parcours/modules/${go}`); }} />
    </PfPage>
  );
}

function Formation({ p, starting, onStart }: { p: Path; starting: boolean; onStart: () => void }) {
  const [pillar, setPillar] = useState<string>("");
  const bricks = p.bricks.filter((b) => b.moduleId && b.totalLessons > 0);
  const current = p.current && p.current.totalLessons > 0 ? p.current : null;
  const shown = pillar ? bricks.filter((b) => b.module?.axis === pillar) : bricks;
  const pillars = PILLARS.filter((x) => bricks.some((b) => b.module?.axis === x));
  return (
    <section className="flex flex-col gap-10 mb-20" aria-label={p.title}>
      {p.kind === "reseau" && !p.started
        ? <Hero axis={bricks[0]?.module?.axis} eyebrow="Votre parcours" title={p.title} line={p.tagline || `${plural(bricks.length, "module", "modules")}, un par semaine`}>
            <button type="button" className="pf-btn pf-btn-red self-start" disabled={starting} onClick={onStart}>Commencer mon parcours</button>
          </Hero>
        : current ? <Current b={current} /> : p.started && <Waiting bricks={bricks} />}

      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2>{p.title}</h2>
          {pillars.length > 1 && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrer par pilier">
              <button type="button" className="pf-pill" aria-pressed={!pillar} onClick={() => setPillar("")}>Tous</button>
              {pillars.map((x) => <button key={x} type="button" className="pf-pill" aria-pressed={pillar === x} onClick={() => setPillar(x)}>{x}</button>)}
            </div>
          )}
        </div>
        <ul className="list-none m-0 p-0 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((b) => <li key={b.position}><Card b={b} /></li>)}
        </ul>
      </div>
    </section>
  );
}

function Hero({ axis, cover, eyebrow, title, line, children, side }: { axis?: string | null; cover?: string | null; eyebrow: string; title: string; line: string; children: React.ReactNode; side?: React.ReactNode }) {
  return (
    <div className="relative overflow-hidden" style={{ minHeight: 420 }}>
      <Cover axis={axis} url={cover} className="!absolute inset-0 !aspect-auto" />
      <div className="absolute inset-0" style={{ background: "linear-gradient(90deg, rgba(20,18,17,.82) 0%, rgba(20,18,17,.55) 60%, rgba(20,18,17,.35) 100%)" }} />
      <div className="relative grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px] p-8 sm:p-12 text-white pf-dark">
        <div className="flex flex-col gap-4 max-w-[560px]">
          <span className="pf-label" style={{ color: "var(--pf-rose)" }}>{eyebrow}</span>
          <h2 style={{ fontSize: "clamp(36px,4.6vw,52px)" }}>{title}</h2>
          <p className="text-[14px] pf-light" style={{ color: "#e9e1d8" }}>{line}</p>
          {children}
        </div>
        {side}
      </div>
    </div>
  );
}

/** Tous les modules ouverts sont terminés : on dit simplement quand le suivant s'ouvre. */
function Waiting({ bricks }: { bricks: Brick[] }) {
  const next = bricks.find((b) => !b.open);
  const allDone = bricks.every((b) => b.state === "vecue");
  return (
    <div className="pf-surface px-8 py-7 flex flex-wrap items-center justify-between gap-4">
      <div className="flex flex-col gap-1">
        <span className="pf-label pf-muted">{allDone ? "Parcours terminé" : "Module terminé"}</span>
        <span className="pf-serif text-[26px] leading-tight">{allDone ? "Vous avez vécu tous les modules de ce parcours." : next ? `Prochain module : ${next.name}` : "Le prochain module arrive bientôt."}</span>
        {!allDone && next && <span className="text-[13px] pf-muted pf-light">{opensLabel(next)}</span>}
      </div>
    </div>
  );
}

function Current({ b }: { b: Brick }) {
  const resume = resumeOf(b);
  const at = b.lessons.findIndex((l) => l.id === resume?.id);
  const after = b.lessons.slice(at + 1, at + 4);
  return (
    <Hero axis={b.module?.axis} cover={b.module?.coverUrl} eyebrow={`En cours${b.module?.axis ? ` · ${b.module.axis}` : ""}`} title={b.name}
      line={resume ? [`Leçon ${at + 1} sur ${b.lessons.length}`, resume.title, minutes(resume.minutes)].filter(Boolean).join(" · ") : ""}
      side={after.length > 0 && (
        <div className="flex flex-col gap-3 self-end">
          <span className="pf-label" style={{ color: "#b9aea4" }}>Ensuite</span>
          {after.map((l, i) => (
            <div key={l.id} className="flex gap-3 py-2" style={{ borderTop: "1px solid rgba(255,255,255,.15)" }}>
              <span className="pf-serif text-[20px] leading-none">{at + i + 2}</span>
              <span className="flex flex-col"><span className="text-[13.5px]">{l.title}</span><span className="text-[11.5px]" style={{ color: "#b9aea4" }}>{[formatLabel(l.format), minutes(l.minutes), l.done ? "✓ terminée" : ""].filter(Boolean).join(" · ")}</span></span>
            </div>
          ))}
        </div>
      )}>
      <div className="flex flex-col gap-2 max-w-[360px]">
        <Bar value={b.doneLessons} total={b.lessons.length} />
        <span className="text-[12px]" style={{ color: "#e9e1d8" }}>{b.doneLessons} leçon{b.doneLessons > 1 ? "s" : ""} sur {b.lessons.length} terminée{b.doneLessons > 1 ? "s" : ""}</span>
      </div>
      {resume && b.moduleId && <Link to={lessonUrl(b.moduleId, resume.id)} className="pf-btn pf-btn-red self-start">Reprendre la leçon</Link>}
    </Hero>
  );
}

function Card({ b }: { b: Brick }) {
  const experiences = b.lessons.filter((l) => l.format === "experience").length;
  const lessons = b.lessons.length;
  const classics = lessons - experiences; // « 2 leçons · 1 expérience » : les expériences ne sont pas comptées deux fois
  const done = b.state === "vecue";
  const status = done ? "✓ Terminé" : b.open ? (b.doneLessons ? `En cours · ${b.doneLessons} sur ${lessons}` : "Ouvert") : opensLabel(b);
  const action = done ? "Revoir →" : b.open ? (b.doneLessons ? "Reprendre →" : "Commencer →") : "";
  const inner = (
    <>
      <Cover axis={b.module?.axis} url={b.module?.coverUrl} label={b.module?.axis} />
      <div className="flex flex-col gap-2 pt-4">
        <span className="pf-serif text-[24px] leading-tight">{b.name}</span>
        <span className="text-[12.5px] pf-muted">{[classics ? plural(classics, "leçon", "leçons") : "", experiences ? plural(experiences, "expérience", "expériences") : ""].filter(Boolean).join(" · ")}</span>
        <span className="flex justify-between items-center pt-2 text-[12.5px]" style={{ borderTop: "1px solid var(--pf-line)" }}>
          <span style={{ color: done ? "var(--pf-gold)" : b.open ? "var(--pf-red)" : "var(--pf-muted)" }}>{status}</span>
          {action && <span className="pf-label">{action}</span>}
        </span>
      </div>
    </>
  );
  return b.open && b.moduleId
    ? <Link id={`module-${b.moduleId}`} to={`/parcours/modules/${b.moduleId}`} className="no-underline flex flex-col group scroll-mt-6">{inner}</Link>
    : <div id={b.moduleId ? `module-${b.moduleId}` : undefined} className="flex flex-col opacity-80 scroll-mt-6">{inner}</div>;
}
