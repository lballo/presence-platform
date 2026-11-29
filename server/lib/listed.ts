import { and, eq, gt, isNotNull, isNull, ne, or } from "drizzle-orm";
import { members } from "../../db/schema";

/** Annuaire et matching : comptes actifs, invitation acceptée, accès en cours, dans le réseau (pas un accès « individuel »). */
export const isListed = () =>
  and(eq(members.status, "actif"), isNotNull(members.onboardingCompletedAt), or(isNull(members.accessEndsAt), gt(members.accessEndsAt, new Date())),
    or(ne(members.accessType, "individuel"), eq(members.role, "administrateur")));
