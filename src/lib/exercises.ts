/** Le chemin d'un exercice de Présence, que le lien soit complet (https://…/parcours/exercices/x) ou relatif. */
export function exercisePath(url: string): string | null {
  const m = url.trim().match(/^(?:https?:\/\/[^/]+)?(\/parcours\/exercices\/[a-z0-9-]+)\/?(?:[?#].*)?$/i);
  return m ? m[1].toLowerCase() : null;
}
