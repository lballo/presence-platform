-- « Inscription terminée » : la case que Laura coche dans Notion (base Inscriptions) quand le dossier est complet
-- (contrat ou devis signé). C'est elle qui ouvre l'espace Coaching et les formations de l'offre ; le Statut suit
-- désormais la vie de l'accompagnement (En attente, En cours, Terminé, Abandonné).
-- Ajout seul : une colonne, fausse par défaut. Les inscriptions « Terminé » l'étaient au sens de l'ancienne règle :
-- elles restent ouvertes jusqu'à la prochaine lecture de Notion, qui recopie la case.
alter table presence.coaching_engagements add column if not exists inscription_done boolean not null default false;
update presence.coaching_engagements set inscription_done = true where status = 'Terminé' and archived_at is null;
