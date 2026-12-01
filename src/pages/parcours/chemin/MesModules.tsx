import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { membershipUrl } from "@/lib/supabase";
import { ConsentDialog } from "@/components/course/ConsentDialog";
import { PfPage } from "@/components/formation/ui";
import { Caption } from "@/components/course/Blocks";
import { formatLabel, lessonUrl, minutes, PILLARS, pillarBg, pillarDark, plural } from "@/lib/formation";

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
      <header className="mb-16">
        <span className="pf-label pf-muted">Mon chemin</span>
        <h1 style={{ fontSize: "clamp(42px, 5.4vw, 60px)", lineHeight: 1.05, margin: "12px 0 14px" }}>Mes modules</h1>
        <p className="pf-light max-w-[620px]" style={{ fontSize: 15, lineHeight: 1.8 }}>Un nouveau module s’ouvre chaque semaine. Reprenez là où vous en étiez, ou avancez à votre rythme dans les modules de votre parcours.</p>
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
    <section className="flex flex-col gap-16 mb-24" aria-label={p.title}>
      {p.kind === "reseau" && !p.started
        ? <Hero axis={bricks[0]?.module?.axis} eyebrow="Votre parcours" title={p.title} line={p.tagline || `${plural(bricks.length, "module", "modules")}, un par semaine`}>
            <button type="button" className="pf-btn pf-btn-red self-start" disabled={starting} onClick={onStart}>Commencer mon parcours</button>
          </Hero>
        : current ? <Current b={current} /> : p.started && <Waiting bricks={bricks} />}

      <div>
        <div className="flex flex-wrap items-center justify-between gap-5 mb-7">
          <h2 style={{ fontSize: 36 }}>{p.title}</h2>
          {pillars.length > 1 && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrer par pilier">
              {["", ...pillars].map((x) => (
                <button key={x || "tous"} type="button" aria-pressed={pillar === x} onClick={() => setPillar(x)}
                  className="min-h-9 px-4 py-2 rounded-full text-[12px] cursor-pointer"
                  style={pillar === x ? { border: "1px solid var(--pf-ink)", background: "var(--pf-ink)", color: "#fff" } : { border: "1px solid #D9D0C7", background: "transparent", color: "var(--pf-ink)" }}>
                  {x || "Tous"}
                </button>
              ))}
            </div>
          )}
        </div>
        <ul className="list-none m-0 p-0 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((b) => <li key={b.position} className="flex"><Card b={b} /></li>)}
        </ul>
      </div>
    </section>
  );
}

/** L'emplacement d'une photo : l'icône et la mention, que Laura remplacera par ses vraies photos. */
function PhotoSpot({ label, dark }: { label: string; dark?: boolean }) {
  return (
    <span className="flex flex-col items-center justify-center gap-2 text-[11px]" style={{ color: dark ? "#B9AEA3" : "var(--pf-muted)" }}>
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" /><circle cx="9" cy="10" r="2" /><path d="M3 18l6-5 4 3 3-2 5 4" /></svg>
      {label}
    </span>
  );
}

/** Le module en cours, en grand (maquette) : la photo plein cadre sous un voile sombre ; à droite, « Ensuite ». */
function Hero({ cover, credit, eyebrow, title, line, children, side }: { axis?: string | null; cover?: string | null; credit?: string; eyebrow: string; title: string; line: string; children: React.ReactNode; side?: React.ReactNode }) {
  return (
    <section className="relative overflow-hidden" style={{ background: "#5A524B", color: "#F4EFE9" }} aria-label={eyebrow}>
      {cover && <img src={cover} alt="" className="absolute inset-0 w-full h-full object-cover" />}
      <div aria-hidden="true" className="absolute inset-0" style={{ background: "rgba(33,30,28,.66)" }} />
      {!cover && (
        <div aria-hidden="true" className="absolute right-5 top-4 flex items-center gap-2 text-[11px]" style={{ color: "#D9CEC3" }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2"><rect x="3" y="4" width="18" height="16" /><circle cx="9" cy="10" r="2" /><path d="M3 18l6-5 4 3 3-2 5 4" /></svg>
          [Photo de couverture · plein cadre]
        </div>
      )}
      <div className="relative flex flex-wrap items-stretch" style={{ minHeight: 340 }}>
        <div className="flex-[1_1_480px] px-8 py-12 sm:px-12 sm:py-14">
          <span className="pf-label" style={{ color: "var(--pf-rose)" }}>{eyebrow}</span>
          <h2 style={{ fontSize: 44, lineHeight: 1.1, margin: "12px 0 6px" }}>{title}</h2>
          <p className="text-[14px] pf-light" style={{ color: "#E4DCD3", marginBottom: 24 }}>{line}</p>
          {children}
        </div>
        {side && <div className="flex-[1_1_320px] px-8 py-12 sm:px-12 sm:py-14" style={{ borderLeft: "1px solid rgba(244,239,233,.2)" }}>{side}</div>}
      </div>
      {/* Une photo Unsplash : son photographe est crédité, comme Unsplash le demande */}
      {cover && credit && <p className="pf-credit absolute right-4 bottom-3 m-0 text-[11px]" style={{ color: "#D9CEC3" }}><Caption text={credit} /></p>}
    </section>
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
  const total = b.lessons.length;
  const pct = total ? Math.round((b.doneLessons / total) * 100) : 0;
  return (
    <Hero axis={b.module?.axis} cover={b.module?.coverUrl} credit={b.module?.coverCredit} eyebrow={`En cours${b.module?.axis ? ` · ${b.module.axis}` : ""}`} title={b.name}
      line={resume ? [`Leçon ${at + 1} sur ${total}`, resume.title, minutes(resume.minutes)].filter(Boolean).join(" · ") : ""}
      side={after.length > 0 && (
        <>
          <span className="pf-label" style={{ color: "#B9AEA3" }}>Ensuite</span>
          <div className="mt-4 flex flex-col gap-[18px]">
            {after.map((l, i) => (
              <div key={l.id} className="flex gap-4">
                <span className="italic text-[20px] leading-none" style={{ fontFamily: "var(--pf-serif)", color: "#B9AEA3" }}>{at + i + 2}</span>
                <span>
                  <span className="block text-[14px]">{l.title}</span>
                  <span className="block mt-0.5 text-[12px] font-light" style={{ color: "#B9AEA3" }}>{[formatLabel(l.format), minutes(l.minutes), l.done ? "✓ terminée" : ""].filter(Boolean).join(" · ")}</span>
                </span>
              </div>
            ))}
          </div>
        </>
      )}>
      <div className="max-w-[420px] h-[2px]" style={{ background: "rgba(244,239,233,.25)" }} role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={b.doneLessons}>
        <div className="h-[2px]" style={{ width: `${pct}%`, background: "var(--pf-red)" }} />
      </div>
      <div className="mt-2 text-[12px] font-light" style={{ color: "#B9AEA3" }}>{b.doneLessons} leçon{b.doneLessons > 1 ? "s" : ""} sur {total} terminée{b.doneLessons > 1 ? "s" : ""}</div>
      {resume && b.moduleId && <Link to={lessonUrl(b.moduleId, resume.id)} className="pf-btn pf-btn-red mt-7">Reprendre la leçon</Link>}
    </Hero>
  );
}

function Card({ b }: { b: Brick }) {
  const experiences = b.lessons.filter((l) => l.format === "experience").length;
  const lessons = b.lessons.length;
  const classics = lessons - experiences; // « 2 leçons · 1 expérience » : les expériences ne sont pas comptées deux fois
  const done = b.state === "vecue";
  const going = b.open && !done && b.doneLessons > 0;
  const status = done ? "✓ Terminé" : b.open ? (b.doneLessons ? `En cours · ${b.doneLessons} sur ${lessons}` : "Ouvert") : opensLabel(b);
  const action = done ? "Revoir →" : b.open ? (b.doneLessons ? "Reprendre →" : "Commencer →") : "";
  const pct = done ? 100 : lessons ? Math.round((b.doneLessons / lessons) * 100) : 0;
  const dark = pillarDark(b.module?.axis);
  const inner = (
    <>
      <span className="relative block overflow-hidden" style={{ aspectRatio: "4 / 3", background: pillarBg(b.module?.axis) }}>
        {b.module?.coverUrl
          ? <img src={b.module.coverUrl} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
          : <span className="absolute inset-0 flex"><span className="m-auto"><PhotoSpot label="[Photo de couverture]" dark={dark} /></span></span>}
        {/* La carte est un lien : le crédit Unsplash y est en texte simple (les liens sont dans le bandeau et la leçon) */}
        {b.module?.coverUrl && b.module.coverCredit && <span className="absolute left-2.5 bottom-2 text-[10px] px-1.5 py-0.5" style={{ background: "rgba(33,30,28,.55)", color: "#F4EFE9" }}>{b.module.coverCredit.replace(/^Photo : (.+) sur Unsplash \(@[\w-]+\)$/, "Photo : $1 · Unsplash")}</span>}
        {b.module?.axis && <span className="pf-label absolute right-3.5 top-3.5 px-2.5 py-1.5" style={{ fontSize: 10, background: "var(--pf-black)", color: "#F4EFE9" }}>{b.module.axis}</span>}
      </span>
      <span className="flex flex-col gap-2 flex-auto px-[18px] pt-5 pb-[22px]">
        <span className="pf-serif" style={{ fontSize: 26, lineHeight: 1.15 }}>{b.name}</span>
        <span className="text-[12px] font-light pf-muted">{[classics ? plural(classics, "leçon", "leçons") : "", experiences ? plural(experiences, "expérience", "expériences") : ""].filter(Boolean).join(" · ")}</span>
        <span className="block mt-auto pt-3.5">
          <span className="block h-[2px]" style={{ background: "var(--pf-line)" }}><span className="block h-[2px]" style={{ width: `${pct}%`, background: "var(--pf-red)" }} /></span>
          <span className="flex justify-between mt-2.5 text-[12px]">
            <span style={{ color: going ? "var(--pf-red)" : "var(--pf-muted)" }}>{status}</span>
            {action && <span className="pf-muted">{action}</span>}
          </span>
        </span>
      </span>
    </>
  );
  const box = "flex flex-col w-full no-underline scroll-mt-6";
  const style = { border: "1px solid var(--pf-line)", color: "var(--pf-ink)" };
  return b.open && b.moduleId
    ? <Link id={`module-${b.moduleId}`} to={`/parcours/modules/${b.moduleId}`} className={`${box} hover:shadow-[0_6px_24px_rgba(33,30,28,.06)] transition-shadow`} style={style}>{inner}</Link>
    : <div id={b.moduleId ? `module-${b.moduleId}` : undefined} className={box} style={style} aria-disabled="true">{inner}</div>;
}
