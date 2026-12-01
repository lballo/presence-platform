import { Navigate, Routes, Route, useLocation } from "react-router";
import { NetworkOnly } from "@/components/NetworkOnly";
import { Toaster } from "sonner";
import Layout from "@/components/Layout";
import ParcoursLayout from "@/pages/parcours/ParcoursLayout";
import Ressources from "@/pages/parcours/Ressources";
import MesReponses from "@/pages/parcours/MesReponses";
import TestPage from "@/pages/parcours/TestPage";
import MesModules from "@/pages/parcours/chemin/MesModules";
import { LeconRoute, ModuleIndex, OldExperience } from "@/pages/parcours/chemin/Routes";
import CoachMemoryPage from "@/pages/parcours/CoachMemoryPage";
import AccompagnementPage from "@/pages/parcours/AccompagnementPage";
import AccueilLayout from "@/pages/accueil/AccueilLayout";
import Actualite from "@/pages/accueil/Actualite";
import MonProfil from "@/pages/accueil/MonProfil";
import Progression from "@/pages/accueil/Progression";
import Calendrier from "@/pages/accueil/Calendrier";
import Localisation from "@/pages/accueil/Localisation";
import Coaching from "@/pages/accueil/Coaching";
import ParametresLayout from "@/pages/parametres/ParametresLayout";
import Identite from "@/pages/parametres/Identite";
import Notifications from "@/pages/parametres/Notifications";
import Abonnement from "@/pages/parametres/Abonnement";
import Confidentialite from "@/pages/parametres/Confidentialite";
import Documents from "@/pages/parametres/Documents";
import DocumentPage from "@/pages/documents/DocumentPage";
import CompteSupprime from "@/pages/auth/CompteSupprime";
import { AnalyseVideoPage, CoachIAPage } from "@/pages/PresenceIA";
import TableauDeBord from "@/pages/parcours/TableauDeBord";
import ExercicePage from "@/pages/parcours/ExercicePage";
import Entrainement from "@/pages/parcours/Entrainement";
import Analysis from "@/pages/Analysis";
import TalkShow from "@/pages/TalkShow";
import Forum from "@/pages/Forum";
import AdminLayout from "@/pages/admin/AdminLayout";
import AdminHome from "@/pages/admin/AdminHome";
import AdminMembers from "@/pages/admin/AdminMembers";
import AdminMember from "@/pages/admin/AdminMember";
import AdminValidations from "@/pages/admin/AdminValidations";
import AdminModeration from "@/pages/admin/AdminModeration";
import AdminHives from "@/pages/admin/AdminHives";
import AdminEvents from "@/pages/admin/AdminEvents";
import AdminForum from "@/pages/admin/AdminForum";
import AdminLog from "@/pages/admin/AdminLog";
import CoachingLayout from "@/pages/coaching/CoachingLayout";
import CoachingHome from "@/pages/coaching/CoachingHome";
import CoachingClient from "@/pages/coaching/CoachingClient";
import CreatorLayout from "@/pages/admin/construire/CreatorShell";
import BuildHome from "@/pages/admin/construire/BuildHome";
import EspaceDashboard from "@/pages/admin/creatrice/Dashboard";
import EspaceContenus from "@/pages/admin/creatrice/Contenus";
import EspaceCommentaires from "@/pages/admin/creatrice/Commentaires";
import { EspaceBientot } from "@/pages/admin/creatrice/EspaceShell";
import Studio, { StudioFromLesson } from "@/pages/admin/creatrice/Studio";
import EspaceTests from "@/pages/admin/creatrice/EspaceTests";
import EspaceEmails from "@/pages/admin/creatrice/EspaceEmails";
import BuildCourse from "@/pages/admin/construire/BuildCourse";
import BuildModule from "@/pages/admin/construire/BuildModule";
import BuildPreview from "@/pages/admin/construire/BuildPreview";
import Matching from "@/pages/Matching";
import Membres from "@/pages/Membres";
import MembresLayout from "@/pages/MembresLayout";
import MesEvenements from "@/pages/gestion/MesEvenements";
import Ruches from "@/pages/Ruches";
import Ruche from "@/pages/Ruche";
import Evenements from "@/pages/Evenements";
import EventPage from "@/pages/EventPage";
import EventManage from "@/pages/EventManage";
import Messages from "@/pages/Messages";
import Profil from "@/pages/Profil";
import RequireAuth, { OnboardingGate } from "@/components/RequireAuth";
import Connexion from "@/pages/auth/Connexion";
import MotDePasseOublie from "@/pages/auth/MotDePasseOublie";
import ChoisirMotDePasse from "@/pages/auth/ChoisirMotDePasse";
import Invitation from "@/pages/auth/Invitation";
import AccesTermine from "@/pages/auth/AccesTermine";
import Desinscription from "@/pages/auth/Desinscription";

/** L'ancien onglet « Présence IA » : l'analyse vidéo (« ?onglet=video ») ou le coach. */
function PresenceIaMoved() {
  const { search } = useLocation();
  return <Navigate to={new URLSearchParams(search).get("onglet") === "video" ? "/parcours/analyse-video" : "/parcours/coach-ia"} replace />;
}

/** Une ancienne adresse : on garde la suite du chemin et les paramètres, pour ne casser aucun lien. */
function Moved({ from, to }: { from: string; to: string }) {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={`${to}${pathname.slice(from.length)}${search}${hash}`} replace />;
}

export default function App() {
  return (
    <>
    <Toaster position="top-center" richColors />
    <Routes>
      <Route path="/connexion" element={<Connexion />} />
      <Route path="/mot-de-passe-oublie" element={<MotDePasseOublie />} />
      <Route path="/choisir-mot-de-passe" element={<ChoisirMotDePasse />} />
      <Route path="/invitation/:token" element={<Invitation />} />
      <Route path="/acces-termine" element={<AccesTermine />} />
      <Route path="/desinscription" element={<Desinscription />} />
      <Route path="/documents/:doc" element={<DocumentPage />} />
      <Route path="/compte-supprime" element={<CompteSupprime />} />
      <Route element={<OnboardingGate />}>
        <Route element={<NetworkOnly />}>
          <Route path="/e/:slug" element={<EventPage />} />
          <Route path="/e/:slug/confirmation" element={<EventPage />} />
        </Route>
      </Route>
      <Route element={<RequireAuth />}>
      {/* L'espace créateur : une pleine page pour écrire, sans le menu du réseau */}
      <Route path="/admin/createur" element={<CreatorLayout />}>
        {/* L'Espace créatrice (maquette de Laura, 30 nov. 2026) */}
        <Route index element={<EspaceDashboard />} />
        <Route path="contenus" element={<EspaceContenus />} />
        <Route path="commentaires" element={<EspaceCommentaires />} />
        <Route path="ressources" element={<EspaceBientot title="Ressources" text="La bibliothèque des fichiers, audios, liens et tests à joindre aux leçons arrive avec le Studio." />} />
        <Route path="ventes" element={<EspaceBientot title="Ventes" text="Les ventes s’afficheront ici quand les offres (Notion) et Stripe seront reliés. Le total du mois est déjà sur le tableau de bord." />} />
        <Route path="reglages" element={<EspaceBientot title="Réglages" text="Les réglages de l’Espace créatrice arriveront ici." />} />
        {/* L'ancienne page d'accueil de l'espace créateur, gardée le temps de la transition */}
        <Route path="bibliotheque" element={<BuildHome />} />
        {/* Catalogue de tests et e-mails automatiques, au design de l'Espace créatrice (1er déc. 2026) */}
        <Route path="tests" element={<EspaceTests />} />
        <Route path="relances" element={<EspaceEmails />} />
        {/* Le Studio : un module et ses leçons ; la fiche du module garde son éditeur ; une ancienne adresse de leçon ouvre le Studio */}
        <Route path="modules/:moduleId" element={<Studio />} />
        <Route path="modules/:moduleId/fiche" element={<BuildModule />} />
        <Route path="experiences/:lessonId" element={<StudioFromLesson />} />
        <Route path="experiences/:lessonId/apercu" element={<BuildPreview />} />
        <Route path=":id" element={<BuildCourse />} />
      </Route>
      {/* Le suivi coaching : une pleine page aussi, réservée à l'administration */}
      <Route path="/admin/coaching" element={<CoachingLayout />}>
        <Route index element={<CoachingHome />} />
        <Route path=":id" element={<CoachingClient />} />
      </Route>
      <Route element={<Layout />}>
        {/* L'accueil : l'actualité et le profil, en sous-pages sous « Bonjour » (piste E) */}
        <Route element={<AccueilLayout />}>
          <Route path="/" element={<Actualite />} />
          <Route path="/profil" element={<MonProfil />} />
          <Route path="/profil/progression" element={<Progression />} />
          <Route path="/profil/calendrier" element={<Calendrier />} />
          <Route element={<NetworkOnly />}><Route path="/profil/localisation" element={<Localisation />} /></Route>
          <Route path="/profil/coaching" element={<Coaching />} />
        </Route>
        {/* Mon parcours (29 nov. 2026) : tableau de bord, Mes parcours, Mes tests, Coach IA, Entraînement direct, Analyse vidéo */}
        <Route path="/parcours" element={<ParcoursLayout />}>
          <Route index element={<TableauDeBord />} />
          <Route path="formations" element={<MesModules />} />
          <Route path="reponses" element={<MesReponses />} />
          <Route path="tests" element={<Ressources />} />
          <Route path="coach-ia" element={<CoachIAPage />} />
          <Route path="entrainement" element={<Entrainement />} />
          <Route path="analyse-video" element={<AnalyseVideoPage />} />
          <Route path="accompagnement" element={<AccompagnementPage />} />
        </Route>
        <Route path="/parcours/analyse-video/:id" element={<Analysis />} />
        <Route path="/parcours/tests/:id" element={<TestPage />} />
        <Route path="/parcours/exercices/:key" element={<ExercicePage />} />
        {/* Anciennes adresses de Mon parcours */}
        <Route path="/parcours/presence-ia" element={<PresenceIaMoved />} />
        <Route path="/parcours/presence-ia/analyse/*" element={<Moved from="/parcours/presence-ia/analyse" to="/parcours/analyse-video" />} />
        <Route path="/parcours/ressources" element={<Moved from="/parcours/ressources" to="/parcours/tests" />} />
        <Route path="/parcours/ressources/test/*" element={<Moved from="/parcours/ressources/test" to="/parcours/tests" />} />
        {/* L'ancien journal personnel est devenu « Mes réponses » */}
        <Route path="/parcours/journal" element={<Navigate to="/parcours/reponses" replace />} />
        <Route path="/parcours/coach" element={<Navigate to="/parametres/confidentialite/memoire" replace />} />
        <Route path="/parcours/memoire" element={<Navigate to="/parametres/confidentialite/memoire" replace />} />
        {/* Mon chemin (refonte du 30 nov. 2026) : un module, puis chaque leçon, classique ou expérience en trois temps */}
        <Route path="/parcours/modules/:moduleId" element={<ModuleIndex />} />
        <Route path="/parcours/modules/:moduleId/lecons/:lessonId" element={<LeconRoute />} />
        <Route path="/parcours/modules/:moduleId/lecons/:lessonId/experience" element={<LeconRoute step="experience" />} />
        <Route path="/parcours/modules/:moduleId/lecons/:lessonId/retenir" element={<LeconRoute step="retenir" />} />
        {/* Les anciennes adresses des expériences */}
        <Route path="/parcours/experiences/:moduleId" element={<OldExperience />} />
        <Route path="/parcours/experiences/:moduleId/:lessonId" element={<OldExperience />} />
        <Route path="/parcours/briques/*" element={<Moved from="/parcours/briques" to="/parcours/experiences" />} />
        <Route path="/presence-ia/*" element={<Moved from="/presence-ia" to="/parcours/presence-ia" />} />
        {/* Le réseau : fermé à un accès « individuel » (espace personnel seul) */}
        <Route element={<NetworkOnly />}>
          <Route path="/talk-show" element={<TalkShow />} />
          <Route path="/forum" element={<Forum />} />
          <Route path="/forum/publication/:id" element={<Forum />} />
          <Route path="/forum/:slug" element={<Forum />} />
        </Route>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<AdminHome />} />
          <Route path="membres" element={<AdminMembers />} />
          <Route path="membres/:id" element={<AdminMember />} />
          <Route path="validations" element={<AdminValidations />} />
          <Route path="moderation" element={<AdminModeration />} />
          <Route path="ruches" element={<AdminHives />} />
          <Route path="evenements" element={<AdminEvents />} />
          <Route path="evenements/talk-shows" element={<AdminEvents section="talks" />} />
          <Route path="forum" element={<AdminForum />} />
          <Route path="journal" element={<AdminLog />} />
        </Route>
        <Route path="/admin/construire/*" element={<Moved from="/admin/construire" to="/admin/createur" />} />
        <Route element={<NetworkOnly />}>
          <Route path="/gestion/evenements" element={<MesEvenements />} />
          <Route path="/matching" element={<Navigate to="/membres/binome" replace />} />
          <Route path="/membres" element={<MembresLayout />}>
            <Route index element={<Membres />} />
            <Route path="binome" element={<Matching />} />
          </Route>
          <Route path="/membres/:id" element={<Profil />} />
        </Route>
        <Route path="/parametres" element={<ParametresLayout />}>
          <Route index element={<Identite />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="abonnement" element={<Abonnement />} />
          <Route path="confidentialite" element={<Confidentialite />} />
          <Route path="confidentialite/memoire" element={<CoachMemoryPage />} />
          <Route path="documents" element={<Documents />} />
        </Route>
        <Route element={<NetworkOnly />}>
          <Route path="/ruches" element={<Ruches />} />
          <Route path="/ruches/:id" element={<Ruche />} />
          <Route path="/evenements" element={<Evenements />} />
          <Route path="/e/:slug/gerer" element={<EventManage />} />
          <Route path="/messages" element={<Messages />} />
        </Route>
        <Route path="*" element={<div className="py-20 text-center p-muted">Cette page n’existe pas.</div>} />
      </Route>
      </Route>
    </Routes>
    </>
  );
}
