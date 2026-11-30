import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpenText, Check, CircleCheck, CircleHelp, Copy, Eye, ExternalLink, Flag, ListOrdered, PanelLeftOpen, Sparkles, Trash2, Type, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { fontFamily, LESSON_FONTS, LESSON_SIZES, WRITTEN_RUBRICS, type CourseBlock, type LessonFont, type LessonSize } from "../../../../server/lib/courseBlocks";
import { ConfirmButton } from "../shared";
import { BlockEditor, DocProvider, DocToolbar, focusBlock, HashtagPicker, makeText, PageAdd, remapIds, sendableBlocks, type PageItem } from "./BlockEditor";
import { ModulePanel, lessonPlace } from "./CoursePanel";
import { CreatorShell } from "./CreatorShell";
import { IssueList, NotionConflict, SaveStatus, useDocSaver, useLeaveGuard, useLeaveWarning } from "./EditorParts";
import { LESSON_STATUS_LABEL, notionUrl } from "./labels";

type Lesson = RouterOutputs["build"]["lesson"];
// La page d'une expérience (Laura, 30 nov. 2026) : Contenu et Exercice ; le défi, la police et « Pour aller plus loin » sont des champs de la fiche
type RubricKey = "contenu" | "exercice";
type LessonRubrics = Record<RubricKey, CourseBlock[]>;
type PageBlock = "test" | "presentation" | "contenu" | "vivre" | "exercice" | "defi";
type Part = "presentation" | "experience" | "prolonger" | "";
/**
 * La place d'une expérience dans sa brique. « Présentation » n'est plus une place : le texte d'ouverture est la rubrique
 * Présentation de l'expérience principale (il ne reste proposé qu'aux anciennes fiches « Présentation », pour en sortir).
 */
// « Pour prolonger » et la Présentation ne sont plus des places à choisir : proposées seulement si l'expérience y est encore
const PLACES: [Part, string][] = [["presentation", "Présentation (ancienne fiche)"], ["experience", "L’expérience · principale"], ["", "Autre expérience du module"], ["prolonger", "Pour prolonger (ancien rangement)"]];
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
  const [f, setF] = useState({ title: l.title, position: l.position, status: l.status, durationMin: l.durationMin, testUrl: l.testUrl, testId: l.testId, hashtagIds: l.hashtagIds, exerciseKey: l.exerciseKey, part: l.part as Part, presentation: l.presentation, steps: l.steps, challenge: l.challenge, font: l.font as LessonFont, textSize: l.textSize as LessonSize, furtherIds: l.furtherIds });
  const [rubrics, setRubrics] = useState<LessonRubrics>(l.rubrics);
  const [issues, setIssues] = useState(l.issues);
  const [conflict, setConflict] = useState(false);
  const [panel, setPanel] = useState(true);
  const [shown, setShown] = useState<Set<PageBlock>>(() => {
    const removed = readRemoved(l.id);
    const out = new Set<PageBlock>();
    if (l.testId || l.testUrl || !removed.includes("test")) out.add("test");
    // La fiche (Présentation, encadré, défi) s'écrit dans l'expérience principale : elle y est toujours proposée
    const main = l.part === "experience";
    if (main || l.presentation) out.add("presentation");
    if (main || l.steps) out.add("vivre");
    if (main || l.challenge) out.add("defi");
    for (const key of ["contenu", "exercice"] as const) if (hasBlocks(l.rubrics[key])) out.add(key);
    return out;
  });
  const reveal = (id: PageBlock) => setShown((s) => new Set(s).add(id));
  const conceal = (id: PageBlock) => setShown((s) => { const next = new Set(s); next.delete(id); return next; });
  const live = useRef({ f, rubrics });
  live.current = { f, rubrics };
  const save = trpc.build.saveLesson.useMutation();

  const write = async () => {
    const { f: form, rubrics: current } = live.current;
    const sent = Object.fromEntries(WRITTEN_RUBRICS.map((r) => [r.key, sendableBlocks(current[r.key as RubricKey])])) as LessonRubrics;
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
    for (const key of ["contenu", "exercice"] as const) {
      const mapped = remapIds(next[key], sent[key], fresh.rubrics[key]);
      if (!mapped) { await utils.build.invalidate(); return reload(); }
      next[key] = mapped;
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
  const removeLink = (id: "test") => {
    set({ testUrl: "", testId: null });
    conceal(id);
    writeRemoved(l.id, [...new Set([...readRemoved(l.id), id])]);
  };
  const addLink = (id: "test") => {
    flushSync(() => reveal(id));
    writeRemoved(l.id, readRemoved(l.id).filter((x) => x !== id));
    (document.querySelector(`[data-page-field="${id}"]`) as HTMLElement | null)?.focus();
  };
  // Un bloc Notion que l'application ne sait pas afficher reste dans Notion, quoi qu'il arrive
  const removeRubric = (key: RubricKey) => { setBlocks(key, live.current.rubrics[key].filter((b) => b.type === "unknown")); conceal(key); };
  const addRubric = (key: RubricKey, kind: "paragraph" | "bullet" | "number") => {
    const list = live.current.rubrics[key];
    const first = list.find((b) => b.type !== "unknown") ?? makeText(kind);
    flushSync(() => { reveal(key); if (!list.includes(first)) setBlocks(key, [...list, first]); });
    focusBlock(first);
  };
  // Un champ de la fiche : il apparaît et reçoit le curseur
  const addField = (id: "presentation" | "vivre" | "defi", field: string) => { flushSync(() => reveal(id)); (document.querySelector(`[data-page-field="${field}"]`) as HTMLElement | null)?.focus(); };
  const insertInContent = (b: CourseBlock) => {
    flushSync(() => { reveal("contenu"); setBlocks("contenu", [...live.current.rubrics.contenu, b]); });
    focusBlock(b);
  };
  const offered: (PageItem & { block: PageBlock })[] = [
    { block: "test", id: "b-test", label: "Test intégré", desc: "Un test du Catalogue des tests", icon: <CircleCheck size={14} />, add: () => addLink("test") },
    { block: "presentation", id: "b-presentation", label: "Présentation", desc: "La page 1 de l’expérience", icon: <BookOpenText size={14} />, add: () => addField("presentation", "presentation") },
    { block: "contenu", id: "b-contenu", label: "Contenu", desc: "Texte, titres, couleurs, liens", icon: <Type size={14} />, add: () => addRubric("contenu", "paragraph") },
    { block: "vivre", id: "b-vivre", label: "Ce que vous allez vivre", desc: "Les étapes, dans l’encadré de présentation", icon: <ListOrdered size={14} />, add: () => addField("vivre", "steps") },
    { block: "exercice", id: "b-exercice", label: "Questions clés", desc: "Réponses dans « Mes réponses »", icon: <CircleHelp size={14} />, add: () => addRubric("exercice", "bullet") },
    { block: "defi", id: "b-defi", label: "Défi dans le réseau", desc: "Avec le bouton « J’ai relevé ce défi »", icon: <Flag size={14} />, add: () => addField("defi", "challenge") },
  ];
  const setStatus = (status: Lesson["status"]) => { live.current = { ...live.current, f: { ...live.current.f, status } }; setF((x) => ({ ...x, status })); saver.touchAndSave(); };
  // Changer de place dans la brique s'enregistre tout de suite : l'expérience arrive à la fin de sa nouvelle partie
  const setPart = (part: Part) => { live.current = { ...live.current, f: { ...live.current.f, part } }; setF((x) => ({ ...x, part })); saver.touchAndSave(); };

  const home = l.moduleId ? `/admin/createur/modules/${l.moduleId}` : "/admin/createur";
  const archive = trpc.build.archiveLesson.useMutation({ onSuccess: () => { utils.build.invalidate(); toast.success("Expérience supprimée, à la corbeille de Notion"); navigate(home); }, onError: (e) => toast.error(e.message) });
  const [deleting, setDeleting] = useState(false);
  const duplicate = trpc.build.duplicateLesson.useMutation({ onSuccess: (r) => { utils.build.invalidate(); toast.success("Expérience copiée dans Notion, en brouillon"); navigate(`/admin/createur/experiences/${r.id}`); }, onError: (e) => toast.error(e.message, { duration: 8000 }) });
  useLeaveWarning(saver.state !== "saved");
  const leave = useLeaveGuard({ pending: saver.pending, auto, save: saver.saveNow });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void saver.saveNow(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saver.saveNow]);

  // Arrivée depuis « Écrire la présentation » : la page descend jusqu'à la rubrique
  useEffect(() => {
    if (window.location.hash !== "#presentation") return;
    const el = document.querySelector('[data-page-field="presentation"]') as HTMLElement | null;
    el?.scrollIntoView({ block: "center" });
    el?.focus({ preventScroll: true });
  }, []);

  const place = lessonPlace(module, l.id);
  const prev = place?.prev;
  const next = place?.next;
  return (
    <CreatorShell wide={panel} aside={panel ? <ModulePanel m={module} currentLesson={l.id} onHide={() => setPanel(false)} /> : <div className="flex flex-col items-center pt-7 w-[60px]"><button type="button" aria-label="Afficher la brique" title="Afficher la brique" className="cr-icon w-9 h-9" style={{ background: "var(--p-accent-soft)", color: "var(--p-accent)" }} onClick={() => setPanel(true)}><PanelLeftOpen size={17} /></button></div>} crumbs={[...crumbs, { label: f.title || "Sans titre" }]} actions={
      <>
        <SaveStatus state={saver.state} auto={auto} />
        <Link to={`/admin/createur/experiences/${l.id}/apercu`} className="cr-btn"><Eye size={16} /> Aperçu</Link>
        {/* Supprimer se voit d'emblée, en haut de l'éditeur (Laura, 30 nov. 2026) */}
        <button type="button" className="cr-btn" aria-label="Supprimer l’expérience" title="Supprimer l’expérience" disabled={archive.isPending} onClick={() => setDeleting(true)}><Trash2 size={16} /></button>
        <button type="button" className="cr-btn cr-btn-primary" disabled={!f.title.trim() || saver.state === "saving" || conflict} title="Ctrl ou Cmd + S" onClick={() => void saver.saveNow()}><Check size={16} /> Enregistrer</button>
      </>
    }>
      {leave}
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent className="sm:max-w-[480px]" aria-describedby={undefined}>
          <DialogTitle className="serif text-[28px] font-normal">Supprimer l’expérience</DialogTitle>
          <p className="m-0 text-[14.5px] leading-relaxed">« {f.title || "Sans titre"} » part à la corbeille de Notion et disparaît pour les membres. Leurs réponses restent dans leur journal.</p>
          <span className="flex flex-wrap justify-end gap-2 pt-1"><button type="button" className="p-btn-outline p-btn-sm" onClick={() => setDeleting(false)}>Annuler</button><button type="button" className="p-btn-primary p-btn-sm" disabled={archive.isPending} onClick={() => archive.mutate({ id: l.id })}>{archive.isPending ? "Suppression…" : "Supprimer"}</button></span>
        </DialogContent>
      </Dialog>
      <main className="w-full max-w-[1250px] mx-auto px-3 sm:px-6 lg:px-10 pt-7 pb-14 flex flex-wrap gap-7 items-start">
        <DocProvider className="flex-[999_1_560px] min-w-0">
          <article className="cr-doc p-card px-4 py-6 sm:px-8 sm:py-9 lg:pl-[88px] lg:pr-16 lg:pt-12 lg:pb-11 flex flex-col" style={{ fontFamily: fontFamily(f.font), ["--cr-size" as string]: LESSON_SIZES.find((x) => x.key === f.textSize)?.scale ?? 1 }}>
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
              {/* La fiche de l'expérience : des champs de la base Expériences, lus en page 1 côté membre */}
              {shown.has("presentation") && (
                <PropRow icon={<BookOpenText size={15} strokeWidth={1.6} />} label="Présentation" onRemove={() => { set({ presentation: "" }); conceal("presentation"); }}>
                  <AutoGrow field="presentation" label="Présentation" className="cr-prop" placeholder="Ce que la personne lit avant de commencer…" value={f.presentation} onChange={(presentation) => set({ presentation })} />
                  <span className="block text-[11.5px] p-muted leading-snug">Page 1 de l’expérience, avant « Continuer vers l’expérience ». Une ligne vide sépare deux paragraphes.</span>
                </PropRow>
              )}
              {shown.has("vivre") && (
                <PropRow icon={<ListOrdered size={15} strokeWidth={1.6} />} label="Ce que vous allez vivre" onRemove={() => { set({ steps: "" }); conceal("vivre"); }}>
                  <AutoGrow field="steps" label="Ce que vous allez vivre" className="cr-prop" placeholder="Une étape par ligne…" value={f.steps} onChange={(steps) => set({ steps })} />
                  <span className="block text-[11.5px] p-muted leading-snug">Une étape par ligne, dans l’encadré, avec la durée.</span>
                </PropRow>
              )}
            </div>
            <DocToolbar />
            {shown.has("contenu") && (
              <section className="cr-removable flex flex-col" aria-label="Bloc Contenu">
                <div className="flex flex-wrap items-center justify-between min-h-[28px] px-2"><span className="cr-remove text-[10px] font-medium tracking-[0.12em] p-muted">CONTENU</span><RemoveBlock label="Contenu" filled={hasWritten(rubrics.contenu)} onRemove={() => removeRubric("contenu")} /></div>
                <BlockEditor label="Contenu" emptyHeight blocks={rubrics.contenu} onChange={(b) => setBlocks("contenu", b)} />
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
                  <div className="flex flex-wrap items-center justify-between gap-x-2 px-2"><span className="text-[11px] tracking-[0.22em]" style={{ color: "var(--p-gold)" }}>DÉFI DANS LE RÉSEAU</span><RemoveBlock label="Défi dans le réseau" filled={!!f.challenge.trim()} onRemove={() => { set({ challenge: "" }); conceal("defi"); }} /></div>
                  <div className="px-2"><AutoGrow field="challenge" label="Défi dans le réseau" className="cr-prop cr-defi-text" placeholder="Le défi à relever dans le réseau…" value={f.challenge} onChange={(challenge) => set({ challenge })} /></div>
                  <span className="text-[11px] px-2 p-muted">Le champ « Défi » de la fiche Notion. Les membres verront aussi le bouton « J’ai relevé ce défi ».</span>
                </div>
              </section>
            )}

            {/* Une seule liste d'expériences à proposer ensuite : « Pour aller plus loin » (Laura, 30 nov. 2026). Il n'y a plus de « Pour prolonger » dans l'espace créateur. */}
            <FurtherSection value={f.furtherIds} choices={l.furtherChoices} onChange={(furtherIds) => set({ furtherIds })} />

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
                {PLACES.filter(([key]) => (key !== "presentation" && key !== "prolonger") || f.part === key).map(([key, label]) => <button key={key || "autre"} type="button" role="radio" aria-checked={f.part === key} disabled={saver.state === "saving" || !l.moduleId} className="text-left rounded-[7px] px-2.5 py-2 text-[12.5px]" style={f.part === key ? { background: "var(--p-accent-soft)", color: "var(--p-accent)", fontWeight: 600 } : { color: "var(--p-ink-2)" }} onClick={() => { if (f.part !== key) setPart(key); }}>{label}</button>)}
              </div>
              <span className="text-[11px] p-muted leading-snug">{f.part === "experience" ? "Un module peut avoir plusieurs expériences principales : elles s’affichent l’une après l’autre." : "Proposez-la au membre depuis « Pour aller plus loin » d’une expérience principale."}</span>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-[12px] font-medium">Statut du contenu</span>
              <div role="radiogroup" aria-label="Statut du contenu" className="flex flex-wrap gap-1 rounded-[10px] border p-[3px]" style={{ background: "var(--p-surface)", borderColor: "var(--p-line)" }}>
                {(Object.entries(LESSON_STATUS_LABEL) as [Lesson["status"], string][]).map(([s, label]) => <button key={s} type="button" role="radio" aria-checked={f.status === s} disabled={saver.state === "saving"} className="flex-[1_1_auto] rounded-[7px] px-2 py-[7px] text-[11.5px] font-medium whitespace-nowrap" style={f.status === s ? { background: s === "publie" ? "rgba(46, 125, 80, .12)" : "var(--p-surface-2)", color: s === "publie" ? "var(--p-ok)" : "var(--p-accent)" } : { color: "var(--p-ink-2)" }} onClick={() => { if (f.status !== s) setStatus(s); }}>{label}</button>)}
              </div>
              <span className="text-[11px] p-muted leading-snug">{f.status === "publie" ? "Visible par les membres. Vos modifications leur arrivent quand vous cliquez sur Enregistrer." : "Invisible des membres. Tout s’enregistre au fil de votre écriture."}</span>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-[12px] font-medium">Police</span>
              <div role="radiogroup" aria-label="Police" className="flex flex-col gap-[3px] rounded-[10px] border p-[3px]" style={{ background: "var(--p-surface)", borderColor: "var(--p-line)" }}>
                {LESSON_FONTS.map((x) => <button key={x.key || "site"} type="button" role="radio" aria-checked={f.font === x.key} className="text-left rounded-[7px] px-2.5 py-2 text-[15px]" style={{ fontFamily: fontFamily(x.key), ...(f.font === x.key ? { background: "var(--p-accent-soft)", color: "var(--p-accent)", fontWeight: 600 } : { color: "var(--p-ink-2)" }) }} onClick={() => { if (f.font !== x.key) set({ font: x.key }); }}>{x.label}{!x.key && <span className="text-[11px] font-normal p-muted" style={{ fontFamily: "var(--p-sans)" }}> · celle du site</span>}</button>)}
              </div>
              <span className="text-[11px] p-muted leading-snug">Pour tout le texte de l’expérience, chez le membre. Les grands titres gardent le style du site.</span>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-[12px] font-medium">Taille du texte</span>
              <div role="radiogroup" aria-label="Taille du texte" className="flex gap-[3px] rounded-[10px] border p-[3px]" style={{ background: "var(--p-surface)", borderColor: "var(--p-line)" }}>
                {LESSON_SIZES.map((x) => <button key={x.key || "normale"} type="button" role="radio" aria-checked={f.textSize === x.key} className="flex-1 rounded-[7px] px-2.5 py-2" style={{ fontSize: x.key ? 15.5 : 13, ...(f.textSize === x.key ? { background: "var(--p-accent-soft)", color: "var(--p-accent)", fontWeight: 600 } : { color: "var(--p-ink-2)" }) }} onClick={() => { if (f.textSize !== x.key) set({ textSize: x.key }); }}>{x.label}</button>)}
              </div>
              <span className="text-[11px] p-muted leading-snug">Pour tout le texte de l’expérience. Notion ne garde pas une taille par mot : elle se choisit ici, pour toute la page.</span>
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

/**
 * « Pour aller plus loin » : d'autres expériences de la base, de n'importe quel module, choisies dans une liste.
 * Côté membre, elles s'affichent à la dernière étape du module ; la relation est écrite dans Notion.
 */
function FurtherSection({ value, choices, onChange }: { value: number[]; choices: Lesson["furtherChoices"]; onChange: (ids: number[]) => void }) {
  const picked = value.flatMap((id) => choices.filter((c) => c.id === id));
  const left = choices.filter((c) => !value.includes(c.id));
  const modules = [...new Set(left.map((c) => c.module || "Sans module"))].sort((a, b) => a.localeCompare(b, "fr"));
  return (
    <section className="flex flex-col mt-7" aria-labelledby="plus-loin">
      <div className="px-2"><h2 id="plus-loin" className="cr-doc-h">Pour aller plus loin</h2><p className="m-0 mt-0.5 mb-3 text-[12px] p-muted">D’autres expériences, de n’importe quel module, proposées sous les exercices. Choisissez-les dans la liste.</p></div>
      <ul className="list-none m-0 p-0 px-2 flex flex-col gap-1.5">
        {picked.map((c) => (
          <li key={c.id} className="flex items-center gap-2.5 rounded-[10px] border px-3 py-2" style={{ borderColor: "var(--p-line)" }}>
            <ArrowUpRight size={15} className="flex-none p-muted" />
            <Link to={`/admin/createur/experiences/${c.id}`} className="flex-1 min-w-0 text-[14px] font-medium no-underline" style={{ color: "var(--p-ink)" }}>{c.title}<span className="block text-[11px] font-normal p-muted">{[c.module, c.published ? "" : "pas encore publiée, invisible des membres"].filter(Boolean).join(" · ")}</span></Link>
            <button type="button" aria-label={`Retirer « ${c.title} » de Pour aller plus loin`} title="Retirer" className="cr-icon flex-none" onClick={() => onChange(value.filter((id) => id !== c.id))}><X size={15} /></button>
          </li>
        ))}
        {!picked.length && <li className="text-[13px] p-muted">Rien pour l’instant.</li>}
      </ul>
      <label className="px-2 mt-2.5 max-w-[420px] flex flex-col">
        <span className="sr-only">Ajouter une expérience à Pour aller plus loin</span>
        <select className="w-full h-9 px-2.5 rounded-lg border text-[13px] cursor-pointer" style={{ borderColor: "var(--p-line)", background: "var(--p-surface-2)", color: "var(--p-ink)" }} value="" disabled={!left.length || value.length >= 20}
          onChange={(e) => { if (e.target.value) onChange([...value, Number(e.target.value)]); }}>
          <option value="">{left.length ? "Ajouter une expérience…" : "Aucune autre expérience"}</option>
          {modules.map((name) => <optgroup key={name} label={name}>{left.filter((c) => (c.module || "Sans module") === name).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</optgroup>)}
        </select>
      </label>
    </section>
  );
}
