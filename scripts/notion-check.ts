/**
 * Vérifie la liaison avec le vrai Notion, sans rien changer aux membres.
 *   npm run notion:check            lecture seule : bases, propriétés, modules, blocs
 *   npm run notion:check -- --ecriture   crée une expérience « ESSAI » en brouillon, la modifie, la relit, puis la met à la corbeille
 */
import { env } from "../server/lib/env";
import { appendBlocks, deleteBlock, getBlocks, getDataSource, getPage, listPages, listTemplates, notionMessage, notionReady, updateBlock, updatePage } from "../server/lib/notion";
import { courseContentFromBlocks, heading2, lessonContentFromBlocks, lessonIssues, plainToRichText, richTextToPlain } from "../server/lib/notionBlocks";
import { createLessonPage } from "../server/lib/notionWrite";

const EXPECTED = {
  [env.notionFormations]: { Formation: "title", Accroche: "rich_text", Couverture: "files", Hashtags: "multi_select", "Ordre d'affichage": "number", Public: "select", Rythme: "select", Statut: "status", Modules: "relation" },
  [env.notionModules]: { "Nom affiché": "rich_text", Intention: "rich_text", "Ce que vous allez vivre": "rich_text", "Vous repartez avec": "rich_text", "Durée (min)": "number", "Expériences": "relation" },
  // La fiche d'une expérience (Laura, 30 nov. 2026) : plus de Type, Intention, Vidéo ni Vous repartez avec
  [env.notionLecons]: { Module: "relation", "Partie de l'expérience": "select", Ordre: "number", Statut: "status", "Durée estimée (min)": "number", Hashtags: "multi_select", "Présentation": "rich_text", "Ce que vous allez vivre": "rich_text", "Défi": "rich_text", Police: "select", "Taille du texte": "select", "Pour aller plus loin": "relation", "Exercice intégré": "select", "Tests liés": "relation" },
};

async function main() {
  if (!notionReady()) throw new Error("NOTION_TOKEN manquant dans .env");
  let bad = 0;
  for (const [id, props] of Object.entries(EXPECTED)) {
    const source = await getDataSource(id);
    for (const [name, type] of Object.entries(props)) {
      if (source.properties[name]?.type !== type) { bad++; console.log(`✗ ${name} : attendu ${type}, trouvé ${source.properties[name]?.type ?? "rien"}`); }
    }
  }
  console.log(bad ? `${bad} propriété(s) à regarder` : "✓ Propriétés des trois bases conformes");

  // Le catalogue de tests : lu seulement. Sans accès, la synchronisation le note et les formations continuent.
  const CATALOG = {
    [env.notionThemes]: { "Thème": "title", "Titre dans l'app": "rich_text", Ordre: "number", "Dans le profil": "rich_text", Statut: "status" },
    [env.notionTests]: { Test: "title", "Thèmes": "relation", Description: "rich_text", "Durée estimée (min)": "number", "Fichier HTML": "files", Lien: "url", "Type de résultat": "select", "Peut être refait": "checkbox", "Leçons liées": "relation", Hashtags: "multi_select", "Résultat enregistré": "checkbox", Statut: "status" },
  };
  for (const [id, props] of Object.entries(CATALOG)) {
    try {
      const source = await getDataSource(id);
      const wrong = Object.entries(props).filter(([name, type]) => source.properties[name]?.type !== type).map(([name]) => name);
      console.log(wrong.length ? `✗ Catalogue : à regarder : ${wrong.join(", ")}` : `✓ Catalogue : ${(await listPages(id)).length} page(s) lisibles`);
    } catch (e) { console.log(`✗ Catalogue non lisible : ${notionMessage(e)}`); }
  }

  const [courses, modules, lessons] = [await listPages(env.notionFormations), await listPages(env.notionModules), await listPages(env.notionLecons)];
  console.log(`✓ ${courses.length} formation(s), ${modules.length} module(s), ${lessons.length} expérience(s) lisibles`);
  const blockTypes = new Map<string, number>();
  const count = (blocks: { type: string; children?: never[] }[]) => { for (const b of blocks) { blockTypes.set(b.type, (blockTypes.get(b.type) ?? 0) + 1); if (b.children) count(b.children); } };
  for (const c of courses) {
    const content = courseContentFromBlocks(await getBlocks(c.id));
    console.log(`  Formation « ${richTextToPlain(c.properties.Formation?.title)} » : présentation ${content.descriptionHeading ? "trouvée" : "absente"}`);
  }
  for (const l of lessons) {
    const raw = await getBlocks(l.id);
    count(raw as never);
    const content = lessonContentFromBlocks(raw);
    const issues = lessonIssues(content, { challenge: richTextToPlain(l.properties["Défi"]?.rich_text) });
    const title = Object.values(l.properties).find((p) => p?.type === "title")?.title;
    console.log(`  Expérience « ${richTextToPlain(title)} » : ${Object.keys(content.headings ?? {}).length} titre(s) reconnu(s), ${issues.length} point(s) à regarder`);
  }
  console.log("  Types de blocs :", [...blockTypes.entries()].map(([k, n]) => `${k} (${n})`).join(", "));
  const templates = await listTemplates(env.notionLecons).catch(() => null);
  console.log(templates === null ? "  Modèles de base : liste indisponible" : `  Modèles de base : ${templates.length ? templates.map((t) => t.name).join(", ") : "aucun"}`);

  if (!process.argv.includes("--ecriture")) return;
  const parent = modules[0];
  if (!parent) throw new Error("Aucun module dans Notion");
  console.log("Écriture : création d'une expérience ESSAI en brouillon…");
  const page = await createLessonPage({ title: "ESSAI : à supprimer", position: 999, status: "brouillon", durationMin: 1, hashtags: [], modulePageId: parent.id, part: "prolonger", challenge: "Essai d'écriture." }, { kind: "structure" });
  try {
    let raw = await getBlocks(page.id);
    let content = lessonContentFromBlocks(raw);
    console.log(Object.keys(content.headings ?? {}).length === 2 ? "✓ Contenu et Exercice créés" : "✗ Rubriques manquantes");
    const question = content.rubrics!.exercice![0];
    await updateBlock(question.id, { bulleted_list_item: { rich_text: plainToRichText("Question modifiée par l'essai") } });
    const [added] = await appendBlocks(page.id, [{ object: "block", type: "paragraph", paragraph: { rich_text: plainToRichText("Bloc inséré après le titre Contenu") } }], content.headings!.contenu);
    const [other] = await appendBlocks(page.id, [heading2("Titre à retirer")]);
    await deleteBlock(other.id);
    await updatePage(page.id, { properties: { Ordre: { number: 998 } } });
    raw = await getBlocks(page.id);
    content = lessonContentFromBlocks(raw);
    const reread = await getPage(page.id);
    console.log(JSON.stringify(content.rubrics!.exercice![0]).includes("modifiée par l'essai") ? "✓ Bloc mis à jour" : "✗ Mise à jour non retrouvée");
    console.log(content.rubrics!.contenu![0]?.id === added.id ? "✓ Bloc inséré au bon endroit" : "✗ Insertion mal placée");
    console.log(reread.properties.Ordre?.number === 998 ? "✓ Propriété modifiée" : "✗ Propriété non modifiée");
  } finally {
    await updatePage(page.id, { in_trash: true });
    console.log("✓ Leçon ESSAI mise à la corbeille de Notion");
  }
}

main().catch((e: unknown) => { console.error("Échec :", notionMessage(e)); process.exit(1); });
