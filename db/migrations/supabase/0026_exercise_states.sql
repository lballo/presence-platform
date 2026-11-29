-- Les exercices intégrés à Présence (« Ma constellation de valeurs »…) : ce que chaque exercice garde
-- d'une visite à l'autre, chiffré par le serveur pour le seul membre (comme le journal).
-- Ajout seul : une nouvelle table, rien n'est retiré ni modifié.
create table if not exists presence.exercise_states (
  member_id integer not null references presence.members(id) on delete cascade,
  key varchar(40) not null,
  state_enc text not null,
  updated_at timestamptz not null default now(),
  primary key (member_id, key)
);

-- Le serveur passe par la connexion directe ; personne d'autre n'y accède
alter table presence.exercise_states enable row level security;
