import { describe, expect, it } from "vitest";
import {
  F, TipScheduler, VisionCoach, calibrate, handOnFace, handShape, handsTouching, headAngles, hold, isSwaying, measureFace, measurePose, newHold,
  summarizeVision, type FaceObs, type HandObs, type Pt, type VisionFrame,
} from "./liveVision";

const W = 1280, H = 720;

/** Un visage de synthèse : les seuls points utiles sont placés, le reste au centre. */
function face(o: { roll?: number; nod?: number; dx?: number; blend?: Record<string, number>; width?: number } = {}): FaceObs {
  const pts: Pt[] = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.45 }));
  const cx = 0.5 + (o.dx ?? 0), eyeY = 0.4, half = 0.06;
  const r = ((o.roll ?? 0) * Math.PI) / 180;
  // Image non miroir : l'œil droit de la personne (33) est à gauche (x plus petit).
  const eye = (side: number) => ({ x: cx + side * half * Math.cos(r) * (H / W) * (W / H), y: eyeY + side * half * Math.sin(r) * (W / H) });
  pts[F.eyeROut] = eye(-1); pts[F.eyeLOut] = eye(1);
  pts[F.eyeRIn] = { x: cx - 0.02, y: eyeY }; pts[F.eyeLIn] = { x: cx + 0.02, y: eyeY };
  pts[F.forehead] = { x: cx, y: 0.25 };
  pts[F.noseTip] = { x: cx, y: eyeY + (o.nod ?? 0.65) * (eyeY - 0.25) };
  pts[F.chin] = { x: cx, y: 0.62 };
  const wd = (o.width ?? 0.2) / 2;
  pts[F.cheekR] = { x: cx - wd, y: 0.45 }; pts[F.cheekL] = { x: cx + wd, y: 0.45 };
  pts[F.mouthR] = { x: cx - 0.03, y: 0.54 }; pts[F.mouthL] = { x: cx + 0.03, y: 0.54 };
  return { points: pts, blend: o.blend ?? {}, matrix: null };
}

/** Une main de synthèse : poignet en (x, y), doigts tendus vers le haut ou repliés. */
function hand(x: number, y: number, fingers: [boolean, boolean, boolean, boolean], s = 0.05): HandObs {
  const p: Pt[] = Array.from({ length: 21 }, () => ({ x, y }));
  p[0] = { x, y };
  p[1] = { x: x - s * 0.6, y: y - s * 0.3 }; p[2] = { x: x - s * 0.8, y: y - s * 0.6 }; p[3] = { x: x - s, y: y - s * 0.8 }; p[4] = { x: x - s * 1.2, y: y - s };
  const cols = [-0.45, -0.15, 0.15, 0.45];
  fingers.forEach((ext, k) => {
    const base = 5 + k * 4, fx = x + cols[k] * s;
    p[base] = { x: fx, y: y - s }; // articulation de la base
    p[base + 1] = { x: fx * 1 + (k - 1.5) * s * 0.1, y: y - s * 1.5 }; // articulation médiane
    if (ext) { p[base + 2] = { x: fx + (k - 1.5) * s * 0.25, y: y - s * 1.9 }; p[base + 3] = { x: fx + (k - 1.5) * s * 0.4, y: y - s * 2.3 }; }
    else { p[base + 2] = { x: fx, y: y - s * 1.1 }; p[base + 3] = { x: fx, y: y - s * 0.7 }; }
  });
  return { points: p };
}

function pose(o: { tilt?: number; crossed?: boolean; midX?: number } = {}): Pt[] {
  const p: Pt[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.9, visibility: 0.1 }));
  const mid = o.midX ?? 0.5, sy = 0.72, half = 0.15, dy = Math.tan(((o.tilt ?? 0) * Math.PI) / 180) * half * (W / H);
  p[11] = { x: mid + half, y: sy - dy, visibility: 0.99 }; // épaule gauche de la personne, à droite de l'image
  p[12] = { x: mid - half, y: sy + dy, visibility: 0.99 };
  p[13] = { x: mid + half + 0.02, y: 0.92, visibility: 0.9 }; p[14] = { x: mid - half - 0.02, y: 0.92, visibility: 0.9 };
  if (o.crossed) { p[15] = { x: mid - 0.08, y: 0.85, visibility: 0.9 }; p[16] = { x: mid + 0.08, y: 0.85, visibility: 0.9 }; }
  return p;
}

const frame = (t: number, f: FaceObs | null, hands: HandObs[] = [], p: Pt[] | null = null): VisionFrame => ({ t, width: W, height: H, face: f, hands, handsT: t, pose: p });

describe("géométrie", () => {
  it("lit les angles de la tête dans la matrice", () => {
    const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    expect(headAngles(id)).toEqual({ yaw: 0, pitch: -0, roll: 0 });
    const a = (30 * Math.PI) / 180; // rotation de 30° autour de l'axe vertical, en ordre colonne
    const y = [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1];
    expect(headAngles(y).yaw).toBeCloseTo(30);
  });
  it("mesure le roulis et le hochement sur le visage", () => {
    const m = measureFace(face({ roll: 10 }), W, H)!;
    expect(m.roll).toBeCloseTo(10, 0);
    const down = measureFace(face({ nod: 0.75 }), W, H)!, up = measureFace(face({ nod: 0.55 }), W, H)!;
    expect(down.nod).toBeGreaterThan(up.nod);
    expect(measureFace(face(), W, H)!.width).toBeCloseTo(0.2);
  });
  it("reconnaît une main ouverte, un poing, un doigt pointé", () => {
    expect(handShape(hand(0.3, 0.8, [true, true, true, true]).points, W, H)).toBe("open");
    expect(handShape(hand(0.3, 0.8, [false, false, false, false]).points, W, H)).toBe("fist");
    expect(handShape(hand(0.3, 0.8, [true, false, false, false]).points, W, H)).toBe("point");
  });
  it("voit les mains qui se touchent et la main au visage", () => {
    expect(handsTouching(hand(0.48, 0.8, [true, true, true, true]), hand(0.52, 0.8, [true, true, true, true]), W, H)).toBe(true);
    expect(handsTouching(hand(0.2, 0.8, [true, true, true, true]), hand(0.8, 0.8, [true, true, true, true]), W, H)).toBe(false);
    expect(handOnFace(hand(0.5, 0.6, [true, true, true, true]), face())).toBe(true);
    expect(handOnFace(hand(0.15, 0.95, [true, true, true, true]), face())).toBe(false);
    // Une grande main levée devant le visage, plus près de la caméra, ne le touche pas.
    expect(handOnFace(hand(0.5, 0.75, [true, true, true, true], 0.35), face(), W, H)).toBe(false);
  });
  it("mesure les épaules et les bras croisés", () => {
    expect(measurePose(pose({ tilt: 8 }), W, H)!.tilt).toBeCloseTo(8, 0);
    expect(measurePose(pose(), W, H)!.armsCrossed).toBe(false);
    expect(measurePose(pose({ crossed: true }), W, H)!.armsCrossed).toBe(true);
  });
});

describe("états tenus", () => {
  it("n'allume qu'après la durée, n'éteint qu'après la sienne", () => {
    const s = newHold();
    expect(hold(s, 0, true, 1, 0.5)).toBe(false);
    expect(hold(s, 0.9, true, 1, 0.5)).toBe(false);
    expect(hold(s, 1, true, 1, 0.5)).toBe(true);
    expect(hold(s, 1.2, false, 1, 0.5)).toBe(true);
    expect(hold(s, 1.7, false, 1, 0.5)).toBe(false);
  });
  it("repère un balancement, pas une personne immobile", () => {
    const sway = Array.from({ length: 100 }, (_, i) => ({ t: i * 0.1, x: 3 + 0.12 * Math.sin(2 * Math.PI * 0.5 * i * 0.1) }));
    const still = Array.from({ length: 100 }, (_, i) => ({ t: i * 0.1, x: 3 + 0.005 * Math.sin(i) }));
    expect(isSwaying(sway)).toBe(true);
    expect(isSwaying(still)).toBe(false);
    // Le tremblement de la mesure, image après image (25 par seconde), n'est pas un balancement.
    let seed = 7;
    const jitter = Array.from({ length: 250 }, (_, i) => ({ t: i * 0.04, x: 3 + ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.12 }));
    expect(isSwaying(jitter)).toBe(false);
  });
});

describe("le coach de la caméra", () => {
  const run = (coach: VisionCoach, from: number, to: number, mk: (t: number) => VisionFrame, speaking = true) => {
    let last = null as ReturnType<VisionCoach["update"]> | null;
    for (let t = from; t < to; t = Math.round((t + 0.1) * 10) / 10) last = coach.update(mk(t), speaking);
    return last!;
  };
  const base = calibrate([measureFace(face(), W, H)!], [measurePose(pose(), W, H)!]);

  it("affiche « Tête droite » et « Regard caméra » au repos", () => {
    const c = new VisionCoach(base);
    const s = run(c, 0, 3, (t) => frame(t, face()));
    expect(s.labels.map((l) => l.text)).toEqual(expect.arrayContaining(["Tête droite", "Regard caméra", "Pas de sourire"]));
    expect(s.corrections).toEqual([]);
  });
  it("signale le menton baissé après 3 s, pas avant", () => {
    const c = new VisionCoach(base);
    run(c, 0, 2, (t) => frame(t, face()));
    expect(run(c, 2, 4.5, (t) => frame(t, face({ nod: 0.8 }))).corrections.map((x) => x.key)).not.toContain("chinDown");
    expect(run(c, 4.5, 6, (t) => frame(t, face({ nod: 0.8 }))).corrections.map((x) => x.key)).toContain("chinDown");
  });
  it("ne signale pas un regard détourné une seconde pour réfléchir", () => {
    const c = new VisionCoach(base);
    const away = { eyeLookOutRight: 0.8, eyeLookInLeft: 0.8 };
    run(c, 0, 2, (t) => frame(t, face()));
    const brief = run(c, 2, 3, (t) => frame(t, face({ blend: away })));
    expect(brief.corrections.map((x) => x.key)).not.toContain("away");
    const back = run(c, 3, 4, (t) => frame(t, face()));
    expect(back.labels.find((l) => l.group === "eyes")?.text).toBe("Regard caméra");
    const long = run(c, 4, 7.5, (t) => frame(t, face({ blend: away })));
    expect(long.corrections.map((x) => x.key)).toContain("away");
    expect(long.labels.find((l) => l.group === "eyes")?.text).toBe("Regard fuyant");
  });
  it("prend des yeux fermés longtemps (notes) pour un regard bas, pas un clignement", () => {
    const c = new VisionCoach(base);
    run(c, 0, 2, (t) => frame(t, face()));
    const closed = run(c, 2, 6, (t) => frame(t, face({ blend: { eyeBlinkLeft: 0.8, eyeBlinkRight: 0.8 } })));
    expect(closed.labels.find((l) => l.group === "eyes")?.text).toBe("Regard fuyant");
    expect(closed.corrections.find((x) => x.key === "away")?.text).toBe("Levez les yeux vers l’objectif.");
  });
  it("ne compte pas comme geste une main qui apparaît", () => {
    const c = new VisionCoach(base);
    const still = hand(0.3, 0.85, [true, true, true, true]), other = hand(0.7, 0.85, [true, true, true, true]);
    for (let t = 0; t < 10; t = Math.round((t + 0.1) * 10) / 10) c.update(frame(t, face(), Math.round(t * 10) % 15 === 0 ? [still] : [still, other]), true);
    expect(c.stats.gestures).toBe(0);
  });
  it("voit le sourire, la main au visage, les bras croisés", () => {
    const c = new VisionCoach(base);
    const s = run(c, 0, 2, (t) => frame(t, face({ blend: { mouthSmileLeft: 0.7, mouthSmileRight: 0.7 } })));
    expect(s.labels.find((l) => l.group === "mouth")?.text).toBe("Sourire");
    const f = run(c, 2, 4, (t) => frame(t, face(), [hand(0.5, 0.6, [true, true, true, true])]));
    expect(f.corrections.map((x) => x.key)).toContain("face");
    const x = run(c, 4, 8, (t) => frame(t, face(), [], pose({ crossed: true })));
    expect(x.corrections.map((k) => k.key)).toContain("crossed");
  });
  it("demande de revenir dans le cadre quand le visage disparaît", () => {
    const c = new VisionCoach(base);
    expect(run(c, 0, 2, (t) => frame(t, null)).corrections[0]?.key).toBe("noFace");
  });
});

describe("la correction affichée", () => {
  const away = { key: "away", text: "Revenez à l’objectif.", priority: 60 };
  it("attend 8 s, sauf pour un souci technique", () => {
    const s = new TipScheduler();
    expect(s.next(3, [away])).toBeNull();
    expect(s.next(3, [{ key: "noFace", text: "Revenez dans le cadre.", priority: 100, technical: true }])?.key).toBe("noFace");
  });
  it("garde une correction 4 s, salue sa disparition, ne la répète pas avant 30 s", () => {
    const s = new TipScheduler();
    expect(s.next(10, [away])?.key).toBe("away");
    expect(s.next(12, [away])?.key).toBe("away");
    expect(s.next(13, [])?.tone).toBe("ok"); // corrigée : « C'est ça »
    expect(s.next(16, [])?.tone).toBe("ok"); // le salut reste 4 s
    expect(s.next(17.5, [])).toBeNull();
    expect(s.next(20, [away])).toBeNull(); // trop tôt pour la même
    expect(s.next(41, [away])?.key).toBe("away");
  });
  it("ne salue pas une correction qui manque une seule fois", () => {
    const s = new TipScheduler();
    expect(s.next(10, [away])?.key).toBe("away");
    s.next(11.9, [away]);
    expect(s.next(12, [])?.key).toBe("away"); // un raté d'une image : pas de « C'est ça »
    expect(s.next(12.1, [away])?.key).toBe("away");
  });
});

describe("bilan de la gestuelle", () => {
  it("rend des parts de temps et une note", () => {
    const c = new VisionCoach(calibrate([measureFace(face(), W, H)!], []));
    for (let t = 0; t < 30; t = Math.round((t + 0.1) * 10) / 10) c.update(frame(t, face(), [hand(0.3, 0.85, [true, true, true, true])]), true);
    const v = summarizeVision(c.stats);
    expect(v.measured).toBe(true);
    expect(v.gaze).toBeGreaterThan(95);
    expect(v.headStraight).toBeGreaterThan(90);
    expect(v.handOpen).toBe(100);
    expect(v.score).not.toBeNull();
    expect(v.points.join(" ")).toContain("regard tient l’objectif");
    expect(v.shouldersStraight).toBeNull(); // buste jamais vu : ni bon ni mauvais
  });
});
