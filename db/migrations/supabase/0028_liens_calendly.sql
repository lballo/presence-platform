-- Les liens Calendly de la base Notion « 📅 Liens Calendly » : Présence propose le bon rendez-vous selon le moment
-- de l'accompagnement (diagnostic, séances, bilan de mi-parcours, point final, session exploratoire).
-- Ajout seul : une nouvelle table, remplie par la prochaine lecture de Notion.
create table if not exists presence.coaching_links (
  moment varchar(40) primary key,
  title varchar(200) not null default '',
  url text not null default '',
  updated_at timestamptz not null default now()
);

-- Le serveur passe par la connexion directe ; personne d'autre n'y accède
alter table presence.coaching_links enable row level security;
