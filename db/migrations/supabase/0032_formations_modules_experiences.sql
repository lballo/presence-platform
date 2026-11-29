-- Formations → Modules → Expériences (décision de Laura, 29 nov. 2026). Les sections disparaissent : une formation
-- est un parcours type fait de modules, dans l'ordre ; chaque expérience (ancienne leçon) vit dans un module.
-- Plateforme pas encore en production : aucune donnée de membre à garder sur les sections ni sur l'ancien modèle.

-- La formation : ses modules, dans l'ordre (relation « Modules » dans Notion)
alter table presence.courses add column if not exists module_notion_ids jsonb not null default '[]'::jsonb;

-- Le module (la brique) : ce que la personne voit, repris des sections
alter table presence.method_modules
  add column if not exists display_name varchar(300) not null default '',
  add column if not exists intention text not null default '',
  add column if not exists steps text not null default '',
  add column if not exists takeaway text not null default '',
  add column if not exists minutes integer,
  add column if not exists problems jsonb not null default '[]'::jsonb;

-- L'expérience (ancienne leçon) : rattachée à un module, plus à une section
alter table presence.course_lessons add column if not exists module_id integer references presence.method_modules(id) on delete set null;
create index if not exists course_lessons_module_idx on presence.course_lessons (module_id, position);
alter table presence.course_lessons drop column if exists section_id;
alter table presence.course_lessons drop column if exists legacy_module_id;

-- Ce qui pointait vers les sections ou vers l'ancien modèle de 2026
alter table presence.journal_entries drop column if exists module_id, drop column if exists module_title;
alter table presence.test_results drop column if exists module_id, drop column if exists module_title;
alter table presence.coach_memory drop column if exists section_id, drop column if exists module_id;
alter table presence.coach_memory add column if not exists module_id integer references presence.method_modules(id) on delete set null;
alter table presence.member_activity drop column if exists section_id;
update presence.member_activity set module_id = null where module_id is not null;
alter table presence.email_sends drop column if exists section_id;
update presence.email_sends set module_id = null where module_id is not null;

-- Les sections et l'ancien modèle disparaissent
drop table if exists presence.section_progress;
drop table if exists presence.course_section_hashtags;
drop table if exists presence.course_sections;
drop table if exists presence.module_progress;
drop table if exists presence.course_module_hashtags;
drop table if exists presence.course_modules;

-- La progression par brique
create table presence.module_progress (
  member_id integer not null references presence.members(id) on delete cascade,
  module_id integer not null references presence.method_modules(id) on delete cascade,
  opened_at timestamptz,
  completed_at timestamptz,
  primary key (member_id, module_id)
);
create index module_progress_module_idx on presence.module_progress (module_id);
alter table presence.module_progress enable row level security;

-- L'offre désigne sa formation (« Formations Présence ») : ses propres modules ne servent plus ;
-- l'inscription n'ouvre plus de formation en plus (les modules se règlent dans Suivi coaching)
alter table presence.coaching_offers drop column if exists module_notion_ids;
alter table presence.coaching_engagements drop column if exists extra_course_notion_ids;

-- La relance « nouvelle section » devient « nouvelle brique » (la clé interne reste : workflow_runs y est reliée)
update presence.workflows set name = 'Nouvelle brique disponible',
  email_subject = 'Votre brique de la semaine est ouverte : {{brique}}',
  email_body = E'Bonjour {{prenom}},\n\nVotre nouvelle brique, « {{brique}} », vous attend dans votre parcours « {{formation}} ».\n\nPrenez le temps qu’il vous faut : elle reste ouverte.\n\nÀ très vite,\nLaura'
  where key = 'nouvelle_section';
update presence.workflows set email_body = replace(email_body, 'une leçon à la fois suffit', 'une expérience à la fois suffit') where key = 'formation_pause';
update presence.workflows set title = 'Votre brique de la semaine est ouverte : {{brique}}', body = 'Elle vous attend dans votre parcours « {{formation}} ».' where key = 'nouvelle_section';
update presence.workflows set title = 'Votre parcours vous attend : {{formation}}' where key = 'formation_pause';
