import { Link } from "react-router";
import { ArrowRight, CalendarCheck, Check, Download, Lock } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/Layout";
import { trpc, type RouterOutputs } from "@/providers/trpc";
import { parisDateYear } from "@/lib/format";
import { axisColor, splitTitle } from "@/lib/experiences";

type Data = RouterOutputs["courses"]["answers"];
type Module = Data["book"]["formations"][number]["modules"][number];
type Experience = Module["experiences"][number];
type Answer = Experience["answers"][number];

/** Le PDF arrive en base64 : on le remet en fichier et le navigateur le télécharge. */
function save(fileName: string, base64: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/**
 * Mes réponses : ce que la personne a écrit dans ses expériences, rangé comme son parcours (parcours, expérience
 * du chemin, exercice, questions), avec un PDF de tout ou d'une expérience. Le serveur ne renvoie que ses réponses.
 */
export default function MesReponses() {
  const q = trpc.courses.answers.useQuery();
  const pdf = trpc.courses.answersPdf.useMutation({
    onSuccess: (r) => { save(r.fileName, r.base64); toast.success("Votre PDF est téléchargé"); },
    onError: (e) => toast.error(e.message),
  });
  const d = q.data;
  const empty = !!d && d.book.count === 0;
  const busy = (moduleId?: number) => pdf.isPending && pdf.variables?.moduleId === moduleId;
  const download = (moduleId?: number) => pdf.mutate(moduleId ? { moduleId } : {});
  return (
    <>
      <PageHeader eyebrow="Mon parcours" title="Mes réponses" intro="Ce que vous écrivez dans vos expériences se range ici, dans l’ordre de votre parcours. Téléchargez-le pour l’apporter en séance."
        action={d && !empty ? <button type="button" className="p-btn-primary" disabled={pdf.isPending} onClick={() => download()}><Download size={17} /> {busy() ? "Préparation…" : "Télécharger toutes mes réponses"}</button> : undefined} />
      <p className="m-0 mb-8 flex items-start gap-2 text-[14px] p-muted max-w-[760px]"><Lock size={15} className="flex-none mt-0.5" /><span>Personne d’autre ne lit vos réponses, ni les autres membres, ni Laura, sauf celles que vous marquez « À travailler en coaching avec Laura ». Si vous l’avez accepté, elles nourrissent aussi <Link to="/parametres/confidentialite/memoire" className="p-link">la mémoire du coach IA</Link>.</span></p>
      {q.isLoading && <p className="p-muted text-center py-10 m-0">Chargement…</p>}
      {q.error && <div className="p-soft p-8 text-center p-muted">{q.error.message}</div>}
      {empty && (
        <div className="p-soft p-9 flex flex-col items-center gap-4 text-center">
          <p className="m-0 p-muted max-w-[460px]">Vos réponses aux questions de vos expériences se rangeront ici. Commencez par votre chemin : chaque mot écrit vous attendra.</p>
          <Link to="/parcours/formations" className="p-btn-primary no-underline">Aller à mon chemin <ArrowRight size={16} /></Link>
        </div>
      )}
      {d && !empty && (
        <div className="flex flex-col gap-12">
          {d.book.formations.map((f) => {
            const t = splitTitle(f.title);
            return (
              <section key={f.title} className="flex flex-col gap-6" aria-label={f.title}>
                <header className="flex flex-col gap-1.5">
                  <span className="p-eyebrow">{t.eyebrow || "Parcours"}</span>
                  <h2 className="m-0 text-[clamp(28px,3.4vw,36px)] leading-tight">{t.title}</h2>
                </header>
                {f.modules.map((m) => <ModuleBlock key={m.moduleId ?? m.name} m={m} coaching={d.coaching} busy={busy(m.moduleId ?? undefined)} disabled={pdf.isPending} onDownload={m.moduleId ? () => download(m.moduleId!) : undefined} />)}
              </section>
            );
          })}
          {d.book.others.length > 0 && (
            <section className="flex flex-col gap-6" aria-label="Autres réponses">
              <header className="flex flex-col gap-1.5">
                <span className="p-eyebrow">Hors de votre parcours</span>
                <h2 className="m-0 text-[clamp(28px,3.4vw,36px)] leading-tight">Autres réponses</h2>
                <p className="m-0 text-[14.5px] p-muted">Des exercices qui ne sont plus dans votre parcours. Vos réponses restent à vous.</p>
              </header>
              {d.book.others.map((m) => <ModuleBlock key={m.moduleId ?? m.name} m={m} coaching={d.coaching} busy={false} disabled onDownload={undefined} />)}
            </section>
          )}
        </div>
      )}
    </>
  );
}

function ModuleBlock({ m, coaching, busy, disabled, onDownload }: { m: Module; coaching: Data["coaching"]; busy: boolean; disabled: boolean; onDownload?: () => void }) {
  return (
    <div className="p-card p-5 sm:p-7 flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1.5 min-w-0">
          {m.axis && <span className="inline-flex items-center gap-2 text-[11.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: axisColor(m.axis) }}><span aria-hidden="true" className="w-2 h-2 rounded-[2px]" style={{ background: axisColor(m.axis) }} />{m.axis}</span>}
          <h3 className="m-0 text-[clamp(23px,2.6vw,28px)] leading-tight">{m.name}</h3>
        </div>
        {onDownload && <button type="button" className="p-btn-outline p-btn-sm flex-none" disabled={disabled} onClick={onDownload} aria-label={`Télécharger mes réponses de « ${m.name} »`}><Download size={15} /> {busy ? "Préparation…" : "Télécharger"}</button>}
      </header>
      {m.experiences.map((e, i) => <ExperienceBlock key={e.lessonId ?? `${e.title}-${i}`} e={e} coaching={coaching} first={i === 0} />)}
    </div>
  );
}

function ExperienceBlock({ e, coaching, first }: { e: Experience; coaching: Data["coaching"]; first: boolean }) {
  return (
    <article className={`flex flex-col gap-4 ${first ? "" : "pt-6 border-t"}`} style={{ borderColor: "var(--p-line)" }}>
      <div className="flex flex-col gap-0.5">
        {e.href ? <Link to={e.href} className="p-link font-semibold text-[17px] leading-snug self-start">{e.title}</Link> : <span className="font-semibold text-[17px] leading-snug">{e.title}</span>}
        <span className="text-[13px] p-muted">Modifiée le {parisDateYear(new Date(e.updatedAt))}{e.href ? "" : " · exercice retiré"}</span>
      </div>
      {e.answers.map((a) => <AnswerBlock key={a.id} a={a} coaching={coaching} />)}
    </article>
  );
}

function AnswerBlock({ a, coaching }: { a: Answer; coaching: Data["coaching"] }) {
  const utils = trpc.useUtils();
  const share = trpc.courses.shareAnswer.useMutation({
    onSuccess: async (_r, v) => { await utils.courses.answers.invalidate(); toast.success(v.shared ? "Laura retrouvera cette réponse dans la préparation de votre coaching" : "Option retirée : cette réponse redevient privée"); },
    onError: (x) => toast.error(x.message),
  });
  // La case suit le geste tout de suite, sans attendre la réponse du serveur
  const marked = share.isPending ? share.variables.shared : !!a.sharedAt;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-medium leading-snug text-[15px]" style={{ color: "var(--p-ink-2)" }}>{a.question}</span>
      {a.answer === null ? <p className="m-0 text-[14px] p-muted">Cette réponse ne peut plus être lue.</p> : <p className="m-0 text-[15.5px] leading-relaxed whitespace-pre-line">{a.answer}</p>}
      <label className="flex items-center gap-2.5 text-[13.5px] p-muted cursor-pointer min-h-[32px] self-start">
        <input type="checkbox" checked={marked} disabled={share.isPending} className="w-[17px] h-[17px] flex-none" style={{ accentColor: "var(--p-accent)" }} onChange={(x) => share.mutate({ id: a.id, shared: x.target.checked })} />
        À travailler en coaching avec Laura
      </label>
      {marked && (
        <p className="m-0 text-[13px] p-muted leading-snug">
          {a.discussedAt && a.sharedAt ? <span className="flex items-center gap-1.5 font-medium" style={{ color: "var(--p-accent-text)" }}><Check size={13} /> Abordée en séance le {parisDateYear(new Date(a.discussedAt))}</span> : `Laura peut lire cette réponse${coaching.active ? " pour préparer votre prochaine séance" : ""}. Vous pouvez retirer cette option à tout moment.`}
        </p>
      )}
      {marked && !coaching.active && (
        <p className="m-0 text-[13px] leading-snug flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="p-muted">Vous n’avez pas d’accompagnement individuel en cours.</span>
          {coaching.discoveryUrl ? <a href={coaching.discoveryUrl} target="_blank" rel="noopener noreferrer" className="p-link font-medium flex items-center gap-1"><CalendarCheck size={13} /> Réserver un appel découverte</a> : <span className="p-muted">Écrivez à Laura pour en parler.</span>}
        </p>
      )}
    </div>
  );
}
