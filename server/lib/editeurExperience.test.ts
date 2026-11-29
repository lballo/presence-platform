import { describe, expect, it } from "vitest";
import { lessonContentFromBlocks, lessonIssues, sameBlock, toCourseBlock, toNotionBlock } from "./notionBlocks";
import { exerciseKeyIn, paragraphsOf, type CourseBlock } from "./courseBlocks";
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

describe("la fiche de l'expérience en champs : Présentation, Ce que vous allez vivre, Vous repartez avec", () => {
  it("l'encadré vient de la première expérience principale qui le remplit, avec sa durée", () => {
    const vide = { steps: "", takeaway: "", durationMin: 5 };
    const pleine = { steps: "1. Allumer une étoile\n- La relier à un souvenir\n\n", takeaway: " Vos trois valeurs clés. ", durationMin: 25 };
    expect(brickSummary({ minutes: null }, [vide, pleine])).toEqual({ steps: ["Allumer une étoile", "La relier à un souvenir"], takeaway: "Vos trois valeurs clés.", minutes: 25 });
  });
  it("sans encadré écrit : pas d'étapes, la durée de l'expérience principale", () => {
    expect(brickSummary({ minutes: null }, [{ steps: "", takeaway: "", durationMin: 15 }])).toEqual({ steps: [], takeaway: "", minutes: 15 });
    expect(brickSummary({ minutes: null }, [])).toEqual({ steps: [], takeaway: "", minutes: null });
  });
  it("la Présentation devient des paragraphes : une ligne vide les sépare, un retour simple reste un retour", () => {
    const blocks = paragraphsOf("Chaque oui est un non.\nÀ autre chose.\n\nDans cette expérience, vous <apprenez>.", "p4");
    expect(blocks).toEqual([
      { id: "p4-0", type: "paragraph", html: "Chaque oui est un non.<br>À autre chose." },
      { id: "p4-1", type: "paragraph", html: "Dans cette expérience, vous &lt;apprenez&gt;." },
    ]);
    expect(paragraphsOf("  \n ", "x")).toEqual([]);
  });
  it("les anciens titres de rubrique ne sont plus attendus dans la page", () => {
    const page = [text("heading_2", "Intention"), text("paragraph", "Passer à l'action."), text("heading_2", "Contenu"), text("paragraph", "Texte."), text("heading_2", "Exercice"), text("bulleted_list_item", "Une question ?"), text("heading_2", "Défi dans le réseau"), text("paragraph", "Un défi.")];
    const issues = lessonIssues(lessonContentFromBlocks(page), { type: "contenu", intention: "Passer à l'action.", videoUrl: "", testUrl: "" });
    expect(issues.join(" ")).not.toMatch(/Présentation|vivre|repartez/i);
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

describe("Test intégré", () => {
  const page = [
    text("heading_2", "Intention"), text("paragraph", "Dire non sans se justifier."),
    text("heading_2", "Contenu"), text("paragraph", "L’autorité intérieure."),
    text("heading_2", "Exercice"), text("bulleted_list_item", "Où avez-vous dit oui trop vite ?"),
    text("heading_2", "Défi dans le réseau"), text("paragraph", "Partagez un non posé cette semaine."),
  ];
  it("un test relié par « Tests liés » suffit pour une expérience de type Test", () => {
    const c = lessonContentFromBlocks(page);
    expect(lessonIssues(c, { type: "test", intention: "Dire non sans se justifier.", videoUrl: "", testUrl: "" }).join(" ")).toContain("aucun test intégré");
    expect(lessonIssues(c, { type: "test", intention: "Dire non sans se justifier.", videoUrl: "", testUrl: "", linkedTest: true }).join(" ")).not.toContain("aucun test intégré");
  });
});
