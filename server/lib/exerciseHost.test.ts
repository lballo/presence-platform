import { describe, expect, it } from "vitest";
import { bridge, constellationSummary, withBridge } from "./exerciseHost";

describe("pont des exercices", () => {
  it("place les réponses avant le code de la page, sans jamais fermer la balise script", () => {
    const script = bridge("constellation", { "presence.constellation.v1": '{"values":[{"name":"</script><b>x"}]}' });
    expect(script).not.toMatch(/<\/script><b>/);
    expect(script.match(/<\/script>/g)?.length).toBe(1);
    const html = withBridge("<!doctype html><html><head><title>t</title></head><body><script>var a=1</script></body></html>", script);
    expect(html.indexOf("presence:exercise-storage")).toBeLessThan(html.indexOf("var a=1"));
  });
});

describe("constellation au tableau de bord", () => {
  const raw = JSON.stringify({
    version: 1,
    values: [
      { name: "Liberté", importance: 6, answers: { a1: "Choisir mon rythme", g2: "Du temps pour moi" } },
      { name: "Transmission", importance: 9, answers: { a1: "Donner de quoi avancer", g2: "Un créneau protégé" }, action: "Un point par semaine" },
      { name: "Justice", importance: 7, answers: {} },
      { name: "Curiosité", importance: 3, answers: { g2: "Lire davantage" } },
    ],
    items: [],
  });
  it("classe les valeurs par importance", () => {
    const s = constellationSummary(raw);
    expect(s.total).toBe(4);
    expect(s.values.slice(0, 3).map((v) => v.name)).toEqual(["Transmission", "Justice", "Liberté"]);
    expect(s.values[0]).toMatchObject({ meaning: "Donner de quoi avancer", need: "Un créneau protégé", action: "Un point par semaine" });
  });
  it("ne plante pas sur des données absentes ou abîmées", () => {
    expect(constellationSummary(undefined)).toEqual({ values: [], total: 0 });
    expect(constellationSummary("pas du json")).toEqual({ values: [], total: 0 });
    expect(constellationSummary(JSON.stringify({ values: [{ importance: 99 }] })).values[0]).toMatchObject({ name: "Valeur sans nom", importance: 10 });
  });
});
