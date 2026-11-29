import { trpc } from "@/providers/trpc";

/** Les rubriques du réseau : fermées à un accès « individuel » (espace personnel seul). */
export const NETWORK_PATHS = ["/evenements", "/talk-show", "/forum", "/membres", "/ruches", "/messages", "/matching", "/gestion/evenements", "/e/"];
export const isNetworkPath = (to: string) => NETWORK_PATHS.some((p) => to === p || to.startsWith(p.endsWith("/") ? p : `${p}/`));

/**
 * Ce membre est-il dans le réseau ? Un accès « individuel » (coaching, Mon parcours, son profil) n'y est pas ;
 * un administrateur l'est toujours. Indéfini pendant le chargement. La décision reste celle du serveur (inNetwork).
 */
export function useInNetwork(): boolean | undefined {
  const me = trpc.members.me.useQuery().data;
  if (!me) return undefined;
  return me.memberRole === "administrateur" || me.accessType !== "individuel";
}
