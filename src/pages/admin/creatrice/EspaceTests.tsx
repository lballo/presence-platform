import { useState } from "react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { useUpload } from "@/lib/upload";
import { plural } from "@/lib/formation";
import { since } from "@/lib/espace";
import { TryTest } from "../construire/BuildTests";
import { notionUrl } from "../construire/labels";
import { EspaceShell, EspaceTitle } from "./EspaceShell";

/**
 * Catalogue de tests, au design de l'Espace créatrice (Laura, 1er déc. 2026) : les thèmes en pastilles, les tests en cartes.
 * Notion fait foi pour les fiches ; le fichier HTML d'un test se dépose ici, et le test s'essaie sans rien enregistrer.
 */
type Test = RouterOutputs["build"]["tests"]["tests"][number];
const small = "text-[12px] font-light pf-muted";
const STATUS = { brouillon: "Brouillon", relecture: "En relecture", publie: "Publié" } as const;

export default function EspaceTests() {
  const q = trpc.build.tests.useQuery();
  const [theme, setTheme] = useState<string>("");
  const [trying, setTrying] = useState<number | null>(null);
  const d = q.data;
  const shown = (d?.tests ?? []).filter((t) => !theme || t.themes.includes(theme));
  return (
    <EspaceShell>
      <EspaceTitle over="Espace créatrice" title="Catalogue de tests" />
      <p className="-mt-3 max-w-[640px] text-[14px] font-light pf-muted">Les fiches (titre, description, thèmes, statut) se modifient dans Notion, page « Catalogue de tests ». Ici : déposer le fichier d’un test, l’essayer, suivre les passages. Les chiffres sont des totaux : ni nom, ni résultat.</p>
      {q.isLoading && <p className="pf-muted">Chargement…</p>}
      {d && (
        <>
          <section aria-label="Thèmes" className="flex flex-col gap-3">
            <div className="pf-label pb-2" style={{ fontSize: 10, borderBottom: "1px solid var(--pf-ink)" }}>Thèmes · {plural(d.themes.length, "rubrique", "rubriques")} de Mes tests</div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="pf-pill" aria-pressed={!theme} onClick={() => setTheme("")}>Tous <span className="pf-muted">{d.tests.length}</span></button>
              {d.themes.map((t) => (
                <button key={t.id} type="button" className="pf-pill" aria-pressed={theme === t.name} onClick={() => setTheme(theme === t.name ? "" : t.name)} title={t.status === "publie" ? (t.profileLabel ? `Dans le profil : ${t.profileLabel}` : undefined) : "Brouillon : pas encore visible dans Mes tests"}>
                  {t.name} <span className="pf-muted">{t.testCount}</span>{t.status !== "publie" && <span style={{ color: "var(--pf-red)" }}> · brouillon</span>}
                </button>
              ))}
            </div>
          </section>
          {!shown.length && <p className="pf-muted pf-light">Aucun test{theme ? " dans ce thème" : ""} pour l’instant.</p>}
          <div className="grid gap-6" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(340px, 100%), 1fr))" }}>
            {shown.map((t) => <TestCard key={t.id} t={t} onTry={() => setTrying(t.id)} />)}
          </div>
        </>
      )}
      {trying !== null && <TryTest id={trying} onClose={() => setTrying(null)} />}
    </EspaceShell>
  );
}

function TestCard({ t, onTry }: { t: Test; onTry: () => void }) {
  const utils = trpc.useUtils();
  const file = useUpload("testFile");
  const setFile = trpc.build.setTestFile.useMutation({
    onSuccess: (r) => { utils.build.tests.invalidate(); toast.success(r.sendsResult ? "Fichier déposé : il envoie bien son résultat" : "Fichier déposé : il n’envoie pas de résultat, les passages seront notés sans contenu"); },
    onError: (e) => toast.error(e.message),
  });
  const send = async (picked: File) => {
    try {
      // Certains systèmes n'indiquent pas le type d'un fichier .html
      const html = picked.type === "text/html" || !/\.html?$/i.test(picked.name) ? picked : new File([picked], picked.name, { type: "text/html" });
      const r = await file.upload(html);
      setFile.mutate({ id: t.id, path: r.path, name: picked.name.slice(0, 200) });
    } catch (e) { toast.error(e instanceof Error ? e.message : "Envoi impossible"); }
  };
  const busy = file.busy || setFile.isPending;
  const published = t.status === "publie";
  return (
    <article className="flex flex-col" style={{ border: "1px solid var(--pf-line)" }}>
      <div className="p-5 flex flex-col gap-2 flex-auto">
        <div className="flex flex-wrap gap-2 items-center pf-label" style={{ fontSize: 10 }}>
          <span className="px-2 py-[3px]" style={{ background: published ? "var(--pf-s2)" : "#F7E4E1", color: published ? "var(--pf-ink)" : "var(--pf-red)" }}>{STATUS[t.status as keyof typeof STATUS] ?? t.status}</span>
          {t.themes.map((n) => <span key={n} className="pf-muted">{n}</span>)}
        </div>
        <h2 style={{ fontSize: 26, lineHeight: 1.15 }}>{t.title}</h2>
        {t.description && <p className="m-0 text-[13.5px] font-light leading-relaxed">{t.description}</p>}
        <p className={`m-0 ${small}`}>{[t.durationMin !== null ? `${t.durationMin} min` : "", t.resultType, t.canRetake ? "peut être refait" : ""].filter(Boolean).join(" · ")}</p>
        <div className="mt-2 px-3.5 py-3 text-[12.5px] font-light" style={{ background: "var(--pf-s1)" }}>
          {t.file
            ? <><span style={{ color: "var(--pf-ink)" }}>{t.file.name || "Fichier HTML"}</span>{t.file.updatedAt ? `, déposé ${since(t.file.updatedAt)}` : ""}<br /><span className="pf-muted">{t.file.sendsResult ? "Il envoie son résultat dans le profil du membre." : "Il n’envoie pas de résultat : les passages sont notés sans contenu."}</span></>
            : t.linkUrl ? <span className="pf-muted break-all">En ligne ailleurs : {t.linkUrl}</span> : <span className="pf-muted">Aucun fichier pour l’instant.</span>}
        </div>
        <p className="m-0 text-[13px]">{plural(t.stats.people, "personne", "personnes")} · {plural(t.stats.passages, "passage", "passages")}{t.stats.lastAt && <span className="pf-muted font-light"> · dernier {since(t.stats.lastAt)}</span>}</p>
        {t.issues.length > 0 && <ul className="m-0 pl-4 text-[12.5px]" style={{ color: "var(--pf-red)" }}>{t.issues.map((i) => <li key={i}>{i}</li>)}</ul>}
      </div>
      <div className="flex flex-wrap items-center gap-2.5 px-5 py-4" style={{ borderTop: "1px solid var(--pf-line)" }}>
        <label className={`pf-btn pf-btn-red pf-btn-sm ${busy ? "opacity-60 pointer-events-none" : "cursor-pointer"}`}>
          <input type="file" accept=".html,.htm,text/html" className="hidden" aria-label={`${t.file ? "Remplacer" : "Déposer"} le fichier HTML de ${t.title}`} disabled={busy} onChange={(e) => { const picked = e.target.files?.[0]; e.target.value = ""; if (picked) void send(picked); }} />
          {file.busy ? `Envoi… ${file.progress ?? 0} %` : setFile.isPending ? "Vérification…" : t.file ? "Remplacer le fichier" : "Déposer le fichier"}
        </label>
        <button type="button" className="pf-btn pf-btn-line pf-btn-sm" disabled={!t.opens} onClick={onTry}>Essayer</button>
        <a href={notionUrl(t.notionPageId)} target="_blank" rel="noopener noreferrer" className="ml-auto text-[12px]">Fiche Notion →</a>
      </div>
    </article>
  );
}
