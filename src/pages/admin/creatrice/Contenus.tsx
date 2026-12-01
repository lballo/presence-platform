import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { PILLARS, pillarBg, plural } from "@/lib/formation";
import { CreateCourse, CreateModule, type Axis } from "../construire/BuildHome";
import { PUBLIC_LABEL, RHYTHM_LABEL } from "../construire/labels";
import { EspaceShell, EspaceTitle } from "./EspaceShell";
import { DeleteCourse, DeleteModule, RenameCourse, RenameModule } from "../construire/ManageDialogs";

type Course = RouterOutputs["build"]["courses"][number];
type Mod = RouterOutputs["build"]["modules"][number];
type Tab = "formations" | "modules" | "experiences";

const small = "text-[12px] font-light pf-muted";
/** « 4 leçons · 1 expérience » : les expériences ne sont pas comptées deux fois. */
const lessonsLabel = (lessons: { format?: string }[]) => {
  const exp = lessons.filter((l) => l.format !== "classique").length;
  const classic = lessons.length - exp;
  return [classic ? plural(classic, "leçon", "leçons") : "", exp ? plural(exp, "expérience", "expériences") : ""].filter(Boolean).join(" · ") || "Aucune leçon";
};
const modStatus = (m: Mod) => (m.publishedCount > 0 ? "Publié" : "Brouillon");

/** Formations et modules : trois onglets, Formations, Modules et briques, Expériences. */
export default function EspaceContenus() {
  const [params, setParams] = useSearchParams();
  const tab = (["formations", "modules", "experiences"].includes(params.get("onglet") ?? "") ? params.get("onglet") : "formations") as Tab;
  const courses = trpc.build.courses.useQuery();
  const modules = trpc.build.modules.useQuery();
  const exercises = trpc.creatrice.exercises.useQuery();
  const dash = trpc.creatrice.dashboard.useQuery();
  const status = trpc.build.status.useQuery();
  const [newCourse, setNewCourse] = useState(false);
  const [newModule, setNewModule] = useState<Axis | null>(null);
  const canWrite = !!status.data?.notionReady;
  const mods = modules.data ?? [];
  const drafts = mods.map((m) => ({ m, n: m.lessonCount - m.publishedCount })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const tabs: [Tab, string, number][] = [["formations", "Formations", courses.data?.length ?? 0], ["modules", "Modules et briques", mods.length], ["experiences", "Expériences", exercises.data?.length ?? 0]];
  return (
    <EspaceShell>
      <EspaceTitle over="Espace créatrice" title="Formations et modules" actions={<>
        <button type="button" className="pf-btn pf-btn-line" disabled={!canWrite} onClick={() => setNewModule("Enracinement")}>+ Nouveau module</button>
        <button type="button" className="pf-btn pf-btn-red" disabled={!canWrite} onClick={() => setNewCourse(true)}>+ Nouvelle formation</button>
      </>} />
      {!canWrite && status.data && <p className="text-[13px]" style={{ color: "var(--pf-red)" }}>Notion n’est pas relié : la lecture fonctionne, mais rien ne peut être créé ni modifié.</p>}

      {(drafts.length > 0 || (dash.data?.comments.total ?? 0) > 0) && (
        <div className="flex flex-wrap gap-3 px-[22px] py-[18px] text-[13px] font-light -mt-2" style={{ background: "var(--pf-s1)" }}>
          <span className="pf-label pf-muted self-center" style={{ fontSize: 10 }}>À traiter</span>
          {drafts.slice(0, 2).map(({ m, n }, i) => <span key={m.id} className="flex gap-3">{i > 0 && <span style={{ color: "#CFC5BB" }}>·</span>}<Link to={`/admin/createur/modules/${m.id}`} className="py-1">{plural(n, "leçon en brouillon", "leçons en brouillon")} dans {m.name}</Link></span>)}
          {(dash.data?.comments.total ?? 0) > 0 && <><span style={{ color: "#CFC5BB" }}>·</span><Link to="/admin/createur/commentaires" className="py-1">{plural(dash.data!.comments.total, "commentaire en attente", "commentaires en attente")} de réponse</Link></>}
        </div>
      )}

      <div role="tablist" aria-label="Contenus" className="flex gap-8 -mt-3" style={{ borderBottom: "1px solid var(--pf-line)" }}>
        {tabs.map(([id, label, n]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setParams(id === "formations" ? {} : { onglet: id }, { replace: true })}
            className="pf-label min-h-[44px] py-2.5 bg-transparent border-0 -mb-px cursor-pointer" style={{ fontSize: 12, borderBottom: `2px solid ${tab === id ? "var(--pf-red)" : "transparent"}`, color: tab === id ? "var(--pf-ink)" : "var(--pf-muted)" }}>
            {label} <span className="font-light pf-muted">{n}</span>
          </button>
        ))}
      </div>

      {tab === "formations" && (
        <div className="flex flex-col gap-6 -mt-4">
          {courses.isLoading && <p className="pf-muted">Chargement…</p>}
          {courses.data?.map((c, i) => <FormationCard key={c.id} c={c} modules={mods} startOpen={i === 0} canWrite={canWrite} onNewModule={setNewModule} />)}
          {courses.data && !courses.data.length && <p className="pf-muted pf-light">Aucune formation pour l’instant.</p>}
        </div>
      )}
      {tab === "modules" && <ModulesTable mods={mods} loading={modules.isLoading} />}
      {tab === "experiences" && <Exercises list={exercises.data ?? []} />}

      <CreateCourse open={newCourse} onClose={() => setNewCourse(false)} />
      <CreateModule axis={newModule} onClose={() => setNewModule(null)} />
    </EspaceShell>
  );
}

/** Une formation : sa carte, qui se déplie sur ses sections (un pilier chacune) et leurs modules. */
function FormationCard({ c, modules, startOpen, canWrite, onNewModule }: { c: Course; modules: Mod[]; startOpen: boolean; canWrite: boolean; onNewModule: (a: Axis) => void }) {
  const [open, setOpen] = useState(startOpen);
  const [adding, setAdding] = useState<Axis | null>(null);
  const [manage, setManage] = useState<"" | "renommer" | "supprimer">("");
  const [dropping, setDropping] = useState<Axis | null>(null);
  const detail = trpc.build.course.useQuery({ id: c.id }, { enabled: open });
  const own = detail.data?.modules ?? [];
  const sections = PILLARS.map((p) => ({ pillar: p, mods: own.filter((m) => m.axis === p) })).filter((s) => s.mods.length);
  const published = c.status === "publie";
  return (
    <article style={{ border: "1px solid var(--pf-line)" }}>
      <div className="flex flex-wrap gap-6 items-center p-5">
        <div aria-hidden="true" className="flex-[0_0_160px] flex items-center justify-center text-[10px] overflow-hidden" style={{ aspectRatio: "4 / 3", background: c.coverUrl ? undefined : "var(--pf-black)", color: "#B9AEA3" }}>
          {c.coverUrl ? <img src={c.coverUrl} alt="" className="w-full h-full object-cover" /> : "[Couverture]"}
        </div>
        <div className="flex-[1_1_300px] min-w-0">
          <div className="flex flex-wrap gap-2.5 items-center pf-label" style={{ fontSize: 10 }}>
            <span className="pf-muted">Formation</span>
            <span className="px-2 py-[3px]" style={{ background: published ? "var(--pf-s2)" : "#F7E4E1", color: published ? "var(--pf-ink)" : "var(--pf-red)" }}>{published ? "Publiée" : c.status === "relecture" ? "En relecture" : "Brouillon"}</span>
          </div>
          <h2 className="mt-2 mb-1.5" style={{ fontSize: 30, lineHeight: 1.15 }}>{c.title}</h2>
          <div className="text-[13px] font-light pf-muted">{[open && detail.data ? plural(sections.length, "section", "sections") : "", plural(c.moduleCount, "module", "modules"), PUBLIC_LABEL[c.public].toLowerCase(), RHYTHM_LABEL[c.rhythm].toLowerCase()].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="flex gap-4 items-center">
          <Link to={`/admin/createur/${c.id}`} className="text-[12px]">Réglages</Link>
          <button type="button" className="p-0 border-0 bg-transparent text-[12px] cursor-pointer" disabled={!canWrite} onClick={() => setManage("renommer")}>Renommer</button>
          <button type="button" className="p-0 border-0 bg-transparent text-[12px] cursor-pointer" style={{ color: "var(--pf-red)" }} disabled={!canWrite} onClick={() => setManage("supprimer")}>Supprimer</button>
          <button type="button" aria-expanded={open} className="pf-btn pf-btn-line pf-btn-sm" onClick={() => setOpen(!open)}>{open ? "Replier" : "Déplier"}</button>
        </div>
      </div>
      {open && (
        <div className="px-5 pt-2 pb-5" style={{ borderTop: "1px solid var(--pf-line)" }}>
          {detail.isLoading && <p className="pt-4 pf-muted text-[13px]">Chargement…</p>}
          {detail.data && !sections.length && <p className="pt-4 text-[13px] pf-light pf-muted">Aucun module dans cette formation : ajoutez-en un par pilier.</p>}
          {sections.map((s, k) => (
            <div key={s.pillar} className="pt-[18px]">
              <div className="flex justify-between items-baseline gap-3 pb-2" style={{ borderBottom: "1px solid var(--pf-ink)" }}>
                <span className="pf-label" style={{ fontSize: 11 }}><span className="pf-muted">Section {k + 1} · </span>{s.pillar}</span>
                <span className="flex gap-4">
                  <button type="button" className="p-0 border-0 bg-transparent text-[12px] cursor-pointer pf-muted" disabled={!canWrite} onClick={() => setDropping(s.pillar)}>Retirer la section</button>
                  <button type="button" className="p-0 border-0 bg-transparent text-[12px] cursor-pointer" style={{ color: "var(--pf-red)" }} disabled={!canWrite} onClick={() => setAdding(s.pillar)}>+ Module</button>
                </span>
              </div>
              {s.mods.map((m) => {
                const pub = m.lessons.some((l) => l.status === "publie");
                return (
                  <Link key={m.id} to={`/admin/createur/modules/${m.id}`} className="flex flex-wrap items-center gap-4 py-3 no-underline" style={{ borderBottom: "1px solid var(--pf-line)", color: "var(--pf-ink)" }}>
                    <span aria-hidden="true" className="flex-[0_0_48px] h-9" style={{ background: pillarBg(m.axis) }} />
                    <span className="flex-[1_1_220px] min-w-0 text-[14px]">{m.name}</span>
                    <span className={`flex-[0_0_120px] ${small}`}>{m.axis}</span>
                    <span className={`flex-[0_0_150px] ${small}`}>{lessonsLabel(m.lessons)}</span>
                    <span className="flex-[0_0_120px] text-[12px]" style={{ color: pub ? "var(--pf-muted)" : "var(--pf-red)" }}>{pub ? "Publié" : "Brouillon"}</span>
                    <span className="text-[12px] pf-muted">Modifier →</span>
                  </Link>
                );
              })}
            </div>
          ))}
          {detail.data && (
            <div className="mt-[18px] flex flex-wrap gap-2 items-center">
              <span className="text-[12px] pf-muted mr-2">Ajouter un module dans le pilier :</span>
              {PILLARS.filter((p) => !sections.some((s) => s.pillar === p)).map((p) => <button key={p} type="button" className="pf-pill" disabled={!canWrite} onClick={() => setAdding(p)}>+ {p}</button>)}
            </div>
          )}
        </div>
      )}
      <RenameCourse c={c} open={manage === "renommer"} onClose={() => setManage("")} />
      <DeleteCourse c={c} open={manage === "supprimer"} onClose={() => setManage("")} />
      {dropping && detail.data && <DropSection course={c} pillar={dropping} keep={own.filter((m) => m.axis !== dropping).map((m) => m.id)} mods={own.filter((m) => m.axis === dropping).map((m) => m.name)} onClose={() => setDropping(null)} />}
      {adding && detail.data && <AddModule course={c} current={own.map((m) => m.id)} pillar={adding} modules={modules} onClose={() => setAdding(null)} onCreate={() => { const p = adding; setAdding(null); onNewModule(p); }} />}
    </article>
  );
}

/**
 * Retirer une section d'une formation : ses modules sortent de la formation (relation « Modules » dans Notion). Les modules
 * eux-mêmes restent dans la bibliothèque, avec leurs leçons. Les sections suivent les piliers : une section vide disparaît.
 */
function DropSection({ course, pillar, keep, mods, onClose }: { course: Course; pillar: Axis; keep: number[]; mods: string[]; onClose: () => void }) {
  const utils = trpc.useUtils();
  const save = trpc.build.setCourseModules.useMutation({
    onSuccess: () => { utils.build.invalidate(); utils.creatrice.invalidate(); toast.success(`Section ${pillar} retirée de la formation, dans Notion`); onClose(); },
    onError: (e) => toast.error(e.message, { duration: 8000 }),
  });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-[500px] pf" aria-describedby={undefined}>
        <DialogTitle style={{ fontFamily: "var(--pf-serif)", fontWeight: 400, fontSize: 30 }}>Retirer la section {pillar}</DialogTitle>
        <p className="text-[14px] leading-relaxed">{mods.length > 1 ? `Ses ${mods.length} modules` : "Son module"} ({mods.map((n) => `« ${n} »`).join(", ")}) {mods.length > 1 ? "sortent" : "sort"} de « {course.title} ». {mods.length > 1 ? "Ils restent" : "Il reste"} dans la bibliothèque avec {mods.length > 1 ? "leurs" : "ses"} leçons. Le calendrier des membres de la formation se resserre d’autant.</p>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="pf-btn pf-btn-line pf-btn-sm" onClick={onClose}>Annuler</button>
          <button type="button" className="pf-btn pf-btn-red pf-btn-sm" disabled={save.isPending} onClick={() => save.mutate({ courseId: course.id, moduleIds: keep })}>{save.isPending ? "Écriture dans Notion…" : "Retirer la section"}</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** « + Module » d'une section : choisir un module existant de ce pilier, ajouté à la fin de la formation (écrit dans Notion). */
function AddModule({ course, current, pillar, modules, onClose, onCreate }: { course: Course; current: number[]; pillar: Axis; modules: Mod[]; onClose: () => void; onCreate: () => void }) {
  const utils = trpc.useUtils();
  const choices = modules.filter((m) => m.axis === pillar && !current.includes(m.id));
  const save = trpc.build.setCourseModules.useMutation({
    onSuccess: () => { utils.build.invalidate(); utils.creatrice.invalidate(); toast.success("Module ajouté à la formation, dans Notion"); onClose(); },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-[520px] pf" aria-describedby={undefined}>
        <DialogTitle style={{ fontFamily: "var(--pf-serif)", fontWeight: 400, fontSize: 30 }}>Ajouter un module · {pillar}</DialogTitle>
        <p className="text-[13px] pf-muted pf-light">Dans « {course.title} ». Il se range dans la section {pillar}.</p>
        <div className="flex flex-col max-h-[340px] overflow-y-auto">
          {!choices.length && <p className="text-[13px] pf-light pf-muted py-3">Tous les modules de ce pilier sont déjà dans la formation.</p>}
          {choices.map((m) => (
            <button key={m.id} type="button" disabled={save.isPending} onClick={() => save.mutate({ courseId: course.id, moduleIds: [...current, m.id] })}
              className="flex justify-between gap-4 py-3 text-left bg-transparent border-0 cursor-pointer text-[14px]" style={{ borderTop: "1px solid var(--pf-line)" }}>
              <span>{[m.code, m.name].filter(Boolean).join(" · ")}</span><span className={small}>{lessonsLabel(m.lessons)}</span>
            </button>
          ))}
        </div>
        <div className="flex justify-between gap-2 pt-2">
          <button type="button" className="pf-link text-[13px]" onClick={onCreate}>Créer un nouveau module</button>
          <button type="button" className="pf-btn pf-btn-line pf-btn-sm" onClick={onClose}>Fermer</button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Modules et briques : tous les modules, avec leur pilier, leurs leçons, leur prix et les formations qui les utilisent. */
function ModulesTable({ mods, loading }: { mods: Mod[]; loading: boolean }) {
  const [pillar, setPillar] = useState<string>("");
  const [manage, setManage] = useState<{ m: Mod; what: "renommer" | "supprimer" } | null>(null);
  const shown = mods.filter((m) => !pillar || m.axis === pillar);
  const th = "pf-label pf-muted text-left font-medium py-3 pr-4";
  return (
    <div className="-mt-4 flex flex-col gap-5">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="pf-pill" aria-pressed={!pillar} onClick={() => setPillar("")}>Tous</button>
        {PILLARS.map((p) => <button key={p} type="button" className="pf-pill" aria-pressed={pillar === p} onClick={() => setPillar(p)}>{p}</button>)}
      </div>
      {loading ? <p className="pf-muted">Chargement…</p> : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead><tr style={{ borderBottom: "1px solid var(--pf-ink)" }}>{["Module", "Type", "Pilier", "Leçons", "Prix", "État", "Utilisé dans", ""].map((h) => <th key={h} className={th} style={{ fontSize: 10 }}>{h}</th>)}</tr></thead>
            <tbody>
              {shown.map((m) => (
                <tr key={m.id} style={{ borderBottom: "1px solid var(--pf-line)" }}>
                  <td className="py-3 pr-4"><Link to={`/admin/createur/modules/${m.id}`} className="flex items-center gap-3 no-underline"><span aria-hidden="true" className="flex-none w-9 h-7" style={{ background: pillarBg(m.axis) }} /><span>{[m.code, m.name].filter(Boolean).join(" · ")}</span></Link></td>
                  <td className={`py-3 pr-4 ${small}`}>Module</td>
                  <td className={`py-3 pr-4 ${small}`}>{m.axis || "—"}</td>
                  <td className={`py-3 pr-4 ${small}`}>{lessonsLabel(m.lessons)}</td>
                  <td className={`py-3 pr-4 ${small}`} title="Les offres (Notion) ne sont pas encore reliées">—</td>
                  <td className="py-3 pr-4 text-[12px]" style={{ color: modStatus(m) === "Publié" ? "var(--pf-muted)" : "var(--pf-red)" }}>{modStatus(m)}</td>
                  <td className={`py-3 pr-4 ${small}`}>{m.formations.map((f) => f.title).join(", ") || "—"}</td>
                  <td className="py-3 text-[12px] whitespace-nowrap">
                    <button type="button" className="p-0 border-0 bg-transparent cursor-pointer text-[12px]" onClick={() => setManage({ m, what: "renommer" })}>Renommer</button>
                    <span className="pf-muted"> · </span>
                    <button type="button" className="p-0 border-0 bg-transparent cursor-pointer text-[12px]" style={{ color: "var(--pf-red)" }} onClick={() => setManage({ m, what: "supprimer" })}>Supprimer</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {manage && <RenameModule m={manage.m} open={manage.what === "renommer"} onClose={() => setManage(null)} />}
          {manage && <DeleteModule m={manage.m} open={manage.what === "supprimer"} onClose={() => setManage(null)} />}
          <p className="mt-4 text-[12px] pf-light pf-muted">Type et prix viendront avec les offres : pour l’instant, aucun module n’est vendu seul.</p>
        </div>
      )}
    </div>
  );
}

/** Expériences : la bibliothèque des exercices interactifs. */
function Exercises({ list }: { list: RouterOutputs["creatrice"]["exercises"] }) {
  const motif: Record<string, string> = { constellation: "✶" };
  return (
    <div className="-mt-4 flex flex-col gap-6">
      <div className="grid gap-6" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(260px, 100%), 1fr))" }}>
        {list.map((x) => (
          <article key={x.key} style={{ border: "1px solid var(--pf-line)" }}>
            <div aria-hidden="true" className="flex items-center justify-center text-[44px]" style={{ aspectRatio: "4 / 3", background: "var(--pf-black)", color: "var(--pf-gold-2)", fontFamily: "var(--pf-serif)" }}>{motif[x.key] ?? "◎"}</div>
            <div className="p-5 flex flex-col gap-1.5">
              <span className="pf-label pf-muted" style={{ fontSize: 10 }}>Exercice interactif</span>
              <h3 style={{ fontSize: 24 }}>{x.title}</h3>
              <p className={small}>{x.usedIn.length ? `Utilisé dans ${[...new Set(x.usedIn.map((u) => u.label))].join(", ")}` : "Utilisé dans aucune leçon"}</p>
            </div>
          </article>
        ))}
      </div>
      <div className="px-[22px] py-[18px] text-[13px] font-light pf-muted" style={{ background: "var(--pf-s1)" }}>
        Importer un exercice HTML depuis cette page arrive avec le Studio : pour l’instant, un nouvel exercice s’ajoute dans le code de Présence.
      </div>
    </div>
  );
}
