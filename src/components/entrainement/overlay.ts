import type { Box, Label, Tone } from "@/lib/liveVision";

/* Les cadres étiquetés dessinés par-dessus la vidéo. La vidéo est affichée en miroir (comme un
   reflet) et en « contain » ; les points de MediaPipe portent sur l'image non miroir. */

const COLORS: Record<Tone, string> = { good: "#34c46a", info: "#6ea8fe", warn: "#f5a524", bad: "#ef4444" };

export function fitCanvas(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const r = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext("2d");
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/** Position à l'écran d'un cadre de l'image : échelle « contain », puis miroir horizontal. */
export function toScreen(b: Box, cw: number, ch: number, vw: number, vh: number) {
  const k = Math.min(cw / vw, ch / vh);
  const ox = (cw - vw * k) / 2, oy = (ch - vh * k) / 2;
  const x = ox + (1 - b.x1) * vw * k, x2 = ox + (1 - b.x0) * vw * k;
  return { x, y: oy + b.y0 * vh * k, w: x2 - x, h: (b.y1 - b.y0) * vh * k };
}

export function drawOverlay(canvas: HTMLCanvasElement, vw: number, vh: number, labels: Label[]) {
  const ctx = fitCanvas(canvas);
  if (!ctx) return;
  const r = canvas.getBoundingClientRect();
  ctx.clearRect(0, 0, r.width, r.height);
  if (!vw || !vh) return;
  const font = Math.max(11, Math.min(14, r.width / 55));
  ctx.font = `600 ${font}px Figtree, system-ui, sans-serif`;
  ctx.textBaseline = "middle";
  for (const l of labels) {
    const s = toScreen(l.box, r.width, r.height, vw, vh);
    if (s.w < 4 || s.h < 4) continue;
    const color = COLORS[l.tone];
    ctx.lineWidth = l.group === "head" ? 1.5 : 2;
    ctx.strokeStyle = color;
    ctx.strokeRect(s.x, s.y, s.w, s.h);
    // L'étiquette au-dessus du cadre, à l'intérieur de l'image.
    const pad = 5, th = font + 8;
    const tw = ctx.measureText(l.text).width + pad * 2;
    const tx = Math.max(0, Math.min(r.width - tw, s.x));
    const ty = s.y - th >= 0 ? s.y - th : s.y;
    ctx.fillStyle = color;
    ctx.fillRect(tx, ty, tw, th);
    ctx.fillStyle = l.tone === "warn" || l.tone === "good" ? "#10130f" : "#ffffff";
    ctx.fillText(l.text, tx + pad, ty + th / 2 + 0.5);
  }
}

export function clearOverlay(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d");
  ctx?.clearRect(0, 0, canvas.width, canvas.height);
}
