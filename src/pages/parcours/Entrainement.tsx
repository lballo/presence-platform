import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { AlertCircle, ArrowRight, Download, Gauge, Loader2, Mic, RotateCcw, Sparkles, Square, Timer, Volume2, Waves } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { PageHeader } from "@/components/Layout";
import { sendVideoInChunks } from "@/lib/videoUpload";
import {
  RATE, countFillers, countWords, estimatePitch, formatClock, levelPercent, newTracker, pickTip, rateBand, rms, semitoneSpread,
  spreadLabel, summarize, toDb, totalFillers, track, wordsPerMinute, type Summary, type Tip, type TrackerState,
} from "@/lib/liveSpeech";

/* Entraînement en direct : la personne parle face à sa caméra, la page mesure sa voix et son débit
   au fil de l'eau, puis rend un bilan. Les mesures sont faites dans le navigateur ; la vidéo ne part
   vers Présence IA que si la personne demande le bilan détaillé. */

const TOPICS = [
  { key: "libre", label: "Sujet libre", text: "Parlez du sujet de votre choix : une présentation à préparer, une idée à défendre." },
  { key: "pitch", label: "Me présenter", text: "Présentez-vous comme au début d’une réunion importante : qui vous êtes, ce que vous apportez." },
  { key: "projet", label: "Défendre un projet", text: "Convainquez votre comité de direction de soutenir un projet qui vous tient à cœur." },
  { key: "annonce", label: "Annoncer une décision", text: "Annoncez à votre équipe une décision difficile, avec clarté et bienveillance." },
  { key: "reussite", label: "Raconter une réussite", text: "Racontez une réussite récente : le contexte, ce que vous avez fait, ce que vous en retenez." },
];
const DURATIONS = [1, 2, 3, 5];
const FREE_MAX = 15 * 60;
const TICK_MS = 100;

type Phase = "setup" | "starting" | "live" | "done" | "error";

/* La reconnaissance vocale du navigateur (Chrome, Edge, Safari) n'a pas de types dans TypeScript. */
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start(): void; stop(): void; abort(): void;
};

/** Pourquoi la parole ne sera pas transcrite sur cet appareil ; null si elle le sera. */
function recognitionGap(): "android" | "missing" | null {
  if (typeof window === "undefined") return "missing";
  // Sur Android, Chrome répète des morceaux de phrase et bipe à chaque relance : les mots comptés seraient faux.
  // En « version pour ordinateur », Android se présente comme Linux : on le reconnaît à l'écran tactile.
  const ua = navigator.userAgent;
  if (/Android/i.test(ua) || (/Linux/.test(ua) && !/CrOS/.test(ua) && navigator.maxTouchPoints > 1)) return "android";
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  return w.SpeechRecognition || w.webkitSpeechRecognition ? null : "missing";
}
function recognitionClass(): (new () => Recognition) | null {
  if (recognitionGap()) return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/* Le MP4 d'abord : il porte sa durée (la vidéo se parcourt) et se relit partout. Le WebM ensuite. */
function recorderType(): string {
  const options = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4;codecs=avc1,opus", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  return options.find((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)) ?? "";
}

/* Après une coupure de la transcription, on la relance ; au-delà de ce nombre d'arrêts sans aucun
   mot en dix secondes, on abandonne (micro pris par une autre application, service qui refuse). */
const MAX_RESTARTS = 5;
// Une coupure réseau n'en fait pas partie : on relance, et MAX_RESTARTS abandonne si elle dure.
const FATAL_RECOGNITION = ["not-allowed", "service-not-allowed", "language-not-supported", "audio-capture"];

/** Tout ce que la séance garde entre deux mesures, hors de React pour ne pas redessiner à chaque pas. */
type Session = {
  stream: MediaStream;
  audio: AudioContext;
  analyser: AnalyserNode;
  buf: Float32Array<ArrayBuffer>;
  recorder: MediaRecorder | null;
  chunks: Blob[];
  recognition: Recognition | null;
  recognitionLost: boolean;
  restarts: number[];
  lastFinal: string;
  heardSince: boolean;
  timer: number;
  t0: number;
  limit: number;
  finalText: string;
  interim: string;
  counted: number;
  wordTimes: number[];
  fillerTimes: number[];
  pitches: { t: number; f: number }[];
  voiced: { t: number; db: number }[];
  tracker: TrackerState;
  running: boolean;
  audioOnly: boolean;
};

type View = { elapsed: number; db: number; speaking: boolean; wpm: number | null; spread: number | null; fillers: number; pauses: number; transcript: string; tip: Tip | null; listening: boolean };
const EMPTY_VIEW: View = { elapsed: 0, db: -100, speaking: false, wpm: null, spread: null, fillers: 0, pauses: 0, transcript: "", tip: null, listening: false };

type Recording = { blob: Blob; url: string };

export default function Entrainement() {
  const [phase, setPhase] = useState<Phase>("setup");
  const [topic, setTopic] = useState(TOPICS[0].key);
  const [minutes, setMinutes] = useState<number | null>(2);
  const [error, setError] = useState("");
  const [view, setView] = useState<View>(EMPTY_VIEW);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [transcript, setTranscript] = useState("");
  const [recording, setRecording] = useState<Recording | null>(null);
  const [audioOnly, setAudioOnly] = useState(false);
  const [gap] = useState(recognitionGap);
  const session = useRef<Session | null>(null);
  const tipRef = useRef<{ tip: Tip | null; since: number }>({ tip: null, since: 0 });
  const videoEl = useRef<HTMLVideoElement>(null);
  const alive = useRef(false);
  const urlRef = useRef<string | null>(null);

  // Quitter la page arrête la caméra et le micro, et libère la vidéo gardée en mémoire.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopEverything();
      dropRecording();
    };
  }, []);

  // Fermer ou recharger l'onglet pendant la séance la perdrait : le navigateur le rappelle.
  useEffect(() => {
    if (phase !== "live" && phase !== "starting") return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase]);

  function dropRecording() {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
  }

  function stopEverything() {
    const s = session.current;
    if (!s) return;
    s.running = false;
    window.clearInterval(s.timer);
    const rec = s.recognition;
    s.recognition = null;
    try { rec?.abort(); } catch { /* déjà arrêtée */ }
    try { if (s.recorder && s.recorder.state !== "inactive") s.recorder.stop(); } catch { /* déjà arrêté */ }
    s.stream.getTracks().forEach((t) => t.stop());
    s.audio.close().catch(() => {});
  }

  function fail(message: string) {
    if (!alive.current) return;
    setError(message);
    setPhase("error");
  }

  async function openDevices(): Promise<{ stream: MediaStream; audioOnly: boolean } | null> {
    if (!navigator.mediaDevices?.getUserMedia) {
      fail("Ce navigateur ne donne pas accès à la caméra et au micro. Ouvrez cette page dans une version à jour de Chrome, Edge ou Safari.");
      return null;
    }
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: false };
    try {
      return { stream: await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" }, audio }), audioOnly: false };
    } catch (e) {
      const name = e instanceof DOMException ? e.name : "";
      if (name === "SecurityError") {
        fail("Le navigateur bloque la caméra et le micro sur cette page. Ouvrez Présence dans un onglet ordinaire de Chrome, Edge ou Safari.");
        return null;
      }
      // Pas de caméra, caméra prise par une autre application, ou caméra seule refusée :
      // on s'entraîne au micro seul. Si le micro aussi est refusé, ce second appel échoue aussitôt.
      try {
        return { stream: await navigator.mediaDevices.getUserMedia({ audio }), audioOnly: true };
      } catch (e2) {
        const name2 = e2 instanceof DOMException ? e2.name : "";
        fail(name2 === "NotAllowedError" || name2 === "SecurityError"
          ? "Le navigateur n’a pas accès au micro. Autorisez-le dans la barre d’adresse (icône à gauche de l’adresse) et, sur Mac, dans Réglages Système > Confidentialité et sécurité > Micro, puis réessayez."
          : name2 === "NotFoundError" ? "Aucun micro trouvé sur cet appareil."
          : "Le micro est peut-être utilisé par une autre application (visio en cours ?). Fermez-la et réessayez.");
        return null;
      }
    }
  }

  async function begin() {
    setError(""); setPhase("starting"); setSummary(null); setTranscript(""); setView(EMPTY_VIEW);
    setRecording(null); dropRecording();
    tipRef.current = { tip: null, since: 0 };

    const opened = await openDevices();
    if (!opened) return;
    const { stream } = opened;
    // La personne a quitté la page pendant la demande d'autorisation : on éteint tout de suite.
    if (!alive.current) { stream.getTracks().forEach((t) => t.stop()); return; }

    let audio: AudioContext | null = null;
    try {
      audio = new AudioContext();
      const analyser = audio.createAnalyser();
      // Environ 43 ms de son à chaque mesure, quelle que soit la fréquence de la carte son.
      analyser.fftSize = audio.sampleRate > 100000 ? 8192 : audio.sampleRate > 50000 ? 4096 : 2048;
      audio.createMediaStreamSource(stream).connect(analyser);
      if (audio.state === "suspended") await audio.resume().catch(() => {});
      if (!alive.current) { stream.getTracks().forEach((t) => t.stop()); audio.close().catch(() => {}); return; }

      let recorder: MediaRecorder | null = null;
      if (!opened.audioOnly && typeof MediaRecorder !== "undefined") {
        const type = recorderType();
        try { recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 1_500_000 }); } catch { recorder = null; }
      }

      const s: Session = {
        stream, audio, analyser, buf: new Float32Array(analyser.fftSize), recorder, chunks: [], recognition: null, recognitionLost: false,
        restarts: [], lastFinal: "", heardSince: false, timer: 0, t0: performance.now(), limit: minutes ? minutes * 60 : FREE_MAX, finalText: "", interim: "",
        counted: 0, wordTimes: [], fillerTimes: [], pitches: [], voiced: [], tracker: newTracker(), running: true, audioOnly: opened.audioOnly,
      };
      session.current = s;
      setAudioOnly(opened.audioOnly);
      const now = () => (performance.now() - s.t0) / 1000;

      if (recorder) {
        recorder.ondataavailable = (e) => { if (e.data.size) s.chunks.push(e.data); };
        try { recorder.start(1000); } catch { s.recorder = null; }
      }

      startRecognition(s, now);

      let lastView = 0;
      s.timer = window.setInterval(() => {
        if (!s.running) return;
        const t = now();
        s.analyser.getFloatTimeDomainData(s.buf);
        const db = toDb(rms(s.buf));
        const { voice, speaking, run, silence } = track(s.tracker, t, db);
        if (voice) {
          s.voiced.push({ t, db });
          const f = estimatePitch(s.buf, s.audio.sampleRate);
          if (f) s.pitches.push({ t, f });
        }
        if (t >= s.limit) { finish(); return; }
        if (t - lastView < 0.25) return;
        lastView = t;

        // Le volume se lit sur les seuls instants où la voix sonne, pas sur les blancs entre les mots.
        while (s.voiced.length && s.voiced[0].t < t - 5) s.voiced.shift();
        const speechDb = s.voiced.length > 10 ? s.voiced.reduce((a, v) => a + v.db, 0) / s.voiced.length : null;
        const spread = semitoneSpread(s.pitches.filter((p) => p.t > t - 15).map((p) => p.f));
        // Le débit se mesure depuis le premier mot : le silence d'avant ne compte pas.
        const first = s.wordTimes[0];
        const wpm = s.recognition && first != null ? wordsPerMinute(s.wordTimes, t, t - first) : null;
        const candidate = pickTip({
          elapsed: t, wpm, speechDb, run, silence, spread, heard: s.tracker.heardOnce,
          recentFillers: s.recognition ? s.fillerTimes.filter((x) => x > t - 20).length : 0,
        });
        // Un conseil reste affiché au moins quatre secondes, pour avoir le temps de le lire.
        const held = tipRef.current;
        if (candidate?.key !== held.tip?.key && (t - held.since >= 4 || !held.tip)) tipRef.current = { tip: candidate, since: t };

        setView({
          elapsed: t, db: speechDb ?? db, speaking, wpm, spread, fillers: totalFillers(countFillers(`${s.finalText} ${s.interim}`)), pauses: s.tracker.pauses,
          transcript: `${s.finalText} ${s.interim}`.trim(), tip: tipRef.current.tip, listening: !!s.recognition,
        });
      }, TICK_MS);

      setPhase("live");
    } catch {
      // Une étape a échoué (son, enregistreur) : on ne laisse ni caméra ni micro allumés.
      if (session.current?.stream === stream) stopEverything();
      else { stream.getTracks().forEach((t) => t.stop()); audio?.close().catch(() => {}); }
      fail("Impossible de démarrer l’entraînement sur ce navigateur. Essayez avec une version à jour de Chrome, Edge ou Safari.");
    }
  }

  /** Ajoute une phrase entendue ; les mots parasites sont datés sur le texte entier, comme au bilan. */
  function appendFinal(s: Session, text: string, t: number) {
    const before = totalFillers(countFillers(s.finalText));
    s.finalText += (s.finalText ? " " : "") + text;
    const n = totalFillers(countFillers(s.finalText)) - before;
    for (let k = 0; k < n; k++) s.fillerTimes.push(t);
  }

  function startRecognition(s: Session, now: () => number) {
    const Rec = recognitionClass();
    if (!Rec) return;
    const rec = new Rec();
    rec.lang = "fr-FR"; rec.continuous = true; rec.interimResults = true;
    const lose = () => {
      if (!s.recognition) return;
      s.recognition = null;
      s.recognitionLost = s.running;
      try { rec.abort(); } catch { /* déjà arrêtée */ }
    };
    rec.onresult = (e) => {
      if (s.recognition !== rec) return;
      s.restarts = [];
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const text = r[0].transcript.trim();
        if (r.isFinal) {
          // Certains navigateurs redonnent la même phrase deux fois de suite, sans repasser par le
          // provisoire ; une phrase vraiment répétée, elle, a été entendue mot à mot entre-temps.
          if (!text || (text === s.lastFinal && !s.heardSince)) continue;
          s.lastFinal = text;
          s.heardSince = false;
          appendFinal(s, text, now());
        } else if (text) { interim += ` ${text}`; s.heardSince = true; }
      }
      s.interim = interim.trim();
      // Les mots sont datés à leur arrivée, provisoires compris, pour un débit au plus près du direct.
      const total = countWords(`${s.finalText} ${s.interim}`);
      for (let k = s.counted; k < total; k++) s.wordTimes.push(now());
      s.counted = Math.max(s.counted, total);
    };
    // Le navigateur arrête d'écouter après un silence : on relance tant que la séance dure,
    // en gardant les mots provisoires de la phrase coupée.
    rec.onend = () => {
      if (!s.running || s.recognition !== rec) return;
      if (s.interim) { appendFinal(s, s.interim, now()); s.interim = ""; }
      s.lastFinal = "";
      const t = now();
      s.restarts = s.restarts.filter((x) => x > t - 10);
      s.restarts.push(t);
      if (s.restarts.length > MAX_RESTARTS) { lose(); return; }
      window.setTimeout(() => { if (s.running && s.recognition === rec) { try { rec.start(); } catch { /* déjà relancée */ } } }, 150);
    };
    // Micro refusé à la transcription, service refusé : on continue sans le débit.
    rec.onerror = (e) => { if (FATAL_RECOGNITION.includes(e.error)) lose(); };
    try { rec.start(); s.recognition = rec; } catch { s.recognition = null; }
  }

  // La vidéo s'affiche dès que la séance a son flux.
  useEffect(() => {
    if (phase === "live" && videoEl.current && session.current) videoEl.current.srcObject = session.current.stream;
  }, [phase]);

  function finish() {
    const s = session.current;
    if (!s || !s.running) return;
    const duration = (performance.now() - s.t0) / 1000;
    const transcribed = !!s.recognition || s.recognitionLost;
    const text = transcribed ? `${s.finalText} ${s.interim}`.trim() : "";
    // Le débit se calcule sur le temps où la transcription a entendu des mots.
    const spoken = s.wordTimes.length >= 2 ? s.wordTimes[s.wordTimes.length - 1] - s.wordTimes[0] : undefined;
    const done = () => {
      if (!alive.current) return;
      setSummary(summarize({ duration, spoken, transcriptCut: s.recognitionLost && !!text, transcript: text, tracker: s.tracker, pitches: s.pitches.map((p) => p.f) }));
      setTranscript(text);
      if (s.chunks.length) {
        const blob = new Blob(s.chunks, { type: s.recorder?.mimeType || "video/webm" });
        dropRecording();
        urlRef.current = URL.createObjectURL(blob);
        setRecording({ blob, url: urlRef.current });
      }
      setPhase("done");
    };
    s.running = false;
    window.clearInterval(s.timer);
    if (s.recorder && s.recorder.state !== "inactive") {
      s.recorder.onstop = () => { stopEverything(); done(); };
      try { s.recorder.stop(); } catch { stopEverything(); done(); }
    } else { stopEverything(); done(); }
  }

  const chosen = TOPICS.find((t) => t.key === topic) ?? TOPICS[0];

  return (
    <>
      <PageHeader eyebrow="Mon parcours" title="Entraînement en direct" intro="Parlez face à votre caméra : la page écoute votre débit, votre voix et vos pauses pendant que vous parlez, et vous glisse un conseil à la fois. À la fin, un bilan, et si vous le souhaitez l’analyse détaillée de Présence IA." />
      {phase === "setup" && <Setup topic={topic} setTopic={setTopic} minutes={minutes} setMinutes={setMinutes} gap={gap} onStart={begin} />}
      {phase === "starting" && <div className="p-card p-8 text-center flex flex-col items-center gap-3"><Loader2 size={30} className="animate-spin" style={{ color: "var(--p-accent-text)" }} /><p className="m-0 p-muted">Ouverture de la caméra et du micro…</p></div>}
      {phase === "error" && (
        <div className="p-card p-8 text-center flex flex-col items-center gap-3">
          <AlertCircle size={30} style={{ color: "var(--p-accent-text)" }} />
          <p className="m-0 max-w-[460px]">{error}</p>
          <button type="button" className="p-btn-outline p-btn-sm" onClick={() => setPhase("setup")}>Réessayer</button>
        </div>
      )}
      {phase === "live" && <LiveView view={view} limit={minutes ? minutes * 60 : null} audioOnly={audioOnly} topic={chosen.text} videoEl={videoEl} onStop={finish} />}
      {phase === "done" && summary && <Result summary={summary} transcript={transcript} recording={recording} audioOnly={audioOnly} title={chosen.label} onAgain={() => setPhase("setup")} />}
    </>
  );
}

/* ── Avant de commencer ─────────────────────────────────────────────────── */

function Setup({ topic, setTopic, minutes, setMinutes, gap, onStart }: { topic: string; setTopic: (k: string) => void; minutes: number | null; setMinutes: (m: number | null) => void; gap: "android" | "missing" | null; onStart: () => void }) {
  const chosen = TOPICS.find((t) => t.key === topic) ?? TOPICS[0];
  return (
    <div className="flex flex-wrap gap-6 items-start">
      <section className="flex-[2_1_480px] min-w-0 p-card p-6 flex flex-col gap-5">
        <div className="flex flex-col gap-2.5">
          <span className="p-eyebrow">Votre sujet</span>
          <div className="flex flex-wrap gap-2">{TOPICS.map((t) => <button key={t.key} type="button" aria-pressed={topic === t.key} className={`p-chip h-10 ${topic === t.key ? "p-chip-on" : ""}`} onClick={() => setTopic(t.key)}>{t.label}</button>)}</div>
          <p className="m-0 text-[15px] leading-relaxed">{chosen.text}</p>
        </div>
        <div className="flex flex-col gap-2.5">
          <span className="p-eyebrow">Durée</span>
          <div className="flex flex-wrap gap-2">
            {DURATIONS.map((d) => <button key={d} type="button" aria-pressed={minutes === d} className={`p-chip h-10 ${minutes === d ? "p-chip-on" : ""}`} onClick={() => setMinutes(d)}>{d} min</button>)}
            <button type="button" aria-pressed={minutes === null} className={`p-chip h-10 ${minutes === null ? "p-chip-on" : ""}`} onClick={() => setMinutes(null)}>Libre (15 min max)</button>
          </div>
        </div>
        {gap && (
          <p className="m-0 p-soft px-4 py-3 text-[14px] leading-relaxed">
            {gap === "android"
              ? "Sur Android, la transcription du navigateur n’est pas assez fiable : le débit et les mots parasites ne seront pas mesurés, mais la voix, le volume et les pauses le seront. Pour tout avoir, utilisez un ordinateur ou un iPhone."
              : "Ce navigateur ne transcrit pas la parole : le débit et les mots parasites ne seront pas mesurés, mais la voix, le volume et les pauses le seront. Pour tout avoir, utilisez Chrome, Edge ou Safari."}
          </p>
        )}
        <button type="button" className="p-btn-primary self-start" onClick={onStart}><Mic size={17} /> Commencer</button>
        <p className="m-0 text-[13px] p-muted leading-relaxed">
          La vidéo reste sur votre appareil : rien n’est enregistré sur Présence.
          {gap ? " " : " Pour transcrire vos mots, le navigateur envoie le son de votre voix à son service de reconnaissance vocale (Google dans Chrome, Microsoft dans Edge, Apple dans Safari). "}
          La vidéo n’est envoyée à Présence IA que si vous demandez le bilan détaillé.
        </p>
      </section>
      <aside className="flex-[1_1_280px] min-w-0 flex flex-col gap-3">
        <span className="p-eyebrow">Ce qui est mesuré</span>
        {[
          [<Gauge size={16} key="g" />, "Le débit", `En mots par minute. Entre ${RATE.low} et ${RATE.high}, on vous suit sans effort.`],
          [<Waves size={16} key="w" />, "La voix", "Sa variation : une voix qui monte et descend tient l’attention."],
          [<Volume2 size={16} key="v" />, "Le volume", "Pour une voix qui porte jusqu’au fond de la salle."],
          [<Timer size={16} key="t" />, "Les pauses", "Et les longues tirades sans respirer."],
          [<Sparkles size={16} key="s" />, "Les mots parasites", "« euh », « du coup », « en fait », « voilà »…"],
        ].map(([icon, title, text]) => (
          <article key={String(title)} className="p-card p-4 flex gap-3">
            <span className="w-9 h-9 rounded-xl flex items-center justify-center flex-none" style={{ background: "var(--p-accent-soft)", color: "var(--p-accent-text)" }}>{icon}</span>
            <span className="flex flex-col gap-0.5"><span className="font-semibold">{title}</span><span className="text-[13.5px] p-muted leading-relaxed">{text}</span></span>
          </article>
        ))}
      </aside>
    </div>
  );
}

/* ── Pendant la prise de parole ─────────────────────────────────────────── */

function LiveView({ view, limit, audioOnly, topic, videoEl, onStop }: { view: View; limit: number | null; audioOnly: boolean; topic: string; videoEl: React.RefObject<HTMLVideoElement | null>; onStop: () => void }) {
  const [ratio, setRatio] = useState(16 / 9);
  const band = rateBand(view.wpm);
  const ratePct = view.wpm == null ? 0 : Math.min(100, (view.wpm / 220) * 100);
  const end = limit ?? FREE_MAX;
  // En « Libre », le temps restant n'apparaît que dans la dernière minute.
  const clock = limit || view.elapsed >= FREE_MAX - 60 ? `${formatClock(Math.max(0, end - view.elapsed))} restantes` : formatClock(view.elapsed);
  const onSize = (e: React.SyntheticEvent<HTMLVideoElement>) => { const v = e.currentTarget; if (v.videoWidth && v.videoHeight) setRatio(v.videoWidth / v.videoHeight); };
  const volumeWord = !view.speaking ? "silence" : view.db < -45 ? "faible" : view.db > -12 ? "très fort" : "bien";
  return (
    <div className="flex flex-wrap gap-6 items-start">
      <section className="flex-[3_1_520px] min-w-0 flex flex-col gap-3">
        {audioOnly ? (
          <div className="relative rounded-3xl flex flex-col items-center justify-center gap-2 p-10 text-center" style={{ background: "var(--p-surface-2)" }}>
            <Mic size={34} style={{ color: "var(--p-accent-text)" }} />
            <span className="text-[15px]">Sans caméra : on écoute seulement votre voix.</span>
            <span className="absolute top-3 left-3 flex items-center gap-2 px-3 py-1.5 rounded-full text-[13px] font-semibold" style={{ background: "rgba(0,0,0,.55)", color: "#fff" }}><span className="w-2.5 h-2.5 rounded-full animate-pulse" style={{ background: "#e5484d" }} />{clock}</span>
          </div>
        ) : (
          <div className="relative rounded-3xl overflow-hidden mx-auto w-full" style={{ background: "#1d1915", aspectRatio: String(ratio), maxHeight: "65vh", maxWidth: `calc(65vh * ${ratio})` }}>
            <video ref={videoEl} autoPlay muted playsInline onLoadedMetadata={onSize} onResize={onSize} className="w-full h-full object-contain" style={{ transform: "scaleX(-1)" }} />
            <span className="absolute top-3 left-3 flex items-center gap-2 px-3 py-1.5 rounded-full text-[13px] font-semibold" style={{ background: "rgba(0,0,0,.55)", color: "#fff" }}>
              <span className="w-2.5 h-2.5 rounded-full animate-pulse" style={{ background: "#e5484d" }} />
              {clock}
            </span>
          </div>
        )}
        {/* La zone d'annonce existe toujours : les lecteurs d'écran annoncent chaque nouveau conseil. */}
        <div role="status" aria-live="polite" className="min-h-[52px]">
          {view.tip && (
            <div className="px-4 py-3 rounded-2xl text-[16px] font-medium leading-snug" style={{ background: view.tip.tone === "ok" ? "#205a3c" : "#a83932", color: "#fff" }}>{view.tip.text}</div>
          )}
        </div>
        <p className="m-0 text-[14px] p-muted leading-relaxed"><b>Votre sujet :</b> {topic}</p>
        <button type="button" className="p-btn-primary self-start" onClick={onStop}><Square size={15} /> Terminer et voir mon bilan</button>
      </section>
      <aside className="flex-[2_1_300px] min-w-0 flex flex-col gap-3">
        <Meter icon={<Gauge size={16} />} label="Débit" value={view.listening ? (view.wpm == null ? "…" : `${view.wpm} mots/min`) : "non mesuré"} pct={ratePct} zone={[RATE.low / 2.2, RATE.high / 2.2]} hint={band === "high" ? "rapide" : band === "low" ? "posé" : band === "good" ? "confortable" : ""} />
        <Meter icon={<Volume2 size={16} />} label="Volume" value={volumeWord} pct={levelPercent(view.db)} zone={[40, 85]} />
        <div className="p-card p-4 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 font-semibold"><Waves size={16} /> Voix</span>
          <span className="text-[14px]">{spreadLabel(view.spread)}</span>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="p-card p-4 flex flex-col"><span className="text-[13px] p-muted">Pauses</span><span className="text-[26px] font-semibold">{view.pauses}</span></div>
          <div className="p-card p-4 flex flex-col"><span className="text-[13px] p-muted">Mots parasites</span><span className="text-[26px] font-semibold">{view.listening ? view.fillers : "—"}</span></div>
        </div>
        {view.listening && (
          <div className="p-soft p-4 text-[13.5px] leading-relaxed max-h-[150px] overflow-hidden flex flex-col justify-end">
            <span className="p-muted">{view.transcript ? `…${view.transcript.slice(-260)}` : "Vos mots s’afficheront ici."}</span>
          </div>
        )}
      </aside>
    </div>
  );
}

function Meter({ icon, label, value, pct, zone, hint }: { icon: React.ReactNode; label: string; value: string; pct: number; zone: [number, number]; hint?: string }) {
  const text = hint ? `${value}, ${hint}` : value;
  return (
    <div className="p-card p-4 flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 font-semibold">{icon} {label}</span>
        <span className="text-[14px]">{value}{hint ? <span className="p-muted"> · {hint}</span> : null}</span>
      </div>
      <div className="relative h-2.5 rounded-full overflow-hidden" style={{ background: "var(--p-track)" }} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-valuetext={text}>
        <div className="absolute top-0 bottom-0 rounded-full" style={{ left: `${zone[0]}%`, width: `${zone[1] - zone[0]}%`, background: "var(--p-accent-soft)" }} />
        <div className="absolute top-0 bottom-0 left-0 rounded-full transition-[width] duration-200" style={{ width: `${pct}%`, background: "var(--p-accent)", opacity: 0.85 }} />
      </div>
    </div>
  );
}

/* ── Le bilan ───────────────────────────────────────────────────────────── */

/* Chrome écrit un WebM sans durée : on la fait calculer en sautant tout au bout, puis on revient au début. */
function fixDuration(e: React.SyntheticEvent<HTMLVideoElement>) {
  const v = e.currentTarget;
  if (Number.isFinite(v.duration)) return;
  v.addEventListener("timeupdate", () => { v.currentTime = 0; }, { once: true });
  v.currentTime = 1e101;
}

function Result({ summary: s, transcript, recording, audioOnly, title, onAgain }: { summary: Summary; transcript: string; recording: Recording | null; audioOnly: boolean; title: string; onAgain: () => void }) {
  const utils = trpc.useUtils();
  const start = trpc.speech.startUpload.useMutation();
  const [sending, setSending] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [progress, setProgress] = useState(0);
  const [sendError, setSendError] = useState("");

  const type = recording?.blob.type.split(";")[0] || "video/webm";
  const ext = type.includes("mp4") ? "mp4" : "webm";
  const fileTitle = `Entraînement – ${title}`;

  async function detailed() {
    if (!recording) return;
    // Fermer ou recharger l'onglet pendant l'envoi l'interromprait : le navigateur le rappelle,
    // même si la personne a quitté le bilan entre-temps (l'envoi continue alors en arrière-plan).
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    setSending("sending"); setProgress(0); setSendError("");
    try {
      const file = new File([recording.blob], `${fileTitle}.${ext}`, { type });
      const { id, chunkSize } = await start.mutateAsync({ title: fileTitle, size: file.size, type, durationSec: Math.max(1, s.duration) });
      await sendVideoInChunks(id, file, chunkSize, setProgress);
      utils.speech.list.invalidate();
      setSending("sent");
    } catch (e) {
      setSending("error"); setSendError(e instanceof Error ? e.message : "L’envoi a échoué. Réessayez.");
    } finally {
      window.removeEventListener("beforeunload", warn);
    }
  }

  const fillers = Object.entries(s.fillers).sort((a, b) => b[1] - a[1]);
  return (
    <div className="flex flex-wrap gap-6 items-start">
      <section className="flex-[3_1_520px] min-w-0 flex flex-col gap-5">
        <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
          <Stat label="Durée" value={formatClock(s.duration)} />
          <Stat label="Débit" value={s.wpm == null ? "—" : `${s.wpm}`} unit={s.wpm == null ? "" : "mots/min"} />
          <Stat label="Temps de parole" value={`${Math.round(s.speakingShare * 100)} %`} />
          <Stat label="Pauses" value={String(s.pauses)} />
          <Stat label="Plus longue tirade" value={`${s.longestRun} s`} />
          <Stat label="Voix" value={spreadLabel(s.spread)} small />
        </div>
        {s.transcriptCut && <p className="m-0 p-soft px-4 py-3 text-[14px] leading-relaxed">La transcription s’est arrêtée en cours de route : le débit et les mots parasites ne portent que sur la partie entendue.</p>}
        {s.points.length > 0 && (
          <article className="p-card p-5 flex flex-col gap-3">
            <span className="p-eyebrow">À retenir</span>
            <ul className="m-0 pl-5 flex flex-col gap-2 text-[15px] leading-relaxed">{s.points.map((p) => <li key={p}>{p}</li>)}</ul>
          </article>
        )}
        <article className="p-card p-5 flex flex-col gap-3">
          <span className="p-eyebrow">Mots parasites</span>
          {transcript ? (
            fillers.length ? <div className="flex flex-wrap gap-2">{fillers.map(([w, n]) => <span key={w} className="p-chip">« {w} » × {n}</span>)}</div> : <p className="m-0 text-[14.5px]">Aucun repéré. Bravo.</p>
          ) : <p className="m-0 text-[14px] p-muted">Non mesurés : la parole n’a pas été transcrite.</p>}
          <p className="m-0 text-[12.5px] p-muted">La transcription du navigateur omet souvent les « euh » : leur nombre réel est sans doute plus élevé.</p>
        </article>
        {transcript && (
          <details className="p-card p-5">
            <summary className="cursor-pointer font-semibold">Ce que le navigateur a entendu</summary>
            <p className="m-0 mt-3 text-[14.5px] leading-relaxed whitespace-pre-line">{transcript}</p>
          </details>
        )}
        <button type="button" className="p-btn-outline self-start" disabled={sending === "sending"} onClick={onAgain}><RotateCcw size={15} /> Recommencer</button>
      </section>
      <aside className="flex-[2_1_300px] min-w-0 flex flex-col gap-3">
        {recording && <video src={recording.url} controls playsInline onLoadedMetadata={fixDuration} className="w-full rounded-2xl" style={{ background: "#1d1915", maxHeight: "60vh" }} />}
        <article className="p-card p-5 flex flex-col gap-3">
          <span className="font-semibold flex items-center gap-2"><Sparkles size={16} /> Bilan détaillé</span>
          <p className="m-0 text-[14px] p-muted leading-relaxed">Présence IA regarde aussi votre posture, votre regard et la structure de votre message, et vous donne des conseils précis.</p>
          {!recording && <p className="m-0 text-[13.5px] p-muted">{audioOnly ? "Sans caméra, il n’y a pas de vidéo à analyser." : "La vidéo n’a pas pu être enregistrée par ce navigateur."}</p>}
          {recording && sending === "idle" && <button type="button" className="p-btn-primary self-start" onClick={detailed}>Obtenir le bilan détaillé</button>}
          {sending === "sending" && (
            <div className="flex flex-col gap-2">
              <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--p-track)" }} role="progressbar" aria-label="Envoi de la vidéo" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
                <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${Math.max(2, progress * 100)}%`, background: "var(--p-accent)" }} />
              </div>
              <span className="text-[13px] p-muted">Envoi · {Math.round(progress * 100)} %. Gardez la page ouverte.</span>
            </div>
          )}
          {sending === "sent" && (
            <>
              <p className="m-0 text-[14px]">C’est parti : l’analyse prend quelques minutes. Vous la retrouverez dans Présence IA, rubrique « Mes analyses ».</p>
              <Link to="/parcours/presence-ia?onglet=video" className="p-btn-ghost text-[13.5px] no-underline self-start">Aller à Présence IA <ArrowRight size={14} /></Link>
            </>
          )}
          {sending === "error" && (
            <>
              <p className="m-0 text-[14px]">{sendError}</p>
              <button type="button" className="p-btn-outline p-btn-sm self-start" onClick={detailed}>Réessayer</button>
            </>
          )}
          {recording && <a href={recording.url} download={`${fileTitle}.${ext}`} className="p-btn-ghost text-[13.5px] no-underline self-start"><Download size={14} /> Télécharger ma vidéo</a>}
        </article>
      </aside>
    </div>
  );
}

function Stat({ label, value, unit, small }: { label: string; value: string; unit?: string; small?: boolean }) {
  return (
    <div className="p-card p-4 flex flex-col gap-0.5">
      <span className="text-[13px] p-muted">{label}</span>
      <span className={small ? "text-[17px] font-semibold" : "text-[26px] font-semibold"}>{value}{unit ? <span className="text-[13px] font-normal p-muted"> {unit}</span> : null}</span>
    </div>
  );
}
