import { and, desc, eq, gt } from "drizzle-orm";
import { getDb } from "../queries/connection";
import { emailSends, workflows, type Course, type Member } from "../../db/schema";
import { logActivity } from "./activity";
import { memberPaths } from "./experiencePath";
import { EMAIL_CATEGORIES, emailReady, fillTemplate, renderEmail, sendEmail, unsubscribePage, wantsEmail, type EmailCategory } from "./email";
import { env } from "./env";
import { accountBlock } from "./permissions";

const DAY = 86400000;

export const SKIP_LABEL: Record<string, string> = {
  sans_cle: "L’envoi d’e-mails n’est pas encore configuré",
  sans_adresse: "Pas d’adresse e-mail",
  compte_inactif: "Compte inactif",
  desinscrit: "S’est désinscrit·e de ces e-mails",
  deja_relance: "Déjà relancé·e dans les dernières 24 heures",
  a_jour: "À jour : rien à relancer",
  erreur: "L’envoi a échoué",
};

export type SendOutcome = { status: "envoye" | "ignore" | "echec"; reason: string };
type Kind = "manuel" | "auto" | "essai";

/** Un e-mail à un membre : ses préférences d'abord, puis l'envoi, et une trace dans tous les cas. */
export async function sendMemberEmail(member: Member, m: { category: EmailCategory; kind: Kind; template: string; subject: string; body: string; cta?: { label: string; href: string }; courseId?: number; moduleId?: number | null; lessonId?: number | null; sentBy?: number; activity?: string }): Promise<SendOutcome> {
  const db = getDb();
  const log = async (status: SendOutcome["status"], reason: string, providerId = "") => {
    await db.insert(emailSends).values({ memberId: member.id, category: m.category, kind: m.kind, template: m.template, courseId: m.courseId ?? null, moduleId: m.moduleId ?? null, lessonId: m.lessonId ?? null, subject: m.subject.slice(0, 300), status, reason, providerId, sentBy: m.sentBy ?? null });
    return { status, reason };
  };
  if (!emailReady()) return log("ignore", "sans_cle");
  if (!member.email) return log("ignore", "sans_adresse");
  if (member.deletedAt || accountBlock(member) || !member.passwordChosenAt) return log("ignore", "compte_inactif");
  if (m.kind !== "essai" && !(await wantsEmail(member.id, m.category))) return log("ignore", "desinscrit");
  const rendered = renderEmail({ body: m.body, cta: m.cta, reason: `Vous recevez ce message au titre de : ${EMAIL_CATEGORIES[m.category].label.toLowerCase()}.`, unsubscribeUrl: unsubscribePage(member.id, m.category) });
  try {
    const id = await sendEmail({ to: member.email, subject: m.subject, ...rendered, memberId: member.id, category: m.category });
    if (m.activity) await logActivity(member.id, "relance_email", { courseId: m.courseId, moduleId: m.moduleId, lessonId: m.lessonId, label: m.activity });
    return log("envoye", "", id);
  } catch (e) {
    console.error("Envoi d'e-mail :", e instanceof Error ? e.message : "erreur");
    return log("echec", "erreur");
  }
}

export type ReminderPlan = { template: "nouvelle_section" | "formation_pause"; moduleId: number | null; brick: string; lessonId: number | null; lessonTitle: string };

/** La page d'une brique. */
export const brickPath = (moduleId: number) => `/parcours/experiences/${moduleId}`;

/**
 * Quelle relance a du sens pour ce membre : la brique qui vient de s'ouvrir s'il n'y est pas encore allé,
 * sinon une invitation à reprendre la brique en cours. Rien s'il a vécu tout ce qui est ouvert.
 */
export async function reminderPlan(member: Pick<Member, "id" | "accessType" | "role">, courseId: number): Promise<ReminderPlan | null> {
  const path = (await memberPaths(member)).find((p) => p.courseId === courseId && p.started);
  if (!path?.current?.moduleId) return null;
  const b = path.current;
  if (b.state === "a_vivre" && b.position > 1) return { template: "nouvelle_section", moduleId: b.moduleId, brick: b.name, lessonId: null, lessonTitle: "" };
  const lesson = [...b.parts.presentation, ...b.parts.experience, ...b.parts.prolonger].find((l) => !l.done);
  return lesson ? { template: "formation_pause", moduleId: b.moduleId, brick: b.name, lessonId: lesson.id, lessonTitle: lesson.title } : null;
}

/** Une relance de parcours, manuelle ou automatique, avec les textes du modèle. */
export async function sendCourseReminder(member: Member, course: Pick<Course, "id" | "title">, plan: ReminderPlan, o: { kind: "manuel" | "auto"; sentBy?: number }): Promise<SendOutcome> {
  const db = getDb();
  // Jamais deux relances en 24 heures pour un même parcours
  const [recent] = await db.select({ id: emailSends.id }).from(emailSends).where(and(eq(emailSends.memberId, member.id), eq(emailSends.courseId, course.id), eq(emailSends.status, "envoye"), gt(emailSends.createdAt, new Date(Date.now() - DAY)))).orderBy(desc(emailSends.createdAt)).limit(1);
  if (recent) return { status: "ignore", reason: "deja_relance" };
  const [model] = await db.select().from(workflows).where(eq(workflows.key, plan.template)).limit(1);
  if (!model) return { status: "ignore", reason: "erreur" };
  // « section » et « lecon » restent compris dans les modèles écrits avant les briques
  const values = { prenom: member.firstName, brique: plan.brick, section: plan.brick, experience: plan.lessonTitle, lecon: plan.lessonTitle, formation: course.title };
  const path = plan.moduleId && plan.lessonId ? `${brickPath(plan.moduleId)}/${plan.lessonId}` : plan.moduleId ? brickPath(plan.moduleId) : "/parcours/formations";
  return sendMemberEmail(member, {
    category: "formations", kind: o.kind, template: plan.template, courseId: course.id, moduleId: plan.moduleId, lessonId: plan.lessonId, sentBy: o.sentBy,
    subject: fillTemplate(model.emailSubject, values), body: fillTemplate(model.emailBody, values),
    cta: { label: plan.template === "nouvelle_section" ? "Ouvrir mon expérience" : "Reprendre mon parcours", href: `${env.appUrl}${path}` },
    activity: `${model.name} · ${course.title}`,
  });
}
