import { describe, expect, it } from "vitest";
import { brickOrder, openingMode, pathStates, pieceLabel, stepsOf, weeklyStates } from "./experiencePath";

const step = (done = false, opened = false, hasExperiences = true) => ({ done, opened, hasExperiences });

describe("coachés : ouverture des briques selon l'offre", () => {
  it("après la séance : la brique n s'ouvre une fois la séance n faite", () => {
    const s = pathStates("seance", [step(), step(), step()], 0);
    expect(s.map((x) => x.open)).toEqual([false, false, false]);
    expect(s.map((x) => x.opensAfterSession)).toEqual([1, 2, 3]);
    expect(pathStates("seance", [step(), step(), step()], 2).map((x) => x.open)).toEqual([true, true, false]);
  });
  it("après l'expérience précédente : la première est ouverte, la suivante attend que la précédente soit vécue", () => {
    expect(pathStates("precedente", [step(), step(), step()], 0).map((x) => x.open)).toEqual([true, false, false]);
    expect(pathStates("precedente", [step(true), step(), step()], 0).map((x) => x.open)).toEqual([true, true, false]);
  });
  it("un module sans expérience ne bloque pas la suite", () => {
    expect(pathStates("precedente", [step(true), step(false, false, false), step()], 0).map((x) => x.open)).toEqual([true, false, true]);
  });
  it("une brique vécue reste ouverte, même si la séance n'est pas encore comptée", () => {
    expect(pathStates("seance", [step(true)], 0)[0]).toMatchObject({ open: true, state: "vecue" });
  });
  it("une brique déjà ouverte une fois le reste, même déplacée plus loin dans le parcours", () => {
    expect(pathStates("seance", [step(), step(), { ...step(), remembered: true }], 1).map((x) => x.open)).toEqual([true, false, true]);
  });
  it("les états : vécue, en cours (ouverte et commencée), à vivre, à venir", () => {
    expect(pathStates("seance", [step(true), step(false, true), step(), step()], 3).map((x) => x.state)).toEqual(["vecue", "en_cours", "a_vivre", "a_venir"]);
  });
  it("la règle par défaut est « après la séance »", () => {
    expect(openingMode("")).toBe("seance");
    expect(openingMode("precedente")).toBe("precedente");
  });
});

describe("réseau : un module par semaine", () => {
  const start = new Date("2026-11-04T15:30:00Z");
  it("sans démarrage, rien n'est ouvert", () => {
    expect(weeklyStates({ rhythm: "hebdo", startedAt: null, fullAccess: false }, [step(), step()]).map((x) => x.open)).toEqual([false, false]);
  });
  it("le premier module le jour du démarrage, le suivant une semaine plus tard, à minuit à Paris", () => {
    const s = weeklyStates({ rhythm: "hebdo", startedAt: start, fullAccess: false }, [step(), step(), step()], new Date("2026-11-10T23:30:00Z"));
    expect(s.map((x) => x.open)).toEqual([true, true, false]);
    expect(s[2].opensOn?.toISOString()).toBe("2026-11-17T23:00:00.000Z");
  });
  it("« Accès complet » et l'accès complet donné ouvrent tout", () => {
    expect(weeklyStates({ rhythm: "complet", startedAt: start, fullAccess: false }, [step(), step(), step()], start).every((x) => x.open)).toBe(true);
    expect(weeklyStates({ rhythm: "hebdo", startedAt: start, fullAccess: true }, [step(), step(), step()], start).every((x) => x.open)).toBe(true);
  });
  it("une brique sans expérience n'est jamais ouverte", () => {
    expect(weeklyStates({ rhythm: "complet", startedAt: start, fullAccess: false }, [step(false, false, false)], start)[0]).toMatchObject({ open: false, state: "a_venir" });
  });
});

describe("dans une brique", () => {
  it("l'ordre des leçons : l'« Ordre » de Notion (1, 2, 3…), puis la date d'entrée ; la partie ne compte plus", () => {
    const l = (id: number, experiencePart: string, position: number) => ({ id, experiencePart, position });
    expect(brickOrder([l(1, "prolonger", 2), l(2, "", 1), l(3, "experience", 3), l(4, "presentation", 1), l(5, "prolonger", 0)]).map((x) => x.id)).toEqual([5, 2, 4, 1, 3]);
  });
  it("ce que l'on vit au cœur de la brique : exercice intégré, test, entraînement direct", () => {
    const lesson = (over: Partial<Parameters<typeof pieceLabel>[0] & object> = {}) => ({ type: "contenu" as const, testUrl: "", videoUrl: "", content: {}, ...over });
    expect(pieceLabel(lesson({ content: { rubrics: { contenu: [{ id: "a", type: "link", url: "https://x.fr/parcours/exercices/constellation", title: "" }] } } }))).toBe("Exercice interactif");
    expect(pieceLabel(lesson({ testUrl: "https://tests.fr/a.html" }))).toBe("Test");
    expect(pieceLabel(lesson({ content: { rubrics: { contenu: [{ id: "a", type: "link", url: "/parcours/entrainement", title: "" }] } } }))).toBe("Entraînement direct");
    expect(pieceLabel(undefined)).toBe("");
  });
});

it("« Ce que vous allez vivre » : une étape par ligne, puces retirées", () => {
  expect(stepsOf("- Allumer une étoile\n2. La relier à un souvenir\n\n• Choisir")).toEqual(["Allumer une étoile", "La relier à un souvenir", "Choisir"]);
});
