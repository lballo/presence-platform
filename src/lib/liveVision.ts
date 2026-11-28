/**
 * Entraînement en direct, partie caméra : ce que l'on lit sur le visage, les mains et le buste.
 * Des fonctions pures et un « coach » à états, sans rien du navigateur : essayés par liveVision.test.ts.
 * Les points arrivent de MediaPipe en coordonnées normalisées (0 à 1) sur l'image NON miroir ;
 * tous les angles et distances se calculent en pixels, car une image 16:9 n'a pas la même échelle
 * en largeur et en hauteur.
 */

export type Pt = { x: number; y: number; z?: number; visibility?: number };

export type FaceObs = { points: Pt[]; blend: Record<string, number>; matrix: number[] | null };
export type HandObs = { points: Pt[] };

/** Une image analysée. `hands` et `pose` peuvent venir de l'image précédente (modèles alternés). */
/** `handsT` : instant de l'analyse des mains (elles ne sont pas relues à chaque image). */
export type VisionFrame = { t: number; width: number; height: number; face: FaceObs | null; hands: HandObs[]; handsT?: number; pose: Pt[] | null };

export type Box = { x0: number; y0: number; x1: number; y1: number };

const DEG = 180 / Math.PI;

/* ── Géométrie ──────────────────────────────────────────────────────────── */

function px(p: Pt, w: number, h: number) { return { x: p.x * w, y: p.y * h }; }
export function dist(a: Pt, b: Pt, w = 1, h = 1): number { return Math.hypot((a.x - b.x) * w, (a.y - b.y) * h); }

export function boxOf(points: Pt[], pad = 0): Box | null {
  if (!points.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
  const dx = (x1 - x0) * pad, dy = (y1 - y0) * pad;
  return { x0: x0 - dx, y0: y0 - dy, x1: x1 + dx, y1: y1 + dy };
}
export function inBox(p: Pt, b: Box) { return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1; }

function median(v: number[]): number | null {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function std(v: number[]): number {
  if (v.length < 2) return 0;
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
}

/* ── Visage ─────────────────────────────────────────────────────────────── */

/** Indices du maillage de 478 points (vérifiés dans les constantes de MediaPipe). */
export const F = {
  noseTip: 1, chin: 152, forehead: 10, cheekR: 234, cheekL: 454,
  eyeROut: 33, eyeRIn: 133, eyeRTop: 159, eyeRBottom: 145, eyeLOut: 263, eyeLIn: 362, eyeLTop: 386, eyeLBottom: 374,
  mouthR: 61, mouthL: 291, lipTop: 0, lipBottom: 17, browR: [70, 63, 105, 66, 107], browL: [300, 293, 334, 296, 336],
} as const;
const EYE_POINTS = [F.eyeROut, F.eyeRIn, F.eyeRTop, F.eyeRBottom, F.eyeLOut, F.eyeLIn, F.eyeLTop, F.eyeLBottom, ...F.browR, ...F.browL];
const MOUTH_POINTS = [F.mouthR, F.mouthL, F.lipTop, F.lipBottom, 13, 14, 78, 308];

/** Lacet, tangage, roulis (degrés) tirés de la matrice 4×4 en ordre colonne de MediaPipe (décomposition YXZ). */
export function headAngles(m: number[]): { yaw: number; pitch: number; roll: number } {
  const s = Math.hypot(m[0], m[1], m[2]) || 1;
  return {
    yaw: Math.atan2(m[8], m[10]) * DEG,
    pitch: Math.asin(Math.max(-1, Math.min(1, -m[9] / s))) * DEG,
    roll: Math.atan2(m[1], m[5]) * DEG,
  };
}

export type FaceMeasure = {
  box: Box; eyes: Box; mouth: Box;
  roll: number; yaw: number; pitch: number; nod: number;
  gazeH: number; gazeV: number; blink: boolean;
  smile: number; brow: number; frown: number;
  width: number; eyeLine: number; centerX: number; top: number;
};

export function measureFace(f: FaceObs, w: number, h: number): FaceMeasure | null {
  const p = f.points;
  if (p.length < 468) return null;
  const b = (k: string) => f.blend[k] ?? 0;
  const eR = px(p[F.eyeROut], w, h), eL = px(p[F.eyeLOut], w, h);
  // Roulis par la ligne des yeux, lisible même sans matrice ; lacet et tangage par la matrice.
  const roll = Math.atan2(eL.y - eR.y, eL.x - eR.x) * DEG;
  let yaw = 0, pitch = 0;
  if (f.matrix && f.matrix.length === 16) ({ yaw, pitch } = headAngles(f.matrix));
  else {
    const cR = px(p[F.cheekR], w, h), cL = px(p[F.cheekL], w, h), n = px(p[F.noseTip], w, h);
    yaw = ((n.x - (cR.x + cL.x) / 2) / Math.max(1, cL.x - cR.x)) * 90;
  }
  // Hochement : position du nez entre les yeux et le front. Il monte quand le menton descend ;
  // le front ne bouge pas quand la bouche s'ouvre, contrairement au menton. 15° ≈ 0,08.
  const eyeY = (p[F.eyeROut].y + p[F.eyeLOut].y) / 2;
  const nod = (p[F.noseTip].y - eyeY) / Math.max(1e-4, eyeY - p[F.forehead].y);
  const box = boxOf(p)!;
  const eyes = boxOf(EYE_POINTS.map((i) => p[i]), 0.12)!;
  const mouth = boxOf(MOUTH_POINTS.map((i) => p[i]), 0.25)!;
  return {
    box, eyes, mouth, roll, yaw, pitch, nod,
    // Côté de la personne : positif = elle regarde vers sa droite ; vers le haut pour gazeV.
    gazeH: (b("eyeLookOutRight") + b("eyeLookInLeft") - b("eyeLookOutLeft") - b("eyeLookInRight")) / 2,
    gazeV: (b("eyeLookUpLeft") + b("eyeLookUpRight") - b("eyeLookDownLeft") - b("eyeLookDownRight")) / 2,
    blink: b("eyeBlinkLeft") > 0.5 && b("eyeBlinkRight") > 0.5,
    smile: (b("mouthSmileLeft") + b("mouthSmileRight")) / 2,
    brow: b("browInnerUp") + (b("browOuterUpLeft") + b("browOuterUpRight")) / 2,
    frown: (b("browDownLeft") + b("browDownRight")) / 2,
    // Rapportée au grand côté de l'image : les mêmes repères valent en paysage et en portrait.
    width: dist(p[F.cheekR], p[F.cheekL], w, h) / Math.max(w, h),
    eyeLine: (p[F.eyeROut].y + p[F.eyeLOut].y) / 2,
    centerX: p[F.noseTip].x,
    top: p[F.forehead].y - 0.3 * (p[F.chin].y - p[F.forehead].y),
  };
}

/* ── Mains ──────────────────────────────────────────────────────────────── */

export type HandShape = "open" | "fist" | "point" | "other";
export type HandMeasure = { box: Box; palm: Pt; size: number; shape: HandShape };

const FINGERS = [[6, 8], [10, 12], [14, 16], [18, 20]] as const; // [articulation médiane, bout]
const TIPS = [4, 8, 12, 16, 20];

/** Forme de la main, insensible à sa rotation : un doigt est tendu si son bout est loin du poignet. */
export function handShape(p: Pt[], w: number, h: number): HandShape {
  const extended = FINGERS.map(([pip, tip]) => dist(p[tip], p[0], w, h) > 1.15 * dist(p[pip], p[0], w, h));
  const n = extended.filter(Boolean).length;
  const spread = dist(p[8], p[20], w, h) >= 0.9 * dist(p[5], p[17], w, h);
  if (n >= 3 && extended[0] && spread) return "open";
  if (extended[0] && !extended[1] && !extended[2] && !extended[3]) return "point";
  if (n === 0) return "fist";
  return "other";
}

export function measureHand(hd: HandObs, w: number, h: number): HandMeasure | null {
  const p = hd.points;
  if (p.length < 21) return null;
  const ids = [0, 5, 9, 13, 17];
  const palm = { x: ids.reduce((a, i) => a + p[i].x, 0) / 5, y: ids.reduce((a, i) => a + p[i].y, 0) / 5 };
  return { box: boxOf(p, 0.1)!, palm, size: dist(p[0], p[9], w, h), shape: handShape(p, w, h) };
}

/** Les deux mains se touchent : un bout de doigt contre l'autre main, ou les paumes très proches. */
export function handsTouching(a: HandObs, b: HandObs, w: number, h: number): boolean {
  const pa = a.points, pb = b.points;
  const size = (dist(pa[0], pa[9], w, h) + dist(pb[0], pb[9], w, h)) / 2;
  if (!size) return false;
  const ma = measureHand(a, w, h), mb = measureHand(b, w, h);
  if (ma && mb && dist(ma.palm, mb.palm, w, h) < 1.2 * size) return true;
  for (const i of TIPS) for (const q of pb) if (dist(pa[i], q, w, h) < 0.35 * size) return true;
  for (const i of TIPS) for (const q of pa) if (dist(pb[i], q, w, h) < 0.35 * size) return true;
  return false;
}

/**
 * Une main au visage ou au cou : au moins deux bouts de doigts dans le visage élargi ou juste sous
 * le menton. Une main bien plus grande que le visage est devant lui, plus près de la caméra (un
 * geste devant la poitrine ou le visage) : elle ne le touche pas.
 */
export function handOnFace(hd: HandObs, face: FaceObs, w = 1, h = 1): boolean {
  const raw = boxOf(face.points);
  if (!raw) return false;
  const faceW = dist(face.points[F.cheekR], face.points[F.cheekL], w, h);
  if (faceW && dist(hd.points[0], hd.points[9], w, h) > 0.9 * faceW) return false;
  const fb = boxOf(face.points, 0.15)!;
  const rh = raw.y1 - raw.y0, rw = raw.x1 - raw.x0;
  const neck: Box = { x0: raw.x0 + rw * 0.2, x1: raw.x1 - rw * 0.2, y0: raw.y1, y1: raw.y1 + rh * 0.2 };
  return TIPS.filter((i) => inBox(hd.points[i], fb) || inBox(hd.points[i], neck)).length >= 2;
}

/* ── Buste ──────────────────────────────────────────────────────────────── */

export const P = { lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14, lWrist: 15, rWrist: 16 } as const;
const seen = (p: Pt | undefined, min = 0.6) => !!p && (p.visibility ?? 1) >= min && p.y < 0.98;

export type PoseMeasure = {
  shoulders: number; tilt: number; midX: number; shoulderY: number;
  elbows: { box: Box; open: boolean }[]; armsCrossed: boolean; wrists: Pt[];
};

export function measurePose(p: Pt[], w: number, h: number): PoseMeasure | null {
  const l = p[P.lShoulder], r = p[P.rShoulder];
  if (!seen(l) || !seen(r)) return null;
  const S = dist(l, r, w, h);
  if (S < 4) return null;
  const midX = (l.x + r.x) / 2, shoulderY = (l.y + r.y) / 2;
  // Sur l'image non miroir, l'épaule gauche de la personne est à droite (x plus grand).
  const tilt = Math.atan2((r.y - l.y) * h, (l.x - r.x) * w) * DEG;
  const elbows: { box: Box; open: boolean }[] = [];
  for (const [sh, el] of [[l, p[P.lElbow]], [r, p[P.rElbow]]] as const) {
    if (!seen(el)) continue;
    const half = (S / w) * 0.12;
    elbows.push({ box: { x0: el.x - half, x1: el.x + half, y0: el.y - half * (w / h), y1: el.y + half * (w / h) }, open: (Math.abs(el.x - sh.x) * w) / S > 0.25 });
  }
  const wl = p[P.lWrist], wr = p[P.rWrist];
  const wrists = [wl, wr].filter((q) => seen(q));
  // Bras croisés : chaque poignet passe de l'autre côté de l'axe du buste, à hauteur de poitrine.
  const band = (q: Pt) => (q.y - shoulderY) * h > 0.15 * S && (q.y - shoulderY) * h < 1.6 * S;
  const armsCrossed = seen(wl) && seen(wr) && (midX - wl.x) * w > 0.1 * S && (wr.x - midX) * w > 0.1 * S && band(wl) && band(wr);
  return { shoulders: S, tilt, midX, shoulderY, elbows, armsCrossed, wrists };
}

/* ── Le coach : états tenus dans le temps ───────────────────────────────── */

/** Un état qui ne s'allume qu'après `on` secondes de condition vraie et ne s'éteint qu'après `off` secondes de faux. */
export type Hold = { on: boolean; since: number | null; changed: number };
export const newHold = (): Hold => ({ on: false, since: null, changed: 0 });
export function hold(s: Hold, t: number, cond: boolean, on: number, off: number): boolean {
  if (cond === s.on) { s.since = null; return s.on; }
  if (s.since == null) s.since = t;
  if (t - s.since >= (cond ? on : off)) { s.on = cond; s.since = null; s.changed = t; }
  return s.on;
}

export type Baseline = { roll: number; yaw: number; pitch: number; nod: number; gazeH: number; gazeV: number; smile: number; brow: number; frown: number; tilt: number; width: number };
// Valeurs relevées sur une vraie vidéo face caméra (calibrage du 28 nov. 2026).
export const NEUTRAL: Baseline = { roll: 0, yaw: 0, pitch: 0, nod: 0.8, gazeH: 0, gazeV: 0, smile: 0.02, brow: 0.25, frown: 0.02, tilt: 0, width: 0.2 };

/* Valeurs plausibles d'une personne face à l'objectif. Un calibrage hors de ces bornes (la personne
   regardait ailleurs, penchait la tête) est remplacé par la valeur neutre, plutôt que de fausser
   toute la séance. */
const PLAUSIBLE: Partial<Record<keyof Baseline, [number, number]>> = {
  roll: [-12, 12], yaw: [-10, 10], nod: [0.55, 1.05], gazeH: [-0.3, 0.3], gazeV: [-0.35, 0.3], tilt: [-10, 10], smile: [0, 0.35],
};

/** Le calibrage : médianes des premières secondes, en regardant l'objectif. */
export function calibrate(allFaces: FaceMeasure[], allPoses: PoseMeasure[]): Baseline {
  // La seconde moitié seulement : la personne a lu la consigne et s'est installée.
  const faces = allFaces.length >= 10 ? allFaces.slice(Math.floor(allFaces.length / 2)) : allFaces;
  const poses = allPoses.length >= 10 ? allPoses.slice(Math.floor(allPoses.length / 2)) : allPoses;
  const m = (v: number[], d: number) => median(v) ?? d;
  const valid = faces.filter((f) => !f.blink);
  const raw: Baseline = {
    roll: m(valid.map((f) => f.roll), 0), yaw: m(valid.map((f) => f.yaw), 0), pitch: m(valid.map((f) => f.pitch), 0), nod: m(valid.map((f) => f.nod), NEUTRAL.nod),
    gazeH: m(valid.map((f) => f.gazeH), 0), gazeV: m(valid.map((f) => f.gazeV), 0),
    smile: m(valid.map((f) => f.smile), NEUTRAL.smile), brow: m(valid.map((f) => f.brow), NEUTRAL.brow),
    frown: m(valid.map((f) => f.frown), NEUTRAL.frown), tilt: m(poses.map((p) => p.tilt), 0), width: m(valid.map((f) => f.width), NEUTRAL.width),
  };
  for (const [k, [lo, hi]] of Object.entries(PLAUSIBLE) as [keyof Baseline, [number, number]][]) {
    if (!(raw[k] >= lo && raw[k] <= hi)) raw[k] = NEUTRAL[k];
  }
  return raw;
}

export type Tone = "good" | "info" | "warn" | "bad";
export type Label = { box: Box; text: string; tone: Tone; group: "head" | "eyes" | "mouth" | "hand" | "elbow" };
export type Correction = { key: string; text: string; priority: number; technical?: boolean };

/** Ce que la séance retient pour le bilan, en secondes de parole ou en nombre d'épisodes. */
export type VisionStats = {
  analysed: number; speaking: number; talking: number; faceSeen: number;
  gaze: number; headStraight: number; smile: number; expressive: number;
  handsVisible: number; handOpen: number; handsTouch: number; handFace: number; armsCrossed: number;
  shouldersStraight: number; gestures: number; gestureTime: number; gestureInZone: number;
  blinks: number; awayEpisodes: number; faceTouchEpisodes: number; touchEpisodes: number; swayTime: number;
  elbowOpen: number; elbowSeen: number; poseSeen: number; gestureMeasured: number;
};

const emptyStats = (): VisionStats => ({
  analysed: 0, speaking: 0, talking: 0, faceSeen: 0, gaze: 0, headStraight: 0, smile: 0, expressive: 0, handsVisible: 0, handOpen: 0, handsTouch: 0, handFace: 0,
  armsCrossed: 0, shouldersStraight: 0, gestures: 0, gestureTime: 0, gestureInZone: 0, blinks: 0, awayEpisodes: 0, faceTouchEpisodes: 0, touchEpisodes: 0, swayTime: 0,
  elbowOpen: 0, elbowSeen: 0, poseSeen: 0, gestureMeasured: 0,
});

export type VisionState = {
  labels: Label[];
  corrections: Correction[];
  face: boolean;
  states: { gaze: boolean | null; head: boolean | null; smile: boolean | null; hands: number; open: boolean | null; posture: boolean | null };
};

/**
 * Le coach de la caméra. `update` reçoit chaque image analysée et le fait que la personne parle
 * (mesuré par le micro) ; il rend les cadres à dessiner et les corrections possibles, la plus
 * importante d'abord. Les seuils viennent de la littérature du non-verbal, avec de l'hystérésis :
 * un geste bref (réfléchir, souligner un mot) n'est jamais signalé.
 */
export class VisionCoach {
  base: Baseline = NEUTRAL;
  stats = emptyStats();
  private lastT: number | null = null;
  private h = {
    noFace: newHold(), near: newHold(), far: newHold(), offCenter: newHold(),
    away: newHold(), straight: newHold(), tilted: newHold(), chinDown: newHold(), chinUp: newHold(), turned: newHold(),
    smile: newHold(), touch: newHold(), touchLong: newHold(), face: newHold(), crossed: newHold(), shoulders: newHold(),
    hidden: newHold(), agitated: newHold(), still: newHold(), sway: newHold(), frozen: newHold(),
  };
  private smileHeld = newHold();
  private blinkOn = false;
  private blinkStart: number | null = null;
  private brows: { t: number; v: number }[] = [];
  private palms: { x: number; y: number }[] = [];
  private palmsT = -Infinity;
  private energy = 0;
  private lastGesture = -Infinity;
  private torso: { t: number; x: number }[] = [];
  private lastSpeech = -Infinity;

  constructor(base?: Baseline) { if (base) this.base = base; }

  update(fr: VisionFrame, speaking: boolean): VisionState {
    const t = fr.t, w = fr.width, h = fr.height;
    const dt = this.lastT == null ? 0 : Math.max(0, Math.min(0.5, t - this.lastT));
    this.lastT = t;
    const st = this.stats;
    st.analysed += dt;
    if (speaking) { st.speaking += dt; this.lastSpeech = t; }
    const talking = speaking || t - this.lastSpeech < 1.5;
    const W = (x: number) => (talking ? dt : 0) * x; // le temps ne compte que pendant la prise de parole
    st.talking += W(1);
    const labels: Label[] = [];
    const corr: Correction[] = [];
    const b = this.base;
    const H = this.h;

    /* Visage */
    const fm = fr.face ? measureFace(fr.face, w, h) : null;
    const noFace = hold(H.noFace, t, !fm, 1.5, 0.3);
    if (noFace) corr.push({ key: "noFace", text: "Revenez dans le cadre, face à la caméra.", priority: 100, technical: true });
    let gazeOk: boolean | null = null, headOk: boolean | null = null, smileOk: boolean | null = null;
    if (fm) {
      st.faceSeen += W(1);
      // Cadrage
      if (hold(H.near, t, fm.width > (H.near.on ? 0.27 : 0.32), 3, 1)) corr.push({ key: "near", text: "Reculez un peu : on doit voir vos épaules et vos mains.", priority: 70, technical: true });
      if (hold(H.far, t, fm.width < (H.far.on ? 0.12 : 0.1), 3, 1)) corr.push({ key: "far", text: "Rapprochez-vous de la caméra.", priority: 70, technical: true });
      if (hold(H.offCenter, t, Math.abs(fm.centerX - 0.5) > (H.offCenter.on ? 0.15 : 0.22), 4, 1)) corr.push({ key: "center", text: "Recentrez-vous dans l’image.", priority: 50, technical: true });

      // Tête : écarts au calibrage. Le sens du hochement se lit sur le nez (nod), pas sur la matrice.
      const dRoll = fm.roll - b.roll, dYaw = fm.yaw - b.yaw, dNod = fm.nod - b.nod;
      const straightNow = Math.abs(dRoll) <= 6 && Math.abs(dNod) <= 0.055 && Math.abs(dYaw) <= 15;
      const straight = hold(H.straight, t, straightNow, 1, 0.5);
      const tilted = hold(H.tilted, t, Math.abs(dRoll) >= (H.tilted.on ? 8 : 12), 3, 1);
      const chinDown = hold(H.chinDown, t, dNod >= (H.chinDown.on ? 0.055 : 0.08), 3, 1);
      const chinUp = hold(H.chinUp, t, dNod <= (H.chinUp.on ? -0.055 : -0.08), 3, 1);
      const turned = hold(H.turned, t, Math.abs(dYaw) >= (H.turned.on ? 15 : 25), 3, 1);
      headOk = straight && !tilted && !chinDown && !chinUp && !turned;
      if (straight) st.headStraight += W(1);
      const headText = tilted ? "Tête penchée" : chinDown ? "Menton baissé" : chinUp ? "Menton levé" : turned ? "Tête tournée" : "Tête droite";
      labels.push({ box: fm.box, text: headText, tone: headOk ? "good" : "warn", group: "head" });
      if (talking) {
        if (tilted) corr.push({ key: "tilted", text: "Redressez la tête.", priority: 40 });
        if (chinDown) corr.push({ key: "chinDown", text: "Relevez le menton vers la caméra.", priority: 45 });
        if (chinUp) corr.push({ key: "chinUp", text: "Baissez légèrement le menton.", priority: 35 });
        if (turned) corr.push({ key: "turned", text: "Faites face à la caméra.", priority: 45 });
      }

      // Regard : tête et yeux tournés vers l'objectif, en écart au calibrage
      const dGH = fm.gazeH - b.gazeH, dGV = fm.gazeV - b.gazeV;
      const inZone = Math.abs(dYaw) <= 15 && Math.abs(dNod) <= 0.08 && Math.abs(dGH) <= 0.3 && dGV >= -0.3 && dGV <= 0.35;
      // Un clignement dure moins de 0,4 s ; des yeux « fermés » plus longtemps regardent en bas (des notes).
      if (fm.blink) this.blinkStart ??= t; else this.blinkStart = null;
      const shortBlink = fm.blink && t - (this.blinkStart ?? t) < 0.4;
      if (!shortBlink) {
        const away = hold(H.away, t, !inZone || fm.blink, talking ? 2.5 : 4, 0.6);
        if (talking && away && H.away.changed === t) st.awayEpisodes++;
        gazeOk = !away;
      } else gazeOk = !H.away.on;
      if (talking && H.away.on) {
        const down = fm.blink || dGV < -0.3 || dNod > 0.08;
        corr.push({ key: "away", text: down ? "Levez les yeux vers l’objectif." : "Revenez à l’objectif de la caméra.", priority: 60 });
      }
      if (gazeOk) st.gaze += W(1);
      labels.push({ box: fm.eyes, text: gazeOk ? "Regard caméra" : "Regard fuyant", tone: gazeOk ? "good" : "bad", group: "eyes" });

      // Clignements (bilan seulement)
      if (talking && fm.blink && !this.blinkOn) st.blinks++;
      this.blinkOn = fm.blink;

      // Sourire : seuil personnel au-dessus du visage neutre
      const thr = b.smile + 0.3;
      smileOk = hold(this.smileHeld, t, fm.smile >= (this.smileHeld.on ? thr - 0.12 : thr), talking ? 0.8 : 0.4, 0.3);
      if (smileOk) st.smile += W(1);
      labels.push({ box: fm.mouth, text: smileOk ? "Sourire" : "Pas de sourire", tone: smileOk ? "good" : "info", group: "mouth" });

      // Expression : les sourcils bougent-ils sur 10 s ?
      this.brows.push({ t, v: fm.brow });
      while (this.brows.length && this.brows[0].t < t - 10) this.brows.shift();
      const expressive = std(this.brows.map((x) => x.v)) >= 0.04;
      if (expressive) st.expressive += W(1);
      // Les états sont tenus en continu ; seule la correction attend la prise de parole.
      const frozen = hold(H.frozen, t, !expressive && !smileOk && t > 20, 15, 2);
      if (talking && frozen) corr.push({ key: "frozen", text: "Animez votre visage sur les mots importants.", priority: 15 });
      const noSmile = hold(H.smile, t, st.smile === 0 && st.speaking > 45, 0, 5);
      if (talking && noSmile) corr.push({ key: "smile", text: "Laissez passer un sourire.", priority: 10 });
    }

    /* Mains */
    const hands = fr.hands.map((hd) => ({ hd, m: measureHand(hd, w, h) })).filter((x) => x.m) as { hd: HandObs; m: HandMeasure }[];
    const touching = hands.length === 2 && handsTouching(hands[0].hd, hands[1].hd, w, h);
    const onFace = !!fr.face && hands.some((x) => handOnFace(x.hd, fr.face!, w, h));
    if (hands.length) st.handsVisible += W(1);
    if (hands.some((x) => x.m.shape === "open")) st.handOpen += W(1);
    const touchOn = hold(H.touch, t, touching, 1, 1);
    if (talking && touchOn && H.touch.changed === t) st.touchEpisodes++;
    if (touchOn) st.handsTouch += W(1);
    const touchLong = hold(H.touchLong, t, touching, 8, 1);
    if (talking && touchLong) corr.push({ key: "touch", text: "Libérez vos mains pour un geste.", priority: 50 });
    const faceOn = hold(H.face, t, onFace, 0.7, 0.5);
    if (talking && faceOn && H.face.changed === t) st.faceTouchEpisodes++;
    if (faceOn) { st.handFace += W(1); if (t - (H.face.changed || t) >= 0.8) corr.push({ key: "face", text: "Éloignez la main du visage.", priority: 65 }); }
    for (const { m } of hands) {
      const text = faceOn && fm && inBox(m.palm, boxOf(fr.face!.points, 0.15)!) ? "Main au visage" : touchOn ? "Mains qui se touchent" : m.shape === "open" ? "Main ouverte" : m.shape === "fist" ? "Main fermée" : m.shape === "point" ? "Doigt pointé" : "Main";
      const tone: Tone = text === "Main ouverte" ? "good" : text === "Main au visage" ? "bad" : text === "Main" ? "info" : "warn";
      labels.push({ box: m.box, text, tone, group: "hand" });
    }

    // Énergie des gestes : vitesse de la paume la plus rapide, rapportée à la largeur des épaules
    // (ou à 2,7 fois celle du visage). Chaque paume est appariée à la plus proche de l'analyse
    // précédente des mains : leur ordre peut changer d'une image à l'autre.
    const pm = fr.pose ? measurePose(fr.pose, w, h) : null;
    const scale = pm ? pm.shoulders : fm ? fm.width * Math.max(w, h) * 2.7 : 0;
    const handsT = fr.handsT ?? t;
    if (this.lastGesture === -Infinity) this.lastGesture = t; // pas de « geste absent » avant 20 s
    if (handsT !== this.palmsT) {
      const now = hands.map((x) => ({ x: x.m.palm.x * w, y: x.m.palm.y * h }));
      const gap = handsT - this.palmsT;
      // Une main qui apparaît, disparaît ou change de rang n'est pas un geste : on ne mesure que
      // si le nombre de mains est le même, et un saut de plus d'un tiers d'épaules est ignoré.
      let v = 0;
      const same = now.length > 0 && now.length === this.palms.length;
      if (scale && same && gap > 0 && gap < 0.5) {
        for (const q of now) {
          const d = Math.min(...this.palms.map((r) => Math.hypot(q.x - r.x, q.y - r.y)));
          if (d <= 0.35 * scale) v = Math.max(v, d / gap / scale);
        }
      }
      this.energy = same ? this.energy * 0.6 + v * 0.4 : now.length ? this.energy * 0.6 : 0;
      this.palms = now;
      this.palmsT = handsT;
    }
    const energy = this.energy;
    const palm = hands[0]?.m.palm ?? null;
    const gesturing = energy > 0.8;
    if (gesturing) {
      if (t - this.lastGesture > 0.6) st.gestures += talking ? 1 : 0;
      this.lastGesture = t;
      st.gestureTime += W(1);
      if (pm && palm) {
        st.gestureMeasured += W(1);
        const yH = palm.y, top = pm.shoulderY - (0.25 * pm.shoulders) / h, bottom = pm.shoulderY + (1.3 * pm.shoulders) / h;
        if (yH >= top && yH <= bottom) st.gestureInZone += W(1);
      }
    }
    const agitated = hold(H.agitated, t, energy > 2.5, 3, 2);
    if (talking && agitated) corr.push({ key: "agitated", text: "Posez vos mains un instant, puis un geste à la fois.", priority: 40 });
    const canSeeHands = !!pm && pm.shoulderY < 0.75;
    const still = hold(H.still, t, (hands.length > 0 || canSeeHands) && t - this.lastGesture > 20, 0, 3);
    if (talking && still) corr.push({ key: "still", text: "Accompagnez votre idée d’un geste.", priority: 20 });
    const hidden = hold(H.hidden, t, canSeeHands && !hands.length && !(pm?.wrists.length), 20, 1);
    if (talking && hidden) corr.push({ key: "hidden", text: "Montrez vos mains, à hauteur de poitrine.", priority: 25 });

    /* Buste */
    let postureOk: boolean | null = null;
    if (pm) {
      st.poseSeen += W(1);
      const crossed = hold(H.crossed, t, pm.armsCrossed, 2, 1);
      if (crossed) { st.armsCrossed += W(1); if (talking && t - H.crossed.changed >= 1) corr.push({ key: "crossed", text: "Décroisez les bras, ouvrez la posture.", priority: 55 }); }
      const dTilt = pm.tilt - b.tilt;
      const leaning = hold(H.shoulders, t, Math.abs(dTilt) >= (H.shoulders.on ? 4 : 7), 5, 1);
      if (!leaning) st.shouldersStraight += W(1);
      if (talking && leaning) corr.push({ key: "shoulders", text: "Redressez-vous, épaules à l’horizontale.", priority: 30 });
      postureOk = !leaning && !crossed;
      for (const el of pm.elbows) {
        if (gesturing) { st.elbowSeen += W(1); if (el.open) st.elbowOpen += W(1); }
        labels.push({ box: el.box, text: el.open ? "Coude ouvert" : "Coude", tone: el.open ? "good" : "info", group: "elbow" });
      }
      // Balancement latéral : passages par zéro autour de la moyenne de 4 s, sur 10 s. Le buste
      // n'est suivi que si les deux épaules sont nettement dans l'image.
      const l = fr.pose![P.lShoulder], r = fr.pose![P.rShoulder];
      if ((l.visibility ?? 1) >= 0.8 && (r.visibility ?? 1) >= 0.8 && l.y < 0.92 && r.y < 0.92) this.torso.push({ t, x: pm.midX * w / pm.shoulders });
      else this.torso = [];
      while (this.torso.length && this.torso[0].t < t - 10) this.torso.shift();
      const swaying = isSwaying(this.torso);
      if (hold(H.sway, t, swaying, 8, 2)) { st.swayTime += W(1); if (talking) corr.push({ key: "sway", text: "Ancrez-vous : immobilisez le buste.", priority: 35 }); }
    }

    corr.sort((a, z) => z.priority - a.priority);
    return {
      labels, corrections: corr, face: !!fm,
      states: { gaze: gazeOk, head: headOk, smile: smileOk, hands: hands.length, open: hands.length ? hands.some((x) => x.m.shape === "open") : null, posture: postureOk },
    };
  }
}

/**
 * Balancement : 3 à 15 allers-retours lents (0,15 à 1,5 Hz) en 10 s, d'au moins 12 % de la largeur
 * d'épaules. La position est d'abord lissée sur 0,4 s : le léger tremblement de la mesure, image
 * après image, n'est pas un balancement.
 */
export function isSwaying(series: { t: number; x: number }[]): boolean {
  if (series.length < 20 || series[series.length - 1].t - series[0].t < 6) return false;
  const avg = (t: number, half: number) => {
    let sum = 0, n = 0;
    for (const q of series) if (Math.abs(q.t - t) <= half) { sum += q.x; n++; }
    return sum / n;
  };
  const det = series.map((p) => avg(p.t, 0.2) - avg(p.t, 2));
  const amp = Math.max(...det) - Math.min(...det);
  if (amp < 0.12) return false;
  let crossings = 0, sign = 0;
  for (const v of det) {
    if (Math.abs(v) < 0.03) continue;
    const s = Math.sign(v);
    if (sign && s !== sign) crossings++;
    sign = s;
  }
  return crossings >= 6 && crossings <= 30;
}

/* ── Choisir la correction affichée ─────────────────────────────────────── */

export type Shown = { key: string; text: string; tone: "warn" | "ok"; since: number };

/**
 * Une seule correction à la fois : elle reste au moins 4 s ; rien dans les 8 premières secondes
 * (sauf un souci technique : visage perdu, cadrage) ; la même ne revient pas avant 30 s ; au plus
 * 4 par minute. Quand un défaut signalé disparaît, un bref « C'est ça » le confirme.
 */
export class TipScheduler {
  current: Shown | null = null;
  private lastShown: Record<string, number> = {};
  private history: number[] = [];
  private lastEnd = -Infinity;
  private lastPositive = -Infinity;
  private seenAt = -Infinity;

  next(t: number, candidates: Correction[], positive?: { key: string; text: string } | null): Shown | null {
    const cur = this.current;
    const active = new Set(candidates.map((c) => c.key));
    if (cur) {
      const age = t - cur.since;
      if (cur.tone === "warn" && active.has(cur.key)) this.seenAt = t;
      // Corrigé pour de bon : absent depuis au moins une seconde, pas un raté d'une image.
      if (cur.tone === "warn" && !active.has(cur.key) && age >= 1.5 && t - this.seenAt >= 1) {
        // Le défaut est corrigé : on le salue brièvement.
        this.current = { key: `ok-${cur.key}`, text: "C’est ça, continuez ainsi.", tone: "ok", since: t };
        this.lastEnd = t;
        return this.current;
      }
      if (age < 4) return cur;
      if (cur.tone === "warn" && active.has(cur.key) && age < 8) return cur;
      this.current = null;
      this.lastEnd = t;
    }
    this.history = this.history.filter((x) => x > t - 60);
    for (const c of candidates) {
      if (!c.technical && t < 8) continue;
      if ((this.lastShown[c.key] ?? -Infinity) > t - 30 && !c.technical) continue;
      if (!c.technical && (this.history.length >= 4 || t - this.lastEnd < 3)) continue;
      this.current = { key: c.key, text: c.text, tone: "warn", since: t };
      this.seenAt = t;
      this.lastShown[c.key] = t;
      if (!c.technical) this.history.push(t);
      return this.current;
    }
    // Un encouragement de temps en temps seulement : au plus un toutes les 25 s.
    if (positive && t - this.lastEnd > 6 && t - this.lastPositive > 25) {
      this.lastPositive = t;
      this.current = { key: positive.key, text: positive.text, tone: "ok", since: t };
      return this.current;
    }
    return null;
  }
}

/* ── Bilan de la gestuelle ──────────────────────────────────────────────── */

export type VisionSummary = {
  measured: boolean;
  gaze: number | null; headStraight: number | null; smile: number | null; expressive: number | null;
  handsVisible: number | null; handOpen: number | null; gestureInZone: number | null; shouldersStraight: number | null;
  gesturesPerMinute: number | null; blinksPerMinute: number | null;
  awayPerMinute: number | null; touchEpisodes: number; faceTouchEpisodes: number; armsCrossed: number; sway: number;
  score: number | null;
  points: string[];
};

const pct = (a: number, b: number) => (b > 2 ? Math.min(100, Math.round((a / b) * 100)) : null);

export function summarizeVision(s: VisionStats): VisionSummary {
  // Toutes les parts se rapportent au même temps : la prise de parole vue par la caméra.
  const base = s.talking > 5 ? s.talking : s.analysed;
  const measured = s.faceSeen > 3;
  const min = Math.max(base, 1) / 60;
  const v: VisionSummary = {
    measured,
    gaze: measured ? pct(s.gaze, s.faceSeen) : null,
    headStraight: measured ? pct(s.headStraight, s.faceSeen) : null,
    smile: measured ? pct(s.smile, s.faceSeen) : null,
    expressive: measured ? pct(s.expressive, s.faceSeen) : null,
    handsVisible: pct(s.handsVisible, base),
    handOpen: s.handsVisible > 3 ? pct(s.handOpen, s.handsVisible) : null,
    gestureInZone: s.gestureMeasured > 3 ? pct(s.gestureInZone, s.gestureMeasured) : null,
    shouldersStraight: s.poseSeen > 3 ? pct(s.shouldersStraight, s.poseSeen) : null,
    gesturesPerMinute: base > 10 ? Math.round(s.gestures / min) : null,
    blinksPerMinute: s.faceSeen > 20 ? Math.round(s.blinks / (s.faceSeen / 60)) : null,
    awayPerMinute: measured && base > 10 ? Math.round((s.awayEpisodes / min) * 10) / 10 : null,
    touchEpisodes: s.touchEpisodes, faceTouchEpisodes: s.faceTouchEpisodes,
    armsCrossed: Math.round(s.armsCrossed), sway: Math.round(s.swayTime),
    score: null, points: [],
  };
  v.score = visionScore(v);
  v.points = visionPoints(v);
  return v;
}

/** Note de gestuelle sur 20 : regard, tête, mains, posture, expression. */
export function visionScore(v: VisionSummary): number | null {
  if (!v.measured) return null;
  const parts: [number | null, number][] = [
    [v.gaze, 0.3], [v.headStraight, 0.15], [v.handsVisible, 0.1], [v.handOpen, 0.1], [v.shouldersStraight, 0.1], [v.expressive, 0.1], [v.gestureInZone, 0.15],
  ];
  let sum = 0, weights = 0;
  for (const [val, wgt] of parts) if (val != null) { sum += (val / 100) * wgt; weights += wgt; }
  if (!weights) return null;
  let score = (sum / weights) * 20;
  score -= Math.min(3, v.faceTouchEpisodes * 0.5) + Math.min(2, v.touchEpisodes * 0.25) + (v.armsCrossed > 5 ? 1 : 0) + (v.sway > 10 ? 1 : 0);
  return Math.max(0, Math.round(score * 10) / 10);
}

export function visionPoints(v: VisionSummary): string[] {
  const good: string[] = [], work: string[] = [];
  if (v.gaze != null) {
    if (v.gaze >= 70) good.push(`Votre regard tient l’objectif ${v.gaze} % du temps : votre public se sent regardé.`);
    else work.push(`Votre regard tient l’objectif ${v.gaze} % du temps : visez au moins 70 %, en revenant à l’objectif à chaque idée clé.`);
  }
  if (v.headStraight != null && v.headStraight < 60) work.push("Votre tête bouge ou penche souvent : gardez-la droite pour une présence plus posée.");
  if (v.handOpen != null) {
    if (v.handOpen >= 50) good.push("Vos mains s’ouvrent souvent : des gestes accueillants.");
    else work.push("Vos mains restent souvent fermées : ouvrez les paumes vers la caméra.");
  }
  if (v.handsVisible != null && v.handsVisible < 30) work.push("On voit peu vos mains : reculez un peu et gardez-les à hauteur de poitrine.");
  if (v.faceTouchEpisodes >= 2) work.push(`Votre main est venue ${v.faceTouchEpisodes} fois au visage : un signe de tension que l’on remarque.`);
  if (v.touchEpisodes >= 3) work.push(`Vos mains se sont rejointes ${v.touchEpisodes} fois : laissez-les libres entre deux gestes.`);
  if (v.armsCrossed > 5) work.push("Vous avez croisé les bras : une posture qui ferme l’échange.");
  if (v.sway > 10) work.push("Votre buste se balance : ancrez vos appuis.");
  if (v.smile != null && v.smile >= 15) good.push("Vous souriez par moments : cela rend votre propos chaleureux.");
  else if (v.smile != null) work.push("Peu de sourires : laissez-en passer un à l’ouverture et à la conclusion.");
  if (v.expressive != null && v.expressive < 30) work.push("Votre visage reste plutôt figé : animez-le sur les mots importants.");
  return [...good.slice(0, 2), ...work.slice(0, 3)];
}
