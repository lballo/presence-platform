import { describe, expect, it } from "vitest";
import { lessonContentFromBlocks, lessonIssues, sameBlock, toCourseBlock, toNotionBlock } from "./notionBlocks";
import { exerciseKeyIn, lineOfBlocks, stepsOfBlocks, type CourseBlock } from "./courseBlocks";
import { exerciseKeyOfTitle, exerciseTitleOf } from "./exerciseList";
import { brickSummary } from "./experiencePath";
import type { NotionBlock, RichText } from "./notion";

const rt = (content: string): RichText => ({ type: "text", plain_text: content, href: null, text: { content, link: null }, annotations: {} });
const block = (type: string, value: Record<string, unknown>, id = `${type}-${Math.random()}`): NotionBlock => ({ id, type, [type]: value });
const text = (type: string, s: string) => block(type, { rich_text: [rt(s)] });

describe("bloc Audio", () => {
  it("un bloc audio de Notion : titre en première ligne de la légende, puis la légende", () => {
    const b = toCourseBlock(block("audio", { type: "external", external: { url: "https://stock/se-poser.mp3" }, caption: [rt("Se poser avant la constellation\nÉcoutez-le une première fois les yeux fermés.")] }, "a1"));
    expect(b).toEqual({ id: "a1", type: "audio", url: "https://stock/se-poser.mp3", title: "Se poser avant la constellation", caption: "Écoutez-le une première fois les yeux fermés." });
  });
  it("créé directement dans Notion, sans légende : le nom du fichier sert de titre, et le fichier sera recopié", () => {
    const b = toCourseBlock(block("audio", { type: "file", name: "respiration.m4a", file: { url: "https://s3/x/respiration.m4a?sig=1" }, caption: [] }, "a2"));
    expect(b).toMatchObject({ type: "audio", title: "respiration", caption: "", sourceKey: "https://s3/x/respiration.m4a" });
  });
  it("vers Notion : un vrai bloc audio, avec le titre puis la légende", () => {
    const b: CourseBlock = { id: "x", type: "audio", url: "https://stock/a.mp3", title: "Titre", caption: "Légende" };
    expect(toNotionBlock(b)).toEqual({ object: "block", type: "audio", audio: { type: "external", external: { url: "https://stock/a.mp3" }, caption: [expect.objectContaining({ text: expect.objectContaining({ content: "Titre\nLégende" }) })] } });
    // Aller-retour : rien ne change, donc rien n'est réécrit
    const back = toCourseBlock({ id: "x", ...(toNotionBlock(b) as object) } as NotionBlock);
    expect(sameBlock(b, back)).toBe(true);
  });
  it("un fichier à télécharger reste un fichier", () => {
    expect(toCourseBlock(block("pdf", { type: "external", external: { url: "https://stock/fiche.pdf" }, name: "fiche.pdf" }))).toMatchObject({ type: "file" });
  });
});

describe("« Ce que vous allez vivre » et « Vous repartez avec »", () => {
  const page = [
    text("heading_2", "Intention"), text("paragraph", "Passer de valeurs affichées à des choix concrets."),
    text("heading_2", "Contenu"), text("paragraph", "Vos valeurs donnent une direction."),
    text("heading_2", "Ce que vous allez vivre"), text("numbered_list_item", "Allumer une étoile"), text("numbered_list_item", "La relier à un souvenir"),
    text("heading_2", "Vous repartez avec"), text("paragraph", "Vos trois valeurs clés."),
    text("heading_2", "Exercice"), text("bulleted_list_item", "Quelle valeur avez-vous allumée en premier ?"),
    text("heading_2", "Défi dans le réseau"), text("paragraph", "Partagez une valeur."),
  ];
  const content = lessonContentFromBlocks(page);
  it("deux titres de rubrique de plus, reconnus comme Intention ou Défi", () => {
    expect(Object.keys(content.headings!)).toEqual(["intention", "contenu", "vivre", "repartez", "exercice", "defi"]);
    expect(stepsOfBlocks(content.rubrics!.vivre!)).toEqual(["Allumer une étoile", "La relier à un souvenir"]);
    expect(lineOfBlocks(content.rubrics!.repartez!)).toBe("Vos trois valeurs clés.");
    // Les étapes ne deviennent pas des questions
    expect(content.rubrics!.exercice).toHaveLength(1);
  });
  it("facultatives : leur absence n'est pas signalée", () => {
    const issues = lessonIssues(lessonContentFromBlocks(page.filter((_, i) => i < 4 || i > 8)), { type: "contenu", intention: "Passer de valeurs affichées à des choix concrets.", videoUrl: "", testUrl: "" });
    expect(issues.join(" ")).not.toMatch(/vivre|repartez/i);
  });
  it("l'encadré de la brique vient de la première expérience principale qui le remplit, avec sa durée", () => {
    const module = { steps: "Ancienne étape", takeaway: "Ancien", minutes: 10 };
    const vide = { content: { rubrics: {} }, durationMin: 5 };
    const pleine = { content, durationMin: 25 };
    expect(brickSummary(module, [vide, pleine])).toEqual({ steps: ["Allumer une étoile", "La relier à un souvenir"], takeaway: "Vos trois valeurs clés.", minutes: 25 });
    // Aucune expérience ne le remplit : la fiche du module, comme avant
    expect(brickSummary(module, [vide])).toEqual({ steps: ["Ancienne étape"], takeaway: "Ancien", minutes: 10 });
  });
});

describe("Exercice intégré", () => {
  it("le choix de Notion devient la clé de l'exercice, et inversement", () => {
    expect(exerciseKeyOfTitle("Ma constellation de valeurs")).toBe("constellation");
    expect(exerciseKeyOfTitle("Inconnu")).toBe("");
    expect(exerciseKeyOfTitle("")).toBe("");
    expect(exerciseTitleOf("constellation")).toBe("Ma constellation de valeurs");
    expect(exerciseTitleOf("")).toBe("");
  });
  it("une expérience d'avant garde son exercice : le lien laissé dans le contenu est encore reconnu", () => {
    const blocks: CourseBlock[] = [{ id: "l", type: "link", url: "https://presence-platform.onrender.com/parcours/exercices/constellation", title: "Ma constellation de valeurs" }];
    expect(exerciseKeyIn(blocks)).toBe("constellation");
  });
});
