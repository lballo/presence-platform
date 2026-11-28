/**
 * Le moteur de la caméra : MediaPipe (visage, mains, buste) tourne dans le navigateur, sur la vidéo
 * de la personne. Aucune image ne quitte l'appareil. Les fichiers (Wasm et modèles, environ 32 Mo,
 * gardés ensuite en cache par le navigateur grâce aux en-têtes de server/lib/vite.ts) sont servis
 * par Présence lui-même.
 */
import type { FaceLandmarker, HandLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
import wasmLoaderPath from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import wasmBinaryPath from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import type { FaceObs, HandObs, Pt } from "./liveVision";

const MODELS = "/mediapipe/models";

export type RawVision = { ts: number; width: number; height: number; face: FaceObs | null; hands: HandObs[]; handsTs: number | null; pose: Pt[] | null };

/** Pourquoi la caméra ne pourra pas être analysée sur ce navigateur ; null s'il le peut. */
export function visionUnsupported(): string | null {
  if (typeof WebAssembly === "undefined") return "Ce navigateur ne sait pas faire tourner l’analyse vidéo.";
  // MediaPipe exige les instructions SIMD de WebAssembly (Safari 16.4 et plus, Chrome 91 et plus).
  const simd = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
  if (!WebAssembly.validate(simd)) return "Ce navigateur est trop ancien pour l’analyse vidéo : mettez-le à jour.";
  const c = document.createElement("canvas");
  if (!c.getContext("webgl2") && !c.getContext("webgl")) return "Le graphisme 3D (WebGL) est désactivé dans ce navigateur : l’analyse vidéo ne peut pas tourner.";
  return null;
}

/**
 * MediaPipe envoie toutes les minutes des statistiques d'usage à Google (odml.pa.googleapis.com),
 * sans option pour l'éviter. Présence promet qu'aucune donnée ne part pendant l'analyse : ces envois
 * reçoivent une réponse vide, sans jamais quitter le navigateur. Rien d'autre n'est touché.
 */
function blockUsageReports() {
  const w = window as Window & { __presenceUsageBlocked?: boolean };
  if (w.__presenceUsageBlocked) return;
  w.__presenceUsageBlocked = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://odml.pa.googleapis.com/")) return Promise.resolve(new Response(null, { status: 204 }));
    return original(input, init);
  };
}

export class VisionEngine {
  fps = 0;
  private running = false;
  private stamps: number[] = [];
  private lastTs = 0;
  private n = 0;
  private hands: HandObs[] = [];
  private handsTs: number | null = null;
  private pose: Pt[] | null = null;
  private skip = 0;
  private errors = 0;
  private gen = 0;
  private face: FaceLandmarker;
  private hand: HandLandmarker;
  private body: PoseLandmarker;
  readonly delegate: "GPU" | "CPU";

  constructor(face: FaceLandmarker, hand: HandLandmarker, body: PoseLandmarker, delegate: "GPU" | "CPU") {
    this.face = face; this.hand = hand; this.body = body; this.delegate = delegate;
  }

  /** Analyse chaque nouvelle image de la vidéo et passe le résultat à `onFrame`. */
  run(video: HTMLVideoElement, onFrame: (r: RawVision) => void, onFail?: (message: string) => void) {
    this.stop();
    this.running = true;
    // Un jeton par boucle : une boucle plus ancienne, dont un rappel d'image est encore en attente, s'éteint.
    const gen = this.gen;
    const v = video;
    const rvfc = typeof v.requestVideoFrameCallback === "function";
    let lastTime = -1;
    const step = () => {
      if (!this.running || gen !== this.gen) return;
      try {
        // Une image nouvelle seulement ; et si l'appareil peine, on en saute une sur deux.
        // Avec requestVideoFrameCallback, chaque appel est une image nouvelle ; sinon on compare l'horloge.
        if (v.readyState >= 2 && v.videoWidth && (rvfc || v.currentTime !== lastTime)) {
          lastTime = v.currentTime;
          if (this.skip > 0) this.skip--;
          else this.analyse(v, onFrame);
        }
      } catch (e) {
        if (this.errors === 0 || this.errors >= 5) console.error("[vision] analyse :", e);
        if (++this.errors > 5) {
          this.running = false;
          onFail?.(e instanceof Error ? e.message : "L’analyse vidéo s’est arrêtée.");
          return;
        }
      }
      if (rvfc) v.requestVideoFrameCallback(step);
      else requestAnimationFrame(step);
    };
    step();
  }

  private analyse(v: HTMLVideoElement, onFrame: (r: RawVision) => void) {
    const t0 = performance.now();
    // L'horodatage doit croître strictement pour chaque détecteur.
    const ts = Math.max(Math.round(t0), this.lastTs + 1);
    this.lastTs = ts;
    const f = this.face.detectForVideo(v, ts);
    // Le visage à chaque image ; les mains et le buste en alternance.
    if (this.n % 2 === 0) {
      const h = this.hand.detectForVideo(v, ts);
      this.hands = h.landmarks.map((points) => ({ points }));
      this.handsTs = ts;
    } else {
      const p = this.body.detectForVideo(v, ts);
      this.pose = p.landmarks[0] ?? null;
    }
    this.n++;
    const cost = performance.now() - t0;
    if (cost > 45) this.skip = 1;
    this.stamps.push(t0);
    while (this.stamps.length && this.stamps[0] < t0 - 1000) this.stamps.shift();
    this.fps = this.stamps.length;
    const blend: Record<string, number> = {};
    for (const c of f.faceBlendshapes[0]?.categories ?? []) blend[c.categoryName] = c.score;
    onFrame({
      ts, width: v.videoWidth, height: v.videoHeight,
      face: f.faceLandmarks[0] ? { points: f.faceLandmarks[0], blend, matrix: f.facialTransformationMatrixes[0]?.data ?? null } : null,
      hands: this.hands, handsTs: this.handsTs, pose: this.pose,
    });
    // Remis à zéro seulement si l'image a été traitée jusqu'au bout, page comprise.
    this.errors = 0;
  }

  stop() {
    this.running = false;
    this.gen++;
    this.stamps = [];
    this.fps = 0;
    this.hands = []; this.pose = null; this.handsTs = null;
  }

  close() {
    this.stop();
    for (const d of [this.face, this.hand, this.body]) { try { d.close(); } catch { /* déjà fermé */ } }
  }
}

let loading: Promise<VisionEngine> | null = null;

/** Charge (une seule fois) les trois détecteurs, sur la carte graphique si possible, sinon sur le processeur. */
export function loadVision(): Promise<VisionEngine> {
  if (!loading) {
    const p = create();
    loading = p;
    p.catch(() => { if (loading === p) loading = null; });
  }
  return loading;
}

/** Libère la mémoire (une centaine de Mo) en quittant la page ; le prochain chargement vient du cache. */
export function releaseVision() {
  const p = loading;
  loading = null;
  p?.then((e) => e.close()).catch(() => {});
}

async function create(): Promise<VisionEngine> {
  const why = visionUnsupported();
  if (why) throw new Error(why);
  const { FaceLandmarker, HandLandmarker, PoseLandmarker } = await import("@mediapipe/tasks-vision");
  blockUsageReports();
  const fileset = { wasmLoaderPath, wasmBinaryPath };
  const build = async (delegate: "GPU" | "CPU") => {
    // L'un après l'autre : le chargeur du Wasm ne supporte pas trois créations simultanées.
    const face = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${MODELS}/face_landmarker.task`, delegate },
      runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
    });
    try {
      const hand = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: `${MODELS}/hand_landmarker.task`, delegate },
        runningMode: "VIDEO", numHands: 2,
      });
      try {
        const body = await PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: `${MODELS}/pose_landmarker_lite.task`, delegate },
          runningMode: "VIDEO", numPoses: 1, outputSegmentationMasks: false,
        });
        return new VisionEngine(face, hand, body, delegate);
      } catch (e) { hand.close(); throw e; }
    } catch (e) { face.close(); throw e; }
  };
  // Un navigateur piloté (essais automatiques) n'a pas de vraie carte graphique.
  if (navigator.webdriver) return build("CPU");
  try { return await build("GPU"); } catch { return build("CPU"); }
}
