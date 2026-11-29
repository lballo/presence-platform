import { Link, Outlet } from "react-router";
import { Lock } from "lucide-react";
import { useInNetwork } from "@/lib/network";

/** Les pages du réseau : un accès « individuel » voit à la place ce qui fait partie de son espace. */
export function NetworkOnly() {
  const inNetwork = useInNetwork();
  if (inNetwork === undefined) return <p className="p-muted py-20 text-center m-0">Chargement…</p>;
  if (!inNetwork) return <PersonalSpaceOnly />;
  return <Outlet />;
}

export function PersonalSpaceOnly() {
  return (
    <section className="max-w-[620px] mx-auto py-16 flex flex-col items-center gap-4 text-center">
      <span className="w-12 h-12 rounded-full flex items-center justify-center" style={{ background: "var(--p-accent-soft)", color: "var(--p-accent-text)" }}><Lock size={20} /></span>
      <h1 className="m-0 text-[30px]">Votre espace est personnel</h1>
      <p className="m-0 text-[16px] leading-relaxed p-muted">Votre accès à Présence comprend votre coaching, Mon parcours et votre profil. Le réseau (membres, forum, événements, Talk Show, ruches) n’en fait pas partie : personne du réseau ne vous y voit.</p>
      <Link to="/parcours" className="p-btn-primary no-underline">Aller à Mon parcours</Link>
    </section>
  );
}
