import { useState } from "react";
import { useNavigate } from "react-router";
import { Compass } from "lucide-react";
import { PageHeader } from "@/components/Layout";
import { trpc } from "@/providers/trpc";
import { ExperiencePath } from "@/components/course/ExperiencePath";
import { ConsentDialog } from "@/components/course/ConsentDialog";

/**
 * Mon parcours : un seul chemin de briques. Le coaché suit la formation de son offre, adaptée pour lui ;
 * le membre du réseau suit la formation de base, au rythme de la formation.
 */
export default function Parcours() {
  const q = trpc.courses.paths.useQuery();
  const navigate = useNavigate();
  const [consent, setConsent] = useState<{ thenGo?: number | null } | null>(null);
  const paths = q.data?.paths ?? [];
  const started = paths.some((p) => p.started);
  // L'accord pour la mémoire du coach : demandé au moment de commencer, sans jamais bloquer le parcours
  const onStarted = (first: number | null) => (q.data?.consentNeeded ? setConsent({ thenGo: first }) : first && navigate(`/parcours/experiences/${first}`));
  return (
    <>
      {q.isLoading && <p className="p-muted text-center py-10 m-0">Chargement…</p>}
      {q.data && !paths.length && (
        <>
          <PageHeader eyebrow="Mon parcours" title="Mon parcours" intro="Votre parcours se construit expérience après expérience. Vos réponses restent privées." />
          <div className="p-soft p-10 text-center p-muted flex flex-col items-center gap-3"><Compass size={28} /><span>Votre parcours arrive bientôt.</span></div>
        </>
      )}
      {started && q.data?.consentNeeded && (
        <div className="p-soft p-4 mb-8 flex flex-wrap items-center justify-between gap-3 text-[14.5px]">
          <span className="flex-[1_1_260px]">Le coach peut garder le fil de votre chemin, si vous le souhaitez.</span>
          <button type="button" className="p-btn-outline p-btn-sm" onClick={() => setConsent({})}>Choisir</button>
        </div>
      )}
      {paths.map((p) => <div key={p.key} className="mb-14"><ExperiencePath p={p} onStarted={onStarted} /></div>)}
      <ConsentDialog open={!!consent} onDone={() => { const go = consent?.thenGo; setConsent(null); if (go) navigate(`/parcours/experiences/${go}`); }} />
    </>
  );
}
