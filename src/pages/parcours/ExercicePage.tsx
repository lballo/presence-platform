import { useNavigate, useParams } from "react-router";
import { ArrowLeft } from "lucide-react";
import { ExerciseFrame } from "@/components/course/ExerciseFrame";

/** Un exercice intégré en page entière (/parcours/exercices/:key) ; le même cadre s'affiche aussi dans les leçons. */
export default function ExercicePage() {
  const { key = "" } = useParams();
  const navigate = useNavigate();
  const back = (
    <button type="button" className="p-btn-ghost self-start" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/parcours"))}>
      <ArrowLeft size={15} /> Retour
    </button>
  );
  return <ExerciseFrame key={key} exerciseKey={key} leading={back} />;
}
