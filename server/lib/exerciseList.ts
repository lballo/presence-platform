/** Les exercices intégrés de Présence (/parcours/exercices/…), tels qu'on les choisit dans une expérience. */
export const EXERCISE_LIST = [
  { key: "constellation", title: "Ma constellation de valeurs" },
] as const;

export type ExerciseChoice = (typeof EXERCISE_LIST)[number]["key"];

/** « Ma constellation de valeurs » (Notion) → constellation. Inconnu : aucun exercice. */
export const exerciseKeyOfTitle = (title: string) => EXERCISE_LIST.find((x) => x.title.toLowerCase() === title.trim().toLowerCase() || x.key === title.trim().toLowerCase())?.key ?? "";
export const exerciseTitleOf = (key: string) => EXERCISE_LIST.find((x) => x.key === key)?.title ?? "";
