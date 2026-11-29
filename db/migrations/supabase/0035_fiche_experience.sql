-- La fiche d'une expérience en champs de la base Expériences (Notion) : « Présentation », « Ce que vous allez vivre »
-- (une étape par ligne) et « Vous repartez avec ». Ajout seul : les colonnes se remplissent à la relecture de Notion.
alter table presence.course_lessons add column if not exists presentation text not null default '';
alter table presence.course_lessons add column if not exists steps text not null default '';
alter table presence.course_lessons add column if not exists takeaway text not null default '';
