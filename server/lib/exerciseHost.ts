import { createHmac, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { getDb } from "../queries/connection";
import { exerciseStates, importedExercises } from "../../db/schema";
import { downloadBuffer } from "./storage";
import { env } from "./env";
import { open, seal } from "./privateBox";
import { TEST_CSP } from "./testHost";

/**
 * Les exercices intégrés à Présence : des pages HTML écrites pour un navigateur ordinaire (elles gardent
 * leurs réponses dans le stockage du navigateur), servies comme les tests, isolées par les mêmes en-têtes.
 * Ici, ce stockage devient celui du membre : le serveur y place ses réponses enregistrées avant que la
 * page ne démarre, et la page renvoie chaque modification à Présence, qui la chiffre pour lui seul.
 */
export const EXERCISES = {
  constellation: { title: "Ma constellation de valeurs", file: "constellation.html", storageKey: "presence.constellation.v1" },
} as const;
/** Un exercice : ceux du code (EXERCISES) ou ceux importés depuis le Studio (table « exercises »). */
export type ExerciseKey = string;
export const isExerciseKey = (k: string): k is keyof typeof EXERCISES => Object.prototype.hasOwnProperty.call(EXERCISES, k);

/** Un exercice importé depuis le Studio : son titre et son fichier HTML dans notre stockage. */
async function importedExercise(key: string) {
  if (!/^[a-z0-9-]{1,40}$/.test(key)) return null;
  const [row] = await getDb().select().from(importedExercises).where(eq(importedExercises.key, key)).limit(1);
  return row ?? null;
}

/** Le titre d'un exercice, ou null s'il n'existe pas. */
export async function exerciseTitle(key: string): Promise<string | null> {
  if (isExerciseKey(key)) return EXERCISES[key].title;
  return (await importedExercise(key))?.title ?? null;
}

/** Un fichier remplacé : la page en mémoire est oubliée. */
export const forgetExercisePage = (key: string) => { pages.delete(key); };

/** Ce qu'un exercice peut garder : quelques clés, 500 Ko en tout. */
export const MAX_STATE_BYTES = 500_000;

const LIFETIME_MS = 8 * 60 * 60 * 1000;
const sign = (body: string) => createHmac("sha256", env.privateDataKey).update(`exercise-html:${body}`).digest("base64url");

export function exerciseSrc(key: ExerciseKey, memberId: number): string | null {
  if (!env.privateDataKey) return null;
  const body = `${key}.${memberId}.${Date.now() + LIFETIME_MS}`;
  return `/api/exercice-html/${key}?t=${encodeURIComponent(`${body}.${sign(body)}`)}`;
}

export function readExerciseToken(token: string | undefined, key: string): number | null {
  if (!token || !env.privateDataKey) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [k, memberId, exp, signature] = parts;
  const want = Buffer.from(sign(`${k}.${memberId}.${exp}`));
  const got = Buffer.from(signature);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  if (k !== key || !(Number(exp) > Date.now()) || !Number.isInteger(Number(memberId))) return null;
  return Number(memberId);
}

/* Les pages sont dans server/exercises, à côté du code (en production : dist/../server/exercises) ; un exercice importé vient du stockage. */
const pages = new Map<string, string>();
async function page(key: ExerciseKey): Promise<string | null> {
  const hit = pages.get(key);
  if (hit) return hit;
  if (!isExerciseKey(key)) {
    const row = await importedExercise(key);
    const data = row ? await downloadBuffer("testFile", row.htmlPath) : null;
    if (!data) return null;
    const html = data.toString("utf8");
    pages.set(key, html);
    return html;
  }
  for (const dir of [path.resolve(import.meta.dirname, "../exercises"), path.resolve(import.meta.dirname, "../server/exercises"), path.resolve(process.cwd(), "server/exercises")]) {
    try {
      const html = fs.readFileSync(path.join(dir, EXERCISES[key].file), "utf8");
      pages.set(key, html);
      return html;
    } catch { /* dossier suivant */ }
  }
  return null;
}

/** Les réponses enregistrées d'un membre pour un exercice : clé du stockage → valeur. */
export async function exerciseItems(memberId: number, key: ExerciseKey): Promise<{ items: Record<string, string>; updatedAt: Date | null }> {
  const [row] = await getDb().select().from(exerciseStates).where(and(eq(exerciseStates.memberId, memberId), eq(exerciseStates.key, key))).limit(1);
  if (!row) return { items: {}, updatedAt: null };
  const plain = open(memberId, row.stateEnc);
  if (!plain) return { items: {}, updatedAt: row.updatedAt };
  try {
    const data = JSON.parse(plain) as unknown;
    if (!data || typeof data !== "object" || Array.isArray(data)) return { items: {}, updatedAt: row.updatedAt };
    const items: Record<string, string> = {};
    for (const [k, v] of Object.entries(data)) if (typeof v === "string") items[k] = v;
    return { items, updatedAt: row.updatedAt };
  } catch {
    return { items: {}, updatedAt: row.updatedAt };
  }
}

/**
 * Enregistre tout le stockage de l'exercice. `base` est la version que la page a reçue (null si elle
 * partait de rien) : si une version plus récente a été enregistrée entre-temps (un autre onglet, un
 * autre appareil), rien n'est écrasé et l'appelant le dit (« conflict »).
 */
export async function saveExerciseItems(memberId: number, key: ExerciseKey, items: Record<string, string>, base: Date | null): Promise<{ updatedAt: Date } | "conflict"> {
  const db = getDb();
  const [row] = await db.select({ updatedAt: exerciseStates.updatedAt }).from(exerciseStates).where(and(eq(exerciseStates.memberId, memberId), eq(exerciseStates.key, key))).limit(1);
  if (row && (!base || row.updatedAt.getTime() > base.getTime())) return "conflict";
  const stateEnc = seal(memberId, JSON.stringify(items));
  const updatedAt = new Date(); // à la milliseconde, comme la version que la page renverra
  await db.insert(exerciseStates).values({ memberId, key, stateEnc, updatedAt })
    .onConflictDoUpdate({ target: [exerciseStates.memberId, exerciseStates.key], set: { stateEnc, updatedAt } });
  return { updatedAt };
}

/**
 * Placé avant tout le code de l'exercice : un stockage du navigateur déjà rempli des réponses du membre.
 * Chaque modification est renvoyée aussitôt à la page Présence qui l'affiche (c'est elle qui regroupe
 * les envois), et la page dit en retour si l'enregistrement a réussi : l'exercice l'affiche dans son
 * élément #savestate, s'il en a un. Le JSON est échappé pour ne jamais fermer la balise script.
 */
export function bridge(key: ExerciseKey, items: Record<string, string>): string {
  const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `<script>(function(){
var d=${json(items)},K=${json(key)};
function send(){parent.postMessage({type:"presence:exercise-storage",exercise:K,items:d},"*")}
var s={getItem:function(k){return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[k]=String(v);send()},removeItem:function(k){delete d[k];send()},clear:function(){d={};send()},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}};
Object.defineProperty(window,"localStorage",{value:s,configurable:true});
addEventListener("message",function(e){if(e.source!==parent||!e.data||typeof e.data.text!=="string")return;if(e.data.type!=="presence:exercise-saved"&&e.data.type!=="presence:exercise-failed")return;var el=document.getElementById("savestate");if(el)el.textContent=e.data.text});
})();</script>`;
}

export function withBridge(html: string, script: string): string {
  const at = html.match(/<head[^>]*>/i) ?? html.match(/<html[^>]*>/i);
  if (!at || at.index === undefined) return script + html;
  const end = at.index + at[0].length;
  return html.slice(0, end) + script + html.slice(end);
}

const HEADERS = { "Content-Security-Policy": TEST_CSP, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "private, no-store" };
const refuse = (status: number, text: string) => new Response(text, { status, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

export async function serveExercise(key: string, token: string | undefined): Promise<Response> {
  if (!(await exerciseTitle(key))) return refuse(404, "Cet exercice n’existe pas.");
  const memberId = readExerciseToken(token, key);
  if (memberId === null) return refuse(403, "Ce lien n’est plus valable. Rouvrez l’exercice depuis Mon parcours.");
  const html = await page(key);
  if (!html) return refuse(404, "Cet exercice est introuvable.");
  const { items } = await exerciseItems(memberId, key);
  return new Response(withBridge(html, bridge(key, items)), { status: 200, headers: { ...HEADERS, "Content-Type": "text/html; charset=utf-8" } });
}

/* ── Ce que le tableau de bord montre de la constellation ───────────────── */

export type ValueCard = { name: string; importance: number; meaning: string; need: string; action: string };

/** Les valeurs les plus importantes, et les besoins nommés (« De quoi aurais-je besoin ? »). */
export function constellationSummary(raw: string | undefined): { values: ValueCard[]; total: number } {
  if (!raw) return { values: [], total: 0 };
  try {
    const d = JSON.parse(raw) as { values?: unknown };
    if (!Array.isArray(d.values)) return { values: [], total: 0 };
    const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
    const values = d.values
      .filter((v): v is Record<string, unknown> => !!v && typeof v === "object")
      .map((v) => {
        const answers = (v.answers && typeof v.answers === "object" ? v.answers : {}) as Record<string, unknown>;
        const importance = Number(v.importance);
        return {
          name: str(v.name, 40) || "Valeur sans nom",
          importance: Number.isFinite(importance) ? Math.max(1, Math.min(10, Math.round(importance))) : 5,
          meaning: str(answers.a1, 400),
          need: str(answers.g2, 400),
          action: str(v.action, 200),
        };
      })
      .sort((a, b) => b.importance - a.importance);
    return { values, total: values.length };
  } catch {
    return { values: [], total: 0 };
  }
}
