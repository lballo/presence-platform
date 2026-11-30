/**
 * Les exercices intégrés de Présence (/parcours/exercices/…), tels qu'on les choisit dans une expérience : ceux écrits
 * dans le code (server/exercises), puis ceux importés depuis le Studio (un fichier HTML, table « exercises »).
 * Les importés sont gardés en mémoire une minute ; `loadExercises()` les relit, les fonctions de lecture restent immédiates.
 */
export const EXERCISE_LIST = [
  { key: "constellation", title: "Ma constellation de valeurs" },
] as const;

export type ExerciseChoice = string;
export type ExerciseEntry = { key: string; title: string; imported: boolean };

let imported: { key: string; title: string }[] = [];
let loadedAt = 0;

/** Relit les exercices importés (au plus une fois par minute, sauf `force`). Sans base de données, rien ne change. */
export async function loadExercises(force = false): Promise<void> {
  if (!force && Date.now() - loadedAt < 60_000) return;
  try {
    const { getDb } = await import("../queries/connection");
    const { importedExercises } = await import("../../db/schema");
    imported = (await getDb().select({ key: importedExercises.key, title: importedExercises.title }).from(importedExercises)).map((r) => ({ key: r.key, title: r.title }));
    loadedAt = Date.now();
  } catch { /* la liste du code suffit */ }
}

/** Tous les exercices : ceux du code d'abord, puis les importés. */
export const allExercises = (): ExerciseEntry[] => [
  ...EXERCISE_LIST.map((x) => ({ key: x.key as string, title: x.title as string, imported: false })),
  ...imported.filter((x) => !EXERCISE_LIST.some((c) => c.key === x.key)).map((x) => ({ ...x, imported: true })),
];

/** « Ma constellation de valeurs » (Notion) → constellation. Inconnu : aucun exercice. */
export const exerciseKeyOfTitle = (title: string) => allExercises().find((x) => x.title.toLowerCase() === title.trim().toLowerCase() || x.key === title.trim().toLowerCase())?.key ?? "";
export const exerciseTitleOf = (key: string) => allExercises().find((x) => x.key === key)?.title ?? "";
