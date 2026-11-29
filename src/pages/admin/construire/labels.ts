export const STATUS_LABEL = { brouillon: "Brouillon", relecture: "En relecture", publie: "Publié" } as const;
export const COURSE_STATUS_LABEL = { brouillon: "Brouillon", relecture: "En relecture", publie: "Publiée" } as const;
export const statusTone = (s: keyof typeof STATUS_LABEL) => (s === "publie" ? ("ok" as const) : s === "relecture" ? ("wait" as const) : ("calm" as const));
export const PUBLIC_LABEL = { tous: "Tous les membres", attribution: "Sur attribution" } as const;
export const RHYTHM_LABEL = { hebdo: "Un module par semaine", complet: "Accès complet" } as const;
export const LESSON_STATUS_LABEL = COURSE_STATUS_LABEL;
export const notionUrl = (id: string) => `https://www.notion.so/${id.replace(/-/g, "")}`;

export type PartKey = "presentation" | "experience" | "prolonger" | "";

/** Les trois parties d'une brique, dans l'ordre où la personne les vit. */
export const PART_GROUPS: { key: PartKey; label: string; hint: string }[] = [
  { key: "presentation", label: "Présentation", hint: "Le texte d’ouverture : il s’écrit dans la fiche de l’expérience principale, rubrique Présentation." },
  { key: "experience", label: "L’expérience", hint: "L’expérience principale, en grand au centre de la brique." },
  { key: "prolonger", label: "Pour prolonger", hint: "Les autres expériences proposées pour faire vivre la brique." },
  { key: "", label: "Sans partie", hint: "S’affichent en liste, à la fin de la brique. Glissez-les dans une partie." },
];
export const partLabel = (k: string) => PART_GROUPS.find((g) => g.key === k)?.label ?? "Sans partie";
