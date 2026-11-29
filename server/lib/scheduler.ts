import { extendSeries } from "./eventSeries";
import { notionReady } from "./notion";
import { syncAll } from "./notionSync";
import { runWorkflows } from "./workflows";
import { syncCoaching } from "./coachingSync";
import { runCoachingMidpoint } from "./coachingMidpoint";

const EVERY_MS = 15 * 60 * 1000;

/**
 * Le travail régulier : relire Notion (formations et coaching), créer les prochaines dates des événements récurrents,
 * envoyer les relances et l'invitation de mi-parcours.
 * Sur l'offre gratuite de Render, le serveur s'endort : ce travail reprend à son réveil.
 */
async function step(name: string, work: () => Promise<unknown>) {
  try {
    await work();
  } catch (e) {
    console.error(`Travail régulier, ${name} :`, e instanceof Error ? e.message : "erreur");
  }
}

/** Chaque étape a son propre essai : l'échec de l'une (les formations, par exemple) n'empêche plus les autres. */
async function tick(trigger: "auto" | "demarrage") {
  if (notionReady()) await step("coaching", () => syncCoaching()); // d'abord : c'est lui qui ouvre les accès
  if (notionReady()) await step("formations", () => syncAll({ trigger }));
  await step("événements récurrents", () => extendSeries());
  await step("relances", () => runWorkflows());
  await step("mi-parcours", () => runCoachingMidpoint());
}

export function startScheduler() {
  setTimeout(() => void tick("demarrage"), 20000);
  setInterval(() => void tick("auto"), EVERY_MS);
}
