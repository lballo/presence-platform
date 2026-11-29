import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowDown, ArrowUp, BarChart3, BookOpen, CheckCircle2, Clock, ExternalLink, Eye, GripVertical, Layers, Leaf, Mail, Pencil, Plus, SlidersHorizontal, Trash2, Users, X } from "lucide-react";
import { toast } from "sonner";
import { Avatar } from "@/components/Avatar";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { AXES, axisColor } from "@/lib/experiences";
import { useUpload } from "@/lib/upload";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { LESSON_TYPE_LABEL, type CourseBlock } from "../../../../server/lib/courseBlocks";
import { Badge, ConfirmButton, Rows, Select, type Column } from "../shared";
import { ACCESS_LABEL, fullDate } from "../labels";
import { BlockEditor, DocProvider, DocToolbar, HashtagPicker, sendableBlocks } from "./BlockEditor";
import { CreatorShell } from "./CreatorShell";
import { useFreshNotion } from "./useFreshNotion";
import { shownType } from "./Outline";
import { COURSE_STATUS_LABEL, PUBLIC_LABEL, RHYTHM_LABEL, notionUrl } from "./labels";

type Course = RouterOutputs["build"]["course"];
type Tab = "modules" | "reglages" | "participants" | "stats";

/** Une formation : ses modules dans l'ordre (le parcours type), ses informations, ses participants et ses chiffres. */
export default function BuildCourse() {
  const id = Number(useParams().id);
  const q = trpc.build.course.useQuery({ id }, { retry: false });
  const status = trpc.build.status.useQuery();
  const [tab, setTab] = useState<Tab>("modules");
  useFreshNotion(status.data);
  const [revision, setRevision] = useState(0);
  const crumbs = [{ label: "Formations et modules", to: "/admin/createur" }];
  if (!q.data) return <CreatorShell crumbs={crumbs}><p className="p-muted text-center py-16 m-0">{q.isLoading ? "Chargement…" : (q.error?.message ?? "Formation introuvable")}</p></CreatorShell>;
  const c = q.data;
  const lessons = c.modules.flatMap((m) => m.lessons);
  const total = lessons.reduce((n, l) => n + (l.durationMin ?? 0), 0);
  const tabs: { id: Tab; label: string; icon: ReactNode; n?: number }[] = [
    { id: "modules", label: "Modules de la formation", icon: <Layers size={16} /> },
    { id: "reglages", label: "Informations", icon: <SlidersHorizontal size={16} /> },
    { id: "participants", label: "Participants", icon: <Users size={16} />, n: c.participants.length },
    { id: "stats", label: "Statistiques", icon: <BarChart3 size={16} /> },
  ];
  return (
    <CreatorShell crumbs={[...crumbs, { label: c.title }]} actions={<>{c.modules[0] && <Link to={`/parcours/experiences/${c.modules[0].id}`} className="cr-btn"><Eye size={16} /> Aperçu de la première brique</Link>}<CourseActions c={c} /></>}>
      <main className="w-full max-w-[1350px] mx-auto px-4 lg:px-10 pt-8 pb-14">
        <div className="mb-7 flex flex-wrap items-start justify-between gap-3">
          <div><p className="m-0 mb-2 text-[12px] font-medium" style={{ color: "var(--p-accent)" }}>VOTRE ESPACE DE TRANSMISSION</p><h1 className="m-0 text-[30px] leading-9">Un savoir à partager.</h1><p className="m-0 mt-2 text-[14px] p-muted">Donnez vie à votre formation, à votre rythme.</p></div>
          <StatusPill status={c.status} />
        </div>
        <div className="relative h-[190px] overflow-hidden rounded-2xl flex items-center justify-center" style={{ background: "var(--p-surface-2)" }}>
          {c.coverUrl ? <img src={c.coverUrl} alt="" className="w-full h-full object-cover" /> : <span aria-hidden="true" className="text-[64px]">{c.emoji || "🌱"}</span>}
          {c.tagline && <span className="absolute bottom-4 left-4 right-4 sm:right-auto sm:left-5 flex items-center gap-2 rounded-[14px] px-3 py-1.5 text-[12px] font-medium" style={{ background: "rgba(253, 251, 249, .95)" }}><Leaf size={14} className="flex-none" style={{ color: "var(--p-accent)" }} /><span className="truncate">{PUBLIC_LABEL[c.public]} · {RHYTHM_LABEL[c.rhythm]}</span></span>}
        </div>
        <div className="mt-6 flex items-start justify-between gap-4">
          <div className="min-w-0"><h2 className="m-0 text-[24px] leading-8 break-words">{c.emoji && c.coverUrl ? `${c.emoji} ` : ""}{c.title}</h2>{c.tagline && <p className="m-0 mt-2 max-w-[672px] text-[14px] leading-relaxed p-muted">{c.tagline}</p>}</div>
          <button type="button" aria-label="Modifier les informations de la formation" className="cr-icon w-9 h-9" onClick={() => setTab("reglages")}><Pencil size={16} /></button>
        </div>
        {c.status !== "publie" && <p className="m-0 mt-4 p-3 rounded-xl text-[13px]" style={{ background: "var(--p-surface-2)" }}>Cette formation n’est pas encore publiée : les membres du réseau ne la voient pas, même si ses expériences le sont. Les coachés dont l’offre la désigne la suivent quand même.</p>}
        <div role="tablist" aria-label="Rubriques de la formation" className="mt-7 flex gap-7 border-b overflow-x-auto" style={{ borderColor: "var(--p-line)", scrollbarWidth: "none" }}>
          {tabs.map((t) => <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className="cr-tab" onClick={() => setTab(t.id)}>{t.icon} {t.label}{t.n ? ` · ${t.n}` : ""}</button>)}
        </div>
        <div className="mt-7">
          {tab === "modules" && (
            <div className="flex flex-wrap gap-7 items-start">
              <div className="flex-[999_1_520px] min-w-0"><FormationModules c={c} /></div>
              <aside aria-label="La formation en un regard" className="flex-[1_1_200px] lg:max-w-[235px] lg:border-l lg:pl-6 pt-1" style={{ borderColor: "var(--p-line)" }}>
                <h3 className="m-0 text-[14px]">La formation en un regard</h3>
                <div className="mt-5 pb-5 border-b flex flex-col gap-4 text-[12px]" style={{ borderColor: "var(--p-line)" }}>
                  <span className="flex items-center gap-2.5"><Layers size={16} className="p-muted" /><span className="p-muted">Modules</span><span className="ml-auto font-semibold">{c.modules.length}</span></span>
                  <span className="flex items-center gap-2.5"><BookOpen size={16} className="p-muted" /><span className="p-muted">Expériences</span><span className="ml-auto font-semibold">{lessons.length}</span></span>
                  <span className="flex items-center gap-2.5"><CheckCircle2 size={16} className="p-muted" /><span className="p-muted">Publiées</span><span className="ml-auto font-semibold">{lessons.filter((l) => l.status === "publie").length}</span></span>
                  <span className="flex items-center gap-2.5"><Clock size={16} className="p-muted" /><span className="p-muted">Durée totale</span><span className="ml-auto font-semibold">{total} min</span></span>
                </div>
                <p className="m-0 mt-5 text-[10px] font-medium tracking-[0.12em] p-muted">FORMATS D’EXPÉRIENCES</p>
                <div className="mt-3 flex flex-wrap gap-2">{[...new Set(lessons.map(shownType))].map((t) => <span key={t} className="rounded border px-2 py-1.5 text-[10px]" style={{ borderColor: "var(--p-line)", background: "var(--p-bg)" }}>{LESSON_TYPE_LABEL[t]}</span>)}</div>
                <a href={notionUrl(c.notionPageId)} target="_blank" rel="noopener noreferrer" className="mt-5 flex items-center gap-1.5 text-[12px] no-underline p-muted"><ExternalLink size={14} /> Ouvrir dans Notion</a>
                <div className="mt-7 border-t pt-5" style={{ borderColor: "var(--p-line)" }}>
                  <Leaf size={24} className="mb-3" style={{ color: "var(--p-accent)" }} />
                  <p className="m-0 text-[20px] leading-snug" style={{ fontFamily: "Newsreader, Georgia, serif" }}>Les belles idées méritent d’être transmises.</p>
                  <p className="m-0 mt-3 text-[12px] leading-relaxed p-muted">Un pas après l’autre, votre expérience devient un chemin pour les autres.</p>
                </div>
              </aside>
            </div>
          )}
          {tab === "reglages" && <Settings key={`${revision}-${c.status}`} c={c} onSaved={() => setRevision((r) => r + 1)} />}
          {tab === "participants" && <Participants c={c} />}
          {tab === "stats" && <Stats c={c} />}
        </div>
      </main>
    </CreatorShell>
  );
}

type FModule = Course["modules"][number];

/**
 * Le parcours type de la formation : ses modules, dans l'ordre (le module 1 s'ouvre au démarrage, le suivant une semaine
 * plus tard). Chaque changement réécrit la relation « Modules » de la formation dans Notion.
 */
function FormationModules({ c }: { c: Course }) {
  const utils = trpc.useUtils();
  const [order, setOrder] = useState<FModule[] | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const save = trpc.build.setCourseModules.useMutation({
    onSuccess: async () => { await utils.build.invalidate(); setOrder(null); toast.success("Modules enregistrés dans Notion"); },
    onError: (e) => { setOrder(null); toast.error(e.message, { duration: 9000 }); },
  });
  const list = order ?? c.modules;
  const busy = save.isPending;
  const commit = (next: FModule[]) => { if (busy) return; setOrder(next); save.mutate({ courseId: c.id, moduleIds: next.map((m) => m.id) }); };
  const moveTo = (id: number, index: number) => { const rest = list.filter((m) => m.id !== id); rest.splice(Math.max(0, Math.min(index, rest.length)), 0, list.find((m) => m.id === id)!); commit(rest); };
  const rhythm = c.rhythm === "complet" ? "Toutes les briques s’ouvrent dès le démarrage." : "Le module 1 s’ouvre au démarrage, puis un module par semaine.";
  return (
    <section className="flex flex-col gap-4" aria-label="Modules de la formation">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0"><h3 className="m-0 text-[16px]">Le parcours type</h3><p className="m-0 mt-1 text-[12px] p-muted">{list.length} module{list.length > 1 ? "s" : ""} · {rhythm}{busy ? " · écriture dans Notion…" : ""}</p></div>
        <button type="button" className="cr-btn h-8 px-3" disabled={busy} onClick={() => setAdding(true)}><Plus size={16} /> Ajouter un module</button>
      </div>
      {!list.length && <div className="rounded-2xl p-7 text-center p-muted" style={{ background: "var(--p-surface-2)" }}>Aucun module pour l’instant : ajoutez-en depuis la bibliothèque.</div>}
      <ol className="list-none m-0 p-0 flex flex-col gap-2">
        {list.map((m, i) => {
          const published = m.lessons.filter((l) => l.status === "publie").length;
          const main = m.lessons.some((l) => l.part === "experience" && l.status === "publie");
          return (
            <li key={m.id} draggable={!busy} onDragStart={(e) => { setDragged(m.id); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => setDragged(null)}
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (dragged !== null && dragged !== m.id) moveTo(dragged, i); setDragged(null); }}
              className="rounded-2xl border px-3 sm:px-4 py-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 lg:cursor-grab" style={{ background: "var(--p-surface)", borderColor: "var(--p-line)", opacity: dragged === m.id ? 0.4 : 1 }}>
              <GripVertical size={16} className="hidden lg:block flex-none p-faint" aria-hidden="true" />
              <span className="w-[30px] h-[30px] rounded-[5px] flex items-center justify-center flex-none font-semibold text-[11px]" style={{ background: "var(--p-surface-2)" }}>{String(i + 1).padStart(2, "0")}</span>
              <Link to={`/admin/createur/modules/${m.id}`} className="flex-[1_1_220px] min-w-0 flex flex-col no-underline" style={{ color: "var(--p-ink)" }} draggable={false}>
                <span className="text-[11px] font-semibold tracking-[0.08em]" style={{ color: axisColor(m.axis) }}>{[m.code, m.axis].filter(Boolean).join(" · ")}</span>
                <span className="font-semibold text-[14px] leading-snug">{m.name}</span>
                <span className="text-[11px] p-muted">{m.lessons.length} expérience{m.lessons.length > 1 ? "s" : ""} · {published} publiée{published > 1 ? "s" : ""}{!main ? " · pas d’expérience principale publiée" : ""}</span>
              </Link>
              <span className="flex items-center flex-none">
                <button type="button" className="cr-icon" aria-label={`Monter ${m.name}`} disabled={busy || i === 0} onClick={() => moveTo(m.id, i - 1)}><ArrowUp size={16} /></button>
                <button type="button" className="cr-icon" aria-label={`Descendre ${m.name}`} disabled={busy || i === list.length - 1} onClick={() => moveTo(m.id, i + 1)}><ArrowDown size={16} /></button>
                <Link to={`/parcours/experiences/${m.id}`} className="cr-icon" aria-label={`Aperçu de la brique ${m.name}`} title="Aperçu de la brique"><Eye size={16} /></Link>
                <ConfirmButton label={<X size={16} />} className="cr-icon" question={`Retirer « ${m.name} » de la formation ? Le module et ses expériences restent dans la bibliothèque.`} confirm="Retirer" disabled={busy} onConfirm={() => commit(list.filter((x) => x.id !== m.id))} />
              </span>
            </li>
          );
        })}
      </ol>
      <p className="m-0 text-[12px] p-muted leading-relaxed">Glissez une ligne ou utilisez les flèches pour changer l’ordre. Une brique ne s’ouvre que si elle a au moins une expérience publiée. Les coachés suivent la formation de leur offre, adaptée dans Suivi coaching.</p>
      <AddModules open={adding} onClose={() => setAdding(false)} taken={list.map((m) => m.id)} onAdd={(ids, all) => { commit([...list, ...ids.map((id) => all.find((m) => m.id === id)!).map((m) => ({ id: m.id, code: m.code, axis: m.axis, title: m.title, name: m.name, lessons: [] as FModule["lessons"] }))]); setAdding(false); }} />
    </section>
  );
}

/** Choisir des modules de la bibliothèque, rangés par axe, pour les ajouter à la fin de la formation. */
function AddModules({ open, onClose, taken, onAdd }: { open: boolean; onClose: () => void; taken: number[]; onAdd: (ids: number[], all: RouterOutputs["build"]["modules"]) => void }) {
  const lib = trpc.build.modules.useQuery(undefined, { enabled: open });
  const [picked, setPicked] = useState<number[]>([]);
  const free = (lib.data ?? []).filter((m) => !taken.includes(m.id));
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { setPicked([]); onClose(); } }}>
      <DialogContent className="sm:max-w-[560px] max-h-[86vh] overflow-y-auto" aria-describedby={undefined}>
        <DialogTitle className="serif text-[28px] font-normal">Ajouter des modules</DialogTitle>
        {lib.isLoading && <p className="m-0 p-muted">Chargement…</p>}
        {lib.data && !free.length && <p className="m-0 p-muted">Tous les modules de la bibliothèque sont déjà dans cette formation.</p>}
        {AXES.map((a) => {
          const group = free.filter((m) => m.axis === a);
          if (!group.length) return null;
          return (
            <fieldset key={a} className="m-0 p-0 border-0 flex flex-col gap-1">
              <legend className="text-[12px] font-semibold flex items-center gap-2 pb-1"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-[3px]" style={{ background: axisColor(a) }} />{a}</legend>
              {group.map((m) => (
                <label key={m.id} className="flex items-center gap-3 py-1.5 cursor-pointer text-[14px]">
                  <input type="checkbox" className="w-[18px] h-[18px] flex-none" style={{ accentColor: "var(--p-accent)" }} checked={picked.includes(m.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, m.id] : picked.filter((x) => x !== m.id))} />
                  <span className="w-7 text-[12px] p-muted flex-none">{m.code}</span>
                  <span className="flex-1 min-w-0">{m.name}</span>
                  <span className="text-[11.5px] p-muted">{m.publishedCount} publiée{m.publishedCount > 1 ? "s" : ""}</span>
                </label>
              ))}
            </fieldset>
          );
        })}
        <span className="flex justify-end gap-2 pt-1"><button type="button" className="p-btn-outline p-btn-sm" onClick={() => { setPicked([]); onClose(); }}>Annuler</button><button type="button" className="p-btn-primary p-btn-sm" disabled={!picked.length || !lib.data} onClick={() => { onAdd(picked, lib.data!); setPicked([]); }}>Ajouter {picked.length > 1 ? `les ${picked.length} modules` : "le module"}</button></span>
      </DialogContent>
    </Dialog>
  );
}

function StatusPill({ status }: { status: Course["status"] }) {
  const on = status === "publie";
  return <span className="mt-2 flex items-center gap-1.5 rounded-full border bg-[var(--p-surface)] px-3 py-1 text-[12px] whitespace-nowrap" style={{ borderColor: "var(--p-line)", color: on ? "var(--p-ok)" : "var(--p-ink-2)" }}><span className="w-1.5 h-1.5 rounded-full" style={{ background: "currentColor" }} />{COURSE_STATUS_LABEL[status]}</span>;
}

/** Publier ou dépublier en un clic : le statut change d'abord dans Notion. */
function CourseActions({ c }: { c: Course }) {
  const utils = trpc.useUtils();
  const set = trpc.build.setCourseStatus.useMutation({ onSuccess: (_r, v) => { utils.build.invalidate(); toast.success(v.status === "publie" ? "Formation publiée dans Notion et ici" : "Formation dépubliée dans Notion et ici"); }, onError: (e) => toast.error(e.message) });
  if (c.status === "publie") return <ConfirmButton label="Dépublier" className="cr-btn" question="Les membres ne verront plus cette formation. Leurs réponses restent dans leur journal." confirm="Dépublier" disabled={set.isPending} onConfirm={() => set.mutate({ id: c.id, status: "brouillon" })} />;
  return <ConfirmButton label="Publier la formation" className="cr-btn cr-btn-primary" question="Les membres verront cette formation, avec ses expériences publiées." confirm="Publier" disabled={set.isPending} onConfirm={() => set.mutate({ id: c.id, status: "publie" })} />;
}

function Settings({ c, onSaved }: { c: Course; onSaved: () => void }) {
  const utils = trpc.useUtils();
  const tags = trpc.hashtags.list.useQuery();
  const cover = useUpload("courseImage");
  const [f, setF] = useState({ title: c.title, tagline: c.tagline, coverUrl: c.coverUrl, public: c.public, rhythm: c.rhythm, status: c.status, position: c.position, hashtagIds: c.hashtagIds, description: c.description as CourseBlock[] });
  // Après l'écriture, on repart de la page relue : les blocs ont reçu leur identifiant Notion
  const save = trpc.build.updateCourse.useMutation({ onSuccess: async () => { await utils.build.invalidate(); onSaved(); toast.success("Enregistré dans Notion"); }, onError: (e) => toast.error(e.message) });
  return (
    <div className="flex flex-col gap-5">
      {c.issues.length > 0 && <ul className="m-0 p-3.5 pl-7 rounded-xl text-[14px] list-disc" style={{ background: "rgba(176, 134, 60, .1)" }}>{c.issues.map((i) => <li key={i}>{i}</li>)}</ul>}
      <section className="p-card p-4 sm:p-5 flex flex-col gap-3.5" aria-label="Réglages">
        <label className="flex flex-col gap-1 text-[13px] p-muted"><span>Titre</span><input className="p-field" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <label className="flex flex-col gap-1 text-[13px] p-muted"><span>Accroche</span><input className="p-field" value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Statut" value={f.status} onChange={(status) => setF({ ...f, status })} options={Object.entries(COURSE_STATUS_LABEL) as [Course["status"], string][]} />
          <Select label="Public" value={f.public} onChange={(v) => setF({ ...f, public: v })} options={Object.entries(PUBLIC_LABEL) as [Course["public"], string][]} />
          <Select label="Rythme" value={f.rhythm} onChange={(rhythm) => setF({ ...f, rhythm })} options={Object.entries(RHYTHM_LABEL) as [Course["rhythm"], string][]} />
          <label className="flex flex-col gap-1 text-[13px] p-muted"><span>Ordre d’affichage</span><input type="number" className="p-field" value={f.position} onChange={(e) => setF({ ...f, position: Number(e.target.value) })} /></label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {f.coverUrl && <img src={f.coverUrl} alt="" className="h-20 w-36 object-cover rounded-lg" />}
          <label className="p-btn-outline p-btn-sm cursor-pointer"><input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-label="Choisir la couverture" onChange={async (e) => { const file = e.target.files?.[0]; e.target.value = ""; if (!file) return; try { const r = await cover.upload(file); setF((x) => ({ ...x, coverUrl: r.publicUrl ?? "" })); } catch (err) { toast.error(err instanceof Error ? err.message : "Envoi impossible"); } }} />{cover.busy ? `Envoi… ${cover.progress ?? 0} %` : f.coverUrl ? "Changer la couverture" : "Ajouter une couverture"}</label>
          {f.coverUrl && <button type="button" className="p-btn-ghost" onClick={() => setF({ ...f, coverUrl: "" })}>Retirer</button>}
        </div>
        <div className="flex flex-col gap-1.5"><span className="text-[13px] p-muted">Hashtags</span><HashtagPicker all={tags.data ?? []} value={f.hashtagIds} onChange={(hashtagIds) => setF({ ...f, hashtagIds })} /></div>
        <div className="flex flex-col gap-1.5"><span className="text-[13px] p-muted">Présentation de la formation</span><DocProvider className="cr-doc flex flex-col rounded-xl border p-3 lg:pl-[70px]"><DocToolbar /><BlockEditor label="Présentation" blocks={f.description} onChange={(description) => setF((x) => ({ ...x, description }))} /></DocProvider></div>
        <button type="button" className="p-btn-primary p-btn-sm self-start" disabled={!f.title.trim() || save.isPending} onClick={() => save.mutate({ id: c.id, ...f, description: sendableBlocks(f.description) as never })}>{save.isPending ? "Écriture dans Notion…" : "Enregistrer"}</button>
      </section>
      {c.public === "attribution" && <Assignments c={c} />}
      <DeleteCourse c={c} />
    </div>
  );
}

function DeleteCourse({ c }: { c: Course }) {
  const utils = trpc.useUtils();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState(false);
  const remove = trpc.build.archiveCourse.useMutation({ onSuccess: () => { utils.build.invalidate(); toast.success("Formation supprimée, à la corbeille de Notion"); navigate("/admin/createur"); }, onError: (e) => toast.error(e.message, { duration: 8000 }) });
  if (!open) return <button type="button" className="p-btn-ghost self-start" onClick={() => setOpen(true)}><Trash2 size={14} /> Supprimer cette formation</button>;
  return (
    <form className="p-3.5 rounded-xl flex flex-col gap-2.5 text-[14.5px]" style={{ background: "var(--p-accent-soft)" }} onSubmit={(e) => { e.preventDefault(); if (typed === "SUPPRIMER") remove.mutate({ id: c.id }); }}>
      <label className="flex flex-col gap-1.5"><span>La formation part à la corbeille de Notion et disparaît pour {c.participants.length} participant{c.participants.length > 1 ? "s" : ""}. Ses {c.modules.length} modules et leurs expériences restent dans la bibliothèque. Les réponses restent dans les journaux. Écrivez SUPPRIMER pour confirmer.</span><input className="p-field" value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} /></label>
      <span className="flex flex-wrap gap-2"><button type="submit" className="p-btn-primary p-btn-sm" disabled={typed !== "SUPPRIMER" || remove.isPending}>Supprimer la formation</button><button type="button" className="p-btn-outline p-btn-sm" onClick={() => { setOpen(false); setTyped(""); }}>Annuler</button></span>
    </form>
  );
}

/** À qui cette formation est ouverte : un membre, un type d'accès ou une étiquette. */
function Assignments({ c }: { c: Course }) {
  const utils = trpc.useUtils();
  const members = trpc.admin.members.useQuery();
  const tags = trpc.build.tags.useQuery();
  const [kind, setKind] = useState<"member" | "access" | "tag">("member");
  const [member, setMember] = useState("");
  const [access, setAccess] = useState<keyof typeof ACCESS_LABEL>("individuel");
  const [tag, setTag] = useState("");
  const [newTag, setNewTag] = useState("");
  const refresh = () => { utils.build.course.invalidate({ id: c.id }); utils.build.tags.invalidate(); };
  const assign = trpc.build.assign.useMutation({ onSuccess: () => { refresh(); toast.success("Formation attribuée"); setMember(""); setTag(""); }, onError: (e) => toast.error(e.message) });
  const unassign = trpc.build.unassign.useMutation({ onSuccess: refresh, onError: (e) => toast.error(e.message) });
  const createTag = trpc.build.createTag.useMutation({ onSuccess: (t) => { refresh(); setTag(String(t.id)); setNewTag(""); }, onError: (e) => toast.error(e.message) });
  const people = useMemo(() => (members.data ?? []).filter((m) => m.state !== "supprime"), [members.data]);
  return (
    <section className="p-card p-4 sm:p-5 flex flex-col gap-3" aria-label="Attribution">
      <h3 className="m-0 text-[22px]">Attribuée à</h3>
      {c.assignments.length === 0 && <p className="m-0 text-[14px] p-muted">Personne pour l’instant : seuls les membres à qui vous donnez l’accès complet la voient.</p>}
      <div className="flex flex-wrap gap-1.5">
        {c.assignments.map((a) => <span key={a.id} className="p-chip h-9 cursor-default">{a.accessType ? `Accès ${ACCESS_LABEL[a.accessType].toLowerCase()}` : a.tagId ? `Étiquette ${a.label}` : a.label}<button type="button" aria-label={`Retirer ${a.label || a.accessType}`} className="ml-1 p-muted" onClick={() => unassign.mutate({ id: a.id })}>×</button></span>)}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Select label="Attribuer à" value={kind} onChange={setKind} options={[["member", "Un membre"], ["access", "Un type d’accès"], ["tag", "Une étiquette"]]} />
        {kind === "member" && <Select label="Membre" value={member} onChange={setMember} options={[["", "Choisir…"], ...people.map((m): [string, string] => [String(m.id), m.name])]} />}
        {kind === "access" && <Select label="Type d’accès" value={access} onChange={setAccess} options={Object.entries(ACCESS_LABEL) as [keyof typeof ACCESS_LABEL, string][]} />}
        {kind === "tag" && <Select label="Étiquette" value={tag} onChange={setTag} options={[["", "Choisir…"], ...(tags.data ?? []).map((t): [string, string] => [String(t.id), `${t.name} (${t.members})`])]} />}
        <button type="button" className="p-btn-primary p-btn-sm h-[46px]" disabled={assign.isPending || (kind === "member" && !member) || (kind === "tag" && !tag)} onClick={() => assign.mutate({ courseId: c.id, ...(kind === "member" ? { memberId: Number(member) } : kind === "access" ? { accessType: access } : { tagId: Number(tag) }) })}>Attribuer</button>
      </div>
      {kind === "tag" && <form className="flex flex-wrap gap-2 items-center" onSubmit={(e) => { e.preventDefault(); if (newTag.trim()) createTag.mutate({ name: newTag.trim() }); }}><input className="p-field h-10 py-0 flex-[1_1_200px] text-[14px]" value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder="Nouvelle étiquette, par exemple Promotion 2027" aria-label="Nouvelle étiquette" /><button type="submit" className="p-btn-outline p-btn-sm" disabled={!newTag.trim()}>Créer</button></form>}
    </section>
  );
}

function Participants({ c }: { c: Course }) {
  const utils = trpc.useUtils();
  const members = trpc.admin.members.useQuery();
  const [pick, setPick] = useState("");
  const access = trpc.build.setFullAccess.useMutation({ onSuccess: (_r, v) => { utils.build.course.invalidate({ id: c.id }); setPick(""); toast.success(v.on ? "Accès complet donné : toutes les briques sont ouvertes" : "Accès complet retiré : retour au calendrier, les réponses sont conservées"); }, onError: (e) => toast.error(e.message) });
  const status = trpc.build.status.useQuery();
  const remind = trpc.build.sendReminders.useMutation({
    onSuccess: (r) => {
      utils.build.course.invalidate({ id: c.id });
      const skipped = r.results.filter((x) => x.status !== "envoye");
      if (r.sent) toast.success(`${r.sent} relance${r.sent > 1 ? "s" : ""} envoyée${r.sent > 1 ? "s" : ""} par e-mail`);
      for (const x of skipped.slice(0, 5)) toast.info(`${x.name} : ${x.reasonLabel}`, { duration: 7000 });
    },
    onError: (e) => toast.error(e.message),
  });
  const emailReady = !!status.data?.emailReady;
  const inactive = c.participants.filter((p) => p.inactive && p.reminder && !p.unsubscribed);
  type Row = Course["participants"][number];
  const columns: Column<Row>[] = [
    { key: "name", label: "Membre", cell: (p) => <span className="flex items-center gap-3 min-w-0"><Avatar m={p} size={34} /><span className="flex flex-col min-w-0"><span className="font-semibold truncate">{p.name}</span><span className="text-[12.5px] p-muted">Commencée le {fullDate(p.startedAt)}</span></span></span> },
    { key: "done", label: "Expériences vécues", short: "Vécues", cell: (p) => `${p.done} sur ${p.total}` },
    { key: "last", label: "Dernière activité", short: "Activité", cell: (p) => <span className="flex flex-col"><span>{fullDate(p.lastActivityAt)}</span>{p.lastReminderAt && <span className="text-[12.5px] p-muted">Relance le {fullDate(p.lastReminderAt)}</span>}</span> },
    { key: "state", label: "État", cell: (p) => <span className="flex flex-wrap justify-end md:justify-start gap-1">{p.finishedAt ? <Badge tone="ok">Terminée</Badge> : p.fullAccess ? <Badge tone="wait">Accès complet</Badge> : <Badge>Au calendrier</Badge>}{p.inactive && <Badge tone="alert">Inactif depuis 14 jours</Badge>}{p.unsubscribed && <Badge>Désinscrit·e des e-mails</Badge>}</span> },
  ];
  const others = (members.data ?? []).filter((m) => m.state !== "supprime" && !c.participants.some((p) => p.memberId === m.id));
  return (
    <section className="flex flex-col gap-3" aria-label="Participants">
      <div className="flex flex-wrap items-end gap-2">
        <Select label="Donner l’accès complet à un autre membre" value={pick} onChange={setPick} options={[["", "Choisir…"], ...others.map((m): [string, string] => [String(m.id), m.name])]} />
        <button type="button" className="p-btn-outline p-btn-sm h-[46px]" disabled={!pick || access.isPending} onClick={() => access.mutate({ courseId: c.id, memberId: Number(pick), on: true })}>Donner l’accès complet</button>
      </div>
      {!emailReady && <p className="m-0 text-[13.5px] p-muted">L’envoi d’e-mails n’est pas encore configuré : les boutons de relance s’activeront avec la clé d’envoi.</p>}
      {emailReady && inactive.length > 0 && <div className="flex flex-wrap items-center gap-2"><ConfirmButton label={<><Mail size={14} /> Relancer par e-mail {inactive.length > 1 ? `les ${inactive.length} personnes inactives` : "la personne inactive"}</>} question={`Envoyer maintenant un e-mail à ${inactive.length} personne${inactive.length > 1 ? "s" : ""} sans activité depuis 14 jours ?`} confirm="Envoyer" disabled={remind.isPending} onConfirm={() => remind.mutate({ courseId: c.id, memberIds: inactive.map((p) => p.memberId) })} /></div>}
      <Rows rows={c.participants} columns={columns} keyOf={(p) => p.memberId} empty="Personne n’a encore commencé cette formation." hrefOf={(p) => `/admin/membres/${p.memberId}`}
        actions={(p) => (
          <>
            {emailReady && p.reminder && !p.unsubscribed && <ConfirmButton label={<><Mail size={14} /> Relancer</>} question={`Envoyer maintenant à ${p.name} : ${p.reminder === "nouvelle_section" ? "« Nouvelle brique disponible »" : "« Votre parcours vous attend »"} ?`} confirm="Envoyer" disabled={remind.isPending} onConfirm={() => remind.mutate({ courseId: c.id, memberIds: [p.memberId] })} />}
            {p.fullAccess
              ? <ConfirmButton label="Retirer l’accès complet" question={`Revenir au calendrier pour ${p.name} ? Ses réponses sont conservées.`} confirm="Retirer" disabled={access.isPending} onConfirm={() => access.mutate({ courseId: c.id, memberId: p.memberId, on: false })} />
              : <button type="button" className="p-btn-outline p-btn-sm" disabled={access.isPending} onClick={() => access.mutate({ courseId: c.id, memberId: p.memberId, on: true })}>Donner l’accès complet</button>}
          </>
        )} />
    </section>
  );
}

/** Membres par brique et par expérience, et expériences où l'on décroche. Uniquement des nombres. */
function Stats({ c }: { c: Course }) {
  const s = c.stats;
  const worst = Math.max(0, ...s.modules.flatMap((x) => x.lessons.map((l) => l.stuck)));
  const scale = Math.max(1, s.enrolled);
  return (
    <section className="flex flex-col gap-4" aria-label="Statistiques">
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {[["Ont commencé", s.enrolled], ["Ont terminé", s.finished], ["En pause depuis 14 jours", s.inactive], ["En accès complet", s.fullAccess]].map(([l, n]) => <div key={l} className="p-card p-4 flex flex-col gap-1"><span className="serif text-[36px] leading-none">{n}</span><span className="text-[13px] p-muted leading-snug">{l}</span></div>)}
      </div>
      {s.modules.length === 0 && <div className="p-soft p-7 text-center p-muted">Aucune expérience publiée pour l’instant.</div>}
      <ol className="list-none m-0 p-0 flex flex-col gap-3">
        {s.modules.map((x) => (
          <li key={x.id} className="p-card p-3.5 flex flex-col gap-3">
            <div className="flex flex-col gap-2">
              <span className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">{x.position}. {x.title}</span>{x.stuck > 0 && <span className="text-[13px] font-medium" style={{ color: "var(--p-gold)" }}>{x.stuck} décroche{x.stuck > 1 ? "nt" : ""} ici</span>}</span>
              <Bar label="Ouverte" n={x.opened} total={scale} color="var(--p-gold-bright)" />
              <Bar label="Terminée" n={x.completed} total={scale} color="var(--p-accent)" />
            </div>
            <ul className="list-none m-0 p-0 pl-3 flex flex-col gap-2.5 border-l" style={{ borderColor: "var(--p-line)" }} aria-label={`Expériences de ${x.title}`}>
              {x.lessons.map((l) => (
                <li key={l.id} className="flex flex-col gap-1.5">
                  <span className="flex flex-wrap items-center justify-between gap-2 text-[14.5px]"><span>{l.title}</span>{l.stuck > 0 && <span className="text-[13px] font-medium" style={{ color: l.stuck === worst ? "var(--p-accent-text)" : "var(--p-gold)" }}>{l.stuck} décroche{l.stuck > 1 ? "nt" : ""} ici</span>}</span>
                  <Bar label="Ouverte" n={l.opened} total={scale} color="var(--p-gold-bright)" />
                  <Bar label="Terminée" n={l.completed} total={scale} color="var(--p-accent)" />
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Bar({ label, n, total, color }: { label: string; n: number; total: number; color: string }) {
  return (
    <span className="flex items-center gap-2 text-[13px]">
      <span className="w-[62px] flex-none p-muted">{label}</span>
      <span className="flex-1 h-2 rounded-full overflow-hidden" style={{ background: "var(--p-track)" }}><span className="block h-full rounded-full" style={{ width: `${Math.round((n / total) * 100)}%`, background: color }} /></span>
      <span className="w-8 flex-none text-right tabular-nums">{n}</span>
    </span>
  );
}
