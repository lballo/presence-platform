import { describe, expect, it } from "vitest";
import { counted, nextBookings, type Moment } from "./coachingBooking";

const links: Record<Moment, string> = {
  "Avant l'achat": "https://calendly.com/x/exploration",
  "Début du parcours": "https://calendly.com/x/diagnostic",
  "Pendant le parcours": "https://calendly.com/x/seance",
  "Mi-parcours": "https://calendly.com/x/mi-parcours",
  "Fin du parcours": "https://calendly.com/x/point-final",
};
const e = { status: "En cours", sessionsPlanned: 6 };
const m = (kind: string, state = "Terminé") => ({ kind, state });
const seances = (n: number) => Array.from({ length: n }, () => m("Séance"));
const moments = (list: { moment: Moment }[]) => list.map((b) => b.moment);

describe("rendez-vous à réserver", () => {
  it("le diagnostic d'abord, et rien d'autre tant qu'il n'a pas eu lieu", () => {
    expect(moments(nextBookings(e, [], links))).toEqual(["Début du parcours"]);
    expect(nextBookings(e, [m("Diagnostic", "Non planifié")], links)[0].label).toBe("Réserver ma session de diagnostic");
  });
  it("diagnostic réservé : rien à réserver en attendant", () => {
    expect(nextBookings(e, [m("Diagnostic", "Planifié")], links)).toEqual([]);
  });
  it("après le diagnostic, les séances", () => {
    expect(moments(nextBookings(e, [m("Diagnostic"), ...seances(1)], links))).toEqual(["Pendant le parcours"]);
  });
  it("le diagnostic, le bilan de mi-parcours et le point final ne comptent pas comme des séances", () => {
    expect([m("Diagnostic"), m("Mi-parcours"), m("Fin de parcours")].filter(counted)).toHaveLength(0);
    // 2 séances sur 6 + diagnostic + bilan : toujours pas la moitié du forfait
    expect(moments(nextBookings(e, [m("Diagnostic"), ...seances(2)], links))).toEqual(["Pendant le parcours"]);
  });
  it("à la moitié des séances, le bilan de mi-parcours en premier, les séances restent proposées", () => {
    expect(moments(nextBookings(e, [m("Diagnostic"), ...seances(3)], links))).toEqual(["Mi-parcours", "Pendant le parcours"]);
    expect(moments(nextBookings(e, [m("Diagnostic"), ...seances(3), m("Mi-parcours", "Planifié")], links))).toEqual(["Pendant le parcours"]);
  });
  it("toutes les séances faites : le point final, puis plus rien", () => {
    expect(moments(nextBookings(e, [m("Diagnostic"), ...seances(6), m("Mi-parcours")], links))).toEqual(["Fin du parcours"]);
    expect(nextBookings(e, [m("Diagnostic"), ...seances(6), m("Fin de parcours", "Planifié")], links)).toEqual([]);
  });
  it("un accompagnement terminé ou abandonné ne propose rien", () => {
    expect(nextBookings({ ...e, status: "Terminé" }, [], links)).toEqual([]);
    expect(nextBookings({ ...e, status: "Abandonné" }, [], links)).toEqual([]);
  });
  it("commencé avant ce suivi (séances sans diagnostic noté) : pas de diagnostic proposé", () => {
    expect(moments(nextBookings(e, seances(1), links))).toEqual(["Pendant le parcours"]);
  });
  it("un lien absent n'est jamais remplacé par un autre", () => {
    expect(nextBookings(e, [], { ...links, "Début du parcours": undefined })).toEqual([]);
  });
});
