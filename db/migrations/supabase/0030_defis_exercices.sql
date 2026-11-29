-- Les défis et exercices donnés après une séance de coaching, et le miel quand le client les relève.
-- Ajout seul : une nouvelle table (textes chiffrés par le serveur) et une règle de plus au barème du miel.
create table if not exists presence.coaching_assignments (
  id serial primary key,
  engagement_id integer not null references presence.coaching_engagements(id) on delete cascade,
  meeting_id integer references presence.coaching_meetings(id) on delete set null,
  kind varchar(16) not null,
  title_enc text not null,
  details_enc text not null default '',
  ref varchar(80) not null default '',
  due_on date,
  shared_at timestamptz,
  done_at timestamptz,
  client_note_enc text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists coaching_assignments_engagement_idx on presence.coaching_assignments (engagement_id);

-- Le serveur passe par la connexion directe ; personne d'autre n'y accède
alter table presence.coaching_assignments enable row level security;

insert into presence.honey_rules (action, amount, position) values ('defi_releve', 10, 11)
on conflict (action) do nothing;
