import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, Check, Loader2, Lock, RotateCcw } from "lucide-react";
import { trpc } from "@/providers/trpc";

/** Le message d'un exercice : tout son stockage, à enregistrer. Tout ce qui ne suit pas ce format est ignoré. */
function readStorage(data: unknown, key: string): Record<string, string> | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { type?: unknown; exercise?: unknown; items?: unknown };
  if (d.type !== "presence:exercise-storage" || d.exercise !== key || !d.items || typeof d.items !== "object") return null;
  const items: Record<string, string> = {};
  for (const [k, v] of Object.entries(d.items as Record<string, unknown>).slice(0, 20)) if (typeof v === "string") items[k.slice(0, 80)] = v;
  return items;
}

type Status = "idle" | "saving" | "saved" | "retry" | "error" | "conflict";
const RETRY_MS = [5000, 15000, 60000];

/**
 * Un exercice intégré (la constellation de valeurs…), en grand : il s'ouvre dans un cadre isolé, comme
 * les tests, et chacune de ses modifications est enregistrée, chiffrée, dans l'espace du membre.
 * Un seul enregistrement à la fois, toujours le dernier état ; après une coupure, de nouveaux essais
 * espacés ; si l'exercice a été modifié ailleurs entre-temps, rien n'est écrasé.
 */
export default function ExercicePage() {
  const { key = "" } = useParams();
  const navigate = useNavigate();
  // Jamais relue en cours de route : une nouvelle adresse signée rechargerait le cadre.
  const q = trpc.parcours.exercise.useQuery({ key }, { enabled: !!key, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false });
  const save = trpc.parcours.saveExercise.useMutation();
  const utils = trpc.useUtils();
  const frame = useRef<HTMLIFrameElement>(null);
  const [status, setStatus] = useState<Status>("idle");
  const pending = useRef<Record<string, string> | null>(null);
  const busy = useRef(false);
  const base = useRef<Date | null | undefined>(undefined); // la version reçue avec la page
  const failures = useRef(0);
  const retryTimer = useRef<number | null>(null);
  const mounted = useRef(true);
  const stopped = useRef(false); // conflit ou refus définitif : plus aucun envoi
  const loadedAt = q.data?.updatedAt;
  const loaded = !!q.data;

  // La version de départ, une seule fois : les enregistrements la font ensuite avancer.
  useEffect(() => {
    if (loaded && base.current === undefined) base.current = loadedAt ? new Date(loadedAt) : null;
  }, [loaded, loadedAt]);

  useEffect(() => {
    mounted.current = true;
    const tell = (ok: boolean, text: string) => frame.current?.contentWindow?.postMessage({ type: ok ? "presence:exercise-saved" : "presence:exercise-failed", text }, "*");
    const flush = async () => {
      if (busy.current || !pending.current || stopped.current || base.current === undefined) return;
      const items = pending.current;
      pending.current = null;
      busy.current = true;
      if (mounted.current) setStatus("saving");
      try {
        const r = await save.mutateAsync({ key, items, base: base.current });
        base.current = new Date(r.updatedAt);
        failures.current = 0;
        if (mounted.current) { setStatus("saved"); tell(true, "Enregistré dans Présence"); }
        utils.parcours.dashboard.invalidate();
      } catch (e) {
        const code = (e as { data?: { code?: string } }).data?.code;
        if (code === "CONFLICT") {
          stopped.current = true;
          if (mounted.current) { setStatus("conflict"); tell(false, "Modifié ailleurs : recharge la page"); }
        } else if (code === "PAYLOAD_TOO_LARGE" || code === "BAD_REQUEST" || code === "NOT_FOUND" || code === "UNAUTHORIZED" || code === "FORBIDDEN") {
          stopped.current = true;
          if (mounted.current) { setStatus("error"); tell(false, "Enregistrement impossible"); }
        } else {
          // Coupure, serveur endormi : on réessaie plus tard, avec le dernier état connu.
          pending.current ??= items;
          const wait = RETRY_MS[Math.min(failures.current, RETRY_MS.length - 1)];
          failures.current++;
          if (mounted.current) {
            setStatus("retry");
            tell(false, "Pas encore enregistré : nouvel essai dans un instant");
            if (retryTimer.current) window.clearTimeout(retryTimer.current);
            retryTimer.current = window.setTimeout(() => { retryTimer.current = null; void flush(); }, wait);
          }
        }
      } finally {
        busy.current = false;
        // Un changement arrivé pendant l'envoi part aussitôt, sauf si l'on attend déjà un nouvel essai.
        if (pending.current && !retryTimer.current && failures.current === 0 && !stopped.current) void flush();
      }
    };
    const onMessage = (e: MessageEvent) => {
      // Seule la page de cet exercice, dans ce cadre, peut enregistrer.
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const items = readStorage(e.data, key);
      if (!items || stopped.current) return;
      pending.current = items;
      if (!retryTimer.current) void flush();
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      mounted.current = false;
      if (retryTimer.current) { window.clearTimeout(retryTimer.current); retryTimer.current = null; }
      // En quittant la page dans l'application, le dernier état part quand même.
      if (pending.current && !busy.current && !stopped.current && base.current !== undefined) {
        const items = pending.current;
        pending.current = null;
        save.mutate({ key, items, base: base.current });
      }
    };
  }, [key, save, utils]);

  // Fermer l'onglet avec des réponses pas encore enregistrées : le navigateur le rappelle.
  useEffect(() => {
    if (status !== "saving" && status !== "retry") return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [status]);

  const back = (
    <button type="button" className="p-btn-ghost self-start" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/parcours"))}>
      <ArrowLeft size={15} /> Retour
    </button>
  );
  if (q.error) {
    const missing = q.error.data?.code === "NOT_FOUND";
    return <div className="flex flex-col gap-4">{back}<p className="p-soft p-8 text-center p-muted m-0">{missing ? "Cet exercice n’existe pas." : "Cet exercice ne peut pas s’ouvrir pour l’instant. Réessayez dans quelques minutes."}</p></div>;
  }
  if (!q.data) return <p className="p-muted text-center py-20 m-0">Chargement…</p>;

  const alert = status === "conflict" ? "Cet exercice a été modifié dans un autre onglet ou sur un autre appareil. Rechargez la page pour reprendre la version la plus récente : vos dernières modifications ici ne sont pas enregistrées."
    : status === "error" ? "Vos réponses ne peuvent pas être enregistrées. Exportez-les depuis « Mes données » pour en garder une copie, et écrivez à Laura."
    : "";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {back}
        <span className="flex items-center gap-2 text-[13px] p-muted">
          {status === "saving" ? <><Loader2 size={14} className="animate-spin" /> Enregistrement…</>
            : status === "saved" ? <><Check size={14} /> Enregistré dans votre espace</>
            : status === "retry" ? <><Loader2 size={14} className="animate-spin" /> Connexion interrompue : nouvel essai dans un instant</>
            : <><Lock size={14} /> Vos réponses restent privées</>}
        </span>
      </div>
      {/* Seuls les problèmes sont annoncés aux lecteurs d'écran : l'enregistrement courant ne les interrompt pas. */}
      <div role="alert">
        {alert && (
          <div className="p-soft p-4 flex flex-wrap items-center justify-between gap-3 text-[14.5px]" style={{ borderLeft: "3px solid var(--p-accent)" }}>
            <span className="flex-[1_1_300px]">{alert}</span>
            {status === "conflict" && <button type="button" className="p-btn-primary p-btn-sm" onClick={() => window.location.reload()}><RotateCcw size={14} /> Recharger</button>}
          </div>
        )}
      </div>
      <h1 className="sr-only">{q.data.title}</h1>
      <iframe
        ref={frame}
        src={q.data.src}
        title={q.data.title}
        className="w-full rounded-3xl border-0"
        style={{ height: "calc(100dvh - 150px)", minHeight: 520, background: "#0a0a0f" }}
        sandbox="allow-scripts allow-forms allow-modals allow-downloads"
        referrerPolicy="no-referrer"
      />
      <p className="m-0 text-[12.5px] p-muted">Chaque modification est enregistrée, chiffrée, dans votre espace Présence : vous retrouvez votre travail à chaque visite, sur tous vos appareils. Personne d’autre n’y a accès. <Link to="/parcours" className="p-link">Mon tableau de bord</Link></p>
    </div>
  );
}
