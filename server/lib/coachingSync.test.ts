import { describe, expect, it } from "vitest";
import { accompanimentEnd } from "./coachingSync";

const seance = (startsAt: string, kind = "Séance", state = "Terminé") => ({ kind, state, startsAt: new Date(startsAt) });
const base = { inscriptionDone: true, status: "En cours", plannedEndOn: "2027-03-31" };

describe("fin de l'accompagnement", () => {
  it("rien tant que l'inscription n'est pas terminée, ni pour un accompagnement abandonné", () => {
    expect(accompanimentEnd({ ...base, inscriptionDone: false }, [seance("2027-01-10T10:00:00Z")])).toBeNull();
    expect(accompanimentEnd({ ...base, status: "Abandonné" }, [seance("2027-01-10T10:00:00Z")])).toBeNull();
  });
  it("la séance de fin de parcours l'emporte", () => {
    expect(accompanimentEnd(base, [seance("2027-01-10T10:00:00Z"), seance("2027-02-01T10:00:00Z", "Fin de parcours")])?.toISOString()).toBe("2027-02-01T10:00:00.000Z");
  });
  it("terminé : la dernière séance faite, sinon la fin prévue", () => {
    expect(accompanimentEnd({ ...base, status: "Terminé" }, [seance("2027-01-10T10:00:00Z"), seance("2027-02-20T10:00:00Z", "Séance", "Planifié")])?.toISOString()).toBe("2027-01-10T10:00:00.000Z");
    expect(accompanimentEnd({ ...base, status: "Terminé" }, [])?.toISOString()).toBe("2027-03-31T12:00:00.000Z");
  });
  it("en cours : la fin prévue, ou la dernière séance si elle la dépasse", () => {
    expect(accompanimentEnd(base, [seance("2027-01-10T10:00:00Z")])?.toISOString()).toBe("2027-03-31T12:00:00.000Z");
    expect(accompanimentEnd(base, [seance("2027-04-15T10:00:00Z")])?.toISOString()).toBe("2027-04-15T10:00:00.000Z");
    expect(accompanimentEnd({ ...base, plannedEndOn: null }, [seance("2027-01-10T10:00:00Z")])).toBeNull();
  });
});
