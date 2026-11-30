-- La page d'une expérience simplifiée (Laura, 30 nov. 2026) : le défi est le champ « Défi » de la fiche, chaque
-- expérience choisit sa « Police », et « Pour aller plus loin » relie d'autres expériences de la base (identifiants
-- des pages Notion, dans l'ordre de la relation). Ajout seul : les colonnes se remplissent à la relecture de Notion.
alter table presence.course_lessons add column if not exists challenge text not null default '';
alter table presence.course_lessons add column if not exists font varchar(16) not null default '';
alter table presence.course_lessons add column if not exists further jsonb not null default '[]'::jsonb;
