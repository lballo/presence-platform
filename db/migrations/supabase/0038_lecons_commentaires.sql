-- Refonte de la partie formation (maquette de Laura, 30 nov. 2026).
-- Ajouts seuls : aucune donnée de membre n'est modifiée ni supprimée.

-- 1. Deux types de leçon : « Type de leçon » dans Notion (Leçon classique / Expérience, vide = Expérience).
--    Toutes les leçons existantes restent des expériences.
alter table presence.course_lessons add column if not exists format varchar(16) not null default 'experience';

-- 2. Les commentaires, attachés à chaque leçon quel que soit son type ; réponses sur un niveau.
--    « Visible seulement par Laura » : private_to_coach. Suppression douce (deleted_at) pour garder les fils.
create table if not exists presence.lesson_comments (
  id serial primary key,
  lesson_id integer not null references presence.course_lessons(id) on delete cascade,
  member_id integer not null references presence.members(id) on delete cascade,
  parent_id integer references presence.lesson_comments(id) on delete cascade,
  body text not null,
  private_to_coach boolean not null default false,
  read_by_coach_at timestamptz,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists lesson_comments_lesson_idx on presence.lesson_comments (lesson_id, created_at);
create index if not exists lesson_comments_parent_idx on presence.lesson_comments (parent_id);
alter table presence.lesson_comments enable row level security;

create table if not exists presence.comment_likes (
  comment_id integer not null references presence.lesson_comments(id) on delete cascade,
  member_id integer not null references presence.members(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, member_id)
);
alter table presence.comment_likes enable row level security;

-- 3. Le barème du miel de la formation (prompt de Laura) : expérience vécue +10, question à garder +5,
--    défi relevé +15 (personnel), module terminé +30. Le miel déjà gagné ne change pas ; le barème reste modifiable ici.
update presence.honey_rules set amount = 10 where action = 'experience_vecue';
update presence.honey_rules set amount = 15 where action = 'defi_releve';
insert into presence.honey_rules (action, amount, position) values ('question_gardee', 5, 13), ('module_termine', 30, 14)
on conflict (action) do nothing;
