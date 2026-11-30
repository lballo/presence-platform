export const STATUS_LABEL = { brouillon: "Brouillon", relecture: "En relecture", publie: "Publié" } as const;
export const COURSE_STATUS_LABEL = { brouillon: "Brouillon", relecture: "En relecture", publie: "Publiée" } as const;
export const statusTone = (s: keyof typeof STATUS_LABEL) => (s === "publie" ? ("ok" as const) : s === "relecture" ? ("wait" as const) : ("calm" as const));
export const PUBLIC_LABEL = { tous: "Tous les membres", attribution: "Sur attribution" } as const;
export const RHYTHM_LABEL = { hebdo: "Un module par semaine", complet: "Accès complet" } as const;
export const LESSON_STATUS_LABEL = COURSE_STATUS_LABEL;
export const notionUrl = (id: string) => `https://www.notion.so/${id.replace(/-/g, "")}`;

export type PartKey = "presentation" | "experience" | "prolonger" | "";

/**
 * Les parties d'un module dans l'espace créateur : l'expérience principale, puis les autres expériences du module,
 * que l'on propose depuis « Pour aller plus loin ». « Pour prolonger » n'est plus un rangement (Laura, 30 nov. 2026) :
 * il n'apparaît que s'il reste une expérience rangée là dans Notion, comme l'ancienne fiche Présentation.
 */
export const PART_GROUPS: { key: PartKey; label: string; hint: string }[] = [
  { key: "presentation", label: "Présentation", hint: "Le texte d’ouverture : il s’écrit dans la fiche de l’expérience principale, rubrique Présentation." },
  { key: "experience", label: "L’expérience", hint: "L’expérience principale, en grand au centre du module." },
  { key: "prolonger", label: "Pour prolonger (ancien rangement)", hint: "Glissez-les dans « Autres expériences du module », puis proposez-les depuis « Pour aller plus loin »." },
  { key: "", label: "Autres expériences du module", hint: "Proposez-les au membre depuis « Pour aller plus loin » d’une expérience." },
];
export const partLabel = (k: string) => PART_GROUPS.find((g) => g.key === k)?.label ?? "Autres expériences du module";
/** Toujours visibles : l'expérience principale et les autres. Les anciens rangements, seulement s'il y reste une expérience. */
export const shownPart = (g: { key: PartKey; lessons: unknown[] }) => g.key === "experience" || g.key === "" || g.lessons.length > 0;
