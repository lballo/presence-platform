import { randomUUID } from "node:crypto";
import { env } from "./env";
import { storageReady, uploadBuffer } from "./storage";

/**
 * Les images du Studio venues d'ailleurs que l'ordinateur (Laura, 1er déc. 2026).
 *
 * Unsplash : ses règles d'API demandent d'afficher la photo depuis Unsplash (lien « hotlink », paramètre ixid gardé),
 * de prévenir Unsplash quand une photo est choisie (download_location) et de créditer le photographe avec un lien.
 * La photo n'est donc pas recopiée chez nous. L'API n'offre pas de filtre des images générées par IA : Laura choisit.
 *
 * Une adresse (GitHub, un site) : l'image est téléchargée puis recopiée dans notre stockage, elle ne dépend plus de sa source.
 */
export const unsplashReady = () => !!env.unsplashAccessKey;
const UTM = "utm_source=presence&utm_medium=referral";

export type UnsplashPhoto = { id: string; url: string; thumb: string; alt: string; author: string; username: string; profile: string; downloadLocation: string; width: number; height: number };

export async function unsplashSearch(query: string, page: number): Promise<{ photos: UnsplashPhoto[]; totalPages: number }> {
  const q = new URLSearchParams({ query, page: String(page), per_page: "24", content_filter: "high" });
  const res = await fetch(`https://api.unsplash.com/search/photos?${q}`, { headers: { Authorization: `Client-ID ${env.unsplashAccessKey}`, "Accept-Version": "v1" }, signal: AbortSignal.timeout(12000) });
  if (res.status === 401) throw new Error("La clé Unsplash est refusée : vérifiez UNSPLASH_ACCESS_KEY sur Render.");
  if (res.status === 403) throw new Error("Unsplash limite les recherches à 50 par heure pour une application en démonstration : réessayez dans un moment.");
  if (!res.ok) throw new Error(`Unsplash ne répond pas (${res.status}).`);
  type Raw = { id: string; width: number; height: number; alt_description: string | null; description: string | null; urls: { regular: string; small: string }; links: { download_location: string }; user: { name: string; username: string } };
  const data = (await res.json()) as { results: Raw[]; total_pages: number };
  return {
    totalPages: data.total_pages,
    photos: data.results.map((p) => ({
      id: p.id, url: p.urls.regular, thumb: p.urls.small, alt: p.alt_description ?? p.description ?? "", width: p.width, height: p.height,
      author: p.user.name, username: p.user.username, profile: `https://unsplash.com/@${p.user.username}?${UTM}`, downloadLocation: p.links.download_location,
    })),
  };
}

/** Une photo servie par Unsplash (images.unsplash.com), telle que la recherche la renvoie. */
export function isUnsplashPhoto(url: string): boolean {
  try { const u = new URL(url); return u.protocol === "https:" && u.hostname === "images.unsplash.com"; } catch { return false; }
}

/** Une photo choisie : Unsplash en est prévenu, comme ses règles le demandent. */
export async function unsplashChosen(downloadLocation: string): Promise<void> {
  const u = new URL(downloadLocation);
  if (u.protocol !== "https:" || u.hostname !== "api.unsplash.com") throw new Error("Adresse Unsplash inattendue.");
  await fetch(u, { headers: { Authorization: `Client-ID ${env.unsplashAccessKey}`, "Accept-Version": "v1" }, signal: AbortSignal.timeout(12000) }).catch(() => undefined);
}

/** Une page GitHub d'image (…/blob/…) devient son fichier brut (raw.githubusercontent.com). */
export function rawImageUrl(input: string): string {
  const u = new URL(input.trim());
  if (u.hostname === "github.com") {
    const m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/);
    if (m) return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`;
  }
  return u.toString();
}

const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
const MAX = 10 * 1024 * 1024;

/** Télécharge une image publique et la recopie dans notre stockage. */
export async function copyImageFromUrl(input: string, memberId: number): Promise<string> {
  if (!storageReady()) throw new Error("Le stockage des fichiers n’est pas configuré.");
  let url: URL;
  try { url = new URL(rawImageUrl(input)); } catch { throw new Error("Cette adresse n’est pas valable."); }
  if (url.protocol !== "https:") throw new Error("Indiquez une adresse en https://");
  // Jamais une adresse interne : seulement des noms de domaine publics
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[)/.test(url.hostname) || !url.hostname.includes(".")) throw new Error("Cette adresse n’est pas publique.");
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`L’image n’a pas pu être téléchargée (${res.status}). Pour GitHub, le dépôt doit être public.`);
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const ext = TYPES[type];
  if (!ext) throw new Error("Cette adresse ne mène pas à une image JPG, PNG, WebP ou GIF.");
  const size = Number(res.headers.get("content-length") ?? 0);
  if (size > MAX) throw new Error("L’image dépasse 10 Mo.");
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX) throw new Error("L’image dépasse 10 Mo.");
  return uploadBuffer("courseImage", `membre-${memberId}/adresse-${randomUUID()}.${ext}`, data, type);
}
