import type { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import fs from "fs";
import path from "path";

type App = Hono<{ Bindings: HttpBindings }>;

const distPath = () => path.resolve(import.meta.dirname, "../dist/public");

/** La page de l'application, avec les balises de partage propres à une page. */
export function indexWith(head: string): string {
  const html = fs.readFileSync(path.resolve(distPath(), "index.html"), "utf-8");
  return html.replace(/<title>[^<]*<\/title>/, "").replace("</head>", `${head}\n  </head>`);
}

export function serveStaticFiles(app: App) {
  app.use("*", serveStatic({
    root: "./dist/public",
    // Copies brotli préparées au build (scripts/compress-assets.mjs), servies quand le navigateur les accepte.
    precompressed: true,
    // Les fichiers de /assets portent une empreinte dans leur nom : gardés un an. Les modèles de
    // l'analyse vidéo (/mediapipe, 17 Mo) un mois. index.html, lui, n'est jamais mis en cache.
    onFound: (filePath, c) => {
      if (filePath.includes("/assets/")) c.header("Cache-Control", "public, max-age=31536000, immutable");
      else if (filePath.includes("/mediapipe/")) c.header("Cache-Control", "public, max-age=2592000");
    },
  }));

  app.notFound((c) => {
    const accept = c.req.header("accept") ?? "";
    if (!accept.includes("text/html")) {
      return c.json({ error: "Not Found" }, 404);
    }
    const indexPath = path.resolve(distPath(), "index.html");
    const content = fs.readFileSync(indexPath, "utf-8");
    return c.html(content);
  });
}
