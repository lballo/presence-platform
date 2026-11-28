// Après `vite build` : une copie brotli des gros fichiers de l'analyse vidéo (le Wasm de MediaPipe,
// 14,7 Mo, tombe à moins de 3 Mo). Le serveur la sert aux navigateurs qui l'acceptent
// (serveStatic avec `precompressed`, server/lib/vite.ts). Les modèles .task se compressent mal.
import { readdirSync, readFileSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { brotliCompressSync, constants } from "zlib";

const dir = new URL("../dist/public/assets/", import.meta.url).pathname;
let n = 0;
for (const name of readdirSync(dir)) {
  if (!/\.(wasm|js)$/.test(name)) continue;
  const file = join(dir, name);
  if (statSync(file).size < 100_000) continue;
  const out = brotliCompressSync(readFileSync(file), { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } });
  writeFileSync(`${file}.br`, out);
  n++;
}
console.log(`brotli : ${n} fichiers compressés`);
