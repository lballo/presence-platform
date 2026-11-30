/** Les petites règles des pages formation (piliers, durées, adresses). */
/** Les piliers, dans l'ordre de la méthode, et leur fond (cartes, couvertures, vignettes). */
export const PILLARS = ["Enracinement", "Souveraineté", "Singularité", "Expression"] as const;
export const PILLAR_BG: Record<string, string> = { Enracinement: "#F4EFE9", "Souveraineté": "#211E1C", "Singularité": "#E9E1D8", Expression: "#FBF9F6" };
export const pillarBg = (axis?: string | null) => (axis && PILLAR_BG[axis]) || "#F4EFE9";
export const pillarDark = (axis?: string | null) => axis === "Souveraineté";
/** « 9 min », « 1 h 10 ». */
export const minutes = (n: number | null | undefined) => (!n ? "" : n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${n % 60 ? ` ${String(n % 60).padStart(2, "0")}` : ""}`);
export const formatLabel = (f: "classique" | "experience") => (f === "classique" ? "Vidéo" : "Expérience");
export const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
/** L'adresse d'une leçon, et d'une étape d'expérience. */
export const lessonUrl = (moduleId: number, lessonId: number, step?: "presentation" | "experience" | "retenir") =>
  `/parcours/modules/${moduleId}/lecons/${lessonId}${step && step !== "presentation" ? `/${step}` : ""}`;
