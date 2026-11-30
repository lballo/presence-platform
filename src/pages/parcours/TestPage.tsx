import { useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ArrowLeft, ArrowRight, Check, Clock, Eye, Lock, RotateCcw, Share2, Stethoscope } from "lucide-react";
import { toast } from "sonner";
import { FullscreenBar, FullscreenButton } from "@/components/course/Fullscreen";
import { useFullscreen } from "@/lib/fullscreen";
import { HostedTest, TestEmbed } from "@/components/course/TestEmbed";
import type { TestResult } from "@/lib/courseTest";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { parisLongDate } from "@/lib/format";

type Data = RouterOutputs["resources"]["test"];
type Passage = Data["history"][number];

/** Passer un test : le cadre isolé, puis le résultat, les leçons liées, et l'historique des passages. */
export default function TestPage() {
  const { id } = useParams();
  const testId = Number(id);
  const q = trpc.resources.test.useQuery({ id: testId }, { enabled: !!testId });
  // Depuis le tableau de bord : ?resultat=ID ouvre ce passage-là
  const [params] = useSearchParams();
  const asked = Number(params.get("resultat")) || null;
  const back = <Link to="/parcours/tests" className="p-btn-ghost no-underline self-start"><ArrowLeft size={15} /> Mes tests</Link>;
  if (q.error) return <div className="flex flex-col gap-4">{back}<p className="p-soft p-8 text-center p-muted m-0">Ce test n’est pas disponible.</p></div>;
  if (!q.data) return <p className="p-muted text-center py-20 m-0">Chargement…</p>;
  return <div className="flex flex-col gap-5 max-w-[860px]">{back}<Test key={q.data.id} t={q.data} initialView={asked} /></div>;
}

/** Le test choisi dans une expérience (« Test intégré ») : le même cadre que dans Mes tests, dans la page de l'expérience. */
export function IntegratedTest({ id }: { id: number }) {
  const q = trpc.resources.test.useQuery({ id }, { retry: false });
  if (q.error) return <p className="p-soft m-0 p-5 text-center p-muted">Ce test n’est pas disponible pour le moment.</p>;
  if (!q.data) return <p className="m-0 p-muted text-[14px]">Chargement du test…</p>;
  return <div className="flex flex-col gap-4"><Test key={q.data.id} t={q.data} embedded /></div>;
}

function Test({ t, embedded, initialView }: { t: Data; embedded?: boolean; initialView?: number | null }) {
  const utils = trpc.useUtils();
  // auto : pas encore de passage, le test s'ouvre ; sinon, un résultat enregistré. taking : un passage en cours. finished : il vient de se terminer.
  const [mode, setMode] = useState<"auto" | "taking" | "finished">("auto");
  const [run, setRun] = useState(0);
  // Le passage montré : celui demandé (tableau de bord, Mes passages), sinon le plus récent
  const [view, setView] = useState<number | null>(initialView ?? null);
  // Les passages que le test n'a pas su réafficher, et ceux qu'il réaffiche déjà
  const [noReplay, setNoReplay] = useState<number[]>([]);
  const [replayed, setReplayed] = useState<number[]>([]);
  const received = useRef(false);
  const refresh = async () => { utils.resources.catalog.invalidate(); utils.resources.myProfile.invalidate(); utils.coachMemory.invalidate(); await utils.resources.test.invalidate({ id: t.id }); setMode("finished"); };
  const save = trpc.resources.saveResult.useMutation({
    onSuccess: async () => { await refresh(); toast.success("Résultat enregistré"); },
    onError: (e) => { received.current = false; toast.error(e.message); },
  });
  const done = trpc.resources.markDone.useMutation({ onSuccess: refresh, onError: (e) => toast.error(e.message) });
  // Plein écran pour passer le test sans le menu. À la fin, on y reste : la page de résultat du test se lit là, sans saut
  const { ref: fsRef, full, enter: enterFullscreen, leave: leaveFullscreen, style: fsStyle } = useFullscreen();
  // Un test peut envoyer plusieurs fois son résultat : seul le premier de ce passage compte
  const onResult = (result: TestResult) => {
    if (received.current) return;
    received.current = true;
    save.mutate({ testId: t.id, result });
  };
  const top = useRef<HTMLDivElement>(null);
  const toTop = () => { if (!embedded) top.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const retake = () => { received.current = false; setRun((r) => r + 1); setMode("taking"); toTop(); };
  const see = (id: number) => { setView(id); setMode("auto"); toTop(); };
  const latest = t.history[0];
  const viewed = t.history.find((p) => p.id === view) ?? latest;
  const showFrame = mode !== "auto" || !latest;
  // Un résultat enregistré se relit dans la page de résultat du test lui-même, quand le test sait la réafficher
  const replay = mode === "auto" && !!viewed?.result && t.frame.kind === "hosted" && !!t.frame.src && !noReplay.includes(viewed.id) ? viewed : null;
  const replayReady = !!replay && replayed.includes(replay.id);

  // Le résultat déjà enregistré, relu dans la page de résultat du test (dans le cadre plein écran)
  const replayView = replay ? (
<section className="flex flex-col gap-3" aria-label="Votre résultat">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="p-eyebrow">Votre résultat · {parisLongDate(new Date(replay.passedAt)).toLowerCase()}</span>
            {t.canRetake && <button type="button" className="p-btn-outline p-btn-sm" onClick={retake}><RotateCcw size={14} /> Refaire le test</button>}
          </div>
          {!replayReady && <p className="m-0 text-[14px] p-muted" role="status">Ouverture de votre résultat…</p>}
          {/* Le cadre reste caché tant que le test n'a pas affiché le résultat : on ne voit jamais son accueil */}
          <div style={replayReady ? undefined : { height: 0, overflow: "hidden" }}>
            <HostedTest key={`voir-${replay.id}`} src={t.frame.src!} title={`${t.title} : votre résultat`} onResult={() => {}} replay={{ result: { label: replay.result!.label ?? "", summary: replay.result!.summary ?? "", score: replay.result!.score ?? null, details: replay.result!.details }, passedAt: replay.passedAt }}
              onReplay={(shown) => (shown ? setReplayed((x) => [...x, replay.id]) : setNoReplay((x) => [...x, replay.id]))} />
          </div>
        </section>
  ) : null;
  return (
    <>
      <header ref={top} className="scroll-mt-20 flex flex-col gap-2">
        <span className="p-eyebrow">{t.themes.map((x) => x.name).join(" · ") || "Test"}</span>
        {embedded ? <h3 className="m-0 text-[clamp(22px,2.6vw,26px)] leading-tight">{t.title}</h3> : <h1 className="m-0 text-[clamp(32px,4.5vw,44px)] leading-[1.06]">{t.title}</h1>}
        {t.description && <p className="m-0 text-[16px] leading-relaxed p-muted">{t.description}</p>}
        <span className="text-[13.5px] p-muted flex flex-wrap items-center gap-x-4 gap-y-1">
          {t.durationMin !== null && <span className="flex items-center gap-1.5"><Clock size={14} /> {t.durationMin} min</span>}
          <span className="flex items-center gap-1.5"><Lock size={14} /> Votre résultat reste privé</span>
        </span>
      </header>
      {t.medicalNotice && <p role="note" className="p-soft m-0 p-3.5 flex items-start gap-2.5 text-[14.5px] font-medium"><Stethoscope size={17} className="flex-none mt-0.5" /> Ce test n’est pas un outil médical.</p>}

      {(showFrame || (mode === "auto" && !!viewed)) && (
        <>
          <FullscreenButton onClick={enterFullscreen} className="self-end -mb-2" />
          {/* Toujours le même élément : passer en plein écran ne recharge pas le test ; le résultat réaffiché s'agrandit aussi */}
          <div ref={fsRef} style={fsStyle}>
            {full && <FullscreenBar title={t.title} status={save.isPending ? "Enregistrement de votre résultat…" : mode === "finished" ? "Résultat enregistré" : undefined} onLeave={leaveFullscreen} />}
            <div className={`flex flex-col gap-3 ${full ? "w-full max-w-[1100px] mx-auto px-3 sm:px-6 py-4" : ""}`}>
              {replayView}
              {mode === "auto" && viewed && !replay && <Result p={viewed} canRetake={t.canRetake} onRetake={retake} />}
              {showFrame && (t.frame.kind === "hosted"
                ? (t.frame.src ? <HostedTest key={run} src={t.frame.src} title={t.title} onResult={onResult} /> : <p className="p-soft m-0 p-6 text-center p-muted">Ce test ne peut pas s’ouvrir pour l’instant.</p>)
                : <TestEmbed key={run} url={t.frame.url} title={t.title} onResult={onResult} />)}
              {showFrame && !t.sendsResult && mode !== "finished" && (
                <div className="p-soft p-4 flex flex-wrap items-center justify-between gap-3 text-[14.5px]">
                  <span className="flex-[1_1_260px]">Ce test ne transmet pas de résultat à Présence : vous êtes la seule personne à le voir. Indiquez simplement quand vous l’avez terminé.</span>
                  <button type="button" className="p-btn-primary p-btn-sm" disabled={done.isPending} onClick={() => done.mutate({ testId: t.id })}><Check size={15} /> J’ai terminé ce test</button>
                </div>
              )}
            </div>
          </div>
        </>
      )}
      {save.isPending && <p className="m-0 text-[14px] p-muted" role="status">Enregistrement de votre résultat…</p>}
      {/* Fini : le test garde sa page de résultat à l'écran ; une simple ligne dit que tout est enregistré */}
      {mode === "finished" && (
        <div role="status" className="p-soft px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-[14.5px]">
          <span className="flex items-center gap-2"><Check size={16} style={{ color: "var(--p-ok)" }} /> {latest?.result ? "Votre résultat est enregistré. Vous le retrouvez dans votre tableau de bord et dans Mes passages." : "Votre passage est noté."}</span>
          {t.canRetake && <button type="button" className="p-btn-ghost p-btn-sm" onClick={retake}><RotateCcw size={14} /> Refaire le test</button>}
        </div>
      )}

      {mode !== "taking" && latest && !embedded && t.lessons.length > 0 && (
        <section className="flex flex-col gap-2.5" aria-labelledby="plus-loin">
          <h2 id="plus-loin" className="m-0 text-[26px]">Pour aller plus loin</h2>
          <ul className="list-none m-0 p-0 flex flex-col gap-2">
            {t.lessons.map((l) => (
              <li key={l.id}>
                <Link to={l.href} className="p-card p-4 flex items-center gap-3 no-underline" style={{ color: "var(--p-ink)" }}>
                  <span className="flex flex-col min-w-0 flex-1"><span className="font-medium leading-snug">{l.title}</span><span className="text-[13px] p-muted">{l.courseTitle}{l.open ? "" : l.opensAt ? ` · s’ouvre le ${parisLongDate(new Date(l.opensAt)).toLowerCase()}` : " · à découvrir dans la formation"}</span></span>
                  <ArrowRight size={16} className="flex-none p-faint" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {t.history.length > 0 && <History items={t.history} current={mode === "auto" ? viewed?.id : undefined} onSee={see} />}
    </>
  );
}

/** Un résultat montré par la page elle-même : quand le test ne sait pas réafficher sa page de résultat. */
function Result({ p, canRetake, onRetake }: { p: Passage; canRetake: boolean; onRetake: () => void }) {
  const r = p.result;
  const details = Object.entries(r?.details ?? {});
  const numbers = details.length > 1 && details.every(([, v]) => typeof v === "number");
  const max = numbers ? Math.max(...details.map(([, v]) => v as number), 1) : 1;
  return (
    <section className="p-card p-5 sm:p-7 flex flex-col gap-5" aria-label="Votre résultat">
      <span className="p-eyebrow">Votre résultat · {parisLongDate(new Date(p.passedAt)).toLowerCase()}</span>
      {r ? (
        <>
          {r.label && <h2 className="m-0 serif text-[clamp(26px,3.2vw,32px)] leading-[1.15] font-medium">{r.label}</h2>}
          {r.score !== null && r.score !== undefined && r.score !== "" && <span className="text-[15px] font-medium">Score : {String(r.score)}</span>}
          {r.summary && <Summary text={r.summary} />}
          {details.length > 0 && (numbers ? (
            <ul className="list-none m-0 p-0 flex flex-col gap-2.5" aria-label="Le détail">
              {details.map(([k, v]) => (
                <li key={k} className="flex flex-col gap-1">
                  <span className="flex justify-between gap-3 text-[14.5px]"><span>{k}</span><span className="font-medium tabular-nums">{String(v)}</span></span>
                  <span aria-hidden="true" className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--p-surface-2)" }}><span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, ((v as number) / max) * 100))}%`, background: "var(--p-accent)" }} /></span>
                </li>
              ))}
            </ul>
          ) : <dl className="m-0 grid gap-x-5 gap-y-1.5 text-[14.5px]" style={{ gridTemplateColumns: "auto 1fr" }}>{details.map(([k, v]) => <div key={k} className="contents"><dt className="p-muted">{k}</dt><dd className="m-0">{String(v)}</dd></div>)}</dl>)}
        </>
      ) : <p className="m-0 text-[15px] p-muted">Test terminé. Ce test ne transmet pas de résultat : seul votre passage est noté.</p>}
      {canRetake && <button type="button" className="p-btn-outline p-btn-sm self-start" onClick={onRetake}><RotateCcw size={14} /> Refaire le test</button>}
    </section>
  );
}

/** Le texte d'un résultat, ligne à ligne : « Intitulé : texte » met l'intitulé en valeur, une ligne vide fait un paragraphe. */
function Summary({ text }: { text: string }) {
  const paragraphs = text.split(/\n\s*\n/).map((x) => x.split("\n").filter((l) => l.trim())).filter((x) => x.length);
  return (
    <div className="flex flex-col gap-4 text-[16px] leading-[1.75]">
      {paragraphs.map((lines, i) => (
        <div key={i} className="flex flex-col gap-2">
          {lines.map((line, j) => {
            const m = line.match(/^([^:]{2,60}?)\s:\s(.+)$/);
            return <p key={j} className="m-0">{m ? <><strong className="font-semibold">{m[1]}</strong> : {m[2]}</> : line}</p>;
          })}
        </div>
      ))}
    </div>
  );
}

function History({ items, current, onSee }: { items: Passage[]; current?: number; onSee: (id: number) => void }) {
  const utils = trpc.useUtils();
  const share = trpc.courses.shareTest.useMutation({ onSuccess: (_r, v) => { utils.resources.test.invalidate(); toast.success(v.shared ? "Résultat partagé avec Laura" : "Partage repris : ce résultat redevient privé"); }, onError: (e) => toast.error(e.message) });
  return (
    <section className="flex flex-col gap-2.5" aria-labelledby="passages">
      <h2 id="passages" className="m-0 text-[26px]">Mes passages</h2>
      <ol className="list-none m-0 p-0 flex flex-col gap-2">
        {items.map((p) => (
          <li key={p.id} className="p-soft p-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1" style={p.id === current ? { outline: "1.5px solid var(--p-accent-line)" } : undefined}>
            <span className="flex flex-col min-w-0 flex-[1_1_240px]"><span className="text-[13px] p-muted">{parisLongDate(new Date(p.passedAt))}{p.id === current ? " · affiché" : ""}</span><span className="text-[15px] font-medium line-clamp-2">{p.result?.label || (p.result?.summary ? "Résultat enregistré" : "Sans résultat transmis")}</span></span>
            <span className="flex flex-wrap gap-1">
              {p.result && p.id !== current && <button type="button" className="p-btn-ghost text-[13px] min-h-0" onClick={() => onSee(p.id)}><Eye size={13} /> Voir ce résultat</button>}
              {p.result && <button type="button" className="p-btn-ghost text-[13px] min-h-0" disabled={share.isPending} onClick={() => share.mutate({ id: p.id, shared: !p.sharedAt })}><Share2 size={13} /> {p.sharedAt ? "Partagé avec Laura · reprendre" : "Partager avec Laura"}</button>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
