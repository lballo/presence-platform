/** Mon parcours en expériences : les couleurs des trois axes de la méthode et quelques textes partagés. */
// Quatre axes depuis le 30 nov. 2026 : Singularité (SI1, SI3…) s'ajoute entre Souveraineté et Expression
export const AXIS_COLOR: Record<string, string> = { Enracinement: "#7A5A3A", "Souveraineté": "#A92B2A", "Singularité": "#6B4E7A", Expression: "#8A6D3B" };
export const AXES = Object.keys(AXIS_COLOR);
export const axisColor = (axis?: string | null) => (axis && AXIS_COLOR[axis]) || "var(--p-gold)";

type Mod = { axis: string; title: string } | null;

/** « Enracinement · Identifier ses valeurs » : ce qui est connu, dans cet ordre. Jamais le code du module (E3…), qui ne concerne pas les clients. */
export const moduleLine = (m: Mod) => (m ? [m.axis, m.title].filter(Boolean).join(" · ") : "");

/** « Prise de parole · Niveau 1 — Prendre la parole avec aisance » : le surtitre et le titre. */
export function splitTitle(title: string): { eyebrow: string; title: string } {
  const [head, ...rest] = title.split(/\s+[—–]\s+/);
  return rest.length ? { eyebrow: head, title: rest.join(" — ") } : { eyebrow: "", title };
}

/** « Le 4 décembre » pour une date de séance prévue. */
export const sessionDay = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "Europe/Paris" }) : "";

/** Quand s'ouvre une brique à venir, avec les mots du parcours. */
export function opensLine(mode: "seance" | "precedente" | "semaine" | "complet", afterSession: number | null, on: Date | string | null | undefined) {
  if (mode === "precedente") return "S’ouvre quand vous aurez vécu la précédente";
  const day = sessionDay(on);
  if (mode === "seance") return `S’ouvre après votre séance ${afterSession ?? ""}${day ? `, le ${day}` : ""}`;
  return day ? `S’ouvre le ${day}` : "S’ouvre bientôt";
}

/**
 * « Retour à l'expérience » depuis une page à part : on revient à l'étape d'où l'on vient (demande de Laura, 29 nov. 2026).
 * Une expérience principale ramène à « L'expérience » ; un exercice, un défi ou une expérience sans place ramène à « Pour prolonger ».
 */
export const lessonBackHref = (moduleId: number | string, part?: string | null) => `/parcours/experiences/${moduleId}/${part === "experience" ? "experience" : "prolonger"}`;
