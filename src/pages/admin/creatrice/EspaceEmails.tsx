import { useRef, useState } from "react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { since } from "@/lib/espace";
import { EspaceShell, EspaceTitle } from "./EspaceShell";

/**
 * E-mails automatiques (maquette de Laura, 30 nov. 2026) : la liste à gauche, par famille, avec l'interrupteur de l'e-mail ;
 * à droite, quand il part, à qui, l'objet, le contenu (modifiable, Laura 1er déc. 2026) et l'aperçu.
 * Deux sources : les relances de l'application (base Présence) et les « Mails types » du parcours d'entrée (Notion, n8n).
 */
type Data = RouterOutputs["creatrice"]["mails"];
type Flow = Data["flows"][number];
type MailType = Data["notion"][number];
type Sel = { kind: "flow"; key: string } | { kind: "notion"; id: string };

const small = "text-[12px] font-light pf-muted";
const label10 = { fontSize: 10 } as const;

/** Qui reçoit chaque relance de l'application, et ses variables. */
const FLOW_INFO: Record<string, { group: string; who: string; vars: string[]; cta: string }> = {
  nouvelle_section: { group: "Contenus", who: "Les membres dont le module s’ouvre cette semaine", vars: ["prenom", "brique", "formation"], cta: "Ouvrir mon expérience" },
  formation_pause: { group: "Contenus", who: "Les membres sans activité dans leur formation", vars: ["prenom", "formation", "experience"], cta: "Reprendre mon parcours" },
  coaching_mi_parcours: { group: "Coaching", who: "Les clients en coaching, une fois par accompagnement", vars: ["prenom", "programme"], cta: "Réserver mon bilan de mi-parcours" },
};
const flowInfo = (k: string) => FLOW_INFO[k] ?? { group: "Contenus", who: "Les membres concernés", vars: ["prenom"], cta: "Ouvrir Présence" };

/** Les valeurs d'exemple de l'aperçu (maquette : Claire, Savoir dire non…). */
const SAMPLE: Record<string, string> = {
  prenom: "Claire", brique: "Savoir dire non", section: "Savoir dire non", experience: "Mon cercle de limites", lecon: "Mon cercle de limites", formation: "Prendre sa place",
  programme: "Accompagnement individuel", date_appel: "mardi 9 décembre", heure_appel: "14 h", date_accueil: "jeudi 11 décembre", heure_accueil: "18 h 30", date_fin: "31 décembre",
  piste: "Une piste écrite par Laura pour cette personne.",
};
const sample = (k: string) => SAMPLE[k] ?? (k.startsWith("lien") ? "https://presence…" : `« ${k} »`);
const fill = (t: string) => t.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => sample(k));

export default function EspaceEmails() {
  const q = trpc.creatrice.mails.useQuery();
  const [sel, setSel] = useState<Sel | null>(null);
  const d = q.data;
  const flows = d?.flows ?? [];
  const notion = d?.notion ?? [];
  const groups: { title: string; items: { id: string; sel: Sel; name: string; when: string; on: boolean | null; status?: string }[] }[] = [];
  const push = (title: string, item: (typeof groups)[number]["items"][number]) => { const g = groups.find((x) => x.title === title); if (g) g.items.push(item); else groups.push({ title, items: [item] }); };
  for (const f of flows) push(flowInfo(f.key).group, { id: f.key, sel: { kind: "flow", key: f.key }, name: f.name, when: f.description, on: f.active && f.emailEnabled });
  for (const m of notion) push("Parcours d’entrée", { id: m.pageId, sel: { kind: "notion", id: m.pageId }, name: m.name, when: m.trigger, on: null, status: m.status });
  const ORDER = ["Contenus", "Coaching", "Parcours d’entrée"];
  groups.sort((a, b) => ORDER.indexOf(a.title) - ORDER.indexOf(b.title));
  const first = groups[0]?.items[0]?.sel ?? null;
  const current: Sel | null = sel ?? first;
  const isSel = (s: Sel) => !!current && current.kind === s.kind && (s.kind === "flow" ? current.kind === "flow" && current.key === s.key : current.kind === "notion" && current.id === s.id);
  const flow = current?.kind === "flow" ? flows.find((f) => f.key === current.key) : undefined;
  const mail = current?.kind === "notion" ? notion.find((m) => m.pageId === current.id) : undefined;

  return (
    <EspaceShell>
      <EspaceTitle over="Espace créatrice" title="E-mails automatiques" />
      <p className="-mt-3 max-w-[640px] text-[14px] font-light pf-muted">Chaque e-mail part tout seul quand quelque chose se passe dans Présence : une expérience qui s’ouvre, une formation en pause, un appel réservé, un paiement.</p>
      {q.isLoading && <p className="pf-muted">Chargement…</p>}
      {d && (
        <div className="flex flex-wrap items-start" style={{ borderTop: "1px solid var(--pf-line)" }}>
          <nav aria-label="Les e-mails" className="flex-[1_1_320px] max-w-[440px] pr-8 pt-2 pb-8">
            {groups.map((g) => (
              <div key={g.title} className="pt-6">
                <div className="pf-label pb-2" style={{ ...label10, borderBottom: "1px solid var(--pf-ink)" }}>{g.title}</div>
                {g.items.map((it) => (
                  <button key={it.id} type="button" onClick={() => setSel(it.sel)} aria-current={isSel(it.sel) ? "true" : undefined}
                    className="w-full flex justify-between items-center gap-4 px-2.5 py-3 text-left border-0 cursor-pointer" style={{ borderBottom: "1px solid var(--pf-line)", background: isSel(it.sel) ? "var(--pf-s1)" : "transparent" }}>
                    <span className="min-w-0"><span className="block text-[14px]">{it.name}</span><span className={`block mt-0.5 truncate ${small}`}>{it.when}</span></span>
                    {it.on !== null ? <Dot on={it.on} /> : <span className="pf-label flex-none" style={{ ...label10, color: it.status === "Validé" ? "var(--pf-ink)" : it.status === "Désactivé" ? "var(--pf-muted)" : "var(--pf-red)" }}>{it.status || "—"}</span>}
                  </button>
                ))}
              </div>
            ))}
            {d.notionError && <p className="pt-6 text-[13px]" style={{ color: "var(--pf-red)" }}>Les mails du parcours d’entrée (Notion, « Mails types ») ne se lisent pas : {d.notionError} Vérifiez que la base est partagée avec l’intégration Présence.</p>}
          </nav>
          <div className="flex-[999_1_480px] min-w-0 pt-8 pb-16 lg:pl-10" style={{ borderLeft: "1px solid var(--pf-line)" }}>
            {flow && <FlowDetail key={`${flow.key}${String(flow.updatedAt)}`} w={flow} emailReady={d.emailReady} />}
            {mail && <MailTypeDetail key={`${mail.pageId}${mail.editedAt}`} m={mail} />}
          </div>
        </div>
      )}
    </EspaceShell>
  );
}

/** Le petit interrupteur rouge de la maquette (lecture seule dans la liste). */
function Dot({ on }: { on: boolean }) {
  return <span aria-label={on ? "Actif" : "Inactif"} className="relative flex-none inline-block w-10 h-[22px] rounded-full" style={{ background: on ? "var(--pf-red)" : "#CFC5BB" }}><span className="absolute top-[3px] w-4 h-4 rounded-full bg-white" style={{ left: on ? 21 : 3 }} /></span>;
}
function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <span className="flex justify-between items-center gap-4 py-2 text-[13px]">{label}
      <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className="relative flex-none w-10 h-[22px] rounded-full border-0 cursor-pointer disabled:opacity-50" style={{ background: on ? "var(--pf-red)" : "#CFC5BB" }}>
        <span className="absolute top-[3px] w-4 h-4 rounded-full bg-white transition-all" style={{ left: on ? 21 : 3 }} />
      </button>
    </span>
  );
}

function Meta({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="flex-[1_1_220px] min-w-0"><div className="pf-label pf-muted" style={label10}>{title}</div><div className="mt-1.5 text-[14px] font-light">{children}</div></div>;
}

/** Objet et contenu, avec « Insérer : » qui pose une variable là où est le curseur. */
function Editor({ subject, body, vars, onSubject, onBody }: { subject: string; body: string; vars: string[]; onSubject: (s: string) => void; onBody: (s: string) => void }) {
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const last = useRef<"subject" | "body">("body");
  const insert = (v: string) => {
    const el = last.current === "subject" ? subjectRef.current : bodyRef.current;
    const value = last.current === "subject" ? subject : body;
    const at = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? at;
    const next = `${value.slice(0, at)}{{${v}}}${value.slice(end)}`;
    (last.current === "subject" ? onSubject : onBody)(next);
    requestAnimationFrame(() => { el?.focus(); const p = at + v.length + 4; el?.setSelectionRange(p, p); });
  };
  return (
    <>
      <label className={`block ${small}`}>Objet
        <input ref={subjectRef} className="pf-field mt-1.5 text-[14px]" value={subject} onFocus={() => { last.current = "subject"; }} onChange={(e) => onSubject(e.target.value)} />
      </label>
      <label className={`block mt-4 ${small}`}>Contenu
        <textarea ref={bodyRef} rows={9} className="pf-field mt-1.5 text-[14px] leading-relaxed" value={body} onFocus={() => { last.current = "body"; }} onChange={(e) => onBody(e.target.value)} />
      </label>
      {vars.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px] pf-muted">Insérer :
          {vars.map((v) => <button key={v} type="button" className="px-2 py-1 border-0 cursor-pointer text-[12px]" style={{ background: "var(--pf-s2)", color: "var(--pf-ink)" }} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(v)}>{v.replace(/_/g, " ")}</button>)}
        </div>
      )}
      <p className={`mt-2 ${small}`}>Une ligne vide sépare deux paragraphes. Les variables entre doubles accolades sont remplacées au moment de l’envoi.</p>
    </>
  );
}

/** L'aperçu, avec des valeurs d'exemple (maquette : en-tête Présence, texte, bouton rouge, pied de page). */
function Preview({ subject, body, cta }: { subject: string; body: string; cta?: string }) {
  return (
    <div className="mt-8">
      <div className="pf-label pf-muted" style={label10}>Aperçu</div>
      <div className="mt-2.5 px-4 py-8 sm:px-10" style={{ background: "var(--pf-s1)" }}>
        <div className={`${small} mb-2`}>Objet : <span style={{ color: "var(--pf-ink)" }}>{fill(subject) || "—"}</span></div>
        <div className="bg-white mx-auto max-w-[520px]">
          <div className="py-5 text-center" style={{ fontFamily: "var(--pf-serif)", fontSize: 26, borderBottom: "1px solid var(--pf-line)" }}>Présence</div>
          <div className="px-8 py-7 text-[14.5px] leading-relaxed">
            {fill(body).split(/\n{2,}/).map((p, i) => <p key={i} className="whitespace-pre-line" style={{ margin: "0 0 16px" }}>{p.trim()}</p>)}
            {cta && <span className="pf-btn pf-btn-red mt-2 inline-flex">{cta}</span>}
          </div>
          <div className="px-8 py-4 text-[11.5px] pf-muted" style={{ borderTop: "1px solid var(--pf-line)" }}>Vous recevez cet e-mail car vous êtes membre de Présence · Ne plus recevoir ces e-mails</div>
        </div>
      </div>
    </div>
  );
}

/** Une relance de l'application : la notification, l'e-mail, l'essai. */
function FlowDetail({ w, emailReady }: { w: Flow; emailReady: boolean }) {
  const utils = trpc.useUtils();
  const info = flowInfo(w.key);
  const [f, setF] = useState({ title: w.title, body: w.body, emailSubject: w.emailSubject, emailBody: w.emailBody });
  const dirty = f.title !== w.title || f.body !== w.body || f.emailSubject !== w.emailSubject || f.emailBody !== w.emailBody;
  const save = trpc.build.updateWorkflow.useMutation({ onSuccess: () => { utils.creatrice.invalidate(); utils.build.workflows.invalidate(); toast.success("E-mail enregistré"); }, onError: (e) => toast.error(e.message) });
  const essai = trpc.build.sendTestEmail.useMutation({ onSuccess: (r) => toast.success(`E-mail d’essai envoyé à ${r.to}`), onError: (e) => toast.error(e.message) });
  const saveWith = (p: { active?: boolean; emailEnabled?: boolean }) => save.mutate({ key: w.key, active: w.active, emailEnabled: w.emailEnabled, ...f, ...p });
  const on = w.active && w.emailEnabled;
  return (
    <section aria-label={w.name}>
      <div className="flex flex-wrap justify-between items-center gap-3">
        <h2 style={{ fontSize: 36, lineHeight: 1.1 }}>{w.name}</h2>
        <span className="pf-label px-2.5 py-1" style={{ ...label10, background: on ? "var(--pf-s2)" : "#F7E4E1", color: on ? "var(--pf-ink)" : "var(--pf-red)" }}>{on ? "Actif" : "E-mail coupé"}</span>
      </div>
      <div className="mt-6 flex flex-wrap gap-6">
        <Meta title="Quand">{w.description}</Meta>
        <Meta title="À qui">{info.who}</Meta>
      </div>
      <div className="mt-6 max-w-[560px] flex flex-col" style={{ borderTop: "1px solid var(--pf-line)", borderBottom: "1px solid var(--pf-line)" }}>
        <Switch label="Notification dans l’application" on={w.active} disabled={save.isPending} onChange={(v) => saveWith({ active: v, ...(v ? {} : { emailEnabled: false }) })} />
        <Switch label="E-mail, envoyé automatiquement" on={w.emailEnabled} disabled={save.isPending || !w.active} onChange={(v) => saveWith({ emailEnabled: v })} />
      </div>
      {w.emailEnabled && !emailReady && <p className="mt-2 text-[13px]" style={{ color: "var(--pf-red)" }}>Activé, mais rien ne partira tant que la clé d’envoi (Resend) n’est pas configurée.</p>}
      <p className={`mt-2 ${small}`}>Envoi : {w.delayDays ? `${w.delayDays} jours après` : "tout de suite"} · {w.sent} envoi{w.sent > 1 ? "s" : ""}{w.lastSent ? `, le dernier ${since(w.lastSent)}` : ""}. Activer l’e-mail ne renvoie rien à ceux qui ont déjà reçu la notification.</p>

      <div className="mt-7 max-w-[680px]">
        <Editor subject={f.emailSubject} body={f.emailBody} vars={info.vars} onSubject={(emailSubject) => setF({ ...f, emailSubject })} onBody={(emailBody) => setF({ ...f, emailBody })} />
        <div className="mt-6 pf-label pf-muted" style={label10}>Notification dans l’application</div>
        <input className="pf-field mt-2 text-[14px]" aria-label="Titre de la notification" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <input className="pf-field mt-2 text-[14px]" aria-label="Texte de la notification" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
        <Preview subject={f.emailSubject} body={f.emailBody} cta={info.cta} />
        <div className="mt-6 flex flex-wrap justify-end gap-2.5">
          <button type="button" className="pf-btn pf-btn-line pf-btn-sm" disabled={essai.isPending || dirty || !emailReady} title={dirty ? "Enregistrez d’abord" : !emailReady ? "La clé d’envoi n’est pas configurée" : undefined} onClick={() => essai.mutate({ key: w.key })}>M’envoyer un test</button>
          <button type="button" className="pf-btn pf-btn-red pf-btn-sm" disabled={!dirty || save.isPending} onClick={() => saveWith({})}>{save.isPending ? "Enregistrement…" : "Enregistrer"}</button>
        </div>
      </div>
    </section>
  );
}

/** Un mail du parcours d'entrée (Notion, envoyé par n8n) : objet, contenu, statut. */
function MailTypeDetail({ m }: { m: MailType }) {
  const utils = trpc.useUtils();
  const [f, setF] = useState({ subject: m.subject, body: m.body, status: (["À relire", "Validé", "Désactivé"].includes(m.status) ? m.status : "À relire") as "À relire" | "Validé" | "Désactivé" });
  const dirty = f.subject !== m.subject || f.body !== m.body || f.status !== m.status;
  const save = trpc.creatrice.saveMailType.useMutation({ onSuccess: () => { utils.creatrice.mails.invalidate(); toast.success("Mail enregistré dans Notion"); }, onError: (e) => toast.error(e.message, { duration: 8000 }) });
  return (
    <section aria-label={m.name}>
      <div className="flex flex-wrap justify-between items-center gap-3">
        <h2 style={{ fontSize: 36, lineHeight: 1.1 }}>{m.name}</h2>
        <label className={`flex items-center gap-2.5 ${small}`}>Statut
          <select className="px-2.5 py-2 text-[12px] bg-white" style={{ border: "1px solid var(--pf-line)" }} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as typeof f.status })}>
            {["À relire", "Validé", "Désactivé"].map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      </div>
      <div className="mt-6 flex flex-wrap gap-6">
        <Meta title="Quand">{m.trigger || "—"}</Meta>
        <Meta title="Envoi">{[m.sending, m.delayDays ? `${m.delayDays} jours après` : m.delayDays === 0 ? "tout de suite" : ""].filter(Boolean).join(" · ") || "—"}{m.crmStep ? ` · CRM : ${m.crmStep}` : ""}</Meta>
      </div>
      <p className={`mt-4 ${small}`}>Ce mail part depuis n8n, qui relit Notion au moment d’envoyer : ce que vous enregistrez ici est repris au prochain envoi.{m.key ? ` Clé : ${m.key}.` : ""}</p>
      <div className="mt-7 max-w-[680px]">
        <Editor subject={f.subject} body={f.body} vars={m.variables} onSubject={(subject) => setF({ ...f, subject })} onBody={(body) => setF({ ...f, body })} />
        <Preview subject={f.subject} body={f.body} />
        <div className="mt-6 flex flex-wrap justify-end gap-2.5">
          <button type="button" className="pf-btn pf-btn-red pf-btn-sm" disabled={!dirty || save.isPending} onClick={() => save.mutate({ pageId: m.pageId, editedAt: m.editedAt, ...f })}>{save.isPending ? "Écriture dans Notion…" : "Enregistrer"}</button>
        </div>
      </div>
    </section>
  );
}
