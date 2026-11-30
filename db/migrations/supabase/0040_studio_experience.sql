-- Studio, mode Expérience (maquette de Laura, 30 nov. 2026). Ajouts seuls : aucune donnée existante n'est modifiée.

-- 1. Les repères de la page 1 d'une expérience, écrits dans le Studio (champs Notion ajoutés avec l'accord de Laura).
--    Vides : la page membre garde « Un moment au calme » et « Vos réponses, enregistrées dans votre journal ».
alter table presence.course_lessons add column if not exists needs text not null default '';
alter table presence.course_lessons add column if not exists keeps text not null default '';

-- 2. Les exercices interactifs importés depuis le Studio (un fichier HTML) : ils rejoignent ceux écrits dans le code.
create table if not exists presence.exercises (
  key varchar(40) primary key,
  title varchar(200) not null,
  html_path text not null,
  html_name varchar(200) not null default '',
  created_by integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table presence.exercises enable row level security;
