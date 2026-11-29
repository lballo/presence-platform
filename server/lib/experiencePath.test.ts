import { describe, expect, it } from "vitest";
import { openingMode, pathStates, pieceLabel, sectionForModule, stepsOf } from "./experiencePath";

const step = (done = false, opened = false, hasSection = true) => ({ done, opened, hasSection });

describe("ouverture des expériences", () => {
  it("après la séance : l'expérience n s'ouvre une fois la séance n faite", () => {
    const s = pathStates("seance", [step(), step(), step()], 0);
    expect(s.map((x) => x.open)).toEqual([false, false, false]);
    expect(s.map((x) => x.opensAfterSession)).toEqual([1, 2, 3]);
    expect(pathStates("seance", [step(), step(), step()], 2).map((x) => x.open)).toEqual([true, true, false]);
  });
  it("après l'expérience précédente : la première est ouverte, la suivante attend que la précédente soit vécue", () => {
    expect(pathStates("precedente", [step(), step(), step()], 0).map((x) => x.open)).toEqual([true, false, false]);
    expect(pathStates("precedente", [step(true), step(), step()], 0).map((x) => x.open)).toEqual([true, true, false]);
  });
  it("un module sans section en ligne ne bloque pas la suite", () => {
    expect(pathStates("precedente", [step(true), step(false, false, false), step()], 0).map((x) => x.open)).toEqual([true, false, true]);
  });
  it("une expérience vécue reste ouverte, même si la séance n'est pas encore comptée", () => {
    expect(pathStates("seance", [step(true)], 0)[0]).toMatchObject({ open: true, state: "vecue" });
  });
  it("les états : vécue, en cours (ouverte et commencée), à vivre, à venir", () => {
    expect(pathStates("seance", [step(true), step(false, true), step(), step()], 3).map((x) => x.state)).toEqual(["vecue", "en_cours", "a_vivre", "a_venir"]);
  });
  it("une expérience déjà ouverte une fois le reste, même déplacée plus loin dans le parcours", () => {
    expect(pathStates("seance", [step(), step(), { ...step(), remembered: true }], 1).map((x) => x.open)).toEqual([true, false, true]);
  });
  it("la règle par défaut est « après la séance »", () => {
    expect(openingMode("")).toBe("seance");
    expect(openingMode("precedente")).toBe("precedente");
  });
});

describe("la section en ligne d'un module", () => {
  const s = (id: number, modules: string[], extra: Partial<{ experienceName: string; courseNotionId: string; lessonCount: number; position: number }> = {}) =>
    ({ id, position: extra.position ?? id, experienceName: extra.experienceName ?? "", moduleNotionIds: modules, courseNotionId: extra.courseNotionId ?? "c-autre", lessonCount: extra.lessonCount ?? 2 });
  it("celle qui porte un nom d'expérience d'abord", () => {
    expect(sectionForModule("m1", [s(1, ["m1"]), s(2, ["m1", "m2"], { experienceName: "La constellation" })], new Set())?.id).toBe(2);
  });
  it("puis une section d'une formation de l'offre, puis la plus précise", () => {
    expect(sectionForModule("m1", [s(1, ["m1", "m2"]), s(2, ["m1"], { courseNotionId: "c-offre" })], new Set(["coffre"]))?.id).toBe(2);
    expect(sectionForModule("m1", [s(1, ["m1", "m2", "m3"]), s(2, ["m1"])], new Set())?.id).toBe(2);
  });
  it("les identifiants Notion se comparent avec ou sans tirets ; une section sans leçon publiée ne compte pas", () => {
    expect(sectionForModule("426075e1-27d2-81ff", [s(1, ["426075e127d281ff"])], new Set())?.id).toBe(1);
    expect(sectionForModule("m1", [s(1, ["m1"], { lessonCount: 0 })], new Set())).toBeNull();
  });
});

describe("ce que l'on vit au cœur de l'expérience", () => {
  const lesson = (over: Partial<Parameters<typeof pieceLabel>[0] & object> = {}) => ({ type: "contenu" as const, testUrl: "", videoUrl: "", content: {}, ...over });
  it("un exercice intégré, un test, l'entraînement direct", () => {
    expect(pieceLabel(lesson({ content: { rubrics: { contenu: [{ id: "a", type: "link", url: "https://x.fr/parcours/exercices/constellation", title: "" }] } } }))).toBe("Exercice interactif");
    expect(pieceLabel(lesson({ testUrl: "https://tests.fr/a.html" }))).toBe("Test");
    expect(pieceLabel(lesson({ content: { rubrics: { contenu: [{ id: "a", type: "link", url: "/parcours/entrainement", title: "" }] } } }))).toBe("Entraînement direct");
    expect(pieceLabel(undefined)).toBe("");
  });
});

it("« Ce que vous allez vivre » : une étape par ligne, puces retirées", () => {
  expect(stepsOf("- Allumer une étoile\n2. La relier à un souvenir\n\n• Choisir")).toEqual(["Allumer une étoile", "La relier à un souvenir", "Choisir"]);
});
