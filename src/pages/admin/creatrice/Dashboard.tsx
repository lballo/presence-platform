import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { lessonUrl } from "@/lib/formation";
import { CreateModule, type Axis } from "../construire/BuildHome";
import { EspaceShell, EspaceTitle } from "./EspaceShell";
import { since } from "@/lib/espace";

/** La couleur de chaque pilier dans « Vos piliers » (maquette). */
const PILLAR_BAR: Record<string, string> = { Enracinement: "#C4A574", "Souveraineté": "#A83932", "Singularité": "#AFA098", Expression: "#211E1C" };
const serif = { fontFamily: "var(--pf-serif)" } as const;
const money = (cents: number, currency: string) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: currency.toUpperCase(), maximumFractionDigits: 0 }).format(cents / 100);
const weekday = (d: Date | string) => {
  const t = new Date(d);
  const day = t.toLocaleDateString("fr-FR", { weekday: "short", timeZone: "Europe/Paris" });
  const h = Number(t.toLocaleString("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/Paris" }));
  return `${day.charAt(0).toUpperCase()}${day.slice(1)} ${h} h`;
};

/** Le tableau de bord de l'Espace créatrice. */
export default function EspaceDashboard() {
  const me = trpc.members.me.useQuery();
  const q = trpc.creatrice.dashboard.useQuery();
  const utils = trpc.useUtils();
  const [newModule, setNewModule] = useState<Axis | null>(null);
  const read = trpc.creatrice.markRead.useMutation({ onSuccess: () => utils.creatrice.invalidate(), onError: (e) => toast.error(e.message) });
  const d = q.data;
  const today = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" });
  const maxExp = Math.max(1, ...(d?.pillars.map((p) => p.experiences) ?? [1]));
  return (
    <EspaceShell>
      <EspaceTitle over={today} title={`Bonjour ${me.data?.firstName ?? ""}`} actions={<>
        <Link to="/admin/createur/relances" className="pf-btn pf-btn-line">Écrire un e-mail</Link>
        <button type="button" className="pf-btn pf-btn-line" onClick={() => setNewModule("Enracinement")}>+ Nouveau module</button>
        <Link to="/admin/createur/contenus?onglet=modules" className="pf-btn pf-btn-red">+ Nouvelle expérience</Link>
      </>} />

      {!d ? <p className="pf-muted">{q.error?.message ?? "Chargement…"}</p> : <>
        <section aria-label="Chiffres clés" className="flex flex-wrap gap-6">
          <div className="pf-black px-8 py-7 flex-[3_1_520px]">
            <h2 className="pf-label pf-label-rose mb-5" style={{ fontFamily: "var(--pf-sans)", fontSize: 10, fontWeight: 500 }}>Votre contenu</h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-5">
              <Stat n={d.content.formations} label="formations publiées" />
              <Stat n={d.content.modules} label="modules" />
              <Stat n={d.content.experiences} label="expériences publiées" />
              <Stat n={d.content.toComplete} label="modules à compléter" accent />
            </div>
          </div>
          <div className="px-8 py-7 flex-[2_1_320px]" style={{ border: "1px solid var(--pf-line)" }}>
            <h2 className="pf-label pf-muted mb-5" style={{ fontFamily: "var(--pf-sans)", fontSize: 10, fontWeight: 500 }}>Vos membres · ce mois-ci</h2>
            <div className="grid grid-cols-3 gap-4">
              <Stat light n={d.people.active} label="membres actifs" />
              <Stat light n={d.people.fresh} label="nouveaux membres" />
              <Stat light n={d.people.sales ? d.people.sales.count : null} label={d.people.sales?.count ? `ventes · ${money(d.people.sales.amount, d.people.sales.currency)}` : "ventes"} />
            </div>
            <p className="mt-4 text-[11px] pf-light pf-muted">{!d.people.salesReady ? "Les ventes s’afficheront quand Stripe sera relié à Présence." : d.people.salesError ? `Stripe : ${d.people.salesError}` : "Ventes encaissées sur Stripe depuis le 1er du mois."}</p>
          </div>
        </section>

        <div className="flex flex-wrap gap-10 items-start">
          <section aria-label="À faire" className="min-w-0 flex flex-col gap-8 flex-[3_1_480px]">
            <div id="commentaires">
              <h2 style={{ fontSize: 30 }}>Commentaires à lire</h2>
              <p className="text-[12px] pf-light pf-muted mt-1 mb-3">{d.comments.total ? `${d.comments.total} sans réponse de votre part` : "Sans réponse de votre part"}</p>
              {!d.comments.items.length && <p className="py-4 text-[13px] pf-light pf-muted" style={{ borderTop: "1px solid var(--pf-line)" }}>Tout est lu. Les nouveaux commentaires des membres arriveront ici.</p>}
              {d.comments.items.map((c) => (
                <div key={c.id} className="flex gap-3.5 py-4" style={{ borderTop: "1px solid var(--pf-line)" }}>
                  <div aria-hidden="true" className="flex-[0_0_34px] h-[34px] rounded-full flex items-center justify-center text-[11px] font-medium" style={{ background: "var(--pf-s3)" }}>{c.initials}</div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[12px] pf-muted"><span className="font-medium" style={{ color: "var(--pf-ink)" }}>{c.author}</span> · {c.where} · {since(c.createdAt)}{c.privateToCoach ? " · pour vous seule" : ""}</div>
                    <p className="mt-1 mb-2 text-[14px] pf-light leading-relaxed whitespace-pre-line">{c.body}</p>
                    <div className="flex gap-[18px] text-[12px]">
                      {c.moduleId && <Link to={`${lessonUrl(c.moduleId, c.lessonId)}#commentaires`} style={{ color: "var(--pf-red)" }}>Répondre</Link>}
                      <button type="button" className="p-0 border-0 bg-transparent text-[12px] pf-muted cursor-pointer" disabled={read.isPending} onClick={() => read.mutate({ ids: [c.id] })}>Marquer comme lu</button>
                    </div>
                  </div>
                </div>
              ))}
              {d.comments.total > d.comments.items.length && <Link to="/admin/createur/commentaires" className="block pt-3 text-[12px]" style={{ borderTop: "1px solid var(--pf-line)" }}>Voir les {d.comments.total} commentaires à lire →</Link>}
            </div>

            <div>
              <h2 className="mb-3" style={{ fontSize: 30 }}>Contenu à compléter</h2>
              <div className="text-[13px]" style={{ borderBottom: d.todo.length ? "1px solid var(--pf-line)" : undefined }}>
                {!d.todo.length && <p className="py-4 pf-light pf-muted" style={{ borderTop: "1px solid var(--pf-line)" }}>Rien à compléter : chaque module a au moins une leçon et une formation.</p>}
                {d.todo.map((t, i) => (
                  <Link key={i} to={`/admin/createur/modules/${t.moduleId}`} className="flex justify-between gap-4 py-3.5 no-underline" style={{ borderTop: "1px solid var(--pf-line)" }}>
                    <span>{t.label}</span>
                    <span className="whitespace-nowrap" style={{ color: t.tone === "red" ? "var(--pf-red)" : "var(--pf-muted)" }}>{t.note}</span>
                  </Link>
                ))}
              </div>
            </div>
          </section>

          <aside className="min-w-0 flex flex-col gap-8 flex-[2_1_320px]">
            <section className="px-[26px] py-6" style={{ background: "var(--pf-s1)" }}>
              <h2 className="pf-label pf-muted mb-4" style={{ fontFamily: "var(--pf-sans)", fontSize: 10, fontWeight: 500 }}>Cette semaine</h2>
              <div className="flex flex-col gap-3.5 text-[13px]">
                {!d.thisWeek.length && <span className="pf-light pf-muted">Rien de prévu dans les sept prochains jours.</span>}
                {d.thisWeek.map((w, i) => (
                  <div key={i} className="flex gap-3.5">
                    <span className="flex-[0_0_72px] italic text-[17px]" style={{ ...serif, color: "var(--pf-red)" }}>{weekday(w.at)}</span>
                    <span className="pf-light">{w.label}</span>
                  </div>
                ))}
              </div>
            </section>

            <section>
              <h2 className="pf-label pf-muted mb-1.5" style={{ fontFamily: "var(--pf-sans)", fontSize: 10, fontWeight: 500 }}>Vos piliers</h2>
              <p className="text-[12px] pf-light pf-muted mb-4">Modules et expériences publiées par pilier</p>
              {d.pillars.map((p) => (
                <div key={p.name} className="py-3" style={{ borderTop: "1px solid var(--pf-line)" }}>
                  <div className="flex justify-between text-[13px]"><span>{p.name}</span><span className="pf-light pf-muted">{p.modules} module{p.modules > 1 ? "s" : ""} · {p.experiences} expérience{p.experiences > 1 ? "s" : ""}</span></div>
                  <div className="mt-2 h-1.5" style={{ background: "var(--pf-s3)" }}><div className="h-1.5" style={{ width: `${Math.round((p.experiences / maxExp) * 100)}%`, background: PILLAR_BAR[p.name] }} /></div>
                </div>
              ))}
            </section>

            <section className="px-6 py-[22px]" style={{ border: "1px solid var(--pf-line)" }}>
              <h2 className="pf-label pf-muted mb-3.5" style={{ fontFamily: "var(--pf-sans)", fontSize: 10, fontWeight: 500 }}>E-mails actifs</h2>
              <div className="text-[13px] pf-light leading-[1.9]">{d.mails.length ? d.mails.map((m) => <div key={m}>{m}</div>) : <span className="pf-muted">Aucun e-mail automatique n’est activé.</span>}</div>
              <Link to="/admin/createur/relances" className="inline-block mt-3 text-[12px]">Gérer les e-mails →</Link>
            </section>
          </aside>
        </div>
      </>}
      <CreateModule axis={newModule} onClose={() => setNewModule(null)} />
    </EspaceShell>
  );
}

function Stat({ n, label, accent, light }: { n: number | null; label: string; accent?: boolean; light?: boolean }) {
  return (
    <div>
      <div style={{ ...serif, fontSize: 48, lineHeight: 1, color: n === null ? "#CFC5BB" : accent ? "var(--pf-rose)" : undefined }}>{n ?? "—"}</div>
      <div className="mt-2 text-[12px] font-light" style={{ color: light ? "var(--pf-muted)" : "#B9AEA3" }}>{label}</div>
    </div>
  );
}
