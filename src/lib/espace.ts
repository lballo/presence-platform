/** L'Espace créatrice : son menu et ses petites règles d'affichage. */
export const ESPACE_MENU: { to: string; label: string; end?: boolean }[] = [
  { to: "/admin/createur", label: "Tableau de bord", end: true },
  { to: "/admin/createur/contenus", label: "Formations et modules" },
  { to: "/admin/createur/ressources", label: "Ressources" },
  { to: "/admin/createur/tests", label: "Catalogue de tests" },
  { to: "/admin/createur/commentaires", label: "Commentaires" },
  { to: "/admin/createur/relances", label: "E-mails automatiques" },
  { to: "/admin/createur/ventes", label: "Ventes" },
  { to: "/admin/createur/reglages", label: "Réglages" },
];

/** « il y a 5 min », « il y a 2 h », « hier ». */
export function since(d: Date | string | null | undefined) {
  if (!d) return "";
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return "à l’instant";
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  if (s < 172800) return "hier";
  return `il y a ${Math.round(s / 86400)} jours`;
}

