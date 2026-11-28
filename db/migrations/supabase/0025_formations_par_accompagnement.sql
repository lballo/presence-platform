-- Formations ouvertes par l'accompagnement : l'offre donne ses « Formations Présence » à chaque inscrit,
-- l'inscription peut en ajouter (« Formations Présence en plus »). Les deux viennent de Notion, qui fait foi.
-- Ajout seul : rien n'est retiré ni modifié.
alter table presence.coaching_offers add column if not exists course_notion_ids jsonb not null default '[]'::jsonb;
alter table presence.coaching_engagements add column if not exists extra_course_notion_ids jsonb not null default '[]'::jsonb;
