import { Link } from "react-router";
import { ArrowRight } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { CoachMascot } from "@/components/CoachMascot";
import { sessionDay } from "@/lib/experiences";

/** Le coach rouge annonce la brique en cours (ou la prochaine ouverture, ou invite à commencer son parcours). */
export function CurrentBrick() {
  const w = trpc.courses.current.useQuery().data;
  if (!w) return null;
  const href = w.kind === "brique" ? `/parcours/experiences/${w.moduleId}${w.fresh ? "" : "/experience"}` : "/parcours/formations";
  const eyebrow = w.kind === "brique" ? (w.fresh ? "Votre nouvelle expérience" : "Votre expérience en cours") : w.kind === "next" ? "Votre prochaine expérience" : "Votre parcours vous attend";
  const title = w.kind === "start" ? w.pathTitle : w.name;
  const sub = w.kind === "brique"
    ? (w.intention || w.pathTitle)
    : w.kind === "next"
      ? (w.afterSession ? `Elle s’ouvre après votre séance ${w.afterSession}${w.on ? `, le ${sessionDay(w.on)}` : ""}.` : `Elle s’ouvre ${w.on ? `le ${sessionDay(w.on)}` : "bientôt"}. Bravo pour celle-ci.`)
      : (w.tagline || "Votre première expérience s’ouvre le jour où vous commencez.");
  return (
    <section className="p-pop flex items-end gap-3 sm:gap-4 mb-6" aria-label={eyebrow}>
      <span className="flex-none p-mascot-bob"><CoachMascot size={64} /></span>
      <div className="flex-1 min-w-0 p-4 sm:p-5 rounded-3xl rounded-bl-md flex flex-wrap items-center gap-x-5 gap-y-3" style={{ background: "var(--p-accent-soft)", border: "1px solid var(--p-accent-line)" }}>
        <div className="flex-[1_1_260px] min-w-0 flex flex-col gap-1">
          <span className="text-[12px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--p-accent-text)" }}>{eyebrow}</span>
          <span className="serif text-[clamp(23px,2.8vw,28px)] leading-tight">{title}</span>
          <span className="text-[14px] p-muted leading-snug">{sub}</span>
        </div>
        <Link to={href} className="p-btn-primary p-btn-sm no-underline flex-none">{w.kind === "brique" ? (w.fresh ? "Commencer" : "Continuer") : w.kind === "next" ? "Voir mon parcours" : "Commencer"} <ArrowRight size={15} /></Link>
      </div>
    </section>
  );
}
