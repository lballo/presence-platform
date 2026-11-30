import { describe, expect, it } from "vitest";
import { blockPatch, lessonContentFromBlocks, lessonIssues, sameBlock, toCourseBlock, toNotionBlock } from "./notionBlocks";
import { challengeBlocks, exerciseKeyIn, isAskedQuestion, lessonQuestions, paragraphsOf, readingStyle, sizeLabel, sizeOfLabel, type CourseBlock } from "./courseBlocks";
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
    const issues = lessonIssues(lessonContentFromBlocks(page), { challenge: "Un défi." });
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

describe("Défi", () => {
  it("le champ « Défi » de la fiche passe avant l'ancienne rubrique de la page", () => {
    const content = lessonContentFromBlocks([text("heading_2", "Défi dans le réseau"), text("paragraph", "Ancien défi.")]);
    expect(challengeBlocks({ id: 7, challenge: "Dire non cette semaine.\n\nPuis le partager.", content })).toEqual([
      { id: "defi-7-0", type: "paragraph", html: "Dire non cette semaine." },
      { id: "defi-7-1", type: "paragraph", html: "Puis le partager." },
    ]);
    // Tant que le champ est vide, l'ancien défi de la page reste lu
    expect(challengeBlocks({ id: 7, challenge: "", content })).toHaveLength(1);
  });
});

describe("taille du texte d'une expérience", () => {
  it("lit et écrit le champ Notion « Taille du texte »", () => {
    expect(sizeOfLabel("Grande")).toBe("grande");
    expect(sizeOfLabel(" Normale ")).toBe("");
    expect(sizeOfLabel("")).toBe("");
    expect(sizeOfLabel("Énorme")).toBe(""); // une option inconnue : la taille normale
    expect(sizeLabel("grande")).toBe("Grande");
    expect(sizeLabel("")).toBe("Normale");
  });

  it("l'échelle de lecture combine la police et la taille", () => {
    expect(readingStyle("", "")["--p-read-scale"]).toBe(1);
    expect(readingStyle("", "grande")["--p-read-scale"]).toBe(1.14);
    expect(readingStyle("cormorant", "")["--p-read-scale"]).toBe(1.16);
    expect(readingStyle("cormorant", "grande")["--p-read-scale"]).toBe(1.322);
    expect(readingStyle("cormorant")["fontFamily"]).toMatch(/Cormorant Garamond/);
  });
});

describe("tableau Notion", () => {
  const row = (...cells: string[]) => block("table_row", { cells: cells.map((c) => [rt(c)]) });
  const table = { ...block("table", { table_width: 3, has_column_header: true, has_row_header: false }, "t1"), children: [row("Au féminin", "Au masculin", "Ce que porte cet archétype"), row("La sensible", "Le sensible", "Ressent et exprime ses émotions")] };

  it("se lit avec ses lignes et son en-tête", () => {
    const b = toCourseBlock(table);
    expect(b).toEqual({ id: "t1", type: "table", header: true, rowHeader: false, rows: [["Au féminin", "Au masculin", "Ce que porte cet archétype"], ["La sensible", "Le sensible", "Ressent et exprime ses émotions"]] });
  });

  it("n'est plus signalé comme bloc non affiché", () => {
    const content = lessonContentFromBlocks([text("heading_2", "Contenu"), table]);
    expect(lessonIssues(content, { challenge: "", testProblem: "" }).join()).not.toMatch(/table/);
  });

  it("se recopie avec ses lignes, mais ne se réécrit jamais depuis l'application", () => {
    const b = toCourseBlock(table);
    const n = toNotionBlock(b) as { type: string; table: { table_width: number; has_column_header: boolean; children: { table_row: { cells: unknown[][] } }[] } };
    expect(n.type).toBe("table");
    expect(n.table.table_width).toBe(3);
    expect(n.table.has_column_header).toBe(true);
    expect(n.table.children).toHaveLength(2);
    expect(n.table.children[1].table_row.cells).toHaveLength(3);
    expect(blockPatch(b)).toBeNull();
  });
});

describe("questions posées au fil du texte", () => {
  const bullet = (id: string, html: string) => ({ id, type: "bullet", html }) as CourseBlock;
  it("une puce qui finit par « ? » est une question, les autres restent des listes", () => {
    expect(isAskedQuestion(bullet("a", "Quelles facettes de ma personnalité est-ce que je reconnais?"))).toBe(true);
    expect(isAskedQuestion(bullet("b", "Qu’est-ce que je m’autorise pas à être&nbsp;?"))).toBe(true);
    expect(isAskedQuestion(bullet("c", "« Comment puis-je l’exprimer plus tôt ? »"))).toBe(true);
    expect(isAskedQuestion(bullet("d", "ce qui vous agace fortement chez quelqu'un d'autre ;"))).toBe(false);
    expect(isAskedQuestion({ id: "e", type: "paragraph", html: "Que ressentez-vous ?" } as CourseBlock)).toBe(false);
    // Une étape numérotée d'une méthode reste une étape, même si elle finit par une question
    expect(isAskedQuestion({ id: "f", type: "number", html: "Cherchez l'intention : que veut-on vous faire dire ?" } as CourseBlock)).toBe(false);
  });

  it("les questions de la page, dans l'ordre : celles du contenu, puis toutes les puces de l'Exercice", () => {
    const rubrics = {
      contenu: [bullet("c1", "Une liste ;"), bullet("c2", "Que reconnaissez-vous ?"), { id: "t", type: "toggle", html: "Plus", children: [bullet("c3", "Et ensuite ?")] } as CourseBlock],
      exercice: [bullet("x1", "Écrivez trois mots")],
    };
    expect(lessonQuestions(rubrics).map((b) => b.id)).toEqual(["c2", "c3", "x1"]);
    expect(lessonQuestions(undefined)).toEqual([]);
  });
});
