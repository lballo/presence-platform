import { and, eq } from "drizzle-orm";
import { getDb } from "../queries/connection";
import { courseEnrollments, memberActivity } from "../../db/schema";

/** Le journal d'activité : ce qui s'est passé, jamais ce que le membre a écrit. */
export const ACTIVITY_LABEL: Record<string, string> = {
  formation_commencee: "Parcours commencé",
  lecon_ouverte: "Expérience ouverte",
  lecon_terminee: "Expérience terminée",
  brique_vecue: "Expérience vécue",
  test_passe: "Test passé",
  coaching_marque: "Réponse marquée pour le coaching",
  defi_releve: "Défi relevé",
  formation_terminee: "Parcours terminé",
  formation_en_pause: "Parcours en pause depuis 14 jours",
  brique_disponible: "Nouvelle expérience disponible",
  memoire_maj: "Mémoire du coach mise à jour",
  acces_complet_donne: "Accès complet donné",
  acces_complet_retire: "Accès complet retiré",
  relance_email: "Relance envoyée par e-mail",
};

export async function logActivity(memberId: number, type: keyof typeof ACTIVITY_LABEL, info: { courseId?: number | null; moduleId?: number | null; lessonId?: number | null; label?: string } = {}) {
  await getDb().insert(memberActivity).values({ memberId, type, courseId: info.courseId ?? null, moduleId: info.moduleId ?? null, lessonId: info.lessonId ?? null, label: info.label ?? "" });
}

/** Le membre avance : la relance « formation en pause » repart de zéro. */
export async function touchEnrollment(memberId: number, courseId: number) {
  await getDb().update(courseEnrollments).set({ lastActivityAt: new Date() }).where(and(eq(courseEnrollments.memberId, memberId), eq(courseEnrollments.courseId, courseId)));
}
