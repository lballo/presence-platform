import { describe, expect, it } from "vitest";
import { lessonBackHref } from "./experiences";

describe("Retour à l'expérience depuis une page à part", () => {
  it("un exercice ou un défi de Pour prolonger ramène à Pour prolonger", () => {
    expect(lessonBackHref(5, "prolonger")).toBe("/parcours/experiences/5/prolonger");
  });
  it("une expérience principale ramène à L'expérience", () => {
    expect(lessonBackHref(5, "experience")).toBe("/parcours/experiences/5/experience");
  });
  it("sans place connue (ou avant le chargement), on revient à Pour prolonger, où ces expériences sont listées", () => {
    expect(lessonBackHref("5", "")).toBe("/parcours/experiences/5/prolonger");
    expect(lessonBackHref(5, undefined)).toBe("/parcours/experiences/5/prolonger");
  });
});
