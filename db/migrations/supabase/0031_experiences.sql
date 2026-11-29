-- Mon parcours en expériences : chaque module du parcours d'un client est une expérience, vécue dans la section
-- en ligne reliée à ce module. Ajouts seuls : une table (la banque de modules, copie de Notion) et des colonnes.
create table if not exists presence.method_modules (
  id serial primary key,
  notion_page_id varchar(64) not null unique,
  code varchar(16) not null default '',
  axis varchar(40) not null default '',
  title varchar(300) not null default '',
  objective text not null default '',
  notion_edited_at timestamptz,
  archived_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table presence.method_modules enable row level security;

-- La section en ligne vue comme une expérience (base Sections)
alter table presence.course_sections
  add column if not exists experience_name varchar(300) not null default '',
  add column if not exists experience_steps text not null default '',
  add column if not exists experience_minutes integer,
  add column if not exists experience_takeaway text not null default '',
  add column if not exists module_notion_ids jsonb not null default '[]'::jsonb;

-- Où la leçon s'affiche dans la page de l'expérience : presentation, experience, prolonger (vide : comme aujourd'hui)
alter table presence.course_lessons add column if not exists experience_part varchar(16) not null default '';

-- L'offre : les modules du parcours type et la règle d'ouverture des expériences
alter table presence.coaching_offers
  add column if not exists experience_opening varchar(16) not null default '',
  add column if not exists module_notion_ids jsonb not null default '[]'::jsonb;

-- L'inscription : le parcours de la personne, dans l'ordre (prérempli depuis l'offre, modifiable)
alter table presence.coaching_engagements add column if not exists module_notion_ids jsonb not null default '[]'::jsonb;

-- Parcours personnalisé (point 8) : préremplir une seule fois les modules d'une inscription avec ceux de l'offre
alter table presence.coaching_engagements add column if not exists modules_prefilled_at timestamptz;

-- Une expérience ouverte à la personne le reste, même si son module est retiré du parcours ou déplacé plus loin
create table if not exists presence.coaching_path_opened (
  engagement_id integer not null references presence.coaching_engagements(id) on delete cascade,
  module_notion_id varchar(64) not null,
  opened_at timestamptz not null default now(),
  primary key (engagement_id, module_notion_id)
);
alter table presence.coaching_path_opened enable row level security;
