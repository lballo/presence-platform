import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { AlertCircle, ArrowRight, Download, Eye, Flag, Gauge, Hand, Loader2, Mic, RotateCcw, ScanFace, Smile, Sparkles, Timer, User, Volume2, Waves } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { PageHeader } from "@/components/Layout";
import { sendVideoInChunks } from "@/lib/videoUpload";
import { TipScheduler, VisionCoach, calibrate, measureFace, measurePose, summarizeVision, type Correction, type FaceMeasure, type Label, type PoseMeasure, type Shown, type VisionState, type VisionSummary } from "@/lib/liveVision";
import { loadVision, releaseVision, visionUnsupported, type RawVision, type VisionEngine } from "@/lib/visionEngine";
import { clearOverlay, drawOverlay } from "@/components/entrainement/overlay";
import {
  RATE, countFillers, countWords, estimatePitch, formatClock, levelPercent, newTracker, pickTip, rateBand, rms, semitoneSpread,
  spreadLabel, summarize, toDb, totalFillers, track, wordsPerMinute, type Summary, type TrackerState,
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
/** Calibrage avant le minuteur : regard sur l'objectif, position naturelle. */
const CALIB_MS = 4000;

/* Priorité des conseils de la voix face à ceux de la caméra (plus haut = plus urgent). */
const VOICE_PRIORITY: Record<string, number> = { start: 90, fast: 58, quiet: 52, breathe: 42, fillers: 38, flat: 22, slow: 18 };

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
  calibrating: boolean;
  calibTimer: number;
  calib: { faces: FaceMeasure[]; poses: PoseMeasure[] };
  coach: VisionCoach | null;
  vision: VisionState | null;
  visionAt: number;
  scheduler: TipScheduler;
};

type View = {
  elapsed: number; db: number; speaking: boolean; wpm: number | null; spread: number | null; fillers: number; pauses: number; transcript: string;
  tip: Shown | null; listening: boolean; fps: number; body: VisionState["states"] | null;
};
const EMPTY_VIEW: View = { elapsed: 0, db: -100, speaking: false, wpm: null, spread: null, fillers: 0, pauses: 0, transcript: "", tip: null, listening: false, fps: 0, body: null };

type VisionStatus = { state: "idle" | "loading" | "ready" | "off"; note: string; retry?: boolean };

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
  const [calibrating, setCalibrating] = useState(false);
  const [visionSummary, setVisionSummary] = useState<VisionSummary | null>(null);
  const [vision, setVision] = useState<VisionStatus>(() => {
    const why = typeof window === "undefined" ? null : visionUnsupported();
    return why ? { state: "off", note: why } : { state: "idle", note: "" };
  });
  const [showBoxes, setShowBoxes] = useState(true);
  const visionOff = vision.state === "off";
  const showBoxesRef = useRef(true);
  const session = useRef<Session | null>(null);
  const videoEl = useRef<HTMLVideoElement>(null);
  const canvasEl = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<VisionEngine | null>(null);
  const alive = useRef(false);
  const urlRef = useRef<string | null>(null);

  // Quitter la page arrête la caméra et le micro, et libère la vidéo gardée en mémoire.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopEverything();
      dropRecording();
      engineRef.current = null;
      releaseVision();
    };
  }, []);

  // L'analyse vidéo (environ 20 Mo la première fois, ensuite en cache) se prépare dès l'arrivée sur la page.
  function prepareVision(isGone: () => boolean = () => !alive.current) {
    // L'état « chargement » est posé par une promesse résolue, pas directement dans un effet.
    Promise.resolve().then(() => { if (!isGone()) setVision({ state: "loading", note: "" }); });
    loadVision()
      .then((engine) => { if (!isGone()) { engineRef.current = engine; setVision({ state: "ready", note: engine.delegate === "CPU" ? "cpu" : "" }); } })
      .catch((e) => {
        console.error("[entraînement] analyse vidéo :", e);
        // Les raisons propres au navigateur sont déjà en français ; les autres erreurs restent techniques.
        const why = visionUnsupported();
        if (!isGone()) setVision({ state: "off", note: why ?? "L’analyse vidéo n’a pas pu se charger.", retry: !why });
      });
  }
  useEffect(() => {
    if (visionUnsupported()) return;
    let gone = false;
    prepareVision(() => gone);
    return () => { gone = true; };
  }, []);

  useEffect(() => { showBoxesRef.current = showBoxes; if (!showBoxes && canvasEl.current) clearOverlay(canvasEl.current); }, [showBoxes]);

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
    s.calibrating = false;
    window.clearInterval(s.timer);
    window.clearTimeout(s.calibTimer);
    engineRef.current?.stop();
    if (canvasEl.current) clearOverlay(canvasEl.current);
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
        counted: 0, wordTimes: [], fillerTimes: [], pitches: [], voiced: [], tracker: newTracker(), running: false, audioOnly: opened.audioOnly,
        calibrating: true, calibTimer: 0, calib: { faces: [], poses: [] }, coach: null, vision: null, visionAt: 0, scheduler: new TipScheduler(),
      };
      session.current = s;
      setAudioOnly(opened.audioOnly);
      setVisionSummary(null);
      // D'abord quelques secondes de calibrage, face à l'objectif ; le minuteur part ensuite.
      setCalibrating(true);
      s.calibTimer = window.setTimeout(() => startSession(s), opened.audioOnly ? 1500 : CALIB_MS);
      setPhase("live");
    } catch (e) {
      console.error("[entraînement] démarrage :", e);
      // Une étape a échoué (son, enregistreur) : on ne laisse ni caméra ni micro allumés.
      if (session.current?.stream === stream) stopEverything();
      else { stream.getTracks().forEach((t) => t.stop()); audio?.close().catch(() => {}); }
      fail("Impossible de démarrer l’entraînement sur ce navigateur. Essayez avec une version à jour de Chrome, Edge ou Safari.");
    }
  }

  function startSession(s: Session) {
    if (session.current !== s || !alive.current || !s.calibrating) return;
    try {
      // Le calibrage donne la position « naturelle » de la tête, du regard, du sourire et des épaules.
      if (s.calib.faces.length >= 5) {
        const base = calibrate(s.calib.faces, s.calib.poses);
        if (import.meta.env.DEV) console.info("[entraînement] calibrage", JSON.stringify(base));
        s.coach = new VisionCoach(base);
      } else if (!s.audioOnly) s.coach = new VisionCoach();
      s.calibrating = false;
      s.running = true;
      s.t0 = performance.now();
      setCalibrating(false);
      const now = () => (performance.now() - s.t0) / 1000;

      if (s.recorder) {
        s.recorder.ondataavailable = (e) => { if (e.data.size) s.chunks.push(e.data); };
        try { s.recorder.start(1000); } catch { s.recorder = null; }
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
        const voiceTip = pickTip({
          elapsed: t, wpm, speechDb, run, silence, spread, heard: s.tracker.heardOnce,
          recentFillers: s.recognition ? s.fillerTimes.filter((x) => x > t - 20).length : 0,
        });
        // L'état de la caméra n'est pris que s'il est récent (analyse arrêtée, caméra figée).
        const vis = s.vision && performance.now() - s.visionAt < 1500 ? s.vision : null;
        // Une seule correction à la fois, la plus utile, qu'elle vienne de la caméra ou du micro.
        const candidates: Correction[] = [...(vis?.corrections ?? [])];
        let positive: { key: string; text: string } | null = null;
        if (voiceTip?.tone === "warn") candidates.push({ key: voiceTip.key, text: voiceTip.text, priority: VOICE_PRIORITY[voiceTip.key] ?? 30, technical: voiceTip.key === "start" });
        else if (voiceTip) positive = voiceTip;
        candidates.sort((a, b) => b.priority - a.priority);
        const tip = s.scheduler.next(t, candidates, positive);

        setView({
          elapsed: t, db: speechDb ?? db, speaking, wpm, spread, fillers: totalFillers(countFillers(`${s.finalText} ${s.interim}`)), pauses: s.tracker.pauses,
          transcript: `${s.finalText} ${s.interim}`.trim(), tip, listening: !!s.recognition, fps: vis ? engineRef.current?.fps ?? 0 : 0, body: vis?.states ?? null,
        });
      }, TICK_MS);
    } catch (e) {
      console.error("[entraînement] séance :", e);
      stopEverything();
      fail("Impossible de démarrer l’entraînement sur ce navigateur. Essayez avec une version à jour de Chrome, Edge ou Safari.");
    }
  }

  /** Chaque image analysée : calibrage, ou coach, puis les cadres sur la vidéo. */
  function onVision(s: Session, raw: RawVision) {
    if (session.current !== s || (!s.calibrating && !s.running)) return;
    const w = raw.width, h = raw.height;
    let labels: Label[] = [];
    if (s.calibrating) {
      const fm = raw.face ? measureFace(raw.face, w, h) : null;
      const pm = raw.pose ? measurePose(raw.pose, w, h) : null;
      if (fm) { s.calib.faces.push(fm); labels = [{ box: fm.box, text: "Calibrage…", tone: "info", group: "head" }]; }
      if (pm) s.calib.poses.push(pm);
    } else if (s.coach) {
      const state = s.coach.update({
        t: (raw.ts - s.t0) / 1000, width: w, height: h, face: raw.face, hands: raw.hands,
        handsT: raw.handsTs == null ? undefined : (raw.handsTs - s.t0) / 1000, pose: raw.pose,
      }, s.tracker.speaking);
      s.vision = state;
      s.visionAt = performance.now();
      labels = state.labels;
    }
    const canvas = canvasEl.current;
    if (canvas) { if (showBoxesRef.current) drawOverlay(canvas, w, h, labels); else clearOverlay(canvas); }
  }

  // Pendant la séance, la caméra est analysée image par image, sur l'appareil.
  useEffect(() => {
    if (phase !== "live" || audioOnly || visionOff) return;
    const s = session.current, video = videoEl.current;
    if (!s || !video) return;
    let gone = false;
    loadVision()
      .then((engine) => {
        if (gone || session.current !== s || !alive.current) return;
        engineRef.current = engine;
        engine.run(video, (raw) => onVision(s, raw), (msg) => {
          console.error("[entraînement] analyse vidéo arrêtée :", msg);
          s.vision = null;
          if (canvasEl.current) clearOverlay(canvasEl.current);
          setVision({ state: "off", note: "L’analyse vidéo s’est arrêtée : l’entraînement continue sans les cadres.", retry: true });
        });
      })
      .catch(() => {});
    return () => { gone = true; engineRef.current?.stop(); };
    // onVision ne lit que des refs : la boucle n'a pas à redémarrer à chaque rendu, ni au passage
    // du chargement à « prêt » (seul l'arrêt de l'analyse compte).
  }, [phase, audioOnly, visionOff]);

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
    if (s?.calibrating) { stopEverything(); setCalibrating(false); setPhase("setup"); return; }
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
      setVisionSummary(s.coach ? summarizeVision(s.coach.stats) : null);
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
    engineRef.current?.stop();
    if (s.recorder && s.recorder.state !== "inactive") {
      s.recorder.onstop = () => { stopEverything(); done(); };
      try { s.recorder.stop(); } catch { stopEverything(); done(); }
    } else { stopEverything(); done(); }
  }

  const chosen = TOPICS.find((t) => t.key === topic) ?? TOPICS[0];

  return (
    <>
      <PageHeader eyebrow="Mon parcours" title="Entraînement en direct" intro="Parlez face à votre caméra : elle repère en direct votre regard, votre tête, votre sourire, vos mains et votre posture, le micro écoute votre débit et votre voix, et une correction s’affiche au moment où il faut. À la fin, un bilan." />
      {phase === "setup" && <Setup topic={topic} setTopic={setTopic} minutes={minutes} setMinutes={setMinutes} gap={gap} vision={vision} onRetryVision={() => prepareVision()} onStart={begin} />}
      {phase === "starting" && <div className="p-card p-8 text-center flex flex-col items-center gap-3"><Loader2 size={30} className="animate-spin" style={{ color: "var(--p-accent-text)" }} /><p className="m-0 p-muted">Ouverture de la caméra et du micro…</p></div>}
      {phase === "error" && (
        <div className="p-card p-8 text-center flex flex-col items-center gap-3">
          <AlertCircle size={30} style={{ color: "var(--p-accent-text)" }} />
          <p className="m-0 max-w-[460px]">{error}</p>
          <button type="button" className="p-btn-outline p-btn-sm" onClick={() => setPhase("setup")}>Réessayer</button>
        </div>
      )}
      {phase === "live" && (
        <LiveView view={view} limit={minutes ? minutes * 60 : null} audioOnly={audioOnly} calibrating={calibrating} topic={chosen.text} videoEl={videoEl} canvasEl={canvasEl}
          vision={vision} showBoxes={showBoxes} setShowBoxes={setShowBoxes} onStop={finish} />
      )}
      {phase === "done" && summary && <Result summary={summary} vision={visionSummary} transcript={transcript} recording={recording} audioOnly={audioOnly} title={chosen.label} onAgain={() => setPhase("setup")} />}
    </>
  );
}

/* ── Avant de commencer ─────────────────────────────────────────────────── */

function Setup({ topic, setTopic, minutes, setMinutes, gap, vision, onRetryVision, onStart }: { topic: string; setTopic: (k: string) => void; minutes: number | null; setMinutes: (m: number | null) => void; gap: "android" | "missing" | null; vision: VisionStatus; onRetryVision: () => void; onStart: () => void }) {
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
        <p className="m-0 p-soft px-4 py-3 text-[14px] leading-relaxed flex items-start gap-2">
          {vision.state === "loading" || vision.state === "idle" ? <><Loader2 size={16} className="animate-spin flex-none mt-0.5" /> Préparation de l’analyse vidéo (environ 20 Mo la première fois, ensuite gardés par le navigateur)…</>
            : vision.state === "ready" ? <><ScanFace size={16} className="flex-none mt-0.5" /> Analyse vidéo prête. Au début, 4 secondes de calibrage : regardez l’objectif, visage détendu, épaules relâchées.{vision.note === "cpu" ? " Sur cet appareil, l’analyse tourne sans carte graphique : les cadres seront un peu moins fluides." : ""}</>
            : <><AlertCircle size={16} className="flex-none mt-0.5" /> <span>{vision.note} Vous pouvez vous entraîner quand même : la voix sera mesurée, sans les cadres sur l’image.{vision.retry && <> <button type="button" className="underline" onClick={onRetryVision}>Réessayer</button></>}</span></>}
        </p>
        <button type="button" className="p-btn-primary self-start" onClick={onStart}><Mic size={17} /> Commencer</button>
        <p className="m-0 text-[13px] p-muted leading-relaxed">
          La vidéo reste sur votre appareil, et c’est votre navigateur qui l’analyse : aucune image n’est envoyée pendant l’entraînement, rien n’est enregistré sur Présence.
          {gap ? " " : " Pour transcrire vos mots, le navigateur envoie le son de votre voix à son service de reconnaissance vocale (Google dans Chrome, Microsoft dans Edge, Apple dans Safari). "}
          La vidéo n’est envoyée à Présence IA que si vous demandez le bilan détaillé.
        </p>
      </section>
      <aside className="flex-[1_1_280px] min-w-0 flex flex-col gap-3">
        <span className="p-eyebrow">Ce qui est mesuré</span>
        {[
          [<Eye size={16} key="e" />, "Le regard", "Sur l’objectif ou fuyant : la caméra le voit, cadre vert ou rouge sur vos yeux."],
          [<ScanFace size={16} key="f" />, "La tête et le visage", "Tête droite ou penchée, sourire, visage expressif ou figé."],
          [<Hand size={16} key="h" />, "Les mains et la posture", "Mains ouvertes, qui se touchent, au visage ; bras croisés, épaules, balancement."],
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

function LiveView({ view, limit, audioOnly, calibrating, topic, videoEl, canvasEl, vision, showBoxes, setShowBoxes, onStop }: {
  view: View; limit: number | null; audioOnly: boolean; calibrating: boolean; topic: string;
  videoEl: React.RefObject<HTMLVideoElement | null>; canvasEl: React.RefObject<HTMLCanvasElement | null>;
  vision: VisionStatus; showBoxes: boolean; setShowBoxes: (v: boolean) => void; onStop: () => void;
}) {
  const [ratio, setRatio] = useState(16 / 9);
  const band = rateBand(view.wpm);
  const ratePct = view.wpm == null ? 0 : Math.min(100, (view.wpm / 220) * 100);
  const end = limit ?? FREE_MAX;
  const clock = calibrating ? "Calibrage" : `${formatClock(view.elapsed)} / ${formatClock(end)}`;
  const onSize = (e: React.SyntheticEvent<HTMLVideoElement>) => { const v = e.currentTarget; if (v.videoWidth && v.videoHeight) setRatio(v.videoWidth / v.videoHeight); };
  const volumeWord = !view.speaking ? "silence" : view.db < -45 ? "faible" : view.db > -12 ? "très fort" : "bien";
  // Les sous-titres : les derniers mots entendus, sur une ou deux lignes.
  const words = view.transcript.split(/\s+/).filter(Boolean);
  const subtitle = words.slice(-14).join(" ");
  const b = view.body;
  const visionOn = !audioOnly && vision.state !== "off";
  const tipBox = view.tip && (
    <div className="px-4 py-2.5 rounded-2xl text-[16px] sm:text-[17px] font-semibold leading-snug shadow-lg" style={{ background: view.tip.tone === "ok" ? "rgba(32,90,60,.93)" : "rgba(168,57,50,.94)", color: "#fff" }}>{view.tip.text}</div>
  );
  return (
    <div className="flex flex-wrap gap-6 items-start">
      <section className="flex-[3_1_620px] min-w-0 flex flex-col gap-3">
        {audioOnly ? (
          <div className="relative rounded-3xl flex flex-col items-center justify-center gap-3 p-10 text-center min-h-[300px]" style={{ background: "var(--p-surface-2)" }}>
            <Mic size={34} style={{ color: "var(--p-accent-text)" }} />
            <span className="text-[15px]">Sans caméra : on écoute seulement votre voix.</span>
            <TopBar clock={clock} fps={null} onStop={onStop} calibrating={calibrating} />
            {tipBox && <div className="mt-2">{tipBox}</div>}
          </div>
        ) : (
          <div className="relative rounded-3xl overflow-hidden mx-auto w-full" style={{ background: "#1d1915", aspectRatio: String(ratio), maxHeight: "72vh", maxWidth: `calc(72vh * ${ratio})` }}>
            <video ref={videoEl} autoPlay muted playsInline onLoadedMetadata={onSize} onResize={onSize} className="w-full h-full object-contain" style={{ transform: "scaleX(-1)" }} />
            <canvas ref={canvasEl} className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true" />
            <TopBar clock={clock} fps={visionOn && showBoxes && !calibrating ? view.fps : null} onStop={onStop} calibrating={calibrating} />
            {calibrating && (
              <div className="absolute inset-x-0 top-[92px] flex justify-center px-4">
                <div className="px-5 py-3 rounded-2xl text-center text-[15px] leading-snug" style={{ background: "rgba(0,0,0,.65)", color: "#fff" }}>
                  <b>Calibrage</b> : regardez l’objectif, visage détendu, épaules relâchées.<br />Le minuteur démarre juste après.
                </div>
              </div>
            )}
            {!calibrating && tipBox && <div className="absolute inset-x-0 top-[92px] flex justify-center px-4 pointer-events-none">{tipBox}</div>}
            {!calibrating && view.listening && subtitle && (
              <div className="absolute inset-x-0 bottom-3 flex justify-center px-4 pointer-events-none">
                <span className="max-w-[92%] px-3 py-1.5 rounded-xl text-center text-[17px] sm:text-[20px] leading-snug" style={{ background: "rgba(0,0,0,.6)", color: "#fff" }}>{subtitle}</span>
              </div>
            )}
          </div>
        )}
        {/* Les lecteurs d'écran annoncent chaque nouvelle correction. */}
        <div role="status" aria-live="polite" className="sr-only">{view.tip?.text ?? ""}</div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 text-[14px] p-muted leading-relaxed flex-1 min-w-[240px]"><b>Votre sujet :</b> {topic}</p>
          {visionOn && (
            <label className="flex items-center gap-2 text-[13.5px] cursor-pointer select-none">
              <input type="checkbox" checked={showBoxes} onChange={(e) => setShowBoxes(e.target.checked)} /> Afficher les cadres
            </label>
          )}
        </div>
        {vision.state === "off" && !audioOnly && <p className="m-0 text-[13px] p-muted">{vision.note}</p>}
      </section>
      <aside className="flex-[2_1_300px] min-w-0 flex flex-col gap-3">
        {visionOn && (
          <div className="p-card p-4 grid grid-cols-2 gap-2.5">
            <BodyChip icon={<Eye size={15} />} label="Regard" ok={b?.gaze ?? null} yes="sur l’objectif" no="fuyant" />
            <BodyChip icon={<User size={15} />} label="Tête" ok={b?.head ?? null} yes="droite" no="à redresser" />
            <BodyChip icon={<Smile size={15} />} label="Sourire" ok={b?.smile ?? null} yes="oui" no="pas encore" soft />
            <BodyChip icon={<Hand size={15} />} label="Mains" ok={b ? (b.hands ? b.open : null) : null} yes="ouvertes" no="fermées" empty={b && !b.hands ? "pas vues" : undefined} />
          </div>
        )}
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
      </aside>
    </div>
  );
}

/** Le bandeau de la vidéo : images analysées par seconde, minuteur, « Finir la session ». */
function TopBar({ clock, fps, onStop, calibrating }: { clock: string; fps: number | null; onStop: () => void; calibrating: boolean }) {
  return (
    <>
      {fps != null && <span className="absolute top-3 left-3 px-2.5 py-1 rounded-lg text-[12.5px] font-semibold tabular-nums" style={{ background: "rgba(0,0,0,.6)", color: "#fff" }}>{fps} img/s</span>}
      <div className="absolute top-3 right-3 flex flex-col items-end gap-1.5">
        <button type="button" onClick={onStop} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[13px] font-bold uppercase tracking-wide" style={{ background: "#d9462e", color: "#fff" }}>
          {calibrating ? "Annuler" : <>Finir la session <Flag size={14} /></>}
        </button>
        <span className="flex items-center gap-2 px-2.5 py-1 rounded-lg text-[13px] font-semibold tabular-nums" style={{ background: "rgba(0,0,0,.6)", color: "#fff" }}>
          {!calibrating && <span className="w-2 h-2 rounded-full animate-pulse" style={{ background: "#e5484d" }} />}{clock}
        </span>
      </div>
    </>
  );
}

function BodyChip({ icon, label, ok, yes, no, soft, empty }: { icon: React.ReactNode; label: string; ok: boolean | null; yes: string; no: string; soft?: boolean; empty?: string }) {
  const color = ok == null ? "var(--p-line-2)" : ok ? "#34c46a" : soft ? "#6ea8fe" : "#ef4444";
  return (
    <div className="flex items-center gap-2 px-3 py-2 rounded-xl text-[13.5px]" style={{ border: `1.5px solid ${color}` }}>
      <span style={{ color }}>{icon}</span>
      <span className="flex flex-col leading-tight"><span className="font-semibold">{label}</span><span className="p-muted text-[12.5px]">{ok == null ? (empty ?? "—") : ok ? yes : no}</span></span>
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

function Result({ summary: s, vision: v, transcript, recording, audioOnly, title, onAgain }: { summary: Summary; vision: VisionSummary | null; transcript: string; recording: Recording | null; audioOnly: boolean; title: string; onAgain: () => void }) {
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
        {v?.measured && <BodyReport v={v} />}
        {(s.points.length > 0 || (v?.points.length ?? 0) > 0) && (
          <article className="p-card p-5 flex flex-col gap-3">
            <span className="p-eyebrow">À retenir</span>
            <ul className="m-0 pl-5 flex flex-col gap-2 text-[15px] leading-relaxed">{[...(v?.points ?? []), ...s.points].map((p) => <li key={p}>{p}</li>)}</ul>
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
              <p className="m-0 text-[14px]">C’est parti : l’analyse prend quelques minutes. Vous la retrouverez dans l’onglet Analyse vidéo, rubrique « Mes analyses ».</p>
              <Link to="/parcours/analyse-video" className="p-btn-ghost text-[13.5px] no-underline self-start">Aller à Analyse vidéo <ArrowRight size={14} /></Link>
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

/** Gestuelle et regard : une note sur 20, des parts de temps et des épisodes comptés. */
function BodyReport({ v }: { v: VisionSummary }) {
  const bars: [string, number | null, number][] = [
    ["Regard sur l’objectif", v.gaze, 70], ["Tête droite", v.headStraight, 70], ["Visage expressif", v.expressive, 40], ["Sourire", v.smile, 15],
    ["Mains visibles", v.handsVisible, 50], ["Mains ouvertes", v.handOpen, 50], ["Gestes à hauteur de poitrine", v.gestureInZone, 70], ["Épaules droites", v.shouldersStraight, 80],
  ];
  const counts: [string, string][] = [
    ["Main au visage", `${v.faceTouchEpisodes} fois`], ["Mains qui se touchent", `${v.touchEpisodes} fois`],
    ["Gestes", v.gesturesPerMinute == null ? "—" : `${v.gesturesPerMinute} par minute`],
    ["Regard décroché", v.awayPerMinute == null ? "—" : `${String(v.awayPerMinute).replace(".", ",")} fois par minute`],
    ["Bras croisés", `${v.armsCrossed} s`], ["Balancement", `${v.sway} s`],
    ["Clignements", v.blinksPerMinute == null ? "—" : `${v.blinksPerMinute} par minute`],
  ];
  return (
    <article className="p-card p-5 flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <span className="p-eyebrow">Gestuelle et regard</span>
        {v.score != null && <span className="text-[15px]"><b className="text-[26px]">{String(v.score).replace(".", ",")}</b><span className="p-muted"> / 20</span></span>}
      </div>
      <div className="flex flex-col gap-2.5">
        {bars.filter(([, val]) => val != null).map(([label, val, target]) => (
          <div key={label} className="flex flex-col gap-1">
            <div className="flex justify-between text-[13.5px]"><span>{label}</span><span className="tabular-nums">{val} %</span></div>
            <div className="relative h-2 rounded-full overflow-hidden" style={{ background: "var(--p-track)" }} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={val!}>
              <div className="absolute top-0 bottom-0 left-0 rounded-full" style={{ width: `${val}%`, background: val! >= target ? "#34c46a" : "var(--p-accent)" }} />
            </div>
          </div>
        ))}
      </div>
      <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[13.5px]">
        {counts.map(([k, val]) => <div key={k} className="flex justify-between gap-2"><dt className="p-muted">{k}</dt><dd className="m-0 tabular-nums">{val}</dd></div>)}
      </dl>
      <p className="m-0 text-[12.5px] p-muted">Mesures faites par votre navigateur, image par image : des repères pour progresser, pas un jugement.</p>
    </article>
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
