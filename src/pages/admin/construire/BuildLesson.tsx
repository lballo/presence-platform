import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpenText, Check, CircleCheck, CircleHelp, Copy, Eye, ExternalLink, Flag, Gift, ListOrdered, PanelLeftOpen, Sparkles, Target, Trash2, Type, Video } from "lucide-react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { LESSON_RUBRICS, plainOf, type CourseBlock, type LessonType } from "../../../../server/lib/courseBlocks";
import { ConfirmButton } from "../shared";
import { BlockEditor, DocProvider, DocToolbar, focusBlock, HashtagPicker, makeText, PageAdd, remapIds, sendableBlocks, type PageItem } from "./BlockEditor";
import { ModulePanel, lessonPlace } from "./CoursePanel";
import { CreatorShell } from "./CreatorShell";
import { IssueList, NotionConflict, SaveStatus, useDocSaver, useLeaveGuard, useLeaveWarning } from "./EditorParts";
import { LESSON_STATUS_LABEL, notionUrl } from "./labels";
import { AddLesson } from "./Outline";
import { ProlongerSection } from "./Prolonger";

type Lesson = RouterOutputs["build"]["lesson"];
type RubricKey = (typeof LESSON_RUBRICS)[number]["key"];
type LessonRubrics = Record<RubricKey, CourseBlock[]>;
type PageBlock = "video" | "test" | "intention" | "presentation" | "contenu" | "vivre" | "repartez" | "exercice" | "defi" | "plusLoin";
type Part = "presentation" | "experience" | "prolonger" | "";
/**
 * La place d'une expérience dans sa brique. « Présentation » n'est plus une place : le texte d'ouverture est la rubrique
 * Présentation de l'expérience principale (il ne reste proposé qu'aux anciennes fiches « Présentation », pour en sortir).
 */
const PLACES: [Exclude<Part, "">, string][] = [["presentation", "Présentation (ancienne fiche)"], ["experience", "L’expérience · principale"], ["prolonger", "Pour prolonger"]];
const PUBLIC_LABEL = { tous: "Tous les membres", attribution: "Sur attribution" } as const;

/**
 * Une rubrique vidée puis enregistrée reste vide à la réouverture : elle ne revient pas.
 * Un lien vide ne se distingue pas d'un lien jamais rempli : ce choix-là est gardé dans ce navigateur.
 */
const removedKey = (id: number) => `construire:lecon:${id}:retires`;
const readRemoved = (id: number): string[] => { try { return JSON.parse(localStorage.getItem(removedKey(id)) ?? "[]") as string[]; } catch { return []; } };
const writeRemoved = (id: number, list: string[]) => { try { localStorage.setItem(removedKey(id), JSON.stringify(list)); } catch { /* le choix ne durera que le temps de la page */ } };

/** Une zone de saisie qui grandit avec son texte, sans barre de défilement. */
export function AutoGrow({ value, onChange, className, placeholder, label, onEnter, field }: { value: string; onChange: (v: string) => void; className: string; placeholder?: string; label: string; onEnter?: () => void; field?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // La hauteur suit le texte, mais aussi la largeur (volet replié, fenêtre) et la police une fois chargée :
  // sinon un long titre reste coupé après la première ligne
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; };
    fit();
    const watch = new ResizeObserver(fit);
    if (el.parentElement) watch.observe(el.parentElement);
    void document.fonts?.ready.then(fit);
    return () => watch.disconnect();
  }, [value]);
  return <textarea ref={ref} rows={1} data-page-field={field} aria-label={label} className={className} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); } }} />;
}

/** Une ligne de propriété du document : l'étiquette, puis un champ sans cadre. */
export function PropRow({ icon, label, children, onRemove }: { icon: ReactNode; label: string; children: ReactNode; onRemove?: () => void }) {
  return (
    <div className="cr-removable flex flex-wrap items-start gap-x-3 min-h-[34px] px-2">
      <span className="flex-[0_0_150px] flex items-center gap-2 h-[33px] text-[14px] p-muted">{icon}{label}</span>
      <div className="flex-[1_1_200px] min-w-0">{children}</div>
      {onRemove && <RemoveBlock label={label} onRemove={onRemove} />}
    </div>
  );
}

/** Retirer un bloc de la page. S'il contient déjà quelque chose, on le demande d'abord. */
export function RemoveBlock({ label, filled, onRemove }: { label: string; filled?: boolean; onRemove: () => void }) {
  const name = `Supprimer le bloc « ${label} »`;
  if (filled) return <ConfirmButton label={<><Trash2 size={15} /><span className="sr-only">{name}</span></>} className="cr-icon cr-remove" question={`Supprimer « ${label} » et son contenu ? Il part aussi de Notion.`} confirm="Supprimer" onConfirm={onRemove} />;
  return <button type="button" aria-label={name} title={name} className="cr-icon cr-remove" onClick={onRemove}><Trash2 size={15} /></button>;
}

/** Du texte vraiment écrit, et pas seulement l'invite « À écrire ». */
export const hasWritten = (list: CourseBlock[]) => list.some((b) => b.type !== "unknown" && !("draft" in b && b.draft));
export const hasBlocks = (list: CourseBlock[]) => list.some((b) => b.type !== "unknown");

const focusFirstBlock = () => (document.querySelector("[data-doc-root] .ProseMirror") as HTMLElement | null)?.focus();

/** Modifier une expérience, comme un document : chaque enregistrement écrit dans Notion. */
export default function BuildLesson() {
  const { lessonId } = useParams();
  // Une saisie en cours ne doit jamais être écrasée : la fiche ne se recharge que si on le demande.
  // Rien n'est gardé en mémoire : une fiche rouverte sur une ancienne copie remettrait son ancien statut à l'enregistrement.
  const q = trpc.build.lesson.useQuery({ id: Number(lessonId) }, { retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, gcTime: 0 });
  const moduleId = q.data?.moduleId ?? 0;
  const mod = trpc.build.module.useQuery({ id: moduleId }, { enabled: !!moduleId, retry: false, refetchOnWindowFocus: false });
  const [revision, setRevision] = useState(0);
  const crumbs = [{ label: "Formations et modules", to: "/admin/createur" }, ...(moduleId ? [{ label: mod.data?.name ?? q.data?.moduleTitle ?? "Module", to: `/admin/createur/modules/${moduleId}` }] : [])];
  if (!q.data) return <CreatorShell wide aside={<ModulePanel m={mod.data} currentLesson={Number(lessonId)} />} crumbs={crumbs}><p className="p-muted text-center py-16 m-0">{q.isLoading ? "Chargement…" : (q.error?.message ?? "Expérience introuvable")}</p></CreatorShell>;
  return <Editor key={`${q.data.id}-${revision}`} l={q.data} module={mod.data} crumbs={crumbs} reload={() => setRevision((r) => r + 1)} refetch={() => q.refetch()} />;
}

function Editor({ l, module, crumbs, reload, refetch }: { l: Lesson; module: RouterOutputs["build"]["module"] | undefined; crumbs: { label: string; to?: string }[]; reload: () => void; refetch: () => Promise<unknown> }) {
  const utils = trpc.useUtils();
  const navigate = useNavigate();
  const tags = trpc.hashtags.list.useQuery();
  const [f, setF] = useState({ title: l.title, position: l.position, type: l.type as LessonType, status: l.status, intention: l.intention, durationMin: l.durationMin, videoUrl: l.videoUrl, testUrl: l.testUrl, testId: l.testId, hashtagIds: l.hashtagIds, exerciseKey: l.exerciseKey, part: l.part as Part });
  const [rubrics, setRubrics] = useState<LessonRubrics>(l.rubrics);
  const [issues, setIssues] = useState(l.issues);
  const [conflict, setConflict] = useState(false);
  const [panel, setPanel] = useState(true);
  const [adding, setAdding] = useState(false);
  // « Pour aller plus loin » n'est pas là par défaut : il s'ajoute avec le « + » du bas de page
  const [shown, setShown] = useState<Set<PageBlock>>(() => {
    const removed = readRemoved(l.id);
    const out = new Set<PageBlock>();
    if (l.videoUrl || !removed.includes("video")) out.add("video");
    if (l.testId || l.testUrl || !removed.includes("test")) out.add("test");
    if (l.intention) out.add("intention");
    // La Présentation s'écrit dans l'expérience principale : elle y est toujours proposée
    if (l.part === "experience" || hasBlocks(l.rubrics.presentation)) out.add("presentation");
    for (const key of ["contenu", "vivre", "repartez", "exercice", "defi"] as const) if (hasBlocks(l.rubrics[key])) out.add(key);
    if (hasWritten(l.rubrics.plusLoin)) out.add("plusLoin");
    return out;
  });
  const reveal = (id: PageBlock) => setShown((s) => new Set(s).add(id));
  const conceal = (id: PageBlock) => setShown((s) => { const next = new Set(s); next.delete(id); return next; });
  const live = useRef({ f, rubrics });
  live.current = { f, rubrics };
  const save = trpc.build.saveLesson.useMutation();

  const write = async () => {
    const { f: form, rubrics: current } = live.current;
    const sent = Object.fromEntries(LESSON_RUBRICS.map((r) => [r.key, sendableBlocks(current[r.key])])) as LessonRubrics;
    try {
      await save.mutateAsync({ id: l.id, ...form, rubrics: sent as never });
    } catch (e) {
      if ((e as { data?: { code?: string } }).data?.code === "CONFLICT") setConflict(true);
      else toast.error(e instanceof Error ? e.message : "Enregistrement impossible", { duration: 8000 });
      throw e;
    }
    // Les blocs reçoivent leur identifiant Notion, sans toucher au texte en cours de saisie
    const fresh = await utils.build.lesson.fetch({ id: l.id }, { staleTime: 0 });
    const next = { ...live.current.rubrics };
    for (const r of LESSON_RUBRICS) {
      if (r.key === "intention") { next.intention = fresh.rubrics.intention; continue; }
      const mapped = remapIds(next[r.key], sent[r.key], fresh.rubrics[r.key]);
      if (!mapped) { await utils.build.invalidate(); return reload(); }
      next[r.key] = mapped;
    }
    // Tout de suite : l'enregistrement suivant peut partir avant le prochain affichage, et doit connaître ces identifiants
    // (et l'ordre que le serveur a donné quand l'expérience a changé de place dans la brique)
    live.current = { ...live.current, rubrics: next, f: { ...live.current.f, position: fresh.position } };
    setRubrics(next);
    setF((x) => ({ ...x, position: fresh.position }));
    setIssues(fresh.issues);
    if (l.moduleId) utils.build.module.invalidate({ id: l.moduleId });
    utils.build.course.invalidate();
    utils.build.courses.invalidate();
  };
  const auto = f.status !== "publie";
  const saver = useDocSaver({ auto, ready: !!f.title.trim() && !conflict, write });
  const set = (p: Partial<typeof f>) => { setF((x) => ({ ...x, ...p })); saver.touch(); };
  const setBlocks = (key: RubricKey, b: CourseBlock[]) => { setRubrics((x) => ({ ...x, [key]: b })); saver.touch(); };
  const removeLink = (id: "video" | "test") => {
    set(id === "video" ? { videoUrl: "" } : { testUrl: "", testId: null });
    conceal(id);
    writeRemoved(l.id, [...new Set([...readRemoved(l.id), id])]);
  };
  const addLink = (id: "video" | "test") => {
    flushSync(() => reveal(id));
    writeRemoved(l.id, readRemoved(l.id).filter((x) => x !== id));
    (document.querySelector(`[data-page-field="${id}"]`) as HTMLElement | null)?.focus();
  };
  // Un bloc Notion que l'application ne sait pas afficher reste dans Notion, quoi qu'il arrive
  const removeRubric = (key: Exclude<RubricKey, "intention">) => { setBlocks(key, live.current.rubrics[key].filter((b) => b.type === "unknown")); conceal(key); };
  const addRubric = (key: Exclude<RubricKey, "intention">, kind: "paragraph" | "bullet" | "number") => {
    const list = live.current.rubrics[key];
    const first = list.find((b) => b.type !== "unknown") ?? makeText(kind);
    flushSync(() => { reveal(key); if (!list.includes(first)) setBlocks(key, [...list, first]); });
    focusBlock(first);
  };
  // « Vous repartez avec » : une ligne, gardée dans un paragraphe de la rubrique (son identifiant Notion ne change pas)
  const repartez = rubrics.repartez.flatMap((b) => ("html" in b && b.type !== "heading" && !("draft" in b && b.draft) ? [plainOf(b.html)] : [])).join(" ");
  const setRepartez = (v: string) => {
    const list = live.current.rubrics.repartez;
    const first = list.find((b) => b.type === "paragraph") ?? makeText("paragraph");
    const html = v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n+/g, " ");
    setBlocks("repartez", [...list.filter((b) => b.type === "unknown"), { ...first, html } as CourseBlock]);
  };
  const insertInContent = (b: CourseBlock) => {
    flushSync(() => { reveal("contenu"); setBlocks("contenu", [...live.current.rubrics.contenu, b]); });
    focusBlock(b);
  };
  const offered: (PageItem & { block: PageBlock })[] = [
    { block: "video", id: "b-video", label: "Vidéo principale", desc: "Un lien vers la vidéo", icon: <Video size={14} />, add: () => addLink("video") },
    { block: "test", id: "b-test", label: "Test intégré", desc: "Un test du Catalogue des tests", icon: <CircleCheck size={14} />, add: () => addLink("test") },
    { block: "presentation", id: "b-presentation", label: "Présentation", desc: "La première page de l’expérience", icon: <BookOpenText size={14} />, add: () => addRubric("presentation", "paragraph") },
    { block: "intention", id: "b-intention", label: "Intention", desc: "Ce que l’expérience permet", icon: <Target size={14} />, add: () => { flushSync(() => reveal("intention")); (document.querySelector('[data-page-field="intention"]') as HTMLElement | null)?.focus(); } },
    { block: "contenu", id: "b-contenu", label: "Contenu", desc: "Texte, titres, couleurs, liens", icon: <Type size={14} />, add: () => addRubric("contenu", "paragraph") },
    { block: "vivre", id: "b-vivre", label: "Ce que vous allez vivre", desc: "Les étapes, dans l’encadré de présentation", icon: <ListOrdered size={14} />, add: () => addRubric("vivre", "number") },
    { block: "repartez", id: "b-repartez", label: "Vous repartez avec", desc: "Une ligne, dans l’encadré de présentation", icon: <Gift size={14} />, add: () => { flushSync(() => reveal("repartez")); (document.querySelector('[data-page-field="repartez"]') as HTMLElement | null)?.focus(); } },
    { block: "exercice", id: "b-exercice", label: "Questions clés", desc: "Réponses dans « Mes réponses »", icon: <CircleHelp size={14} />, add: () => addRubric("exercice", "bullet") },
    { block: "defi", id: "b-defi", label: "Défi dans le réseau", desc: "Avec le bouton « J’ai relevé ce défi »", icon: <Flag size={14} />, add: () => addRubric("defi", "paragraph") },
    { block: "plusLoin", id: "b-plus-loin", label: "Pour aller plus loin", desc: "Lectures, liens, pistes", icon: <ArrowUpRight size={14} />, add: () => addRubric("plusLoin", "bullet") },
  ];
  const setStatus = (status: Lesson["status"]) => { live.current = { ...live.current, f: { ...live.current.f, status } }; setF((x) => ({ ...x, status })); saver.touchAndSave(); };
  // Changer de place dans la brique s'enregistre tout de suite : l'expérience arrive à la fin de sa nouvelle partie
  const setPart = (part: Part) => { live.current = { ...live.current, f: { ...live.current.f, part } }; setF((x) => ({ ...x, part })); saver.touchAndSave(); };

  const home = l.moduleId ? `/admin/createur/modules/${l.moduleId}` : "/admin/createur";
  const archive = trpc.build.archiveLesson.useMutation({ onSuccess: () => { utils.build.invalidate(); toast.success("Expérience supprimée, à la corbeille de Notion"); navigate(home); }, onError: (e) => toast.error(e.message) });
  const duplicate = trpc.build.duplicateLesson.useMutation({ onSuccess: (r) => { utils.build.invalidate(); toast.success("Expérience copiée dans Notion, en brouillon"); navigate(`/admin/createur/experiences/${r.id}`); }, onError: (e) => toast.error(e.message, { duration: 8000 }) });
  useLeaveWarning(saver.state !== "saved");
  const leave = useLeaveGuard({ pending: saver.pending, auto, save: saver.saveNow });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void saver.saveNow(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saver.saveNow]);

  // Arrivée depuis « Écrire la présentation » : la page descend jusqu'à la rubrique
  useEffect(() => { if (window.location.hash === "#presentation") document.getElementById("presentation")?.scrollIntoView({ block: "start" }); }, []);

  const place = lessonPlace(module, l.id);
  const prev = place?.prev;
  const next = place?.next;
  return (
    <CreatorShell wide={panel} aside={panel ? <ModulePanel m={module} currentLesson={l.id} onHide={() => setPanel(false)} /> : <div className="flex flex-col items-center pt-7 w-[60px]"><button type="button" aria-label="Afficher la brique" title="Afficher la brique" className="cr-icon w-9 h-9" style={{ background: "var(--p-accent-soft)", color: "var(--p-accent)" }} onClick={() => setPanel(true)}><PanelLeftOpen size={17} /></button></div>} crumbs={[...crumbs, { label: f.title || "Sans titre" }]} actions={
      <>
        <SaveStatus state={saver.state} auto={auto} />
        <Link to={`/admin/createur/experiences/${l.id}/apercu`} className="cr-btn"><Eye size={16} /> Aperçu</Link>
        <button type="button" className="cr-btn cr-btn-primary" disabled={!f.title.trim() || saver.state === "saving" || conflict} title="Ctrl ou Cmd + S" onClick={() => void saver.saveNow()}><Check size={16} /> Enregistrer</button>
      </>
    }>
      {leave}
      {module && <AddLesson module={module} part={adding ? "prolonger" : null} onClose={() => setAdding(false)} />}
      <main className="w-full max-w-[1250px] mx-auto px-3 sm:px-6 lg:px-10 pt-7 pb-14 flex flex-wrap gap-7 items-start">
        <DocProvider className="flex-[999_1_560px] min-w-0">
          <article className="cr-doc p-card px-4 py-6 sm:px-8 sm:py-9 lg:pl-[88px] lg:pr-16 lg:pt-12 lg:pb-11 flex flex-col">
            {conflict && <div className="mb-5"><NotionConflict onResolved={() => { setConflict(false); void refetch().then(reload); }} /></div>}
            <div className="flex flex-wrap justify-between gap-4 mb-5 px-2">
              <p className="m-0 text-[11px] tracking-[0.22em]" style={{ color: "var(--p-accent)" }}>{place?.part ?? (l.moduleTitle ? l.moduleTitle.toUpperCase() : "SANS MODULE")}</p>
              {place && <p className="m-0 text-[12px] p-muted">{place.position}</p>}
            </div>
            <div className="px-2 mb-3"><AutoGrow label="Titre de l’expérience" className="cr-doc-title" placeholder="Titre de l’expérience" value={f.title} onChange={(title) => set({ title })} onEnter={focusFirstBlock} /></div>
            <div className="flex flex-col mb-4">
              <PropRow icon={<Sparkles size={15} strokeWidth={1.6} />} label="Exercice intégré">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <select aria-label="Exercice intégré" className="mt-[2px] h-[30px] px-2.5 rounded-lg border text-[13.5px] cursor-pointer" style={{ borderColor: "var(--p-line)", background: "var(--p-surface-2)", color: "var(--p-ink)" }} value={f.exerciseKey} onChange={(e) => set({ exerciseKey: e.target.value })}>
                    <option value="">Aucun</option>
                    {l.exercises.map((x) => <option key={x.key} value={x.key}>{x.title}</option>)}
                  </select>
                  {f.exerciseKey && <a href={`/parcours/exercices/${f.exerciseKey}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[12.5px] no-underline" style={{ color: "var(--p-accent)" }}>Voir l’exercice <ExternalLink size={12} /></a>}
                </span>
                <span className="block mt-1 text-[11.5px] p-muted leading-snug">Les exercices interactifs construits dans Présence (ce n’est pas une base Notion). Pour en ajouter un, demandez-le à Claude.</span>
              </PropRow>
              {shown.has("video") && <PropRow icon={<Video size={15} strokeWidth={1.6} />} label="Vidéo principale" onRemove={() => removeLink("video")}><input type="url" data-page-field="video" aria-label="Vidéo principale" className="cr-prop" placeholder="Coller un lien…" value={f.videoUrl} onChange={(e) => set({ videoUrl: e.target.value })} /></PropRow>}
              {shown.has("test") && (
                <PropRow icon={<CircleCheck size={15} strokeWidth={1.6} />} label="Test intégré" onRemove={() => removeLink("test")}>
                  <select data-page-field="test" aria-label="Test intégré" className="mt-[2px] h-[30px] max-w-full px-2.5 rounded-lg border text-[13.5px] cursor-pointer" style={{ borderColor: "var(--p-line)", background: "var(--p-surface-2)", color: "var(--p-ink)" }} value={f.testId ?? ""} onChange={(e) => set({ testId: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">Aucun</option>
                    {l.tests.map((t) => <option key={t.id} value={t.id}>{t.title}{t.status === "publie" ? "" : " · brouillon, pas encore visible"}</option>)}
                  </select>
                  <span className="block mt-1 text-[11.5px] p-muted leading-snug">Les tests du Catalogue des tests (Notion), reliés par « Tests liés ».</span>
                  {/* Un ancien lien vers un test hébergé ailleurs reste lisible et modifiable */}
                  {f.testUrl && <input type="url" aria-label="Ancien lien du test" className="cr-prop mt-1" placeholder="Coller un lien…" value={f.testUrl} onChange={(e) => set({ testUrl: e.target.value })} />}
                </PropRow>
              )}
              {shown.has("intention") && <PropRow icon={<Target size={15} strokeWidth={1.6} />} label="Intention" onRemove={() => { set({ intention: "" }); conceal("intention"); }}><AutoGrow field="intention" label="Intention" className="cr-prop" placeholder="Ce que l’expérience permet…" value={f.intention} onChange={(intention) => set({ intention })} /></PropRow>}
            </div>
            <DocToolbar />
            {shown.has("presentation") && (
              <section className="cr-removable flex flex-col mb-7" aria-labelledby="presentation">
                <div className="px-2 flex flex-wrap items-start justify-between gap-x-3"><h2 id="presentation" className="cr-doc-h flex-1 scroll-mt-24">Présentation</h2><RemoveBlock label="Présentation" filled={hasWritten(rubrics.presentation)} onRemove={() => removeRubric("presentation")} /><p className="m-0 mt-0.5 mb-2 basis-full text-[12px] p-muted">La première page de l’expérience pour le membre, avec l’encadré « Ce que vous allez vivre », avant « Continuer vers l’expérience ». Les vidéos n’y sont pas affichées.</p></div>
                <BlockEditor label="Présentation" placeholder="Présentez l’expérience, ou tapez « / » pour insérer un bloc…" blocks={rubrics.presentation} onChange={(b) => setBlocks("presentation", b)} />
              </section>
            )}
            {shown.has("contenu") && (
              <section className="cr-removable flex flex-col" aria-label="Bloc Contenu">
                <div className="flex flex-wrap items-center justify-between min-h-[28px] px-2"><span className="cr-remove text-[10px] font-medium tracking-[0.12em] p-muted">CONTENU</span><RemoveBlock label="Contenu" filled={hasWritten(rubrics.contenu)} onRemove={() => removeRubric("contenu")} /></div>
                <BlockEditor label="Contenu" emptyHeight blocks={rubrics.contenu} onChange={(b) => setBlocks("contenu", b)} />
              </section>
            )}

            {(shown.has("vivre") || shown.has("repartez")) && (
              <section className="flex flex-col mt-7" aria-labelledby="vivre">
                {shown.has("vivre") && (
                  <div className="cr-removable flex flex-col">
                    <div className="px-2 flex flex-wrap items-start justify-between gap-x-3"><h2 id="vivre" className="cr-doc-h flex-1">Ce que vous allez vivre</h2><RemoveBlock label="Ce que vous allez vivre" filled={hasWritten(rubrics.vivre)} onRemove={() => removeRubric("vivre")} /><p className="m-0 mt-0.5 mb-2 basis-full text-[12px] p-muted">Les étapes s’affichent dans l’encadré de présentation, avec la durée.</p></div>
                    <BlockEditor label="Ce que vous allez vivre" addKind="number" addLabel="Ajouter une étape" placeholder="Une étape…" blocks={rubrics.vivre} onChange={(b) => setBlocks("vivre", b)} />
                  </div>
                )}
                {shown.has("repartez") && (
                  <div className="cr-removable flex flex-wrap items-start gap-x-3 mt-4 px-2">
                    {!shown.has("vivre") && <h2 id="vivre" className="sr-only">Vous repartez avec</h2>}
                    <span className="flex-[0_0_150px] pt-[7px] text-[14px] p-muted">Vous repartez avec</span>
                    <div className="flex-[1_1_200px] min-w-0"><AutoGrow field="repartez" label="Vous repartez avec" className="cr-prop" placeholder="Ce que la personne emporte, en une ligne…" value={repartez} onChange={setRepartez} /></div>
                    <RemoveBlock label="Vous repartez avec" filled={hasWritten(rubrics.repartez)} onRemove={() => removeRubric("repartez")} />
                  </div>
                )}
              </section>
            )}

            {shown.has("exercice") && (
              <section className="cr-removable flex flex-col mt-7" aria-labelledby="questions-cles">
                <div className="px-2 flex flex-wrap items-start justify-between gap-x-3"><h2 id="questions-cles" className="cr-doc-h flex-1">Questions clés</h2><RemoveBlock label="Questions clés" filled={hasWritten(rubrics.exercice)} onRemove={() => removeRubric("exercice")} /><p className="m-0 mt-0.5 mb-2 basis-full text-[12px] p-muted">Chaque question reçoit un champ de réponse. Les réponses vont dans « Mes réponses », que le membre peut télécharger avant sa séance.</p></div>
                <BlockEditor label="Exercice" marker="?" addKind="bullet" addLabel="Ajouter une question" placeholder="Une question…" blocks={rubrics.exercice} onChange={(b) => setBlocks("exercice", b)} />
              </section>
            )}

            {shown.has("defi") && (
              <section className="cr-removable flex gap-3.5 items-start rounded-[14px] p-4 mt-7" style={{ background: "var(--p-surface-2)" }} aria-label="Défi dans le réseau">
                <span className="w-[30px] h-[30px] flex-none rounded-lg flex items-center justify-center" style={{ background: "var(--p-surface)", color: "var(--p-gold)" }}><Flag size={15} /></span>
                <div className="flex-1 min-w-0 flex flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 px-2"><span className="text-[11px] tracking-[0.22em]" style={{ color: "var(--p-gold)" }}>DÉFI DANS LE RÉSEAU</span><RemoveBlock label="Défi dans le réseau" filled={hasWritten(rubrics.defi)} onRemove={() => removeRubric("defi")} /></div>
                  <BlockEditor label="Défi dans le réseau" variant="defi" addLabel="Ajouter au défi" placeholder="Le défi à relever dans le réseau…" blocks={rubrics.defi} onChange={(b) => setBlocks("defi", b)} />
                  <span className="text-[11px] px-2 p-muted">Les membres verront aussi le bouton « J’ai relevé ce défi ».</span>
                </div>
              </section>
            )}

            {shown.has("plusLoin") && (
              <section className="cr-removable flex flex-col mt-7" aria-labelledby="plus-loin">
                <div className="px-2 flex flex-wrap items-start justify-between gap-x-3"><h2 id="plus-loin" className="cr-doc-h flex-1">Pour aller plus loin</h2><RemoveBlock label="Pour aller plus loin" filled={hasWritten(rubrics.plusLoin)} onRemove={() => removeRubric("plusLoin")} /><p className="m-0 mt-0.5 mb-2 basis-full text-[12px] p-muted">Des pistes complémentaires pour prolonger l’expérience.</p></div>
                <BlockEditor label="Pour aller plus loin" marker="→" addKind="bullet" addLabel="Ajouter une piste" placeholder="Une ressource ou une piste…" blocks={rubrics.plusLoin} onChange={(b) => setBlocks("plusLoin", b)} />
              </section>
            )}

            {f.part === "experience" && module && <ProlongerSection m={module} current={l.id} onCreate={() => setAdding(true)} />}

            <PageAdd items={offered.filter((o) => !shown.has(o.block))} onInsert={insertInContent} />

            <nav aria-label="Expériences voisines" className="mt-9 pt-4 border-t flex flex-wrap justify-between gap-4 text-[13px]" style={{ borderColor: "var(--p-line)" }}>
              {prev ? <Link to={`/admin/createur/experiences/${prev.id}`} className="flex items-center gap-2 no-underline p-muted"><ArrowLeft size={14} /> {prev.title}</Link> : <span className="flex items-center gap-2 p-muted opacity-50"><ArrowLeft size={14} /> Début de la brique</span>}
              {next ? <Link to={`/admin/createur/experiences/${next.id}`} className="flex items-center gap-2 no-underline font-medium text-right" style={{ color: "var(--p-accent)" }}>{next.title} <ArrowRight size={14} /></Link> : <span className="flex items-center gap-2 p-muted opacity-50">Fin de la brique <ArrowRight size={14} /></span>}
            </nav>
          </article>
        </DocProvider>

        <aside aria-label="Réglages de l’expérience" className="flex-[1_1_200px] lg:max-w-[235px] lg:border-l lg:pl-6 pt-1 w-full" style={{ borderColor: "var(--p-line)" }}>
          <h3 className="m-0 text-[14px]">Réglages de l’expérience</h3>
          <div className="mt-4 flex flex-col gap-[18px]">
            <IssueList issues={issues} />
            <div className="flex flex-col gap-2">
              <span className="text-[12px] font-medium">Place dans la brique</span>
              <div role="radiogroup" aria-label="Place dans la brique" className="flex flex-col gap-[3px] rounded-[10px] border p-[3px]" style={{ background: "var(--p-surface)", borderColor: "var(--p-line)" }}>
                {PLACES.filter(([key]) => key !== "presentation" || f.part === "presentation").map(([key, label]) => <button key={key} type="button" role="radio" aria-checked={f.part === key} disabled={saver.state === "saving" || !l.moduleId} className="text-left rounded-[7px] px-2.5 py-2 text-[12.5px]" style={f.part === key ? { background: "var(--p-accent-soft)", color: "var(--p-accent)", fontWeight: 600 } : { color: "var(--p-ink-2)" }} onClick={() => { if (f.part !== key) setPart(key); }}>{label}</button>)}
              </div>
              <span className="text-[11px] p-muted leading-snug">{f.part ? "Une brique peut avoir plusieurs expériences principales : elles s’affichent l’une après l’autre au centre de la brique." : "Sans place pour l’instant : elle s’affiche en liste, à la fin de la brique."}</span>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-[12px] font-medium">Statut du contenu</span>
              <div role="radiogroup" aria-label="Statut du contenu" className="flex flex-wrap gap-1 rounded-[10px] border p-[3px]" style={{ background: "var(--p-surface)", borderColor: "var(--p-line)" }}>
                {(Object.entries(LESSON_STATUS_LABEL) as [Lesson["status"], string][]).map(([s, label]) => <button key={s} type="button" role="radio" aria-checked={f.status === s} disabled={saver.state === "saving"} className="flex-[1_1_auto] rounded-[7px] px-2 py-[7px] text-[11.5px] font-medium whitespace-nowrap" style={f.status === s ? { background: s === "publie" ? "rgba(46, 125, 80, .12)" : "var(--p-surface-2)", color: s === "publie" ? "var(--p-ok)" : "var(--p-accent)" } : { color: "var(--p-ink-2)" }} onClick={() => { if (f.status !== s) setStatus(s); }}>{label}</button>)}
              </div>
              <span className="text-[11px] p-muted leading-snug">{f.status === "publie" ? "Visible par les membres. Vos modifications leur arrivent quand vous cliquez sur Enregistrer." : "Invisible des membres. Tout s’enregistre au fil de votre écriture."}</span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-2 text-[12px] font-medium">Durée (min)<input type="number" min={0} className="border rounded-md px-3 py-2.5 text-[14px] font-normal bg-[var(--p-surface)] w-full" style={{ borderColor: "var(--p-line)" }} value={f.durationMin ?? ""} onChange={(e) => set({ durationMin: e.target.value === "" ? null : Number(e.target.value) })} /></label>
              <label className="flex flex-col gap-2 text-[12px] font-medium">Ordre<input type="number" min={0} className="border rounded-md px-3 py-2.5 text-[14px] font-normal bg-[var(--p-surface)] w-full" style={{ borderColor: "var(--p-line)" }} value={f.position} onChange={(e) => set({ position: Number(e.target.value) })} /></label>
            </div>
            <div className="flex flex-col gap-2"><span className="text-[12px] font-medium">Hashtags</span><HashtagPicker all={tags.data ?? []} value={f.hashtagIds} onChange={(hashtagIds) => set({ hashtagIds })} /></div>
            <div className="flex flex-col gap-2">
              <span className="text-[12px] font-medium">Dans les formations</span>
              {l.formations.map((c) => <Link key={c.id} to={`/admin/createur/${c.id}`} className="flex flex-col gap-0.5 rounded-[10px] border px-3 py-2.5 no-underline" style={{ borderColor: "var(--p-line)", color: "var(--p-ink)" }}><span className="text-[12.5px] font-medium leading-snug">{c.title}</span><span className="text-[11px] p-muted">{PUBLIC_LABEL[c.public]}</span></Link>)}
              {!l.formations.length && <span className="text-[12.5px] p-muted">Dans aucune formation pour l’instant.</span>}
              <span className="text-[11px] p-muted leading-snug">Le module s’ajoute à une formation depuis la fiche de la formation. Une modification ici vaut pour toutes les formations qui l’utilisent.</span>
            </div>
            <div className="flex flex-col items-start gap-1.5 text-[12px]">
              <a href={notionUrl(l.notionPageId)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 no-underline py-1 p-muted"><ExternalLink size={14} /> Ouvrir dans Notion</a>
              <button type="button" className="flex items-center gap-1.5 py-1 p-muted" disabled={duplicate.isPending} onClick={() => duplicate.mutate({ id: l.id })}><Copy size={14} /> {duplicate.isPending ? "Copie dans Notion…" : "Dupliquer l’expérience"}</button>
              <ConfirmButton label={<span className="flex items-center gap-1.5"><Trash2 size={14} /> Supprimer l’expérience</span>} className="py-1 p-muted" question="Mettre cette expérience à la corbeille de Notion ? Elle disparaît pour les membres, leurs réponses restent dans leur journal." confirm="Supprimer" danger disabled={archive.isPending} onConfirm={() => archive.mutate({ id: l.id })} />
            </div>
          </div>
        </aside>
      </main>
    </CreatorShell>
  );
}
