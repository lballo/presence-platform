import { describe, expect, it } from "vitest";
import { countFillers, countWords, estimatePitch, keyPoints, newTracker, pickTip, semitoneSpread, summarize, track, wordsPerMinute, type Live } from "./liveSpeech";

function sine(freq: number, sr = 48000, n = 2048, amp = 0.3) {
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) b[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr) + 0.5 * amp * Math.sin((4 * Math.PI * freq * i) / sr);
  return b;
}

describe("mots parasites", () => {
  it("compte les tics, accents et majuscules compris", () => {
    expect(countFillers("Euh, du coup, voilà. En fait, DU COUP on avance… heu")).toEqual({ euh: 2, "du coup": 2, "en fait": 1, voilà: 1 });
  });
  it("ne voit pas de tic dans des mots qui les contiennent", () => {
    expect(countFillers("Le bénéfice du couple, voilier, généreux")).toEqual({});
  });
  it("laisse les tournures où l'expression a son sens plein", () => {
    expect(countFillers("Il en fait partie. Un coup de fil, du coup de pied. Voilà pourquoi ce genre de projet compte. On vend en gros. Vous voyez le graphique ? Je veux dire merci à l’équipe.")).toEqual({});
    expect(countFillers("en fait je pense que du coup voilà genre c'est en gros simple vous voyez")).toEqual({ "en fait": 1, "du coup": 1, voilà: 1, genre: 1, "en gros": 1, "vous voyez": 1 });
  });
  it("compte « en fait » après « qu' » et « du coup » devant un mot en « de- »", () => {
    expect(countFillers("parce qu'en fait c'est simple")).toEqual({ "en fait": 1 });
    expect(countFillers("du coup déjà on a gagné, du coup des fois on hésite")).toEqual({ "du coup": 2 });
    expect(countFillers("il vous en fait part")).toEqual({});
  });
  it("compte les mots", () => {
    expect(countWords("  Bonjour à tous, je m’appelle Laura ! ")).toBe(6);
  });
});

describe("débit", () => {
  it("rend des mots par minute sur la fenêtre", () => {
    const times = Array.from({ length: 50 }, (_, i) => (i + 1) * 0.4); // 2,5 mots par seconde pendant 20 s
    expect(wordsPerMinute(times, 20, 20)).toBe(150);
  });
  it("attend d'avoir assez entendu", () => {
    expect(wordsPerMinute([1, 2, 3], 4, 4)).toBeNull();
  });
});

describe("hauteur de la voix", () => {
  it("trouve la fondamentale d'une voix grave et d'une voix aiguë", () => {
    expect(estimatePitch(sine(120), 48000)!).toBeCloseTo(120, -0.5);
    expect(estimatePitch(sine(240), 48000)!).toBeCloseTo(240, -0.5);
  });
  it("ignore le silence et le bruit", () => {
    expect(estimatePitch(new Float32Array(2048), 48000)).toBeNull();
    let seed = 1;
    const noise = Float32Array.from({ length: 2048 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.5);
    expect(estimatePitch(noise, 48000)).toBeNull();
  });
  it("mesure la variation en demi-tons", () => {
    expect(semitoneSpread(Array(30).fill(200))).toBe(0);
    const varied = Array.from({ length: 40 }, (_, i) => (i % 2 ? 200 : 200 * 2 ** (6 / 12)));
    expect(semitoneSpread(varied)).toBe(3);
    expect(semitoneSpread([200, 210])).toBeNull();
  });
});

describe("parole et pauses", () => {
  it("compte les pauses et la plus longue tirade", () => {
    const s = newTracker();
    const at = (from: number, to: number, db: number) => { for (let t = from; t < to; t += 0.1) track(s, Math.round(t * 10) / 10, db); };
    at(0, 2, -70); // silence de départ
    at(2, 12, -25); // 10 s de parole
    at(12, 13.5, -70); // pause
    at(13.5, 18, -25); // 4,5 s
    at(18, 18.3, -70); // trop court pour une pause
    at(18.3, 20, -25);
    expect(s.pauses).toBe(1);
    expect(s.longestRun).toBeGreaterThan(9.5);
    expect(s.longestRun).toBeLessThan(10.5);
    expect(s.speakingTime).toBeGreaterThan(15);
  });
});

describe("minuteur ralenti", () => {
  it("ne prend pas chaque mesure espacée pour une pause", () => {
    const s = newTracker();
    for (let t = 0; t < 60; t += 1) track(s, t, t % 2 ? -25 : -70); // une mesure par seconde, onglet caché
    expect(s.pauses).toBe(0);
    expect(s.longestRun).toBeLessThan(1);
  });
  it("supporte une mesure en retard au milieu d'une tirade", () => {
    const s = newTracker();
    let t = 0;
    for (; t < 5; t = Math.round((t + 0.1) * 10) / 10) track(s, t, -25);
    track(s, 5.45, -25); // une mesure arrivée 0,45 s après la précédente
    for (t = 5.55; t < 10; t = Math.round((t + 0.1) * 100) / 100) track(s, t, -25);
    expect(s.pauses).toBe(0);
    expect(s.longestRun).toBeGreaterThan(9.5);
  });
  it("rend l'information « voisé » du pas", () => {
    const s = newTracker();
    track(s, 0, -70);
    expect(track(s, 0.1, -25).voice).toBe(true);
    expect(track(s, 0.2, -70).voice).toBe(false);
  });
});

describe("conseil du moment", () => {
  const base: Live = { elapsed: 30, wpm: 140, speechDb: -25, run: 5, silence: 0, spread: 3, recentFillers: 0, heard: true };
  it("félicite quand tout va bien", () => expect(pickTip(base)?.key).toBe("good"));
  it("demande de ralentir avant le reste", () => expect(pickTip({ ...base, wpm: 200, recentFillers: 4 })?.key).toBe("fast"));
  it("signale une longue tirade", () => expect(pickTip({ ...base, run: 30 })?.key).toBe("breathe"));
  it("signale les mots parasites", () => expect(pickTip({ ...base, recentFillers: 3 })?.key).toBe("fillers"));
  it("ne félicite pas hors de la zone confortable", () => {
    expect(pickTip({ ...base, wpm: 175 })).toBeNull();
    expect(pickTip({ ...base, wpm: 110 })).toBeNull();
  });
  it("prévient si rien n'est entendu", () => expect(pickTip({ ...base, heard: false, elapsed: 8 })?.key).toBe("start"));
});

describe("bilan", () => {
  it("résume une prise de parole", () => {
    const tracker = { ...newTracker(), speakingTime: 50, pauses: 4, longestRun: 12 };
    const transcript = Array(150).fill("mot").join(" ") + " du coup euh du coup";
    const s = summarize({ duration: 60, transcript, tracker, pitches: Array.from({ length: 40 }, (_, i) => (i % 2 ? 180 : 230)) });
    expect(s.words).toBe(155);
    expect(s.wpm).toBe(155);
    expect(s.fillers).toEqual({ euh: 1, "du coup": 2 });
    expect(s.points[0]).toContain("confortable");
    expect(s.points.join(" ")).toContain("« du coup »");
  });
  it("calcule le débit sur le temps transcrit, pas sur toute la séance", () => {
    const tracker = { ...newTracker(), speakingTime: 30 };
    const transcript = Array(75).fill("mot").join(" ");
    const s = summarize({ duration: 120, spoken: 30, transcriptCut: true, transcript, tracker, pitches: [] });
    expect(s.wpm).toBe(150);
    expect(s.transcriptCut).toBe(true);
  });
  it("ne félicite pas pour les mots parasites quand le débit n'est pas mesurable", () => {
    const transcript = Array(40).fill("mot").join(" ") + " euh euh euh euh euh";
    const s = summarize({ duration: 60, spoken: 8, transcript, tracker: newTracker(), pitches: [] });
    expect(s.wpm).toBeNull();
    expect(s.points.join(" ")).not.toContain("Peu de mots parasites");
  });
  it("ne garde que cinq remarques au plus", () => {
    expect(keyPoints({ duration: 60, words: 300, wpm: 300, speakingShare: 1, pauses: 0, longestRun: 60, spread: 0.5, fillers: { euh: 10 }, fillersPerMinute: 10 }).length).toBeLessThanOrEqual(5);
  });
});
