-- L'exercice intégré d'une expérience (propriété « Exercice intégré » de la base Expériences dans Notion).
-- Vide : aucun. Remplace le lien vers l'exercice laissé dans le contenu (encore reconnu en secours).
alter table presence.course_lessons add column if not exists exercise_key varchar(40) not null default '';
