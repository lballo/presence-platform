/**
 * Le contenu d'une formation, tel que l'application le garde et l'affiche.
 * Chaque bloc porte l'identifiant de son bloc Notion : c'est ce qui permet de réécrire bloc par bloc
 * et de ne jamais perdre ce que l'application ne sait pas afficher.
 */
export type TextBlockType = "paragraph" | "bullet" | "number" | "quote";

export type CourseBlock =
  | { id: string; type: TextBlockType; html: string; draft?: boolean; children?: CourseBlock[] }
  | { id: string; type: "heading"; html: string; level: 2 | 3; draft?: boolean; children?: CourseBlock[] }
  | { id: string; type: "callout"; html: string; emoji: string; draft?: boolean; children?: CourseBlock[] }
  | { id: string; type: "toggle"; html: string; draft?: boolean; children?: CourseBlock[] }
  | { id: string; type: "divider" }
  | { id: string; type: "image" | "video"; url: string; caption: string; sourceKey?: string }
  | { id: string; type: "file"; url: string; name: string; sourceKey?: string }
  | { id: string; type: "audio"; url: string; title: string; caption: string; sourceKey?: string }
  | { id: string; type: "link"; url: string; title: string }
  // Un tableau Notion : ses lignes en HTML (texte enrichi converti), la première pouvant servir d'en-tête. Il se modifie dans Notion.
  | { id: string; type: "table"; rows: string[][]; header: boolean; rowHeader: boolean }
  | { id: string; type: "unknown"; notionType: string };

/** Les rubriques d'une page de leçon, dans l'ordre de la page Notion. */
export const LESSON_RUBRICS = [
  { key: "intention", title: "Intention" },
  // « Présentation », « Ce que vous allez vivre » et « Vous repartez avec » sont des champs de la base Expériences, pas des rubriques
  { key: "contenu", title: "Contenu" },
  // Studio (Laura, 30 nov. 2026) : une leçon classique s'écrit en sections libres, répétables, dans l'ordre de la page
  { key: "questions", title: "Questions clés" },
  { key: "ressources", title: "Ressources" },
  { key: "exercice", title: "Exercice" },
  { key: "defi", title: "Défi dans le réseau" },
  { key: "plusLoin", title: "Pour aller plus loin" },
] as const;

export type RubricKey = (typeof LESSON_RUBRICS)[number]["key"];
export type Rubric = { key: RubricKey; title: string };

/**
 * Ce qui s'écrit dans une page d'expérience (Laura, 30 nov. 2026) : Contenu et Exercice. Le défi est le champ « Défi » de la
 * fiche, « Pour aller plus loin » une relation. Les anciens titres (Intention, Défi dans le réseau, Pour aller plus loin)
 * restent reconnus à la lecture, pour que leur texte ne se mêle pas au Contenu ou à l'Exercice, mais ne s'écrivent plus.
 */
export const WRITTEN_RUBRICS: readonly Rubric[] = LESSON_RUBRICS.filter((r) => r.key === "contenu" || r.key === "exercice");

/** « Police » d'une expérience : tout son texte (les grands titres gardent le style du site). Vide : celle du site. */
/**
 * Les polices du texte d'une expérience : celle du site, puis celles de la charte de Laura (30 nov. 2026).
 * Le libellé est l'option du champ « Police » dans Notion. Afrah et Mistrully, de la charte aussi, n'existent pas en police web libre.
 */
export const LESSON_FONTS = [
  { key: "", label: "Plus Jakarta Sans", family: "", scale: 1 },
  { key: "cormorant", label: "Cormorant Garamond", family: "\"Cormorant Garamond\", Georgia, serif", scale: 1.16 },
  { key: "open-sans", label: "Open Sans", family: "\"Open Sans\", Arial, sans-serif", scale: 0.98 },
  { key: "playfair", label: "Playfair Display", family: "\"Playfair Display\", Georgia, serif", scale: 1 },
  { key: "abhaya", label: "Abhaya Libre", family: "\"Abhaya Libre\", Georgia, serif", scale: 1.08 },
] as const;
export type LessonFont = (typeof LESSON_FONTS)[number]["key"];
export const LESSON_FONT_KEYS = LESSON_FONTS.map((f) => f.key) as [LessonFont, ...LessonFont[]];
export const fontOfLabel = (label: string): LessonFont => LESSON_FONTS.find((f) => f.label === label.trim())?.key ?? "";
export const fontLabel = (key: string) => (LESSON_FONTS.find((f) => f.key === key) ?? LESSON_FONTS[0]).label;
/** « Taille du texte » d'une expérience : Notion ne garde pas de taille par mot, elle vaut pour tout le texte (Laura, 30 nov. 2026). */
export const LESSON_SIZES = [
  { key: "", label: "Normale", scale: 1 },
  { key: "grande", label: "Grande", scale: 1.14 },
] as const;
export type LessonSize = (typeof LESSON_SIZES)[number]["key"];
export const LESSON_SIZE_KEYS = LESSON_SIZES.map((s) => s.key) as [LessonSize, ...LessonSize[]];
export const sizeOfLabel = (label: string): LessonSize => LESSON_SIZES.find((s) => s.label === label.trim())?.key ?? "";
export const sizeLabel = (key: string) => (LESSON_SIZES.find((s) => s.key === key) ?? LESSON_SIZES[0]).label;
const sizeScale = (key: string | null | undefined) => LESSON_SIZES.find((s) => s.key === key)?.scale ?? 1;
/** La famille CSS d'une police ; undefined pour celle du site. */
export const fontFamily = (key: string | null | undefined) => LESSON_FONTS.find((f) => f.key === key)?.family || undefined;
/**
 * Le style d'une page d'expérience côté membre : sa police, et une échelle de lecture. L'échelle garde une taille égale
 * d'une police à l'autre (Cormorant Garamond paraît plus petite), puis applique la « Taille du texte » choisie.
 */
export const readingStyle = (key: string | null | undefined, size?: string | null): Record<string, string | number | undefined> =>
  ({ fontFamily: fontFamily(key), "--p-read-scale": Math.round((LESSON_FONTS.find((f) => f.key === key)?.scale ?? 1) * sizeScale(size) * 1000) / 1000 });
export type Rubrics = Partial<Record<RubricKey, CourseBlock[]>>;

/**
 * Une section de la page, dans l'ordre de Notion : un titre de rubrique puis ses blocs. Une même rubrique peut revenir
 * (du texte, des questions, encore du texte) : `rubrics` les rassemble par clé, `sections` garde l'ordre exact.
 */
export type PageSection = { key: RubricKey; heading: string; blocks: CourseBlock[] };
/** Ce que le Studio écrit et déplace librement dans une leçon classique. */
// « Exercice » (1er déc. 2026) : une consigne et des questions en puces, que les membres remplissent
export const STUDIO_SECTIONS = ["contenu", "questions", "ressources", "exercice"] as const satisfies readonly RubricKey[];
export type StudioSectionKey = (typeof STUDIO_SECTIONS)[number];

export type PageContent = {
  rubrics?: Rubrics;
  sections?: PageSection[];
  headings?: Partial<Record<RubricKey, string>>; // identifiant Notion de chaque titre de rubrique
  before?: CourseBlock[]; // ce qui précède le premier titre : conservé, jamais réécrit
};

export type CourseContent = {
  description?: CourseBlock[]; // rubrique « Présentation de la formation »
  descriptionHeading?: string;
};

export const LESSON_TYPES = ["contenu", "video", "exercice", "test", "defi"] as const;
export type LessonType = (typeof LESSON_TYPES)[number];
export const LESSON_TYPE_LABEL: Record<LessonType, string> = { contenu: "Contenu", video: "Vidéo", exercice: "Exercice", test: "Test", defi: "Défi dans le réseau" };

/** L'exercice intégré de Présence qu'une liste de blocs ouvre (un lien vers /parcours/exercices/x), s'il y en a un. */
export function exerciseKeyIn(blocks: CourseBlock[]): string | null {
  for (const b of blocks) {
    if (b.type === "link") { const m = b.url.trim().match(/^(?:https?:\/\/[^/]+)?\/parcours\/exercices\/([a-z0-9-]+)\/?(?:[?#].*)?$/i); if (m) return m[1].toLowerCase(); }
    if ("children" in b && b.children) { const k = exerciseKeyIn(b.children); if (k) return k; }
  }
  return null;
}

/** Un champ de texte de Notion en paragraphes : une ligne vide sépare deux paragraphes, un retour simple reste un retour. */
export function paragraphsOf(text: string, idPrefix: string): CourseBlock[] {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return text.replace(/\r\n?/g, "\n").split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean)
    .map((s, i): CourseBlock => ({ id: `${idPrefix}-${i}`, type: "paragraph", html: esc(s).replace(/\n/g, "<br>") }));
}

/**
 * Le défi tel que le membre le lit : le champ « Défi » de la fiche, en paragraphes ; tant qu'il est vide, l'ancienne
 * rubrique « Défi dans le réseau » de la page (les pages d'avant le 30 nov. 2026).
 */
export function challengeBlocks(lesson: { id: number; challenge: string; content: PageContent }): CourseBlock[] {
  const field = paragraphsOf(lesson.challenge, `defi-${lesson.id}`);
  return field.length ? field : lesson.content.rubrics?.defi ?? [];
}

/** Texte sans mise en forme, pour comparer ou transmettre au coach. */
export const plainOf = (html: string) => html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();

/** Ce qu'un membre voit : ni les textes provisoires, ni les blocs que l'application ne sait pas afficher. */
export function memberBlocks(blocks: CourseBlock[]): CourseBlock[] {
  return blocks
    .filter((b) => b.type !== "unknown" && !("draft" in b && b.draft))
    .map((b) => {
      if ("sourceKey" in b) { const { sourceKey: _k, ...rest } = b; return rest as CourseBlock; }
      if ("children" in b && b.children) return { ...b, children: memberBlocks(b.children) } as CourseBlock;
      return b;
    });
}

/** Les étapes de « Ce que vous allez vivre » : une par élément de liste (ou par paragraphe), en texte simple. */
export const stepsOfBlocks = (blocks: CourseBlock[]) => memberBlocks(blocks).flatMap((b) => ("html" in b && b.type !== "heading" ? [plainOf(b.html)] : [])).filter(Boolean);
/** « Vous repartez avec » : une ligne. */
export const lineOfBlocks = (blocks: CourseBlock[]) => stepsOfBlocks(blocks).join(" ");

/** Une question d'exercice : chaque puce de la rubrique Exercice. */
export const isQuestion = (b: CourseBlock) => b.type === "bullet" || b.type === "number";

/**
 * Une question posée au fil du texte, dans toutes les expériences (Laura, 30 nov. 2026) : une puce qui finit par « ? ».
 * Les listes numérotées (des étapes de méthode) et les autres puces restent des listes ; dans l'Exercice, toute puce reste une question.
 */
export const isAskedQuestion = (b: CourseBlock) => b.type === "bullet" && /\?[\s\u00a0»"”)]*$/.test(plainOf(b.html));

const flattenBlocks = (blocks: CourseBlock[]): CourseBlock[] => blocks.flatMap((b) => [b, ...("children" in b && b.children ? flattenBlocks(b.children) : [])]);
/** Les questions d'une expérience, dans l'ordre de la page : celles du contenu, puis celles de l'Exercice. */
export const lessonQuestions = (rubrics: Partial<Record<string, CourseBlock[]>> | undefined): CourseBlock[] =>
  [...flattenBlocks(rubrics?.contenu ?? []).filter(isAskedQuestion), ...flattenBlocks(rubrics?.questions ?? []).filter(isKeyQuestion), ...flattenBlocks(rubrics?.exercice ?? []).filter(isQuestion)];
/** Sous « Questions clés », chaque ligne de texte est une question, même sans point d'interrogation. */
export const isKeyQuestion = (b: CourseBlock) => (b.type === "bullet" || b.type === "number" || b.type === "paragraph") && !!plainOf(b.html).trim();
