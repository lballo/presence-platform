import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import type { AnswerBook, ModuleAnswers } from "./answers";

/**
 * Le PDF « Mes réponses » : sobre, aux couleurs de Présence (logo, rouge, Cormorant pour les titres, Plus Jakarta
 * pour le texte, couleur de l'axe pour chaque expérience du chemin, jamais le code d'un module). Il est construit
 * à partir d'un modèle (`answersPdfModel`) qui ne contient que les réponses déjà rangées pour la personne connectée.
 */

const C = { accent: "#A92B2A", ink: "#141211", ink2: "#5C5856", line: "#E4DED8" };
const AXIS: Record<string, string> = { Enracinement: "#7A5A3A", "Souveraineté": "#A92B2A", "Singularité": "#6B4E7A", Expression: "#8A6D3B" };

export type PdfItem =
  | { t: "formation"; text: string }
  | { t: "others" }
  | { t: "module"; text: string; axis: string }
  | { t: "experience"; text: string; updatedAt: Date }
  | { t: "question"; text: string }
  | { t: "answer"; text: string };

export type PdfInput = { person: string; date: Date; book: AnswerBook; scope?: string };

const longDate = (d: Date) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" }).format(d).replace(/^1 /, "1er ");
const isoDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Europe/Paris" }).format(d);
// Les polices n'ont pas d'émojis : ils sont retirés plutôt que remplacés par des carrés
// Espaces insécables de la typographie française : « et » ne restent jamais seuls en bout de ligne
const clean = (s: string) => s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").replace(/\r\n?/g, "\n").replace(/« /g, "«\u00A0").replace(/ ([»?!:;])/g, "\u00A0$1").trim();
// Sans ligatures : le texte copié depuis le PDF reste exact (« fin », pas « fn »)
const PLAIN = { features: { liga: false, clig: false } as unknown as PDFKit.Mixins.OpenTypeFeatures[] };

/** Accents retirés, mots reliés par des tirets : « L’expérience de la constellation » → « L-experience-de-la-constellation ». */
export const fileSlug = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "Presence";

export const answersFileName = (firstName: string, date: Date, scope?: string) =>
  `Mes-reponses-Presence-${fileSlug(firstName)}${scope ? `-${fileSlug(scope)}` : ""}-${isoDay(date)}.pdf`;

/** Ce que le PDF écrit, dans l'ordre : rien d'autre que le livre de réponses reçu. */
export function answersPdfModel(book: AnswerBook): PdfItem[] {
  const mod = (m: ModuleAnswers): PdfItem[] => [
    { t: "module", text: clean(m.name), axis: m.axis },
    ...m.experiences.flatMap((e): PdfItem[] => [
      { t: "experience", text: clean(e.title), updatedAt: e.updatedAt },
      ...e.answers.flatMap((a): PdfItem[] => (a.answer?.trim() ? [{ t: "question", text: clean(a.question) }, { t: "answer", text: clean(a.answer) }] : [])),
    ]),
  ];
  return [
    ...book.formations.flatMap((f): PdfItem[] => [{ t: "formation", text: clean(f.title) }, ...f.modules.flatMap(mod)]),
    ...(book.others.length ? [{ t: "others" } as PdfItem, ...book.others.flatMap(mod)] : []),
  ];
}

/** Un fichier du projet (polices, logo), en local comme sur le serveur (dist/boot.js). */
function asset(rel: string): string | null {
  for (const base of [process.cwd(), path.resolve(import.meta.dirname, ".."), path.resolve(import.meta.dirname, "../..")]) {
    const p = path.join(base, rel);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const FONTS = {
  serif: "node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-600-normal.woff",
  serifItalic: "node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-500-italic.woff",
  sans: "node_modules/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-400-normal.woff",
  sansBold: "node_modules/@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-600-normal.woff",
};
const FALLBACK = { serif: "Times-Bold", serifItalic: "Times-Italic", sans: "Helvetica", sansBold: "Helvetica-Bold" };

export function answersPdf({ person, date, book, scope }: PdfInput): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margins: { top: 60, bottom: 72, left: 64, right: 64 }, bufferPages: true, lang: "fr-FR", info: { Title: scope ? `Mes réponses · ${scope}` : "Mes réponses · Présence", Author: "Présence" } });
  const done = new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (const [name, rel] of Object.entries(FONTS)) {
    const file = asset(rel);
    doc.registerFont(name, file ?? FALLBACK[name as keyof typeof FONTS]);
  }
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const room = (h: number) => { if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage(); };
  const write = (font: string, size: number, color: string, text: string, o: PDFKit.Mixins.TextOptions = {}) => doc.font(font).fontSize(size).fillColor(color).text(text, left, doc.y, { width, ...PLAIN, ...o });

  // En-tête
  const logo = asset("public/logo-presence.png");
  if (logo) { doc.image(logo, left, doc.y, { width: 104 }); doc.y += 104 * (178 / 600) + 22; }
  write("serif", 34, C.ink, "Mes réponses", { lineGap: 0 });
  if (scope) write("serifItalic", 19, C.accent, scope);
  doc.moveDown(0.35);
  write("sans", 10, C.ink2, `${person} · Téléchargé le ${longDate(date)}`);
  doc.moveDown(0.6);
  doc.moveTo(left, doc.y).lineTo(left + 44, doc.y).lineWidth(1.5).strokeColor(C.accent).stroke();
  doc.moveDown(0.8);
  write("sans", 9.5, C.ink2, "Ce document est personnel : il rassemble ce que vous avez écrit dans vos expériences Présence, pour l’apporter en séance si vous le souhaitez.", { lineGap: 2 });
  doc.moveDown(1.4);

  let firstExperience = true;
  for (const item of answersPdfModel(book)) {
    switch (item.t) {
      case "formation":
      case "others":
        room(110);
        doc.moveDown(0.6);
        write("sansBold", 8, C.accent, item.t === "others" ? "HORS DE VOTRE PARCOURS" : "PARCOURS", { characterSpacing: 1.4 });
        doc.moveDown(0.25);
        write("serif", 23, C.ink, item.t === "others" ? "Autres réponses" : item.text, { lineGap: 1 });
        doc.moveDown(0.5);
        firstExperience = true;
        break;
      case "module": {
        room(100);
        doc.moveDown(0.5);
        const color = AXIS[item.axis] ?? C.accent;
        if (item.axis) {
          const y = doc.y;
          doc.rect(left, y + 1.5, 6, 6).fill(color);
          doc.font("sansBold").fontSize(7.5).fillColor(color).text(item.axis.toUpperCase(), left + 12, y, { width: width - 12, characterSpacing: 1.2, ...PLAIN });
          doc.moveDown(0.2);
        }
        write("serif", 18, C.ink, item.text, { lineGap: 1 });
        doc.moveDown(0.35);
        firstExperience = true;
        break;
      }
      case "experience":
        room(80);
        if (!firstExperience) { doc.moveDown(0.3); doc.moveTo(left, doc.y).lineTo(left + width, doc.y).lineWidth(0.5).strokeColor(C.line).stroke(); doc.moveDown(0.7); }
        firstExperience = false;
        write("sansBold", 11.5, C.ink, item.text);
        doc.moveDown(0.1);
        write("sans", 8.5, C.ink2, `Modifiée le ${longDate(item.updatedAt)}`);
        doc.moveDown(0.6);
        break;
      case "question":
        room(44);
        write("sansBold", 9.5, C.ink2, item.text, { lineGap: 1.5 });
        doc.moveDown(0.25);
        break;
      case "answer":
        write("sans", 10.5, C.ink, item.text, { lineGap: 3.5 });
        doc.moveDown(0.8);
        break;
    }
  }

  // Pied de page sur chaque page, une fois le nombre de pages connu
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font("sans").fontSize(8.5).fillColor(C.ink2).text(`Document personnel · page ${i - range.start + 1} sur ${range.count}`, left, doc.page.height - 42, { width, align: "center", lineBreak: false, ...PLAIN });
    doc.page.margins.bottom = bottom;
  }
  doc.end();
  return done;
}
