import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import { Link, useNavigate } from "react-router";
import { ArrowDown, ArrowUp, CircleCheck, Copy, Eye, FileText, Flag, GripVertical, PenLine, Pencil, Plus, Trash2, Video } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { LESSON_TYPE_LABEL, type LessonType } from "../../../../server/lib/courseBlocks";
import { ConfirmButton, Select } from "../shared";
import { useLeaveWarning } from "./EditorParts";
import { LESSON_STATUS_LABEL, PART_GROUPS, partLabel, type PartKey } from "./labels";
import { ProlongerPicker } from "./Prolonger";

type Module = RouterOutputs["build"]["module"];
type Lesson = Module["parts"]["presentation"][number];
type Group = { key: PartKey; label: string; hint: string; lessons: Lesson[] };
/** Où tomberait l'expérience qu'on déplace : sa place dans une des parties de la brique. */
type Target = { part: PartKey; index: number };

const groupsOf = (m: Module): Group[] => PART_GROUPS.map((g) => ({ ...g, lessons: m.parts[g.key || "sans"] })).filter((g) => g.key || g.lessons.length);

const iconBtn = "cr-icon";
const TYPE_TILE: Record<LessonType, { icon: typeof Video; fg: string }> = { contenu: { icon: FileText, fg: "var(--p-ink-2)" }, video: { icon: Video, fg: "var(--p-accent)" }, exercice: { icon: PenLine, fg: "var(--p-gold)" }, test: { icon: CircleCheck, fg: "var(--p-ink-warm)" }, defi: { icon: Flag, fg: "var(--p-accent-hover)" } };

/** Le champ Type n'est plus à choisir dans Construire : une leçon de contenu avec une vidéo ou un test se montre comme telle. */
export const shownType = (l: { type: LessonType; hasVideo: boolean; hasTest: boolean }): LessonType => (l.type !== "contenu" ? l.type : l.hasVideo ? "video" : l.hasTest ? "test" : "contenu");

/** Le format d'une leçon, d'un coup d'œil. */
export function TypeTile({ type, size = 32 }: { type: LessonType; size?: number }) {
  const { icon: Icon, fg } = TYPE_TILE[type];
  return <span aria-hidden="true" className="flex-none rounded-md flex items-center justify-center" style={{ width: size, height: size, background: "var(--p-surface-2)", color: fg }}><Icon size={size >= 32 ? 16 : 14} /></span>;
}
const mouse = window.matchMedia("(pointer: fine)").matches; // au doigt, les flèches suffisent
const isPublished = (l: { status: string }) => l.status === "publie";

/** Les expériences d'une brique, en trois parties : créer, publier, réordonner, passer d'une partie à l'autre (glisser-déposer, ou flèches sur téléphone). */
export function Outline({ m }: { m: Module }) {
  const utils = trpc.useUtils();
  const [drag, setDrag] = useState<number | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  // Le nouvel ordre se voit tout de suite : l'écriture dans Notion suit, sans bloquer le déplacement suivant
  const [moving, setMoving] = useState<Group[] | null>(null);
  const [writing, setWriting] = useState(false);
  const [landed, setLanded] = useState<number | null>(null);
  const [adding, setAdding] = useState<PartKey | null>(null);
  const refresh = () => utils.build.invalidate();
  const movedLesson = trpc.build.reorderLessons.useMutation();
  const dupLesson = trpc.build.duplicateLesson.useMutation({ onSuccess: () => { refresh(); toast.success("Expérience copiée dans Notion, en brouillon"); }, onError: (e) => toast.error(e.message, { duration: 8000 }) });
  const setLesson = trpc.build.setLessonStatus.useMutation({
    onSuccess: (_r, v) => { refresh(); toast.success(v.status === "publie" ? "Expérience publiée dans Notion et ici" : "Expérience dépubliée dans Notion et ici"); },
    onError: (e) => toast.error(e.message, { duration: 8000 }),
  });
  const archiveLesson = trpc.build.archiveLesson.useMutation({ onSuccess: () => { refresh(); toast.success("Expérience à la corbeille de Notion"); }, onError: (e) => toast.error(e.message, { duration: 8000 }) });
  const busy = dupLesson.isPending;

  const groups = moving ?? groupsOf(m);
  useLeaveWarning(writing);

  // La ligne déplacée reste marquée un instant une fois Notion à jour : on voit où elle est arrivée
  useEffect(() => {
    if (!landed || writing) return;
    const t = setTimeout(() => setLanded(null), 1800);
    return () => clearTimeout(t);
  }, [landed, writing]);

  /** Les écritures partent une à une, dans l'ordre des gestes. Si l'une échoue, on repart de ce que Notion a vraiment reçu. */
  const queue = useRef({ chain: Promise.resolve(), waiting: 0, failed: false });
  const enqueue = (write: () => Promise<unknown>) => {
    const q = queue.current;
    q.waiting++;
    setWriting(true);
    q.chain = q.chain.then(async () => {
      if (!q.failed) {
        try { await write(); } catch (e) { q.failed = true; toast.error(e instanceof Error ? e.message : "L’écriture dans Notion a échoué.", { duration: 8000 }); }
      }
      if (--q.waiting > 0) return;
      const failed = q.failed;
      q.failed = false;
      await refresh();
      if (q.waiting > 0) return; // un autre geste est arrivé pendant la relecture
      setMoving(null);
      setWriting(false);
      if (!failed) toast.success("Nouvel ordre enregistré dans Notion");
    });
  };

  /** Placer une expérience à un rang d'une partie, la sienne ou une autre. */
  const moveLesson = (lessonId: number, dest: Group, to: number) => {
    const lesson = groups.flatMap((g) => g.lessons).find((l) => l.id === lessonId)!;
    const next = groups.map((g) => ({ ...g, lessons: g.lessons.filter((l) => l.id !== lessonId) }));
    const list = next.find((g) => g.key === dest.key)!.lessons;
    list.splice(to, 0, lesson);
    setMoving(next);
    setLanded(lessonId);
    const lessonIds = list.map((l) => l.id);
    enqueue(() => movedLesson.mutateAsync({ moduleId: m.id, part: dest.key, lessonIds }));
  };

  /** Les flèches suivent le même chemin : au bout d'une partie, l'expérience passe dans la partie voisine. */
  const stepLesson = (l: Lesson, g: Group, direction: -1 | 1) => {
    const i = g.lessons.findIndex((x) => x.id === l.id);
    if (g.lessons[i + direction]) return moveLesson(l.id, g, i + direction);
    const other = groups[groups.findIndex((x) => x.key === g.key) + direction];
    if (other) moveLesson(l.id, other, direction === 1 ? 0 : other.lessons.length);
  };

  const pointer = useRef({ x: 0, y: 0 });
  const grabbed = useRef({ width: 0, title: "" });
  const ghost = useRef<HTMLDivElement>(null);
  const targetNow = useRef<Target | null>(null);

  /** Clic tenu, léger déplacement : la ligne part. Un simple clic reste un clic. Les boutons de la ligne gardent leur rôle. */
  const press = (id: number, title: string) => (e: ReactPointerEvent<HTMLElement>) => {
    if (busy || e.button !== 0 || e.pointerType !== "mouse") return;
    if ((e.target as HTMLElement).closest("button, input, select, textarea, [role='dialog']")) return;
    const width = e.currentTarget.getBoundingClientRect().width;
    const { clientX: x0, clientY: y0 } = e;
    const stop = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", stop); };
    const onMove = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      stop();
      pointer.current = { x: ev.clientX, y: ev.clientY };
      grabbed.current = { width, title };
      flushSync(() => setDrag(id)); // le glissement écoute dès maintenant : un geste vif ne doit perdre ni un mouvement, ni le relâchement
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
  };

  /** Seule la hauteur du curseur compte : moitié haute d'une ligne, on arrive avant elle ; moitié basse, après elle. */
  const targetAt = (y: number): Target | null => {
    const middle = (el: Element) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
    const cards = [...document.querySelectorAll("[data-part]")];
    if (drag === null || !cards.length) return null;
    const i = cards.findIndex((card) => y <= card.getBoundingClientRect().bottom + 6);
    const card = cards[i === -1 ? cards.length - 1 : i];
    const g = groups[i === -1 ? cards.length - 1 : i];
    const head = card.querySelector("[data-part-head]");
    if (head && y < head.getBoundingClientRect().bottom) return { part: g.key, index: 0 };
    return { part: g.key, index: [...card.querySelectorAll("[data-lesson]")].filter((row) => y > middle(row)).length };
  };

  /** Le rang final, une fois retiré ce qu'on déplace. Rien si la ligne ne bouge pas. */
  const landing = (t: Target | null): { to: number; group: Group } | null => {
    if (!t || drag === null) return null;
    const group = groups.find((g) => g.key === t.part);
    if (!group) return null;
    const from = group.lessons.findIndex((l) => l.id === drag);
    const to = from >= 0 && t.index > from ? t.index - 1 : t.index;
    return to === from ? null : { to, group };
  };

  // Pendant le glissement : la ligne suit le curseur sans repeindre la page, et la page défile près des bords de l'écran
  useEffect(() => {
    if (drag === null) return;
    const locate = () => {
      const { x, y } = pointer.current;
      if (ghost.current) ghost.current.style.transform = `translate3d(${x - 20}px, ${y - 20}px, 0)`;
      const next = targetAt(y);
      if (JSON.stringify(next) !== JSON.stringify(targetNow.current)) { targetNow.current = next; setTarget(next); }
    };
    const onMove = (e: PointerEvent) => { pointer.current = { x: e.clientX, y: e.clientY }; locate(); };
    const stop = () => { targetNow.current = null; setDrag(null); setTarget(null); };
    const onUp = (e: PointerEvent) => {
      onMove(e); // la ligne tombe là où on la lâche
      const goal = landing(targetNow.current);
      if (goal) moveLesson(drag, goal.group, goal.to);
      stop();
      // Le clic qui suit le relâchement ne doit pas ouvrir la fiche survolée
      const swallow = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") stop(); };
    let frame = 0;
    const scroll = () => {
      const y = pointer.current.y;
      const zone = 90;
      const speed = y < zone ? (y - zone) / 5 : y > window.innerHeight - zone ? (y - window.innerHeight + zone) / 5 : 0;
      if (speed) { window.scrollBy(0, speed); locate(); }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    document.documentElement.classList.add("p-dragging");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", onKey);
    locate();
    return () => {
      cancelAnimationFrame(frame);
      document.documentElement.classList.remove("p-dragging");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag, groups]);

  const goal = landing(target);
  const lessonMark = (part: PartKey, index: number) => !!goal && target?.part === part && target.index === index;
  const held = (id: number) => (drag === id ? { opacity: 0.4 } : {});
  const all = groups.flatMap((g) => g.lessons);
  const first = all[0]?.id;
  const last = all[all.length - 1]?.id;

  return (
    <section className="flex flex-col" aria-label="Les expériences de la brique">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><h3 className="m-0 text-[16px]">Les expériences de la brique</h3><p className="m-0 mt-1 text-[12px] p-muted">{all.length} expérience{all.length > 1 ? "s" : ""} · {all.filter(isPublished).length} publiée{all.filter(isPublished).length > 1 ? "s" : ""}{(busy || writing) ? " · écriture dans Notion…" : ""}</p></div>
      </div>
      {/* Un lien ne doit pas lancer le glissement du navigateur à la place du nôtre */}
      <ol className="list-none m-0 p-0 flex flex-col gap-4" onDragStart={(e) => e.preventDefault()}>
        {groups.map((g) => (
          <li key={g.key || "sans"} data-part={g.key} className="relative">
            <div className="overflow-hidden rounded-2xl border" style={{ background: "var(--p-surface)", borderColor: g.key === "experience" ? "var(--p-gold)" : "var(--p-line)", ...(goal?.group.key === g.key ? { outline: "2px solid var(--p-accent)" } : {}) }}>
              <div data-part-head className="p-3 sm:p-4 flex flex-wrap items-center gap-x-2 gap-y-1" style={{ background: "var(--p-surface-2)", borderBottom: "1px solid var(--p-line)" }}>
                <span className="flex-[1_1_180px] min-w-0 flex flex-col px-1">
                  <span className="font-semibold text-[14px] leading-snug" style={g.key === "experience" ? { color: "var(--p-gold)" } : undefined}>{g.key === "experience" && g.lessons.length > 1 ? `L’expérience · ${g.lessons.length} principales` : g.label}</span>
                  <span className="text-[11px] p-muted">{g.hint}</span>
                </span>
                {g.key === "experience" && g.lessons.length > 1 && <span className="text-[11px]" style={{ color: "var(--p-gold)" }}>Elles s’affichent l’une après l’autre</span>}
              </div>
              <ul className="list-none m-0 p-0 flex flex-col" aria-label={g.label}>
                {g.lessons.length === 0 && g.key !== "presentation" && <li className="relative p-4 text-center text-[13px] p-muted">{lessonMark(g.key, 0) && <DropMarker edge="top" offset={6} />}{g.key === "experience" ? "Pas encore d’expérience principale : la brique ne s’ouvre pas tant qu’aucune expérience n’est publiée." : "Rien ici pour l’instant. Déposez une expérience ou ajoutez-en une."}</li>}
                {g.lessons.map((l, n) => (
                  <li key={l.id} data-lesson={n} onPointerDown={press(l.id, l.title)} className={`relative px-3 sm:px-4 py-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 lg:cursor-grab lg:select-none ${drag !== null ? "" : "hover:bg-[var(--p-hover-soft)]"}`} style={{ ...(n > 0 ? { borderTop: "1px solid var(--p-line)" } : {}), ...held(l.id), ...(landed === l.id ? { background: "var(--p-surface-2)" } : {}) }}>
                    {lessonMark(g.key, n) && <DropMarker edge="top" offset={6} />}
                    {n === g.lessons.length - 1 && lessonMark(g.key, n + 1) && <DropMarker edge="bottom" offset={6} />}
                    <span aria-hidden="true" title="Glisser pour déplacer" className="hidden lg:flex w-7 justify-center p-muted"><GripVertical size={16} /></span>
                    <TypeTile type={shownType(l)} />
                    <Link to={`/admin/createur/experiences/${l.id}`} className="flex-[1_1_180px] min-w-0 flex flex-col gap-0.5 px-1 no-underline" style={{ color: "var(--p-ink)" }}>
                      <span className="font-medium text-[13px] leading-snug break-words">{l.title}</span>
                      <span className="text-[11px] p-muted flex flex-wrap items-center gap-x-1.5"><span>{LESSON_TYPE_LABEL[shownType(l)]}</span>{l.durationMin ? <span>· {l.durationMin} min</span> : null}{l.hasVideo && shownType(l) !== "video" && <span className="flex items-center gap-1">· <Video size={11} /> vidéo</span>}{l.hasTest && shownType(l) !== "test" && <span className="flex items-center gap-1">· <CircleCheck size={11} /> test</span>}{l.issues.length > 0 && <span style={{ color: "var(--p-gold)" }}>· {l.issues.length} point{l.issues.length > 1 ? "s" : ""} à regarder</span>}</span>
                    </Link>
                    <button type="button" className="flex-none flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap" aria-label={`${l.status === "publie" ? "Dépublier" : "Publier"} ${l.title}`} title={l.status === "publie" ? "Cliquer pour dépublier" : "Cliquer pour publier"} disabled={setLesson.isPending} style={l.status === "publie" ? { background: "rgba(46, 125, 80, .12)", color: "var(--p-ok)" } : { background: "var(--p-surface-2)", color: "var(--p-ink-2)" }} onClick={() => setLesson.mutate({ id: l.id, status: l.status === "publie" ? "brouillon" : "publie" })}><span className="w-1.5 h-1.5 rounded-full" style={{ background: "currentColor" }} />{LESSON_STATUS_LABEL[l.status]}</button>
                    <span className="flex items-center flex-none">
                      <button type="button" aria-label={`Monter ${l.title}`} disabled={busy || l.id === first} className={iconBtn} onClick={() => stepLesson(l, g, -1)}><ArrowUp size={16} /></button>
                      <button type="button" aria-label={`Descendre ${l.title}`} disabled={busy || l.id === last} className={iconBtn} onClick={() => stepLesson(l, g, 1)}><ArrowDown size={16} /></button>
                      <button type="button" aria-label={`Dupliquer ${l.title}`} title="Dupliquer" disabled={busy || writing} className={iconBtn} onClick={() => dupLesson.mutate({ id: l.id })}><Copy size={16} /></button>
                      <Link to={`/admin/createur/experiences/${l.id}/apercu`} aria-label={`Aperçu de ${l.title}`} title="Aperçu comme un membre" className={iconBtn}><Eye size={16} /></Link>
                      <Link to={`/admin/createur/experiences/${l.id}`} aria-label={`Modifier ${l.title}`} title="Modifier" className={iconBtn}><Pencil size={16} /></Link>
                      <ConfirmButton label={<Trash2 size={16} />} className={iconBtn} question={`Supprimer « ${l.title} » ? Elle part à la corbeille de Notion et disparaît pour les membres. Leurs réponses restent dans leur journal.`} confirm="Supprimer" disabled={archiveLesson.isPending} onConfirm={() => archiveLesson.mutate({ id: l.id })} />
                    </span>
                  </li>
                ))}
                {g.key === "experience" && <li><button type="button" className="m-2 h-9 px-4 flex items-center gap-2 rounded-[14px] text-[12px] font-medium" style={{ color: "var(--p-accent)" }} onClick={() => setAdding(g.key)}><Plus size={16} /> Ajouter {g.lessons.length ? "une expérience" : "l’expérience principale"}</button></li>}
                {g.key === "presentation" && <li className="px-4 py-3 text-[12.5px] p-muted">{m.parts.experience[0] ? <>La présentation s’écrit dans la fiche de l’expérience principale : <Link to={`/admin/createur/experiences/${m.parts.experience[0].id}#presentation`} className="p-link">l’écrire dans « {m.parts.experience[0].title} »</Link>.</> : "Elle s’écrira dans la fiche de l’expérience principale."}</li>}
                {g.key === "prolonger" && <li className="p-3 max-w-[460px]"><ProlongerPicker m={m} onCreate={() => setAdding("prolonger")} /></li>}
              </ul>
            </div>
          </li>
        ))}
      </ol>
      <p className="m-0 mt-4 text-[12px] p-muted leading-relaxed">Toutes les expériences d’une brique s’ouvrent ensemble. {mouse ? "Pour déplacer une expérience, gardez le clic sur sa ligne et glissez, y compris d’une partie à l’autre : un trait rouge montre où elle arrivera. La touche Échap annule." : "Déplacez une expérience avec ses flèches : au bout d’une partie, elle passe dans la suivante."}</p>
      {drag !== null && createPortal(
        <div ref={ghost} aria-hidden="true" className="p-card fixed left-0 top-0 z-[60] flex items-center gap-2 px-3 py-2.5 font-medium pointer-events-none" style={{ width: Math.min(grabbed.current.width, 480), boxShadow: "0 12px 32px rgba(0, 0, 0, .18)", transform: `translate3d(${pointer.current.x - 20}px, ${pointer.current.y - 20}px, 0)` }}>
          <GripVertical size={16} className="flex-none p-muted" /><span className="truncate">{grabbed.current.title}</span>
        </div>,
        document.body,
      )}
      <AddLesson module={m} part={adding} onClose={() => setAdding(null)} />
    </section>
  );
}

/** Le trait qui montre où tombera ce qu'on déplace. Il ne prend aucune place : la liste ne bouge pas sous le curseur. */
function DropMarker({ edge, offset }: { edge: "top" | "bottom"; offset: number }) {
  return (
    <div aria-hidden="true" className="absolute left-0 right-0 z-20 h-3 flex items-center pointer-events-none" style={{ [edge]: -offset }}>
      <span className="w-3 h-3 rounded-full flex-none" style={{ background: "var(--p-accent)" }} />
      <span className="flex-1 h-[3px]" style={{ background: "var(--p-accent)" }} />
    </div>
  );
}

/** Ajouter une expérience à une partie de la brique : en brouillon, depuis la structure de la base ou un modèle de Notion. */
export function AddLesson({ module, part, onClose }: { module: Pick<Module, "id" | "name">; part: PartKey | null; onClose: () => void }) {
  const utils = trpc.useUtils();
  const navigate = useNavigate();
  const open = part !== null;
  const templates = trpc.build.templates.useQuery(undefined, { enabled: open });
  const blank = { title: "", intention: "", type: "contenu" as LessonType, source: "structure", templateId: "" };
  const [f, setF] = useState(blank);
  const create = trpc.build.createLesson.useMutation({
    onSuccess: (r) => { utils.build.invalidate(); onClose(); setF(blank); toast.success("Expérience créée dans Notion, en brouillon"); navigate(`/admin/createur/experiences/${r.id}`); },
    onError: (e) => toast.error(e.message),
  });
  const ready = f.title.trim() && (f.source !== "notion" || f.templateId);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-[500px]" aria-describedby={undefined}>
        <DialogTitle className="serif text-[28px] font-normal">Ajouter une expérience</DialogTitle>
        <p className="m-0 text-[14px] p-muted">Brique « {module.name} » · {partLabel(part ?? "")}</p>
        <form className="flex flex-col gap-3.5" onSubmit={(e) => { e.preventDefault(); if (ready && part !== null) create.mutate({ moduleId: module.id, part, title: f.title, intention: f.intention, type: f.type, source: f.source === "notion" ? { kind: "notion", templateId: f.templateId } : { kind: "structure" } }); }}>
          <label className="flex flex-col gap-1 text-[13px] p-muted"><span>Titre</span><input className="p-field" autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
          <label className="flex flex-col gap-1 text-[13px] p-muted"><span>Intention</span><input className="p-field" value={f.intention} onChange={(e) => setF({ ...f, intention: e.target.value })} /></label>
          {!!templates.data?.length && <Select label="Partir de" value={f.source} onChange={(source) => setF({ ...f, source })} options={[["structure", "La structure de la base"], ["notion", "Un modèle de la base Notion"]]} />}
          {f.source === "notion" && <Select label="Modèle" value={f.templateId} onChange={(templateId) => setF({ ...f, templateId })} options={[["", "Choisir…"], ...(templates.data ?? []).map((t): [string, string] => [t.id, t.name])]} />}
          <span className="flex justify-end gap-2 pt-1"><button type="button" className="p-btn-outline p-btn-sm" onClick={onClose}>Annuler</button><button type="submit" className="p-btn-primary p-btn-sm" disabled={!ready || create.isPending}>{create.isPending ? "Création dans Notion…" : "Créer en brouillon"}</button></span>
        </form>
      </DialogContent>
    </Dialog>
  );
}
