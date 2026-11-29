import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { Check, ChevronDown, ChevronUp, ExternalLink, GripVertical, Loader2, Lock, LockOpen, Plus, Send, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { CreatorShell } from "@/pages/admin/construire/CreatorShell";
import { ConfirmButton } from "@/pages/admin/shared";
import { ago, parisDateYear, parisHour, parisLongDate } from "@/lib/format";
import { CoachingNav } from "./CoachingLayout";
import { ExperiencePath } from "@/components/course/ExperiencePath";
import { AXES, axisColor } from "@/lib/experiences";

type Fiche = RouterOutputs["coaching"]["engagement"];
type Meeting = Fiche["meetings"][number];
type Assignment = Fiche["assignments"][number];

const TABS = [["preparer", "Préparer la séance"], ["seances", "Séances et comptes rendus"], ["objectifs", "Objectifs"], ["notes", "Notes privées"], ["client", "Défis et inspiration"], ["parcours", "Son parcours"], ["carnet", "Carnet du client"], ["satisfaction", "Satisfaction"]] as const;
type Tab = (typeof TABS)[number][0];
const when = (d: Date | string | null) => (d ? `${parisLongDate(new Date(d))} · ${parisHour(new Date(d))}` : "Date à fixer");
const label = (m: Pick<Meeting, "kind" | "number">) => `${m.kind || "Séance"}${m.number ? ` n° ${m.number}` : ""}`;

/** La fiche d'un accompagnement : séances, comptes rendus, objectifs, notes privées, et ce que le client reçoit. */
export default function CoachingClient() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([k]) => k === params.get("onglet"))?.[0] ?? "preparer") as Tab;
  const q = trpc.coaching.engagement.useQuery({ id: Number(id) }, { enabled: !!Number(id), retry: false });
  const f = q.data;
  return (
    <CreatorShell aside={<CoachingNav />} crumbs={[{ label: "Suivi coaching", to: "/admin/coaching" }, { label: f?.clientName ?? "…" }]} actions={f && <a href={f.notionUrl} target="_blank" rel="noopener" className="cr-btn"><ExternalLink size={15} /> Ouvrir dans Notion</a>}>
      <main className="px-4 lg:px-10 py-8 flex flex-col gap-6 max-w-[1100px] w-full">
        {q.error && <div className="p-soft p-6">{q.error.message} <Link to="/admin/coaching" className="p-link">Retour</Link></div>}
        {f && (
          <>
            <Header f={f} />
            <div role="tablist" aria-label="Fiche de l’accompagnement" className="flex gap-6 overflow-x-auto border-b" style={{ borderColor: "var(--p-line)", scrollbarWidth: "none" }}>
              {TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className="cr-tab" onClick={() => setParams(k === "preparer" ? {} : { onglet: k }, { replace: true })}>{l}{k === "preparer" && f.marked.some((x) => !x.discussedAt) ? ` · ${f.marked.filter((x) => !x.discussedAt).length}` : ""}</button>)}
            </div>
            {tab === "preparer" && <Prepare f={f} />}
            {tab === "seances" && <Meetings f={f} />}
            {tab === "objectifs" && <Goals f={f} />}
            {tab === "notes" && <Notes f={f} />}
            {tab === "client" && <ForClient f={f} />}
            {tab === "parcours" && <PathTab f={f} />}
            {tab === "carnet" && <Notebook f={f} />}
            {tab === "satisfaction" && <Satisfaction f={f} />}
          </>
        )}
      </main>
    </CreatorShell>
  );
}

function Header({ f }: { f: Fiche }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1 min-w-0">
          <h1 className="m-0 text-[28px]">{f.clientName}</h1>
          <span className="text-[14px] p-muted">{f.title}{f.startsOn ? ` · depuis le ${parisDateYear(new Date(`${f.startsOn}T12:00:00`))}` : ""}</span>
        </div>
        <span className="p-pill" title="« Statut coaching » dans Notion : la vie de l’accompagnement">{f.status || "Sans statut"}</span>
      </div>
      <div className="grid gap-2.5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(200px, 100%), 1fr))" }}>
        <Fact title="Inscription" value={f.inscriptionDone ? "Terminée : l’espace Coaching et les formations de l’offre sont ouverts" : "À finaliser : cochez « Inscription terminée » dans Notion pour ouvrir l’espace Coaching et les formations de l’offre"} />
        <Fact title="Séances" value={`${f.done}${f.planned ? ` sur ${f.planned}` : ""}${f.remaining !== null ? ` · ${f.remaining} restante${f.remaining > 1 ? "s" : ""}` : ""}`} />
        <Fact title="Prochaine séance" value={f.next ? when(f.next.startsAt) : "Aucune planifiée"} />
        <Fact title="Fin d’accès au réseau" value={f.accessEndsAt ? `${parisDateYear(new Date(f.accessEndsAt))}${f.offer?.presenceAccess ? (f.accessAppliedAt ? " · reportée sur sa fiche" : "") : " · offre sans « Accès Présence inclus »"}` : "Pas de date de fin connue"} />
        <Fact title="Invitation de mi-parcours" value={f.midpointEmailAt ? `Envoyée ${ago(new Date(f.midpointEmailAt))}` : "Pas encore envoyée"} />
      </div>
      {f.member ? <span className="text-[13px] p-muted">Compte Présence : <Link to={`/membres/${f.member.id}`} className="p-link">{f.member.name}</Link></span> : <span className="text-[13px]" style={{ color: "var(--p-accent-text)" }}>Aucun compte Présence à l’adresse du CRM{f.clientEmail ? ` (${f.clientEmail})` : ""} : invitez ce client, ou corrigez l’adresse dans Notion.</span>}
    </section>
  );
}

function Fact({ title, value }: { title: string; value: string }) {
  return <div className="p-soft p-3.5 flex flex-col gap-0.5"><span className="text-[11.5px] font-semibold uppercase tracking-[0.16em] p-muted">{title}</span><span className="text-[14px]">{value}</span></div>;
}

/** Préparer la séance : le dernier compte rendu, les objectifs et les réponses marquées, sur un seul écran. */
function Prepare({ f }: { f: Fiche }) {
  const utils = trpc.useUtils();
  const last = [...f.meetings].reverse().find((m) => m.keyPoints || m.actions);
  const set = trpc.coaching.setDiscussed.useMutation({ onSuccess: (_r, v) => { utils.coaching.invalidate(); toast.success(v.discussed ? "Marquée comme abordée" : "De nouveau à aborder"); }, onError: (e) => toast.error(e.message) });
  return (
    <div className="grid gap-5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(420px, 100%), 1fr))" }}>
      <section className="p-card p-5 flex flex-col gap-3" aria-label="Dernier compte rendu">
        <h2 className="m-0 text-[20px]">Dernier compte rendu</h2>
        {last ? (
          <>
            <span className="text-[13px] p-muted">{label(last)} · {when(last.startsAt)}{last.shared ? " · partagé avec le client" : " · non partagé"}</span>
            {last.keyPoints && <Block title="Points clés travaillés" text={last.keyPoints} />}
            {last.actions && <Block title="Actions pour le client" text={last.actions} />}
          </>
        ) : <p className="m-0 text-[14px] p-muted">Aucun compte rendu pour l’instant.</p>}
      </section>
      <section className="p-card p-5 flex flex-col gap-3" aria-label="Objectifs">
        <h2 className="m-0 text-[20px]">Objectifs</h2>
        {f.goals.map((g) => <span key={g.id} className={`text-[14.5px] flex items-start gap-2 ${g.done ? "p-muted line-through" : ""}`}><Check size={15} className="flex-none mt-0.5" style={{ opacity: g.done ? 1 : 0.25 }} /> {g.text}</span>)}
        {!f.goals.length && <p className="m-0 text-[14px] p-muted">Aucun objectif posé.</p>}
        {f.notes[0] && <><h3 className="m-0 mt-2 text-[15px] flex items-center gap-1.5"><Lock size={13} /> Dernière note privée</h3><p className="m-0 text-[14px] whitespace-pre-line">{f.notes[0].text}</p></>}
      </section>
      <section className="p-card p-5 flex flex-col gap-3" style={{ gridColumn: "1 / -1" }} aria-label="Ses défis et exercices">
        <h2 className="m-0 text-[20px]">Ses défis et exercices</h2>
        {f.assignments.filter((a) => a.sharedAt).length === 0 && <p className="m-0 text-[14px] p-muted">Aucun défi ni exercice partagé pour l’instant.</p>}
        {[...f.assignments.filter((a) => a.sharedAt && !a.doneAt)].reverse().map((a) => <AssignmentRow key={a.id} a={a} f={f} showMeeting />)}
        {f.assignments.filter((a) => a.doneAt).sort((a, b) => +new Date(b.doneAt!) - +new Date(a.doneAt!)).slice(0, 5).map((a) => <AssignmentRow key={a.id} a={a} f={f} showMeeting />)}
      </section>
      <section className="p-card p-5 flex flex-col gap-3" style={{ gridColumn: "1 / -1" }} aria-label="Réponses marquées">
        <h2 className="m-0 text-[20px]">Réponses marquées « À travailler en coaching »</h2>
        {f.marked.map((r) => (
          <article key={r.id} className="p-soft p-4 flex flex-col gap-1.5" style={r.discussedAt ? { opacity: 0.7 } : undefined}>
            <span className="text-[12.5px] p-muted">{[r.courseTitle, r.sectionTitle, r.lessonTitle].filter(Boolean).join(" › ")}{r.markedAt ? ` · marquée ${ago(new Date(r.markedAt))}` : ""}</span>
            {r.question && <span className="text-[14px] font-medium">{r.question}</span>}
            <p className="m-0 text-[14.5px] leading-relaxed whitespace-pre-line">{r.answer ?? "Réponse illisible."}</p>
            <button type="button" className="p-btn-ghost self-start text-[13px]" disabled={set.isPending} onClick={() => set.mutate({ id: r.id, discussed: !r.discussedAt })}>{r.discussedAt ? <><Undo2 size={13} /> De nouveau à aborder</> : <><Check size={13} /> Abordée en séance</>}</button>
          </article>
        ))}
        {!f.marked.length && <p className="m-0 text-[14px] p-muted">Aucune réponse marquée par le client.</p>}
        {f.journal[0] && <><h3 className="m-0 mt-2 text-[15px]">Dernière page de son carnet</h3><p className="m-0 text-[14px] whitespace-pre-line">{f.journal[0].text}</p></>}
      </section>
    </div>
  );
}

function Block({ title, text }: { title: string; text: string }) {
  return <div className="flex flex-col gap-1"><span className="text-[11.5px] font-semibold uppercase tracking-[0.16em] p-muted">{title}</span><p className="m-0 text-[14.5px] leading-relaxed whitespace-pre-line">{text}</p></div>;
}

/** Une séance par carte ; son compte rendu s'écrit ici et part dans Notion. */
function Meetings({ f }: { f: Fiche }) {
  return (
    <section className="flex flex-col gap-3" aria-label="Séances">
      <p className="m-0 text-[13.5px] p-muted">Les séances viennent de la base Sessions. Ouvrez une séance pour prendre vos notes pendant qu’elle a lieu (privées), écrire le compte rendu (il part dans la page Notion de la séance ; partagé, le client le voit dans Mon parcours) et donner des défis ou des exercices.</p>
      {[...f.meetings].reverse().map((m) => <MeetingCard key={m.id} f={f} m={m} />)}
      {!f.meetings.length && <div className="p-soft p-7 text-center p-muted">Aucune séance reliée à cette inscription dans Notion.</div>}
    </section>
  );
}

function MeetingCard({ f, m }: { f: Fiche; m: Meeting }) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [r, setR] = useState({ keyPoints: m.keyPoints, actions: m.actions, shared: m.shared });
  useEffect(() => { setR({ keyPoints: m.keyPoints, actions: m.actions, shared: m.shared }); }, [m.keyPoints, m.actions, m.shared]);
  const save = trpc.coaching.saveReport.useMutation({ onSuccess: (_x, v) => { utils.coaching.invalidate(); toast.success(v.shared ? "Compte rendu enregistré dans Notion et partagé avec le client" : "Compte rendu enregistré dans Notion"); }, onError: (e) => toast.error(e.message, { duration: 9000 }) });
  const changed = r.keyPoints !== m.keyPoints || r.actions !== m.actions || r.shared !== m.shared;
  return (
    <article className="p-card p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex-[1_1_240px] min-w-0 flex flex-col"><span className="font-semibold">{label(m)}</span><span className="text-[13px] p-muted">{when(m.startsAt)}</span></span>
        <span className="p-pill">{m.state}</span>
        {(m.keyPoints || m.actions) && <span className="text-[12.5px] p-muted">{m.shared ? "Partagé" : "Non partagé"}</span>}
        <button type="button" className="cr-btn" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Fermer" : "Ouvrir la séance"}</button>
      </div>
      {open && <SessionNotes f={f} m={m} />}
      {open && (
        <form className="flex flex-col gap-3 pt-3 border-t" style={{ borderColor: "var(--p-line)" }} onSubmit={(e) => { e.preventDefault(); save.mutate({ meetingId: m.id, ...r }); }}>
          <h3 className="m-0 text-[16px] flex items-center gap-1.5"><Send size={14} /> Après la séance · le compte rendu</h3>
          <label className="flex flex-col gap-1.5 text-[13.5px] p-muted"><span>Points clés travaillés</span><textarea className="p-field" rows={4} maxLength={8000} value={r.keyPoints} onChange={(e) => setR({ ...r, keyPoints: e.target.value })} /></label>
          <label className="flex flex-col gap-1.5 text-[13.5px] p-muted"><span>Actions pour le client</span><textarea className="p-field" rows={3} maxLength={8000} value={r.actions} onChange={(e) => setR({ ...r, actions: e.target.value })} /></label>
          <label className="flex items-center gap-2.5 text-[14px] cursor-pointer"><input type="checkbox" className="w-[18px] h-[18px]" style={{ accentColor: "var(--p-accent)" }} checked={r.shared} onChange={(e) => setR({ ...r, shared: e.target.checked })} /> Partager avec le client (« Compte rendu validé » dans Notion)</label>
          <span className="flex flex-wrap items-center gap-2">
            <button type="submit" className="cr-btn cr-btn-primary" disabled={!changed || save.isPending}>{save.isPending ? "Envoi vers Notion…" : "Enregistrer dans Notion"}</button>
            <a href={m.notionUrl} target="_blank" rel="noopener" className="p-btn-ghost text-[13px]"><ExternalLink size={13} /> La séance dans Notion</a>
          </span>
        </form>
      )}
      {open && <div className="pt-3 border-t" style={{ borderColor: "var(--p-line)" }}><Assignments f={f} meetingId={m.id} /></div>}
    </article>
  );
}

/**
 * Pendant la séance : mes notes privées, enregistrées au fil de l'eau (une note par séance, chiffrée,
 * jamais montrée au client). Elles rejoignent aussi l'onglet Notes privées.
 */
function SessionNotes({ f, m }: { f: Fiche; m: Meeting }) {
  const utils = trpc.useUtils();
  const first = f.notes.filter((n) => n.meetingId === m.id).at(-1);
  const [text, setText] = useState(first?.text ?? "");
  const [status, setStatus] = useState<"idle" | "pending" | "saving" | "saved" | "error">("idle");
  const { mutate } = trpc.coaching.saveSessionNote.useMutation();
  const pending = useRef<string | null>(null);
  const timer = useRef<number | null>(null);
  const flush = useCallback(() => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    const value = pending.current;
    if (value === null) return;
    pending.current = null;
    setStatus("saving");
    mutate({ meetingId: m.id, text: value }, { onSuccess: () => setStatus(pending.current === null ? "saved" : "pending"), onError: () => setStatus("error") });
  }, [m.id, mutate]);
  // En quittant la séance : le dernier mot part, et la fiche se met à jour
  useEffect(() => () => { flush(); void utils.coaching.engagement.invalidate(); }, [flush, utils]);
  const change = (v: string) => {
    setText(v);
    pending.current = v;
    setStatus("pending");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 900);
  };
  const others = f.notes.filter((n) => n.meetingId !== m.id).slice(0, 3);
  return (
    <section className="flex flex-col gap-2 pt-3 border-t" style={{ borderColor: "var(--p-line)" }} aria-label="Mes notes pendant la séance">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-[16px] flex items-center gap-1.5"><Lock size={14} /> Pendant la séance · mes notes</h3>
        <span className="text-[12.5px] p-muted flex items-center gap-1.5" role="status">
          {status === "saving" || status === "pending" ? <><Loader2 size={13} className="animate-spin" /> Enregistrement…</> : status === "saved" ? <><Check size={13} /> Enregistré</> : status === "error" ? "Pas enregistré : réessayez en continuant d’écrire" : "Privées, chiffrées, jamais montrées à la personne"}
        </span>
      </div>
      <textarea className="p-field" rows={8} maxLength={20000} value={text} onChange={(e) => change(e.target.value)} onBlur={flush} aria-label="Mes notes pendant la séance" placeholder="Ce que j’observe, ce qui se dit, ce que je garde pour moi…" />
      {others.length > 0 && (
        <details className="text-[13.5px]">
          <summary className="cursor-pointer p-muted">Mes notes précédentes</summary>
          <div className="flex flex-col gap-2 mt-2">
            {others.map((n) => { const x = f.meetings.find((y) => y.id === n.meetingId); return <p key={n.id} className="m-0 p-soft p-3 whitespace-pre-line"><span className="block text-[12px] p-muted mb-1">{x ? label(x) : "Tout l’accompagnement"} · {ago(new Date(n.createdAt))}</span>{n.text}</p>; })}
          </div>
        </details>
      )}
    </section>
  );
}

const KIND_LABEL: Record<Assignment["kind"], string> = { defi: "Défi", exercice: "Exercice", lecon: "Expérience", test: "Test" };

/**
 * Les défis et exercices d'une séance (meetingId), ou de tout l'accompagnement (undefined). Rien n'est visible
 * de la personne avant « Partager avec la personne » ; elle les coche ensuite et peut laisser un mot.
 */
function Assignments({ f, meetingId }: { f: Fiche; meetingId?: number }) {
  const utils = trpc.useUtils();
  const list = meetingId === undefined ? f.assignments : f.assignments.filter((a) => a.meetingId === meetingId);
  const unshared = list.filter((a) => !a.sharedAt).length;
  const share = trpc.coaching.shareAssignments.useMutation({
    onSuccess: (r) => { utils.coaching.invalidate(); toast.success(r.shared ? `Partagé avec la personne : ${r.shared} défi${r.shared > 1 ? "s ou exercices" : " ou exercice"}` : "Rien de nouveau à partager"); },
    onError: (e) => toast.error(e.message),
  });
  const open = [...list.filter((a) => !a.doneAt)].reverse();
  const done = list.filter((a) => a.doneAt).sort((a, b) => +new Date(b.doneAt!) - +new Date(a.doneAt!));
  return (
    <section className="flex flex-col gap-3" aria-label="Défis et exercices">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-[16px] flex items-center gap-1.5"><Send size={14} /> {meetingId === undefined ? "Tous les défis et exercices" : "Après la séance · défis et exercices"}</h3>
        {unshared > 0 && <button type="button" className="cr-btn cr-btn-primary" disabled={share.isPending} onClick={() => share.mutate({ engagementId: f.id, meetingId: meetingId ?? null })}><Send size={14} /> Partager avec la personne ({unshared})</button>}
      </div>
      {!f.member && <p className="m-0 text-[13px]" style={{ color: "var(--p-accent-text)" }}>Pas de compte Présence à cette adresse : la personne ne verra rien tant qu’elle n’est pas invitée.</p>}
      {[...open, ...done].map((a) => <AssignmentRow key={a.id} a={a} f={f} showMeeting={meetingId === undefined} />)}
      {!list.length && <p className="m-0 text-[14px] p-muted">Aucun défi ni exercice pour l’instant.</p>}
      <GivenHistory f={f} meetingId={meetingId} />
      <AddAssignment f={f} meetingId={meetingId} />
    </section>
  );
}

/** Tout ce qui a été donné à la personne, ici et lors de ses accompagnements précédents, le plus récent d'abord. */
type Given = { id: string; kind: Assignment["kind"]; ref: string; title: string; href: string | null; at: Date; where: string; past: boolean; meetingId: number | null; state: string };
const stateOf = (a: Pick<Assignment, "kind" | "doneAt" | "sharedAt">) => (a.doneAt ? (a.kind === "defi" ? "relevé" : "fait") : a.sharedAt ? "en cours" : "pas encore partagé");
function givenTo(f: Fiche): Given[] {
  const one = (a: Assignment, where: string, past: boolean): Given => ({ id: `${past ? "p" : "c"}${a.id}`, kind: a.kind, ref: a.ref, title: a.title, href: a.href, at: new Date(a.sharedAt ?? a.createdAt), where, past, meetingId: past ? null : a.meetingId, state: stateOf(a) });
  return [
    ...f.assignments.map((a) => { const m = f.meetings.find((x) => x.id === a.meetingId); return one(a, m ? label(m) : "Tout l’accompagnement", false); }),
    ...f.pastAssignments.map((a) => one(a, a.engagementTitle ? `Accompagnement précédent · ${a.engagementTitle}` : "Accompagnement précédent", true)),
  ].sort((x, y) => +y.at - +x.at);
}
const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * L'historique sous les yeux au moment de donner : dans une séance, ce qui a été donné aux autres séances et
 * aux accompagnements précédents ; dans l'onglet de tout l'accompagnement, ce qui précède cet accompagnement.
 */
function GivenHistory({ f, meetingId }: { f: Fiche; meetingId?: number }) {
  const items = givenTo(f).filter((g) => g.past || (meetingId !== undefined && g.meetingId !== meetingId));
  if (!items.length) return null;
  const first = f.member?.firstName || f.clientName.split(" ")[0];
  return (
    <details className="p-soft p-3.5" open>
      <summary className="cursor-pointer text-[13.5px] font-semibold">{meetingId === undefined ? `Lors de ses accompagnements précédents (${items.length})` : `Déjà donné à ${first} (${items.length})`}</summary>
      <ul className="m-0 mt-2.5 p-0 list-none flex flex-col gap-2 max-h-[340px] overflow-y-auto">
        {items.map((g) => (
          <li key={g.id} className="flex flex-col gap-0.5 text-[14px] leading-snug">
            <span><span className="text-[11.5px] font-semibold uppercase tracking-[0.08em] p-muted mr-2">{KIND_LABEL[g.kind]}</span>{g.href ? <a href={g.href} target="_blank" rel="noopener" className="p-link">{g.title}</a> : g.title}</span>
            <span className="text-[12.5px] p-muted">{g.where} · {parisDateYear(g.at)} · {g.state}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function AssignmentRow({ a, f, showMeeting }: { a: Assignment; f: Fiche; showMeeting: boolean }) {
  const utils = trpc.useUtils();
  const remove = trpc.coaching.removeAssignment.useMutation({ onSuccess: () => utils.coaching.invalidate(), onError: (e) => toast.error(e.message) });
  const m = f.meetings.find((x) => x.id === a.meetingId);
  const state = a.doneAt ? `Relevé ${ago(new Date(a.doneAt))}` : a.sharedAt ? `Partagé ${ago(new Date(a.sharedAt))}` : "Pas encore partagé";
  return (
    <article className="p-soft p-3.5 flex flex-col gap-1.5" style={a.doneAt ? { opacity: 0.85 } : undefined}>
      <div className="flex flex-wrap items-start gap-2.5">
        <span className="p-pill flex-none">{KIND_LABEL[a.kind]}</span>
        <span className="flex-[1_1_240px] min-w-0 flex flex-col gap-0.5">
          <span className="font-medium text-[15px] leading-snug">{a.href ? <a href={a.href} target="_blank" rel="noopener" className="p-link">{a.title}</a> : a.title}</span>
          {a.details && <span className="text-[13.5px] whitespace-pre-line">{a.details}</span>}
          <span className="text-[12.5px] p-muted">{[showMeeting && (m ? label(m) : "Tout l’accompagnement"), a.dueOn && `pour le ${parisLongDate(new Date(`${a.dueOn}T12:00:00`)).toLowerCase()}`, state].filter(Boolean).join(" · ")}</span>
        </span>
        <ConfirmButton label={<Trash2 size={14} />} className="cr-icon" question={a.sharedAt ? "Retirer ce défi ? La personne ne le verra plus." : "Retirer ce défi ?"} confirm="Retirer" danger onConfirm={() => remove.mutate({ id: a.id })} />
      </div>
      {a.clientNote && <p className="m-0 text-[14px] leading-relaxed whitespace-pre-line pl-3" style={{ borderLeft: "2px solid var(--p-accent)" }}><span className="block text-[12px] p-muted">Son mot</span>{a.clientNote}</p>}
    </article>
  );
}

function AddAssignment({ f, meetingId }: { f: Fiche; meetingId?: number }) {
  const utils = trpc.useUtils();
  const [kind, setKind] = useState<Assignment["kind"]>("defi");
  const [v, setV] = useState({ title: "", details: "", ref: "", dueOn: "", meetingId: meetingId ?? null as number | null });
  const choices = trpc.coaching.assignmentChoices.useQuery(undefined, { enabled: kind !== "defi", staleTime: 60_000 }).data;
  const add = trpc.coaching.addAssignment.useMutation({
    onSuccess: () => { utils.coaching.invalidate(); setV({ title: "", details: "", ref: "", dueOn: "", meetingId: meetingId ?? null }); toast.success("Ajouté : pas encore visible, partagez-le quand vous êtes prête"); },
    onError: (e) => toast.error(e.message),
  });
  const options = kind === "exercice" ? choices?.exercises ?? [] : kind === "lecon" ? choices?.lessons ?? [] : kind === "test" ? choices?.tests ?? [] : [];
  const pick = (ref: string) => setV({ ...v, ref, title: options.find((o) => o.ref === ref)?.title ?? "" });
  const ready = kind === "defi" ? !!v.title.trim() : !!v.ref;
  // Déjà donné : marqué dans la liste, et rappelé (où, quand, où elle en est) dès qu'on le choisit
  const given = givenTo(f);
  const givenRef = (ref: string) => given.find((g) => g.kind === kind && g.ref === ref);
  const already = kind === "defi" ? (v.title.trim() ? given.find((g) => g.kind === "defi" && sameText(g.title, v.title)) : undefined) : v.ref ? givenRef(v.ref) : undefined;
  return (
    <form className="p-card p-4 flex flex-col gap-2.5" onSubmit={(e) => { e.preventDefault(); if (ready) add.mutate({ engagementId: f.id, meetingId: v.meetingId, kind, ref: v.ref, title: v.title, details: v.details, dueOn: v.dueOn || null }); }}>
      <span className="text-[13px] font-semibold flex items-center gap-1.5"><Plus size={14} /> Ajouter un défi, un exercice, une expérience ou un test</span>
      <div className="flex flex-wrap gap-2">
        <select className="p-field w-auto" value={kind} aria-label="Type" onChange={(e) => { setKind(e.target.value as Assignment["kind"]); setV({ ...v, ref: "", title: "" }); }}>
          {Object.entries(KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {kind === "defi"
          ? <input className="p-field flex-[1_1_260px]" value={v.title} maxLength={300} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="Prendre la parole en premier lundi au comité" aria-label="Le défi" />
          : <select className="p-field flex-[1_1_260px]" value={v.ref} aria-label="Choisir" onChange={(e) => pick(e.target.value)}>
              <option value="">{choices ? "Choisir…" : "Chargement…"}</option>
              {options.map((o) => <option key={o.ref} value={o.ref}>{"group" in o && o.group ? `${o.group} › ${o.title}` : o.title}{givenRef(o.ref) ? " · déjà donné" : ""}</option>)}
            </select>}
      </div>
      {already && <p className="m-0 text-[13px]" style={{ color: "var(--p-accent-text)" }}>Déjà donné : {already.where}, le {parisDateYear(already.at)} ({already.state}).</p>}
      <textarea className="p-field" rows={2} maxLength={8000} value={v.details} onChange={(e) => setV({ ...v, details: e.target.value })} placeholder="Consigne (facultatif)" aria-label="Consigne" />
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-[13px] p-muted flex items-center gap-2">Pour le <input type="date" className="p-field w-auto" value={v.dueOn} onChange={(e) => setV({ ...v, dueOn: e.target.value })} /></label>
        {meetingId === undefined && (
          <select className="p-field w-auto" value={v.meetingId ?? ""} aria-label="Séance" onChange={(e) => setV({ ...v, meetingId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Tout l’accompagnement</option>
            {f.meetings.map((x) => <option key={x.id} value={x.id}>{label(x)}{x.startsAt ? ` · ${parisLongDate(new Date(x.startsAt))}` : ""}</option>)}
          </select>
        )}
        <button type="submit" className="cr-btn cr-btn-primary ml-auto" disabled={!ready || add.isPending}><Plus size={14} /> Ajouter</button>
      </div>
    </form>
  );
}

function Goals({ f }: { f: Fiche }) {
  const utils = trpc.useUtils();
  const refresh = () => utils.coaching.engagement.invalidate();
  const [draft, setDraft] = useState("");
  const add = trpc.coaching.addGoal.useMutation({ onSuccess: () => { refresh(); setDraft(""); }, onError: (e) => toast.error(e.message) });
  const update = trpc.coaching.updateGoal.useMutation({ onSuccess: refresh, onError: (e) => toast.error(e.message) });
  const remove = trpc.coaching.removeGoal.useMutation({ onSuccess: refresh, onError: (e) => toast.error(e.message) });
  return (
    <section className="p-card p-5 flex flex-col gap-3 max-w-[760px]" aria-label="Objectifs">
      <p className="m-0 text-[13.5px] p-muted">Visibles du client dans Mon parcours › Mon accompagnement.</p>
      {f.goals.map((g) => (
        <div key={g.id} className="flex items-center gap-3">
          <input type="checkbox" className="w-[18px] h-[18px] flex-none" style={{ accentColor: "var(--p-accent)" }} aria-label={`Atteint : ${g.text}`} checked={g.done} onChange={(e) => update.mutate({ id: g.id, done: e.target.checked })} />
          <span className={`flex-1 text-[15px] ${g.done ? "p-muted line-through" : ""}`}>{g.text}</span>
          <ConfirmButton label={<Trash2 size={14} />} className="cr-icon" question="Retirer cet objectif ?" confirm="Retirer" danger onConfirm={() => remove.mutate({ id: g.id })} />
        </div>
      ))}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) add.mutate({ engagementId: f.id, text: draft }); }}>
        <input className="p-field" value={draft} maxLength={600} onChange={(e) => setDraft(e.target.value)} placeholder="Nouvel objectif" aria-label="Nouvel objectif" />
        <button type="submit" className="cr-btn cr-btn-primary" disabled={!draft.trim() || add.isPending}><Plus size={15} /> Ajouter</button>
      </form>
    </section>
  );
}

function Notes({ f }: { f: Fiche }) {
  const utils = trpc.useUtils();
  const refresh = () => utils.coaching.engagement.invalidate();
  const [draft, setDraft] = useState("");
  const [meetingId, setMeetingId] = useState<number | null>(null);
  const add = trpc.coaching.addNote.useMutation({ onSuccess: () => { refresh(); setDraft(""); toast.success("Note privée enregistrée"); }, onError: (e) => toast.error(e.message) });
  const remove = trpc.coaching.removeNote.useMutation({ onSuccess: refresh, onError: (e) => toast.error(e.message) });
  return (
    <section className="flex flex-col gap-3 max-w-[760px]" aria-label="Notes privées">
      <p className="m-0 text-[13.5px] p-muted flex items-center gap-1.5"><Lock size={13} /> Chiffrées, jamais visibles du client.</p>
      <form className="p-card p-4 flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) add.mutate({ engagementId: f.id, meetingId, text: draft }); }}>
        <textarea className="p-field" rows={4} maxLength={8000} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Nouvelle note privée" placeholder="Ce que j’observe, ce que je garde pour moi…" />
        <span className="flex flex-wrap items-center gap-2">
          <select className="p-field w-auto" value={meetingId ?? ""} onChange={(e) => setMeetingId(e.target.value ? Number(e.target.value) : null)} aria-label="Séance concernée"><option value="">Toute l’accompagnement</option>{f.meetings.map((m) => <option key={m.id} value={m.id}>{label(m)}{m.startsAt ? ` · ${parisLongDate(new Date(m.startsAt))}` : ""}</option>)}</select>
          <button type="submit" className="cr-btn cr-btn-primary" disabled={!draft.trim() || add.isPending}>Enregistrer la note</button>
        </span>
      </form>
      {f.notes.map((n) => {
        const m = f.meetings.find((x) => x.id === n.meetingId);
        return (
          <article key={n.id} className="p-soft p-4 flex flex-col gap-1.5">
            <span className="text-[12.5px] p-muted">{ago(new Date(n.createdAt))}{m ? ` · ${label(m)}` : ""}</span>
            <p className="m-0 text-[14.5px] leading-relaxed whitespace-pre-line">{n.text}</p>
            <ConfirmButton label={<><Trash2 size={13} /> Effacer</>} className="p-btn-ghost self-start text-[13px]" question="Effacer cette note privée ?" confirm="Effacer" danger onConfirm={() => remove.mutate({ id: n.id })} />
          </article>
        );
      })}
    </section>
  );
}

function ForClient({ f }: { f: Fiche }) {
  const utils = trpc.useUtils();
  const [inspiration, setInspiration] = useState(f.inspiration);
  const save = trpc.coaching.setForClient.useMutation({ onSuccess: () => { utils.coaching.invalidate(); toast.success("Visible du client dans Mon accompagnement"); }, onError: (e) => toast.error(e.message) });
  return (
    <div className="flex flex-col gap-5 max-w-[860px]">
      <div className="p-card p-5"><Assignments f={f} /></div>
      <form className="p-card p-5 flex flex-col gap-3" aria-label="Une inspiration" onSubmit={(e) => { e.preventDefault(); save.mutate({ engagementId: f.id, inspiration }); }}>
        <label className="flex flex-col gap-1.5 text-[13.5px] p-muted"><span>Une inspiration (citation, phrase, lecture), dans Mon accompagnement. Laissez vide pour ne rien afficher.</span><textarea className="p-field" rows={3} maxLength={8000} value={inspiration} onChange={(e) => setInspiration(e.target.value)} /></label>
        <button type="submit" className="cr-btn cr-btn-primary self-start" disabled={inspiration === f.inspiration || save.isPending}>Enregistrer</button>
      </form>
    </div>
  );
}

function Notebook({ f }: { f: Fiche }) {
  return (
    <section className="flex flex-col gap-3 max-w-[760px]" aria-label="Carnet du client">
      <p className="m-0 text-[13.5px] p-muted">Le carnet d’introspection que le client tient entre les séances, et partage avec vous.</p>
      {f.journal.map((j) => <article key={j.id} className="p-soft p-4 flex flex-col gap-1.5"><span className="text-[12.5px] p-muted">{ago(new Date(j.createdAt))}</span><p className="m-0 text-[14.5px] leading-relaxed whitespace-pre-line">{j.text}</p></article>)}
      {!f.journal.length && <div className="p-soft p-7 text-center p-muted">Le client n’a encore rien écrit dans son carnet.</div>}
    </section>
  );
}

const NOTES = [["satisfaction", "Satisfaction générale"], ["besoin", "Réponse au besoin initial"], ["professionnalisme", "Professionnalisme"], ["disponibilite", "Disponibilité"]] as const;

/** Le questionnaire de satisfaction : le lien personnel à envoyer, et les réponses reçues dans Notion. */
function Satisfaction({ f }: { f: Fiche }) {
  const q = trpc.coaching.satisfaction.useQuery({ id: f.id }, { retry: false });
  const s = q.data;
  const copy = async (url: string) => { try { await navigator.clipboard.writeText(url); toast.success("Lien copié"); } catch { toast.error("Copie impossible : sélectionnez le lien."); } };
  return (
    <section className="flex flex-col gap-4 max-w-[760px]" aria-label="Satisfaction">
      <div className="p-card p-5 flex flex-col gap-3">
        <p className="m-0 text-[13.5px] p-muted">Le lien du questionnaire sur lauraballo.com, à envoyer à la fin de l’accompagnement (mail de J+7). Le client répond sans se connecter ; sa réponse arrive dans Notion, reliée à cette inscription. Quand l’inscription passe à « Terminé », le lien apparaît aussi dans son espace Coaching.</p>
        {q.isLoading && <span className="p-muted text-[14px]">Chargement…</span>}
        {s && <div className="flex flex-wrap items-center gap-2"><input className="p-field flex-[1_1_320px]" readOnly value={s.url} onFocus={(e) => e.target.select()} aria-label="Lien du questionnaire" /><button type="button" className="cr-btn cr-btn-primary" onClick={() => copy(s.url)}>Copier le lien</button></div>}
      </div>
      {s?.error && <div className="p-soft p-4 text-[14px]" style={{ color: "var(--p-accent-text)" }}>{s.error}</div>}
      {s?.responses.map((r) => (
        <article key={r.id} className="p-card p-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] p-muted">{r.at ? `Reçue ${ago(new Date(r.at))}` : "Réponse"}</span>
            <span className="flex items-center gap-2">{r.status && <span className="p-pill">{r.status}</span>}<a href={r.notionUrl} target="_blank" rel="noopener" className="p-link text-[13px] flex items-center gap-1"><ExternalLink size={13} /> Notion</a></span>
          </div>
          <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(160px, 100%), 1fr))" }}>
            {NOTES.map(([k, l]) => <Fact key={k} title={l} value={r[k] !== null ? `${r[k]} / 5` : "—"} />)}
          </div>
          {r.remarques && <p className="m-0 text-[14.5px] leading-relaxed whitespace-pre-line">{r.remarques}</p>}
        </article>
      ))}
      {s && !s.error && !s.responses.length && <div className="p-soft p-7 text-center p-muted">Pas encore de réponse pour cet accompagnement.</div>}
    </section>
  );
}

const nkey = (id: string) => id.replace(/-/g, "").toLowerCase();

/**
 * Son parcours (point 8 de Laura) : les modules de la banque rangés par axe, une case à cocher par module, l'ordre du
 * chemin par glisser-déposer (ou les flèches). Chaque changement réécrit « Modules du parcours » de l'inscription Notion.
 * Une expérience déjà ouverte à la personne reste ouverte, même si son module est retiré ou déplacé.
 */
function PathTab({ f }: { f: Fiche }) {
  const utils = trpc.useUtils();
  const q = trpc.coaching.pathEditor.useQuery({ engagementId: f.id });
  const [order, setOrder] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [preview, setPreview] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const save = trpc.coaching.savePath.useMutation({
    onMutate: () => setSaved(false),
    onSuccess: async () => { await utils.coaching.pathEditor.invalidate({ engagementId: f.id }); setOrder(null); setSaved(true); },
    onError: (e) => { setOrder(null); toast.error(e.message, { duration: 9000 }); },
  });
  const d = q.data;
  if (q.error) return <p className="p-soft p-5 m-0">{q.error.message}</p>;
  if (!d) return <p className="p-muted m-0">Chargement…</p>;
  const current = order ?? d.current;
  const byKey = new Map(d.modules.map((m) => [nkey(m.id), m]));
  const typical = new Set(d.typical.map(nkey));
  const inPath = new Set(current.map(nkey));
  const busy = save.isPending;
  const commit = (next: string[]) => { if (busy) return; setOrder(next); save.mutate({ engagementId: f.id, moduleNotionIds: next }); };
  const toggle = (id: string) => commit(inPath.has(nkey(id)) ? current.filter((x) => nkey(x) !== nkey(id)) : [...current, id]);
  const moveTo = (id: string, index: number) => { const rest = current.filter((x) => nkey(x) !== nkey(id)); rest.splice(Math.max(0, Math.min(index, rest.length)), 0, id); commit(rest); };
  const state = new Map((d.path?.bricks ?? []).map((x) => [nkey(x.moduleNotionId), x]));
  const label = (id: string, i: number) => {
    const x = state.get(nkey(id));
    if (x && !x.totalLessons) return { text: "Pas d’expérience en ligne", tone: "muted" };
    if (x?.state === "vecue") return { text: "Vécue", tone: "done" };
    if (x?.state === "en_cours") return { text: "En cours", tone: "open" };
    if (x?.open) return { text: "Ouverte", tone: "open" };
    return { text: d.path?.mode === "precedente" ? "Après la précédente" : `Après la séance ${i + 1}`, tone: "muted" };
  };
  const same = current.length === d.typical.length && current.every((x, i) => nkey(x) === nkey(d.typical[i]));
  const axes = [...AXES, ...new Set(d.modules.map((m) => m.axis).filter((a) => !AXES.includes(a)))];
  return (
    <section className="flex flex-col gap-5" aria-label="Son parcours">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-[13.5px] flex items-center gap-1.5" role="status" style={{ color: busy ? "var(--p-ink-3)" : "var(--p-accent-text)" }}>
          {busy ? <><Loader2 size={14} className="animate-spin" /> Envoi vers Notion…</> : saved ? <><Check size={14} /> Enregistré dans Notion</> : <span className="p-muted">Chaque changement est enregistré dans « Modules du parcours » de l’inscription Notion.</span>}
        </span>
        <span className="flex flex-wrap gap-2">
          {d.typical.length > 0 && !same && <ConfirmButton label={<><Undo2 size={14} /> Revenir au parcours type</>} className="cr-btn" question={`Revenir au parcours type${d.formationTitle ? ` de la formation « ${d.formationTitle} »` : ""} ? Les modules ajoutés et l’ordre choisi seront remplacés. Les expériences déjà ouvertes restent ouvertes.`} confirm="Revenir au parcours type" onConfirm={() => commit([...d.typical])} />}
          <button type="button" className="cr-btn" aria-expanded={preview} onClick={() => setPreview(!preview)}>{preview ? "Masquer son chemin" : "Voir son chemin côté client"}</button>
        </span>
      </div>
      {!d.formationTitle
        ? <p className="m-0 p-soft px-4 py-3 text-[13.5px]" role="alert">L’offre{d.offerTitle ? ` « ${d.offerTitle} »` : ""} n’a pas de formation : la personne ne voit rien dans Mon parcours. Renseignez « Formations Présence » sur l’offre dans Notion.</p>
        : <p className="m-0 text-[13.5px] p-muted">Parcours type : la formation « {d.formationTitle} »{d.typical.length ? `, ${d.typical.length} module${d.typical.length > 1 ? "s" : ""}` : ", sans module pour l’instant"}.</p>}
      {!d.visible && <p className="m-0 text-[13.5px] p-muted">« Inscription terminée » n’est pas cochée : la personne ne voit pas encore son chemin.</p>}

      <div className="grid gap-5 items-start" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(340px, 100%), 1fr))" }}>
        <div className="p-card p-4 flex flex-col gap-1" aria-label="Les modules, par axe">
          <span className="text-[13px] p-muted px-1 pb-1">Les modules, par axe</span>
          {axes.map((a) => {
            const list = d.modules.filter((m) => m.axis === a || (!a && !m.axis));
            if (!list.length) return null;
            return (
              <div key={a || "sans-axe"} className="flex flex-col">
                <span className="text-[12px] font-semibold px-1 pt-3 pb-1 flex items-center gap-2"><span aria-hidden="true" className="w-2.5 h-2.5 rounded-[3px]" style={{ background: axisColor(a) }} />{a || "Sans axe"}</span>
                {list.map((m) => {
                  const on = inPath.has(nkey(m.id));
                  return (
                    <div key={m.id} className="flex items-center gap-3 px-1 py-2 border-b last:border-b-0" style={{ borderColor: "var(--p-line)" }}>
                      <input type="checkbox" className="w-[18px] h-[18px] flex-none cursor-pointer" style={{ accentColor: "var(--p-accent)" }} checked={on} disabled={busy} aria-label={`Dans son parcours : ${m.code} ${m.title}`} onChange={() => toggle(m.id)} />
                      <span className="w-7 text-[12.5px] p-muted flex-none">{m.code}</span>
                      <span className="flex-1 min-w-0 text-[14px] leading-snug">{m.title}</span>
                      {typical.has(nkey(m.id)) ? <span className="p-pill text-[11.5px]">Parcours type</span> : on ? <span className="text-[11.5px] font-semibold" style={{ color: "var(--p-accent-text)" }}>Ajouté</span> : null}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {!d.modules.length && <p className="m-0 text-[13.5px] p-muted px-1">La banque de modules n’est pas encore lue : « Tout relire » dans l’espace créateur.</p>}
        </div>

        <div className="p-card p-4 flex flex-col gap-2" aria-label="Son chemin, dans l’ordre">
          <span className="text-[13px] p-muted">Son chemin, dans l’ordre</span>
          <span className="text-[12px] p-faint">Glissez une ligne pour changer l’ordre{d.path?.mode === "precedente" ? " : chaque expérience s’ouvre après la précédente." : " : l’expérience n s’ouvre après la séance n."}</span>
          <ol className="list-none m-0 p-0 flex flex-col gap-1.5">
            {current.map((id, i) => {
              const m = byKey.get(nkey(id));
              const l = label(id, i);
              return (
                <li key={id} draggable={!busy} onDragStart={(e) => { setDragged(id); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => setDragged(null)}
                  onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (dragged && nkey(dragged) !== nkey(id)) moveTo(dragged, i); setDragged(null); }}
                  className="flex items-center gap-2.5 px-2.5 py-2 rounded-xl border cursor-grab" style={{ borderColor: "var(--p-line)", background: "var(--p-surface)", opacity: dragged && nkey(dragged) === nkey(id) ? 0.4 : 1 }}>
                  <GripVertical size={15} className="flex-none p-faint" aria-hidden="true" />
                  <span className="w-5 text-[12.5px] p-muted flex-none">{i + 1}</span>
                  <span className="w-7 text-[12.5px] font-semibold flex-none" style={{ color: axisColor(m?.axis) }}>{m?.code ?? "?"}</span>
                  <span className="flex-1 min-w-0 text-[14px] leading-snug">{m?.title ?? "Module retiré de la banque"}</span>
                  <span className="text-[11.5px] whitespace-nowrap px-2 py-0.5 rounded-full" style={l.tone === "done" ? { background: "var(--p-accent-soft)", color: "var(--p-accent-text)" } : l.tone === "open" ? { background: "var(--p-surface-2)", color: "var(--p-gold)" } : { color: "var(--p-ink-3)" }}>{l.text}</span>
                  <span className="flex flex-col">
                    <button type="button" className="cr-icon h-5" aria-label={`Monter ${m?.title ?? ""}`} disabled={busy || i === 0} onClick={() => moveTo(id, i - 1)}><ChevronUp size={13} /></button>
                    <button type="button" className="cr-icon h-5" aria-label={`Descendre ${m?.title ?? ""}`} disabled={busy || i === current.length - 1} onClick={() => moveTo(id, i + 1)}><ChevronDown size={13} /></button>
                  </span>
                </li>
              );
            })}
          </ol>
          {!current.length && <p className="m-0 text-[13.5px] p-muted">Aucun module : la personne ne voit pas de chemin.</p>}
          {(d.path?.kept.length ?? 0) > 0 && <p className="m-0 pt-2 text-[12.5px] p-muted flex items-start gap-1.5"><LockOpen size={13} className="flex-none mt-0.5" /> Retiré mais déjà ouvert, reste accessible à la personne : {d.path!.kept.map((x) => x.module?.title ?? x.name).join(", ")}</p>}
        </div>
      </div>

      {preview && (
        <div className="rounded-2xl border p-5 sm:p-7 flex flex-col gap-4" style={{ borderColor: "var(--p-line-2)", borderStyle: "dashed" }}>
          <span className="text-[13px] p-muted">Son chemin, tel qu’il s’affiche dans Mon parcours{d.hasMember ? "" : " (pas encore de compte Présence à cette adresse)"}.</span>
          {d.path && (d.path.bricks.length > 0 || d.path.kept.length > 0) ? <ExperiencePath p={d.path} /> : <p className="m-0 p-muted">{d.path ? "Aucun module dans son parcours." : "Pas de formation sur l’offre : rien ne s’affiche."}</p>}
        </div>
      )}
    </section>
  );
}
