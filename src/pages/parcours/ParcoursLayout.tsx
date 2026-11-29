import { Outlet } from "react-router";
import { Bot, GraduationCap, LayoutDashboard, Layers, MessageSquareHeart, Mic, NotebookPen, Video } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { SubNav, type SubPage } from "@/components/SubNav";

// Les onglets voulus par Laura le 29 nov. 2026 : « Mes réponses » remplace l'ancien journal personnel (/parcours/journal) ;
// « Présence IA » est séparé en Coach IA et Analyse vidéo.
const PAGES: SubPage[] = [
  { to: "/parcours", label: "Tableau de bord", end: true, icon: <LayoutDashboard size={16} className="flex-none" /> },
  { to: "/parcours/formations", label: "Mes parcours", icon: <GraduationCap size={16} className="flex-none" /> },
  { to: "/parcours/reponses", label: "Mes réponses", icon: <NotebookPen size={16} className="flex-none" /> },
  { to: "/parcours/tests", label: "Mes tests", icon: <Layers size={16} className="flex-none" /> },
  { to: "/parcours/coach-ia", label: "Coach IA", icon: <Bot size={16} className="flex-none" /> },
  { to: "/parcours/entrainement", label: "Entraînement direct", icon: <Mic size={16} className="flex-none" /> },
  { to: "/parcours/analyse-video", label: "Analyse vidéo", icon: <Video size={16} className="flex-none" /> },
];

// Réservée aux clients du coaching individuel (voir server/lib/coachingClient.ts)
const SHARED: SubPage = { to: "/parcours/accompagnement", label: "Mon accompagnement", icon: <MessageSquareHeart size={16} className="flex-none" /> };

/** Mon parcours : ses sous-pages, en onglets sur ordinateur, en liste sur téléphone. */
export default function ParcoursLayout() {
  const client = !!trpc.members.me.useQuery().data?.coachingClient;
  return (
    <>
      <SubNav label="Mon parcours" pages={client ? [...PAGES, SHARED] : PAGES} />
      <Outlet />
    </>
  );
}
