/**
 * Entraînement en direct : les calculs faits dans le navigateur pendant que la personne parle.
 * Rien ici ne touche au micro ni à la page : des fonctions pures, essayées par liveSpeech.test.ts.
 */

/* ── Mots parasites ─────────────────────────────────────────────────────── */

/* Les tics de langage repérés dans la transcription (sans accents, en minuscules). La transcription
   du navigateur n'a presque pas de ponctuation : `skip` écarte les tournures où l'expression a son
   sens plein (« il en fait partie », « un genre de », « voilà pourquoi »). Pas de « lookbehind » dans
   les expressions : les Safari d'avant la version 16.4 refuseraient de charger la page. */
// « il en fait partie », « il vous en fait part » ; mais « parce qu'en fait » reste un tic.
const PRONOUN_BEFORE = /(?:^|\s)(?:il|elle|on|nous|vous|qui|ne|ce|cela|ca|j'|n'|s'|l'|m'|t')\s*$/;
const DETERMINER_BEFORE = /(?:^|\s)(?:ce|cet|cette|un|une|le|du|de|des|quel|quelle|tout|tous|mon|ton|son|notre|votre|leur|meme|autre|en|bon|mauvais|nouveau|seul|meilleur|dernier|premier)\s*$/;
const TRADE_BEFORE = /(?:^|\s)(?:vendre|vend|vendons|vendez|vente|ventes|achat|achats|acheter|achete|commerce|prix|marchand|ecrit|ecrire|ecrivez|imprime)\s*$/;

export const FILLERS: { label: string; re: RegExp; skip?: (before: string, after: string) => boolean }[] = [
  { label: "euh", re: /\b(?:eu+h+|heu+|hum+|hm+)\b/g },
  { label: "du coup", re: /\bdu coup\b/g, skip: (_b, a) => /^\s*(?:de\b|d')/.test(a) },
  { label: "en fait", re: /\ben fait\b/g, skip: (b, a) => PRONOUN_BEFORE.test(b) || /^\s*partie\b/.test(a) },
  { label: "voilà", re: /\bvoila\b/g, skip: (_b, a) => /^\s*(?:pourquoi|comment|ce|ou|qui|que|qu'|le|la|les|l'|un|une|des|mon|ma|mes|notre|nos|votre|vos|son|sa|ses|deux|trois|dix|cent|mille)\b/.test(a) },
  { label: "genre", re: /\bgenre\b/g, skip: (b, a) => DETERMINER_BEFORE.test(b) || /^\s*humain/.test(a) },
  { label: "en gros", re: /\ben gros\b/g, skip: (b) => TRADE_BEFORE.test(b) },
  { label: "ben, bah", re: /\b(?:ben|bah)\b/g },
  { label: "vous voyez", re: /\b(?:tu vois|vous voyez)\b/g, skip: (_b, a) => /^\s*(?:le|la|les|l'|ce|cet|cette|ces|un|une|des|mon|ma|mes|notre|nos|votre|vos|comment|pourquoi|ou|qui|quoi|quel|quelle|ici|cela|ca)\b/.test(a) },
  { label: "je veux dire", re: /\bj(?:e |')veux dire\b/g, skip: (_b, a) => /^\s*(?:a|au|aux|merci|que|qu'|bonjour|bravo|un|une|quelque)\b/.test(a) },
];

export function normalize(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2019`]/g, "'").toLowerCase();
}

/** Nombre de chaque mot parasite dans un texte ; seuls ceux présents sont rendus. */
export function countFillers(text: string): Record<string, number> {
  const t = normalize(text);
  const out: Record<string, number> = {};
  for (const f of FILLERS) {
    let n = 0;
    for (const m of t.matchAll(f.re)) {
      const i = m.index ?? 0;
      if (f.skip?.(t.slice(Math.max(0, i - 40), i), t.slice(i + m[0].length, i + m[0].length + 40))) continue;
      n++;
    }
    if (n) out[f.label] = n;
  }
  return out;
}

export function totalFillers(counts: Record<string, number>): number {
  return Object.values(counts).reduce((a, b) => a + b, 0);
}

export function countWords(text: string): number {
  return normalize(text).split(/\s+/).filter((w) => /[a-z0-9]/.test(w)).length;
}

/* ── Débit ──────────────────────────────────────────────────────────────── */

export const RATE_WINDOW = 20;

/**
 * Débit en mots par minute sur les dernières secondes (pauses comprises, comme on le mesure
 * à l'oral) ; null tant qu'il n'y a pas assez de parole pour en juger.
 */
export function wordsPerMinute(wordTimes: number[], now: number, elapsed: number, windowSec = RATE_WINDOW): number | null {
  const span = Math.min(windowSec, elapsed);
  if (span < 6) return null;
  const n = wordTimes.filter((t) => t > now - span && t <= now).length;
  if (n < 5) return null;
  return Math.round((n / span) * 60);
}

/** Repères pour une prise de parole en français devant un public. */
export const RATE = { slow: 100, low: 120, high: 165, fast: 185 };

export type Band = "low" | "good" | "high";
export function rateBand(wpm: number | null): Band | null {
  if (wpm == null) return null;
  return wpm < RATE.low ? "low" : wpm > RATE.high ? "high" : "good";
}

/* ── Volume ─────────────────────────────────────────────────────────────── */

export function rms(buf: Float32Array): number {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}

/** Niveau en décibels pleine échelle (0 au maximum, environ -100 dans le silence). */
export function toDb(level: number): number {
  return 20 * Math.log10(Math.max(level, 1e-5));
}

/** Niveau de 0 à 100 pour une jauge : -60 dB en bas, -10 dB en haut. */
export function levelPercent(db: number): number {
  return Math.round(Math.min(100, Math.max(0, ((db + 60) / 50) * 100)));
}

/* ── Hauteur de la voix ─────────────────────────────────────────────────── */

/**
 * Fréquence fondamentale de la voix (Hz) par autocorrélation normalisée, entre 70 et 450 Hz ;
 * null si le morceau est trop faible ou n'est pas une voix tenue (consonne, souffle, bruit).
 */
export function estimatePitch(buf: Float32Array, sampleRate: number): number | null {
  if (rms(buf) < 0.01) return null;
  const minLag = Math.floor(sampleRate / 450);
  const maxLag = Math.min(Math.floor(sampleRate / 70), Math.floor(buf.length / 2));
  const span = buf.length - maxLag;
  const corr = new Float32Array(maxLag + 1);
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let xy = 0, xx = 0, yy = 0;
    for (let i = 0; i < span; i++) {
      const a = buf[i], b = buf[i + lag];
      xy += a * b; xx += a * a; yy += b * b;
    }
    const c = xx && yy ? xy / Math.sqrt(xx * yy) : 0;
    corr[lag] = c;
    if (c > best) best = c;
  }
  if (best < 0.6) return null;
  // Le premier sommet proche du meilleur est la fondamentale : les suivants sont ses multiples.
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    const c = corr[lag];
    if (c >= best * 0.92 && c >= corr[lag - 1] && c >= corr[lag + 1]) {
      const a = corr[lag - 1], b = corr[lag + 1];
      const shift = (a - b) / (2 * (a - 2 * c + b) || 1);
      return sampleRate / (lag + (Number.isFinite(shift) ? Math.max(-0.5, Math.min(0.5, shift)) : 0));
    }
  }
  return null;
}

/** Variation de la voix : écart type des hauteurs, en demi-tons autour de la médiane. */
export function semitoneSpread(pitches: number[]): number | null {
  if (pitches.length < 15) return null;
  const sorted = [...pitches].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const st = pitches.map((f) => 12 * Math.log2(f / median));
  const mean = st.reduce((a, b) => a + b, 0) / st.length;
  const v = st.reduce((a, b) => a + (b - mean) ** 2, 0) / st.length;
  return Math.round(Math.sqrt(v) * 10) / 10;
}

export const SPREAD = { flat: 1.6, lively: 4.5 };

export function spreadLabel(spread: number | null): string {
  if (spread == null) return "—";
  return spread < SPREAD.flat ? "Plutôt monotone" : spread > SPREAD.lively ? "Très expressive" : "Vivante";
}

/* ── Parole et silences ─────────────────────────────────────────────────── */

/** Un silence d'au moins cette durée après de la parole compte comme une pause. */
export const PAUSE_MIN = 0.7;
/** Au-delà de cet écart entre deux mesures, le trou n'a pas été écouté. */
export const MAX_GAP = 0.6;

export type TrackerState = {
  floor: number;
  speaking: boolean;
  lastVoice: number;
  runStart: number | null;
  speakingTime: number;
  pauses: number;
  longestRun: number;
  lastT: number | null;
  heardOnce: boolean;
};

export function newTracker(): TrackerState {
  return { floor: -60, speaking: false, lastVoice: -Infinity, runStart: null, speakingTime: 0, pauses: 0, longestRun: 0, lastT: null, heardOnce: false };
}

/**
 * Avance d'un pas (t en secondes, db le niveau du moment). Le bruit de fond est suivi lentement :
 * on parle quand le niveau le dépasse nettement. Rend aussi `voice` (ce pas-ci est voisé) et le
 * temps de parole sans pause en cours.
 */
export function track(s: TrackerState, t: number, db: number): { voice: boolean; speaking: boolean; run: number; silence: number } {
  const gap = s.lastT == null ? 0 : t - s.lastT;
  const dt = Math.max(0, Math.min(0.5, gap));
  s.lastT = t;
  s.floor = db < s.floor ? db : s.floor + (db - s.floor) * Math.min(1, dt * 0.05);
  const voice = db > Math.max(s.floor + 10, -55);
  // Minuteur ralenti (onglet caché, ordinateur chargé) : le trou n'a pas été écouté. On clôt la
  // tirade sans compter de pause, plutôt que de prendre chaque mesure espacée pour une pause.
  if (gap > MAX_GAP && s.runStart != null) {
    s.longestRun = Math.max(s.longestRun, s.lastVoice - s.runStart);
    s.runStart = null;
  }
  if (voice) {
    if (s.runStart == null) s.runStart = t;
    else if (s.heardOnce && t - s.lastVoice >= PAUSE_MIN) {
      // Une pause vient de finir : la tirade précédente est close.
      s.longestRun = Math.max(s.longestRun, s.lastVoice - s.runStart);
      s.pauses++;
      s.runStart = t;
    }
    s.lastVoice = t;
    s.heardOnce = true;
  }
  // Un court trou (moins de 0,25 s) entre deux syllabes reste de la parole.
  s.speaking = s.heardOnce && t - s.lastVoice < 0.25;
  if (s.speaking) s.speakingTime += dt;
  const silence = s.heardOnce ? t - s.lastVoice : 0;
  const run = s.runStart != null && silence < PAUSE_MIN ? s.lastVoice - s.runStart : 0;
  if (run > s.longestRun) s.longestRun = run;
  return { voice, speaking: s.speaking, run, silence };
}

/* ── Conseil du moment ──────────────────────────────────────────────────── */

export type Live = {
  elapsed: number;
  wpm: number | null;
  speechDb: number | null;
  run: number;
  silence: number;
  spread: number | null;
  recentFillers: number;
  heard: boolean;
};

export type Tip = { key: string; text: string; tone: "warn" | "ok" };

/** Un seul conseil à la fois, le plus utile d'abord ; la page le garde quelques secondes. */
export function pickTip(m: Live): Tip | null {
  if (!m.heard) return m.elapsed > 6 ? { key: "start", text: "Je ne vous entends pas encore : vérifiez le micro, puis lancez-vous.", tone: "warn" } : null;
  if (m.silence > 5) return { key: "silence", text: "Prenez le temps de retrouver le fil, puis reprenez.", tone: "ok" };
  if (m.wpm != null && m.wpm > RATE.fast) return { key: "fast", text: "Ralentissez : laissez respirer vos phrases.", tone: "warn" };
  if (m.speechDb != null && m.speechDb < -45) return { key: "quiet", text: "Portez la voix, comme pour le dernier rang.", tone: "warn" };
  if (m.run > 25) return { key: "breathe", text: "Marquez une pause : le silence donne du poids à ce que vous venez de dire.", tone: "warn" };
  if (m.recentFillers >= 3) return { key: "fillers", text: "Remplacez les « euh » et les « du coup » par un court silence.", tone: "warn" };
  if (m.spread != null && m.spread < SPREAD.flat && m.elapsed > 20) return { key: "flat", text: "Variez le ton : appuyez sur les mots importants.", tone: "warn" };
  if (m.wpm != null && m.wpm < RATE.slow && m.elapsed > 20) return { key: "slow", text: "Un peu plus d’élan : enchaînez vos idées.", tone: "warn" };
  if (rateBand(m.wpm) === "good" && m.elapsed > 15) return { key: "good", text: "Bon rythme, continuez ainsi.", tone: "ok" };
  return null;
}

/* ── Bilan ──────────────────────────────────────────────────────────────── */

export type Summary = {
  duration: number;
  words: number;
  wpm: number | null;
  speakingShare: number;
  pauses: number;
  longestRun: number;
  spread: number | null;
  fillers: Record<string, number>;
  fillersPerMinute: number;
  /** La transcription s'est arrêtée avant la fin de la séance. */
  transcriptCut?: boolean;
  points: string[];
};

/**
 * `spoken` : le temps couvert par la transcription (du premier au dernier mot entendu). Le débit et
 * les mots parasites par minute se calculent sur ce temps-là, comme la jauge en direct, et non sur
 * toute la séance : un long silence au début, ou une transcription coupée en route, ne les fausse pas.
 */
export function summarize(o: { duration: number; spoken?: number; transcriptCut?: boolean; transcript: string; tracker: TrackerState; pitches: number[] }): Summary {
  const span = o.spoken ?? o.duration;
  const rateMinutes = Math.max(span, 1) / 60;
  const words = countWords(o.transcript);
  const fillers = countFillers(o.transcript);
  const wpm = span >= 10 && words >= 5 ? Math.round(words / rateMinutes) : null;
  const spread = semitoneSpread(o.pitches);
  const fillersPerMinute = wpm == null ? 0 : Math.round((totalFillers(fillers) / rateMinutes) * 10) / 10;
  const s: Summary = {
    duration: Math.round(o.duration),
    words,
    wpm,
    speakingShare: o.duration ? Math.min(1, o.tracker.speakingTime / o.duration) : 0,
    pauses: o.tracker.pauses,
    longestRun: Math.round(o.tracker.longestRun),
    spread,
    fillers,
    fillersPerMinute,
    transcriptCut: !!o.transcriptCut,
    points: [],
  };
  s.points = keyPoints(s);
  return s;
}

/** Deux ou trois remarques pour la suite, d'abord ce qui marche. */
export function keyPoints(s: Omit<Summary, "points">): string[] {
  const good: string[] = [];
  const work: string[] = [];
  if (s.wpm != null) {
    if (s.wpm > RATE.high) work.push(`Votre débit (${s.wpm} mots par minute) est rapide : visez entre ${RATE.low} et ${RATE.high}, en vous accordant des pauses.`);
    else if (s.wpm < RATE.low) work.push(`Votre débit (${s.wpm} mots par minute) est posé, voire lent : gardez les pauses, mais enchaînez davantage entre elles.`);
    else good.push(`Votre débit (${s.wpm} mots par minute) est confortable à écouter.`);
  }
  if (s.spread != null) {
    if (s.spread < SPREAD.flat) work.push("Votre voix varie peu : marquez les mots clés et montez ou descendez en fin de phrase.");
    else good.push("Votre voix est vivante : elle porte l’attention.");
  }
  if (s.longestRun > 25) work.push(`Votre plus longue tirade sans pause dure ${s.longestRun} secondes : coupez plus souvent pour laisser votre public suivre.`);
  else if (s.duration >= 30 && s.pauses >= 2) good.push("Vous ménagez des pauses régulières.");
  if (s.fillersPerMinute >= 3) {
    const top = Object.entries(s.fillers).sort((a, b) => b[1] - a[1])[0]?.[0];
    work.push(`Environ ${s.fillersPerMinute.toString().replace(".", ",")} mots parasites par minute${top ? `, surtout « ${top} »` : ""} : remplacez-les par un silence.`);
  } else if (s.words >= 40 && s.wpm != null) good.push("Peu de mots parasites : votre discours est net.");
  return [...good.slice(0, 2), ...work.slice(0, 3)];
}

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
