import { beforeAll, describe, expect, it, vi } from "vitest";
import type { AnswerBook, AnswerRow, Outline } from "./answers";

/**
 * « Mes réponses » : une personne ne voit et ne télécharge que ses propres réponses, pour l'onglet comme pour le PDF,
 * même en ajoutant un identifiant de membre à la requête.
 */

beforeAll(() => { vi.stubEnv("PRIVATE_DATA_KEY", Buffer.alloc(32, 9).toString("base64")); });

// Le routeur appelle answerBookFor avec le membre de la session : on garde la vraie logique, on note les appels.
const calls: { memberId: number; moduleId?: number }[] = [];
vi.mock("./answers", async (original) => {
  const real = await original<typeof import("./answers")>();
  return {
    ...real,
    answerBookFor: vi.fn(async (member: { id: number }, moduleId?: number) => {
      calls.push({ memberId: member.id, moduleId });
      return real.readableBook(real.groupAnswers(real.openAnswers(member.id, ROWS), OUTLINE, { moduleId }));
    }),
  };
});
vi.mock("./coachingClient", () => ({ isCoachingClient: async () => false }));
vi.mock("./coachingSync", () => ({ bookingLinks: async () => ({}) }));

const CAMILLE = 7;
const DOMINIQUE = 8;
let ROWS: AnswerRow[] = [];
const OUTLINE: Outline = [{ title: "Prendre sa place", modules: [{ moduleId: 1, lessonIds: [10, 11] }, { moduleId: 2, lessonIds: [20] }] }];

const content = (ids: string[]) => ({ rubrics: { exercice: ids.map((id) => ({ id, type: "bullet", html: id })) } }) as never;

async function row(memberId: number, over: Partial<AnswerRow> & { text: string }): Promise<AnswerRow> {
  const { seal } = await import("./privateBox");
  const { text, ...rest } = over;
  return {
    id: Math.floor(Math.random() * 1e6), memberId, lessonId: 10, questionId: "q1", questionText: "Quelle valeur ?", kind: "exercice", answerEnc: seal(memberId, text),
    sharedAt: null, discussedAt: null, createdAt: new Date("2026-11-20"), updatedAt: new Date("2026-11-21"), savedLesson: "S’ancrer", savedModule: "Constellation",
    lessonTitle: "S’ancrer dans ses valeurs", lessonPart: "experience", lessonPosition: 1, lessonContent: content(["q1", "q2"]), lessonStatus: "publie", lessonArchived: null,
    moduleId: 1, moduleTitle: "Identifier ses valeurs", moduleName: "L’expérience de la constellation", axis: "Enracinement",
    ...rest,
  };
}

const texts = (book: AnswerBook) => [...book.formations.flatMap((f) => f.modules), ...book.others].flatMap((m) => m.experiences.flatMap((e) => e.answers.map((a) => a.answer)));

const member = (id: number) => ({ id, firstName: id === CAMILLE ? "Camille" : "Dominique", lastName: "Essai", role: "membre", status: "actif", accessEndsAt: null, accessType: "reseau" }) as never;
const caller = async (id: number) => {
  const { coursesRouter } = await import("../routers/courses");
  return coursesRouter.createCaller({ req: new Request("https://presence.test"), resHeaders: new Headers(), member: member(id) });
};

beforeAll(async () => {
  ROWS = [
    await row(CAMILLE, { text: "Liberté, d’abord." }),
    await row(CAMILLE, { questionId: "note", kind: "reflexion", questionText: "", text: "Je respire mieux." }),
    await row(CAMILLE, { lessonId: 20, moduleId: 2, moduleName: "Poser ses limites", axis: "Souveraineté", lessonTitle: "Dire non", lessonContent: content(["n1"]), questionId: "n1", questionText: "Un non à dire ?", text: "Au comité de lundi." }),
    await row(DOMINIQUE, { text: "SECRET de Dominique" }),
    await row(DOMINIQUE, { lessonId: 20, moduleId: 2, moduleName: "Poser ses limites", lessonTitle: "Dire non", questionId: "n1", text: "Autre SECRET de Dominique" }),
  ];
});

describe("Mes réponses : confidentialité", () => {
  it("la base n'est interrogée que pour le membre connecté", async () => {
    const { answerRowsQuery } = await import("./answers");
    const q = answerRowsQuery(CAMILLE).toSQL();
    expect(q.params).toEqual([CAMILLE]);
    expect(q.sql).toMatch(/where "journal_entries"\."member_id" = \$1$/);
  });

  it("la réponse d'un autre membre ne se déchiffre pas avec la clé de la personne", async () => {
    const { open } = await import("./privateBox");
    const theirs = ROWS.find((r) => r.memberId === DOMINIQUE)!;
    expect(open(CAMILLE, theirs.answerEnc)).toBeNull();
    expect(open(DOMINIQUE, theirs.answerEnc)).toBe("SECRET de Dominique");
  });

  it("avec les réponses de deux membres, chacun ne reçoit que les siennes", async () => {
    const { groupAnswers, openAnswers } = await import("./answers");
    const camille = texts(groupAnswers(openAnswers(CAMILLE, ROWS), OUTLINE));
    const dominique = texts(groupAnswers(openAnswers(DOMINIQUE, ROWS), OUTLINE));
    expect(camille.sort()).toEqual(["Au comité de lundi.", "Je respire mieux.", "Liberté, d’abord."]);
    expect(dominique.sort()).toEqual(["Autre SECRET de Dominique", "SECRET de Dominique"]);
  });

  it("demander l'expérience où un autre membre a répondu ne renvoie rien de lui", async () => {
    const { groupAnswers, openAnswers } = await import("./answers");
    const book = groupAnswers(openAnswers(CAMILLE, ROWS), OUTLINE, { moduleId: 2 });
    expect(texts(book)).toEqual(["Au comité de lundi."]);
    expect(JSON.stringify(book)).not.toContain("SECRET");
  });

  it("le PDF n'écrit que les réponses de la personne", async () => {
    const { groupAnswers, openAnswers, readableBook } = await import("./answers");
    const { answersPdf, answersPdfModel } = await import("./answersPdf");
    const book = readableBook(groupAnswers(openAnswers(CAMILLE, ROWS), OUTLINE));
    const model = JSON.stringify(answersPdfModel(book));
    expect(model).toContain("Liberté, d’abord.");
    expect(model).not.toContain("SECRET");
    const pdf = await answersPdf({ person: "Camille Essai", date: new Date("2026-11-29T10:00:00Z"), book });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("l'onglet refuse un identifiant de membre ajouté à la requête", async () => {
    const api = await caller(CAMILLE);
    await expect(api.answers({ memberId: DOMINIQUE } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(api.answersPdf({ memberId: DOMINIQUE } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(api.answersPdf({ moduleId: 2, memberId: DOMINIQUE } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("l'onglet et le PDF partent toujours du membre de la session", async () => {
    calls.length = 0;
    const api = await caller(CAMILLE);
    const tab = await api.answers();
    expect(texts(tab.book).sort()).toEqual(["Au comité de lundi.", "Je respire mieux.", "Liberté, d’abord."]);
    const file = await api.answersPdf({ moduleId: 2 });
    expect(file.fileName).toMatch(/^Mes-reponses-Presence-Camille-Poser-ses-limites-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(calls).toEqual([{ memberId: CAMILLE, moduleId: undefined }, { memberId: CAMILLE, moduleId: 2 }]);
  });
});

describe("Mes réponses : rangement", () => {
  it("suit le parcours, les questions dans l'ordre de la page, « Mes réflexions » à la fin", async () => {
    const { groupAnswers, openAnswers } = await import("./answers");
    const book = groupAnswers(openAnswers(CAMILLE, ROWS), OUTLINE);
    expect(book.formations).toHaveLength(1);
    expect(book.formations[0].modules.map((m) => m.name)).toEqual(["L’expérience de la constellation", "Poser ses limites"]);
    const first = book.formations[0].modules[0].experiences[0];
    expect(first.href).toBe("/parcours/experiences/1/experience");
    expect(first.answers.map((a) => a.question)).toEqual(["Quelle valeur ?", "Mes réflexions"]);
    expect(book.others).toEqual([]);
  });

  it("un exercice qui n'est plus dans le parcours va dans « Autres réponses »", async () => {
    const { groupAnswers, openAnswers } = await import("./answers");
    const gone = await row(CAMILLE, { lessonId: null, lessonTitle: null, lessonPart: null, lessonContent: null, moduleId: null, moduleName: null, moduleTitle: null, axis: null, savedModule: "Ancienne expérience", savedLesson: "Un exercice retiré", text: "Toujours à moi." });
    const book = groupAnswers(openAnswers(CAMILLE, [...ROWS, gone]), OUTLINE);
    expect(book.others.map((m) => m.name)).toEqual(["Ancienne expérience"]);
    expect(book.others[0].experiences[0]).toMatchObject({ title: "Un exercice retiré", href: null });
  });

  it("le nom du fichier n'a ni accents ni espaces", async () => {
    const { answersFileName } = await import("./answersPdf");
    expect(answersFileName("Hélène", new Date("2026-11-29T22:30:00Z"))).toBe("Mes-reponses-Presence-Helene-2026-11-29.pdf");
    expect(answersFileName("Camille", new Date("2026-11-29T10:00:00Z"), "L’expérience de la constellation")).toBe("Mes-reponses-Presence-Camille-L-experience-de-la-constellation-2026-11-29.pdf");
  });
});
