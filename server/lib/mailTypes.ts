import { env } from "./env";
import { listPages, notionReady, updatePage, type NotionPage } from "./notion";
import { plainToRichText, richTextToPlain } from "./notionBlocks";

/**
 * « Mails types » (Notion, Réseau Présence) : les e-mails du parcours d'entrée, envoyés par n8n (Calendly, CRM, Stripe).
 * L'Espace créatrice les lit et en modifie l'objet, le corps et le statut ; Notion fait foi, n8n les relit au moment d'envoyer.
 */
export const MAIL_STATUSES = ["À relire", "Validé", "Désactivé"] as const;
export type MailStatus = (typeof MAIL_STATUSES)[number];

export type MailType = {
  pageId: string; editedAt: string; name: string; key: string; step: string; trigger: string; delayDays: number | null;
  sending: string; status: string; crmStep: string; variables: string[]; subject: string; body: string; order: number;
};

const prop = (p: NotionPage, name: string) => p.properties[name];
const text = (p: NotionPage, name: string) => { const v = prop(p, name); return richTextToPlain(v?.title ?? v?.rich_text); };
const choice = (p: NotionPage, name: string) => prop(p, name)?.select?.name ?? "";

export async function listMailTypes(): Promise<MailType[]> {
  if (!notionReady()) return [];
  const pages = await listPages(env.notionMails);
  return pages.map((p) => ({
    pageId: p.id, editedAt: p.last_edited_time, name: text(p, "Mail") || "Sans titre", key: text(p, "Clé"), step: choice(p, "Étape"), trigger: text(p, "Déclencheur"),
    delayDays: prop(p, "Délai (jours)")?.number ?? null, sending: choice(p, "Envoi"), status: choice(p, "Statut"), crmStep: choice(p, "Étape CRM"),
    variables: (prop(p, "Variables")?.multi_select ?? []).map((o) => o.name), subject: text(p, "Objet"), body: text(p, "Corps"), order: prop(p, "Ordre")?.number ?? 999,
  })).sort((a, b) => a.order - b.order);
}

/** Objet, corps et statut d'un mail type, écrits dans sa page Notion. */
export function writeMailType(pageId: string, m: { subject: string; body: string; status: MailStatus }) {
  return updatePage(pageId, { properties: { Objet: { rich_text: plainToRichText(m.subject) }, Corps: { rich_text: plainToRichText(m.body) }, Statut: { select: { name: m.status } } } });
}
