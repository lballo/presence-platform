/**
 * « Ma vie dans la ruche » : les rangs gagnés avec le miel (maquette de Laura, 29 nov. 2026).
 * La Reine mère n'est pas un palier de miel : c'est un titre d'honneur, remis par Laura.
 */
export type HiveRank = { name: string; min: number | null; role: string };

// Les rôles de Laura (29 nov. 2026), écrits pour suivre « pour devenir … » : « Nourricière, qui aide les autres… »
export const HIVE_RANKS: readonly HiveRank[] = [
  { name: "Butineuse", min: 0, role: "qui arrive, explore et fait son parcours d’accueil" },
  { name: "Bâtisseuse", min: 100, role: "qui complète son profil et publie ses premières contributions" },
  { name: "Nourricière", min: 250, role: "qui aide les autres dans l’entraide et les retours vidéo" },
  { name: "Éclaireuse", min: 500, role: "qui propose des événements, des talks, fonde ou anime une ruche" },
  { name: "Gardien·ne du temple", min: 1000, role: "fidèle, qui accueille les nouveaux et transmet" },
  { name: "Reine mère", min: null, role: "le sommet" },
];

/** Où en est la personne : son rang, le suivant, ce qu'il manque, et l'avancée entre les deux (en %). */
export function hiveLevel(total: number, ranks: readonly HiveRank[] = HIVE_RANKS) {
  const steps = ranks.filter((r): r is HiveRank & { min: number } => r.min !== null).sort((a, b) => a.min - b.min);
  const miel = Math.max(0, Math.floor(total));
  let index = 0;
  for (let i = 0; i < steps.length; i++) if (miel >= steps[i].min) index = i;
  const current = steps[index];
  const next = steps[index + 1] ?? null;
  const toNext = next ? next.min - miel : 0;
  const pct = next ? Math.round(((miel - current.min) / (next.min - current.min)) * 100) : 100;
  return { current, next, toNext, pct, rank: ranks.indexOf(current) };
}
