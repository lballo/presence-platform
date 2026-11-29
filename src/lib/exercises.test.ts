import { describe, expect, it } from "vitest";
import { exercisePath } from "./exercises";

describe("liens vers un exercice", () => {
  it("reconnaît un lien complet ou relatif", () => {
    expect(exercisePath("https://presence-platform.onrender.com/parcours/exercices/constellation")).toBe("/parcours/exercices/constellation");
    expect(exercisePath("/parcours/exercices/constellation/?x=1")).toBe("/parcours/exercices/constellation");
  });
  it("laisse les autres liens tranquilles", () => {
    expect(exercisePath("https://exemple.fr/parcours/exercices")).toBeNull();
    expect(exercisePath("https://www.youtube.com/watch?v=1")).toBeNull();
  });
});
