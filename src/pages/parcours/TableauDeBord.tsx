import { useId, type ReactNode } from "react";
import { Link } from "react-router";
import { ArrowRight, Check, Compass, Flag, Gem, HeartHandshake, Layers, Sparkles, Trophy } from "lucide-react";
import { PageHeader } from "@/components/Layout";
import { trpc } from "@/providers/trpc";
import { parisLongDate } from "@/lib/format";

const CONSTELLATION = "/parcours/exercices/constellation";

/**
 * Mon parcours, le tableau de bord : une vue d'ensemble de ce que la personne a déjà construit.
 * Ses trois valeurs clés et ses besoins (la constellation de valeurs), sa progression dans son
 * parcours, ses défis relevés et les résultats de ses tests. Tout reste privé.
 */
export default function TableauDeBord() {
  const dash = trpc.parcours.dashboard.useQuery();
  const courses = trpc.courses.paths.useQuery();
  const profile = trpc.resources.myProfile.useQuery();
  const d = dash.data;
  // En cas d'erreur, chaque bloc le dit au lieu de rester sur « Chargement… ».
  const wait = (failed: boolean) => (failed ? <p className="m-0 text-[14px] p-muted">Indisponible pour l’instant. Rechargez la page dans quelques minutes.</p> : <Loading />);
  // Un résultat par thème publié, puis ceux des tests publiés sans thème publié
  const results = [
    ...(profile.data?.themes ?? []).flatMap((t) => (t.result ? [{ key: `t${t.id}`, label: `${t.emoji ? `${t.emoji} ` : ""}${t.profileLabel}`, title: t.result.title, summary: t.result.summary, href: `/parcours/tests/${t.result.testId}?resultat=${t.result.resultId}` }] : [])),
    ...(profile.data?.otherResults ?? []).map((r) => ({ key: `x${r.testId}`, label: r.testTitle, title: r.title, summary: r.summary, href: `/parcours/tests/${r.testId}?resultat=${r.resultId}` })),
  ];

  return (
    <>
      <PageHeader eyebrow="Mon parcours" title="Mon tableau de bord" intro="Ce que vous avez déjà construit : vos valeurs, vos besoins, votre progression, vos défis relevés et vos tests. Tout reste privé." />
      <div className="grid gap-5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(420px, 100%), 1fr))" }}>
        <Panel icon={<Gem size={17} />} title="Mes trois valeurs clés" wide action={<Link to={CONSTELLATION} className="p-btn-ghost text-[13.5px] no-underline">{d?.valueCount ? "Ma constellation" : "Commencer"} <ArrowRight size={14} /></Link>}>
          {!d ? wait(dash.isError) : d.values.length ? (
            <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(200px, 100%), 1fr))" }}>
              {d.values.map((v, i) => (
                <article key={`${v.name}-${i}`} className="p-soft p-4 flex flex-col gap-1.5">
                  <span className="text-[12px] p-muted">{i + 1}<sup>{i ? "e" : "re"}</sup> · importance {v.importance} sur 10</span>
                  <span className="serif text-[26px] leading-tight">{v.name}</span>
                  {v.meaning && <p className="m-0 text-[14px] leading-relaxed p-muted">{v.meaning}</p>}
                  {v.action && <p className="m-0 text-[13.5px]" style={{ color: "var(--p-accent-text)" }}>Mon prochain pas : {v.action}</p>}
                </article>
              ))}
            </div>
          ) : (
            <Empty text="Vous n’avez pas encore nommé vos valeurs. La constellation de valeurs vous y aide : chaque étoile est une valeur, avec son histoire et ce qu’elle guide aujourd’hui." to={CONSTELLATION} cta="Allumer ma première étoile" />
          )}
          {!!d && d.valueCount > 3 && <p className="m-0 text-[13px] p-muted">Et {d.valueCount - 3} autre{d.valueCount - 3 > 1 ? "s" : ""} valeur{d.valueCount - 3 > 1 ? "s" : ""} dans votre constellation.</p>}
        </Panel>

        <Panel icon={<HeartHandshake size={17} />} title="Mes besoins">
          {!d ? wait(dash.isError) : d.needs.length ? (
            <ul className="list-none m-0 p-0 flex flex-col gap-2.5">
              {d.needs.map((n, i) => (
                <li key={i} className="flex flex-col gap-0.5">
                  <span className="text-[12.5px] p-muted">Pour « {n.value} »</span>
                  <span className="text-[15px] leading-relaxed">{n.need}</span>
                </li>
              ))}
            </ul>
          ) : <p className="m-0 text-[14.5px] p-muted leading-relaxed">Vos besoins apparaîtront ici quand vous aurez répondu, pour une valeur, à « De quoi aurais-je besoin ? » (étape « Ajuster » de la constellation).</p>}
        </Panel>

        <Panel icon={<Compass size={17} />} title="Ma progression" action={<Link to="/parcours/formations" className="p-btn-ghost text-[13.5px] no-underline">Mes parcours <ArrowRight size={14} /></Link>}>
          {!courses.data ? wait(courses.isError) : courses.data.paths.length ? (
            <ul className="list-none m-0 p-0 flex flex-col gap-4">
              {courses.data.paths.map((p) => {
                const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
                return (
                  <li key={p.key} className="flex flex-col gap-1.5">
                    <Link to="/parcours/formations" className="font-medium no-underline leading-snug" style={{ color: "var(--p-ink)" }}>{p.title}</Link>
                    <span className="flex items-center justify-between text-[13px] p-muted"><span>{p.started ? `${p.done} expérience${p.done > 1 ? "s" : ""} vécue${p.done > 1 ? "s" : ""} sur ${p.total}` : "Pas encore commencé"}</span><span>{pct} %</span></span>
                    <span className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--p-track)" }} role="img" aria-label={`Progression : ${pct} %`}><span className="block h-full rounded-full" style={{ width: `${pct}%`, background: "var(--p-accent)" }} /></span>
                    {p.current ? <span className="text-[13.5px]"><span className="p-muted">Expérience en cours : </span>{p.current.name}</span>
                      : p.nextOpening ? <span className="text-[13.5px]"><span className="p-muted">{p.nextOpening.on ? `S’ouvre ${parisLongDate(new Date(p.nextOpening.on)).toLowerCase()} : ` : "Prochaine expérience : "}</span>{p.nextOpening.name}</span>
                      : p.total && p.done === p.total ? <span className="flex items-center gap-1.5 text-[13.5px]"><Check size={14} style={{ color: "var(--p-accent-text)" }} /> Parcours vécu en entier</span> : null}
                  </li>
                );
              })}
            </ul>
          ) : <p className="m-0 text-[14.5px] p-muted">Votre parcours arrive bientôt.</p>}
        </Panel>

        <Panel icon={<Trophy size={17} />} title={d?.challengeCount ? `Mes défis relevés · ${d.challengeCount}` : "Mes défis relevés"}>
          {!d ? wait(dash.isError) : d.challenges.length ? (
            <ul className="list-none m-0 p-0 flex flex-col gap-2.5">
              {d.challenges.map((c, i) => (
                <li key={i}>
                  <Link to={c.href} className="flex items-start gap-2.5 no-underline" style={{ color: "var(--p-ink)" }}>
                    <Flag size={15} className="flex-none mt-1" style={{ color: "var(--p-accent-text)" }} />
                    <span className="flex flex-col min-w-0"><span className="font-medium leading-snug">{c.title}</span><span className="text-[12.5px] p-muted">{c.where} · {parisLongDate(new Date(c.doneAt)).toLowerCase()}</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="m-0 text-[14.5px] p-muted leading-relaxed">Les défis se trouvent dans les expériences de votre parcours. Quand vous en relevez un, appuyez sur « J’ai relevé ce défi » : il apparaîtra ici.</p>}
        </Panel>

        <Panel icon={<Layers size={17} />} title="Mes résultats de tests" wide action={<Link to="/parcours/tests" className="p-btn-ghost text-[13.5px] no-underline">Mes tests <ArrowRight size={14} /></Link>}>
          {!profile.data ? wait(profile.isError) : results.length ? (
            <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(240px, 100%), 1fr))" }}>
              {results.map((r) => (
                // Le détail se lit dans la page du test : la même page de résultat qu'à la fin du test
                <Link key={r.key} to={r.href} className="p-soft p-4 flex flex-col gap-1.5 no-underline hover:brightness-[.98]" style={{ color: "var(--p-ink)" }}>
                  <span className="text-[12.5px] p-muted">{r.label}</span>
                  <span className="serif text-[21px] leading-tight line-clamp-2">{r.title || "Test passé"}</span>
                  {/* Une ligne par information, comme le test l'envoie ; les trois premières suffisent ici */}
                  {r.summary && <p className="m-0 text-[13.5px] p-muted leading-relaxed whitespace-pre-line line-clamp-3">{r.summary.split(/\n\s*\n/)[0]}</p>}
                  <span className="mt-auto pt-1 text-[13px] font-medium flex items-center gap-1" style={{ color: "var(--p-accent-text)" }}>Voir le détail <ArrowRight size={13} /></span>
                </Link>
              ))}
            </div>
          ) : <p className="m-0 text-[14.5px] p-muted">Pas encore de résultat. Les tests vous aident à mieux vous connaître : vos résultats restent privés.</p>}
          {!!profile.data?.untaken && <Link to="/parcours/tests?filtre=a-faire" className="p-link text-[14px] self-start"><Sparkles size={13} className="inline -mt-0.5" /> {profile.data.untaken} test{profile.data.untaken > 1 ? "s" : ""} à découvrir</Link>}
        </Panel>
      </div>
    </>
  );
}

function Panel({ icon, title, action, wide, children }: { icon: ReactNode; title: string; action?: ReactNode; wide?: boolean; children: ReactNode }) {
  const id = useId();
  return (
    <section className="p-card p-5 sm:p-6 flex flex-col gap-4" style={wide ? { gridColumn: "1 / -1" } : undefined} aria-labelledby={id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="m-0 text-[22px] flex items-center gap-2"><span style={{ color: "var(--p-accent-text)" }}>{icon}</span>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Empty({ text, to, cta }: { text: string; to: string; cta: string }) {
  return (
    <div className="flex flex-col gap-3 items-start">
      <p className="m-0 text-[14.5px] p-muted leading-relaxed">{text}</p>
      <Link to={to} className="p-btn-primary p-btn-sm no-underline">{cta}</Link>
    </div>
  );
}

const Loading = () => <p className="m-0 text-[14px] p-muted">Chargement…</p>;
