import { TRPCError } from "@trpc/server";
import { env } from "./env";
import { appendBlocks, createPage, deleteBlock, getDataSource, getPage, integrationId, notionMessage, notionReady, updateBlock, type NotionBlock, type NotionPage } from "./notion";
import { blockPatch, heading2, labelFromTag, lessonSkeleton, normalizeTag, plainToRichText, sameBlock, sameKind, toNotionBlock } from "./notionBlocks";
import { fontLabel, LESSON_RUBRICS, sizeLabel, WRITTEN_RUBRICS, type CourseBlock, type PageContent, type Rubric, type RubricKey, type Rubrics } from "./courseBlocks";
import { exerciseTitleOf, loadExercises } from "./exerciseList";

/** Chaque enregistrement de Construire écrit d'abord dans Notion, puis relit la page. */
export function assertNotionReady() {
  if (!notionReady()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La clé Notion (NOTION_TOKEN) n’est pas encore configurée : rien ne peut être enregistré pour l’instant." });
}

export function asTrpcError(e: unknown): TRPCError {
  if (e instanceof TRPCError) return e;
  return new TRPCError({ code: "BAD_GATEWAY", message: notionMessage(e) });
}

/**
 * Quelqu'un a changé cette page dans Notion depuis la dernière synchronisation : on n'écrase pas, on invite à synchroniser.
 * Une date plus récente laissée par nos propres écritures n'est pas un conflit.
 */
export async function assertUnchanged(pageId: string, knownEditedAt: Date | null): Promise<NotionPage> {
  const page = await getPage(pageId);
  if (knownEditedAt && new Date(page.last_edited_time) > knownEditedAt && page.last_edited_by?.id !== (await integrationId())) {
    throw new TRPCError({ code: "CONFLICT", message: "Cette page a changé dans Notion depuis la dernière synchronisation. Cliquez sur « Synchroniser maintenant », puis reprenez votre modification." });
  }
  return page;
}

/* ───────────── Propriétés ───────────── */

export const richProp = (text: string) => ({ rich_text: plainToRichText(text) });

/** Les noms des hashtags tels qu'ils existent dans la base Notion (« Prise de parole »). */
async function notionLabels(dataSourceId: string, names: string[]): Promise<{ name: string }[]> {
  if (!names.length) return [];
  const source = await getDataSource(dataSourceId);
  const options = source.properties["Hashtags"]?.multi_select?.options ?? [];
  const byNorm = new Map(options.map((o) => [normalizeTag(o.name), o.name]));
  return names.map((n) => ({ name: byNorm.get(normalizeTag(n)) ?? labelFromTag(n) }));
}

type Status = "brouillon" | "relecture" | "publie";
export const LESSON_STATUS = { brouillon: "Brouillon", relecture: "En relecture", publie: "Publiée" } as const;
export const COURSE_STATUS = { brouillon: "Brouillon", relecture: "En relecture", publie: "Publiée" } as const;

/** « Partie de l'expérience » : où l'expérience s'affiche dans sa brique. */
export const PART_LABEL = { presentation: "Présentation", experience: "L'expérience", prolonger: "Pour prolonger" } as const;
export type PartKey = keyof typeof PART_LABEL;

/**
 * La fiche d'une expérience dans Notion (Laura, 30 nov. 2026) : plus de « Type », « Intention », « Vidéo » ni « Vous repartez
 * avec ». Le défi, la police et « Pour aller plus loin » s'écrivent quand l'éditeur les envoie.
 */
export type LessonProps = { title: string; position: number; status: Status; durationMin: number | null; hashtags: string[]; format?: "classique" | "experience"; videoUrl?: string; needs?: string; keeps?: string; exerciseKey?: string; part?: PartKey | ""; presentation?: string; steps?: string; challenge?: string; font?: string; textSize?: string; furtherPageIds?: string[] };

export async function lessonProperties(p: LessonProps) {
  if (p.exerciseKey) await loadExercises();
  return {
    // Le titre par son identifiant : il reste juste que la colonne s'appelle « Leçon » ou « Expérience »
    title: { title: plainToRichText(p.title) },
    Ordre: { number: p.position },
    Statut: { status: { name: LESSON_STATUS[p.status] } },
    "Durée estimée (min)": { number: p.durationMin },
    // « Test intégré » (un lien) n'est plus écrit : le test se choisit dans le catalogue, par « Tests liés »
    Hashtags: { multi_select: await notionLabels(env.notionLecons, p.hashtags) },
    // « Type de leçon » (vide = Expérience) et « Vidéo » : la vidéo principale d'une leçon classique, ou « Le mot de Laura »
    ...(p.format !== undefined ? { "Type de leçon": { select: { name: p.format === "classique" ? "Leçon classique" : "Expérience" } } } : {}),
    ...(p.videoUrl !== undefined ? { "Vidéo": { url: p.videoUrl.trim() || null } } : {}),
    ...(p.exerciseKey !== undefined ? { "Exercice intégré": { select: exerciseTitleOf(p.exerciseKey) ? { name: exerciseTitleOf(p.exerciseKey) } : null } } : {}),
    ...(p.part !== undefined ? { "Partie de l'expérience": { select: p.part ? { name: PART_LABEL[p.part] } : null } } : {}),
    ...(p.presentation !== undefined ? { "Présentation": richProp(p.presentation) } : {}),
    ...(p.steps !== undefined ? { "Ce que vous allez vivre": richProp(p.steps) } : {}),
    ...(p.needs !== undefined ? { "Ce qu'il vous faut": richProp(p.needs) } : {}),
    ...(p.keeps !== undefined ? { "Ce que vous gardez": richProp(p.keeps) } : {}),
    ...(p.challenge !== undefined ? { "Défi": richProp(p.challenge) } : {}),
    // La police du site (Plus Jakarta Sans) : le champ reste vide
    ...(p.font !== undefined ? { Police: { select: p.font ? { name: fontLabel(p.font) } : null } } : {}),
    // La taille normale : le champ reste vide
    ...(p.textSize !== undefined ? { "Taille du texte": { select: p.textSize ? { name: sizeLabel(p.textSize) } : null } } : {}),
    ...(p.furtherPageIds !== undefined ? { "Pour aller plus loin": { relation: p.furtherPageIds.map((id) => ({ id })) } } : {}),
  };
}

export type CourseProps = { title: string; tagline: string; coverUrl: string; public: "tous" | "attribution"; rhythm: "hebdo" | "complet"; status: Status; position: number; hashtags: string[] };

export async function courseProperties(p: CourseProps, opts: { coverChanged: boolean }) {
  return {
    Formation: { title: plainToRichText(p.title) },
    Accroche: richProp(p.tagline),
    Public: { select: { name: p.public === "attribution" ? "Sur attribution" : "Tous les membres" } },
    Rythme: { select: { name: p.rhythm === "complet" ? "Accès complet" : "Un module par semaine" } },
    Statut: { status: { name: COURSE_STATUS[p.status] } },
    "Ordre d'affichage": { number: p.position },
    Hashtags: { multi_select: await notionLabels(env.notionFormations, p.hashtags) },
    // Une couverture recopiée depuis Notion n'est pas réécrite : le fichier d'origine y reste
    ...(opts.coverChanged ? { Couverture: { files: p.coverUrl ? [{ name: "Couverture", type: "external", external: { url: p.coverUrl } }] : [] } } : {}),
  };
}

/* ───────────── Contenu : écriture bloc par bloc ───────────── */

const BATCH = 100;

/** Les blocs qui peuvent rester à leur place : la plus longue suite déjà dans le bon ordre. */
function stableIds(oldList: CourseBlock[], newList: CourseBlock[]): Set<string> {
  const index = new Map(oldList.map((b, i) => [b.id, i]));
  const seq = newList.filter((b) => { const i = index.get(b.id); return i !== undefined && sameKind(oldList[i], b); });
  const best: number[] = seq.map(() => 1);
  const prev: number[] = seq.map(() => -1);
  for (let i = 0; i < seq.length; i++) for (let j = 0; j < i; j++) if (index.get(seq[j].id)! < index.get(seq[i].id)! && best[j] + 1 > best[i]) { best[i] = best[j] + 1; prev[i] = j; }
  let at = best.indexOf(Math.max(0, ...best));
  const keep = new Set<string>();
  while (at >= 0) { keep.add(seq[at].id); at = prev[at]; }
  return keep;
}

/** Un bloc que l'application ne sait pas modifier (bloc inconnu, tableau) ne disparaît jamais, même si l'éditeur l'a oublié. */
function keepUnknown(oldList: CourseBlock[], newList: CourseBlock[]): CourseBlock[] {
  const out = [...newList];
  const ids = new Set(newList.map((b) => b.id));
  oldList.forEach((b, i) => { if ((b.type === "unknown" || b.type === "table") && !ids.has(b.id)) out.splice(Math.min(i, out.length), 0, b); });
  return out;
}

/** Met une liste de blocs à jour après `start` et renvoie l'identifiant du dernier bloc. */
export async function writeList(pageId: string, oldList: CourseBlock[], wanted: CourseBlock[], start: string | "start" | undefined): Promise<string | undefined> {
  const newList = keepUnknown(oldList, wanted);
  const keep = stableIds(oldList, newList);
  const oldById = new Map(oldList.map((b) => [b.id, b]));
  for (const b of oldList) if (!keep.has(b.id)) await deleteBlock(b.id);
  let after = start;
  let pending: unknown[] = [];
  const flush = async () => {
    if (!pending.length) return;
    const created: NotionBlock[] = await appendBlocks(pageId, pending, after);
    after = created[created.length - 1]?.id ?? after;
    pending = [];
  };
  for (const b of newList) {
    if (keep.has(b.id)) {
      await flush();
      const old = oldById.get(b.id)!;
      if (!sameBlock(old, b)) { const patch = blockPatch(b); if (patch) await updateBlock(b.id, patch); }
      after = b.id;
      continue;
    }
    const block = toNotionBlock(b);
    if (block) pending.push(block);
    if (pending.length === BATCH) await flush();
  }
  await flush();
  return after === "start" ? undefined : after;
}

/** Écrit les rubriques d'une page. Une rubrique absente de la page est créée à sa place. La liste « Leçons » n'est pas touchée ici. */
export async function writeRubrics(pageId: string, old: PageContent, wanted: Rubrics, rubrics: readonly Rubric[]) {
  const lastOf = (blocks: CourseBlock[] | undefined) => blocks?.[blocks.length - 1]?.id;
  let cursor: string | "start" = lastOf(old.before) ?? "start";
  for (const { key, title } of rubrics) {
    const oldList = old.rubrics?.[key] ?? [];
    const list = wanted[key] ?? [];
    let heading = old.headings?.[key];
    if (!heading && !list.length) continue;
    if (!heading) heading = (await appendBlocks(pageId, [heading2(title)], cursor))[0].id;
    cursor = (await writeList(pageId, oldList, list, heading)) ?? heading;
  }
}

/**
 * Studio : les sections d'une leçon (Contenu, Questions clés, Ressources…), libres et répétables, dans l'ordre voulu.
 * Toute la partie rédigée de la page est réécrite comme une seule suite (titre de section, ses blocs, titre suivant…) :
 * ce qui ne bouge pas reste en place dans Notion, le reste est déplacé, ajouté ou retiré. Ce qui précède le premier titre ne bouge jamais.
 */
export type WantedSection = { key: RubricKey; heading: string | null; blocks: CourseBlock[] };
export async function writeSections(pageId: string, old: PageContent, wanted: WantedSection[]) {
  const titleOf = (key: RubricKey) => LESSON_RUBRICS.find((r) => r.key === key)?.title ?? key;
  let n = 0;
  const headingBlock = (key: RubricKey, id: string | null): CourseBlock => ({ id: id ?? `nouveau-titre-${n++}`, type: "heading", level: 2, html: titleOf(key) });
  const oldFlat = (old.sections ?? []).flatMap((sec) => [headingBlock(sec.key, sec.heading), ...sec.blocks]);
  const known = new Set((old.sections ?? []).map((sec) => sec.heading));
  const newFlat = wanted.flatMap((sec) => [headingBlock(sec.key, sec.heading && known.has(sec.heading) ? sec.heading : null), ...sec.blocks]);
  const start = old.before?.[old.before.length - 1]?.id ?? "start";
  await writeList(pageId, oldFlat, newFlat, start);
}

/** Ajoute des blocs à une page neuve, par paquets. */
async function appendAll(pageId: string, blocks: unknown[]) {
  for (let i = 0; i < blocks.length; i += BATCH) await appendBlocks(pageId, blocks.slice(i, i + BATCH));
}

/** Les blocs d'une page copiée : titres de rubriques compris. Une rubrique sans titre dans l'original ne se crée pas. */
function copiedBlocks(content: PageContent, rubrics: readonly Rubric[]): unknown[] {
  return rubrics.flatMap(({ key, title }) => {
    if (!content.headings?.[key]) return [];
    return [heading2(title), ...(content.rubrics?.[key] ?? []).map((b) => toNotionBlock(b)).filter(Boolean)];
  });
}

export type PageSource = { kind: "structure" } | { kind: "copie"; content: PageContent } | { kind: "notion"; templateId: string };

/** Une expérience neuve : dans son module (sa brique), à sa partie et à sa place. */
export async function createLessonPage(p: LessonProps & { modulePageId: string; part: PartKey | "" }, source: PageSource): Promise<NotionPage> {
  const page = await createPage({
    dataSourceId: env.notionLecons,
    properties: { ...(await lessonProperties(p)), Module: { relation: [{ id: p.modulePageId }] }, "Partie de l'expérience": { select: p.part ? { name: PART_LABEL[p.part] } : null } },
    ...(source.kind === "notion" ? { templateId: source.templateId } : {}),
  });
  if (source.kind === "structure") await appendAll(page.id, lessonSkeleton());
  if (source.kind === "copie") await appendAll(page.id, copiedBlocks(source.content, WRITTEN_RUBRICS));
  return page;
}

/* ───────────── Modules (les briques) ───────────── */

export type ModuleProps = { code: string; axis: string; title: string; displayName: string; intention: string; steps: string; takeaway: string; minutes: number | null; problems: string[]; objective: string };

/** Le titre d'un module garde son code devant (« E1 · Retrouver son centre ») : c'est ainsi que Laura les range dans Notion. */
export async function moduleProperties(p: ModuleProps) {
  return {
    title: { title: plainToRichText(p.code ? `${p.code} · ${p.title}` : p.title) },
    Code: richProp(p.code),
    Axe: { select: p.axis ? { name: p.axis } : null },
    "Nom affiché": richProp(p.displayName),
    Intention: richProp(p.intention),
    // « Ce que vous allez vivre », « Vous repartez avec » et la durée vivent désormais dans l'expérience principale
    "Problématiques": { multi_select: p.problems.map((name) => ({ name })) },
    Objectif: richProp(p.objective),
  };
}

export async function createModulePage(p: ModuleProps): Promise<NotionPage> {
  return createPage({ dataSourceId: env.notionModules, properties: await moduleProperties(p) });
}

export async function createCoursePage(p: CourseProps & { description: string }): Promise<NotionPage> {
  const page = await createPage({ dataSourceId: env.notionFormations, properties: await courseProperties(p, { coverChanged: !!p.coverUrl }) });
  await appendAll(page.id, [heading2("Présentation de la formation"), { object: "block", type: "paragraph", paragraph: { rich_text: plainToRichText(p.description || "À écrire") } }]);
  return page;
}
