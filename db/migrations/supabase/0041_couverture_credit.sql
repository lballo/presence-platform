-- Couverture d'un module choisie dans la banque Unsplash (1er déc. 2026). Ajout seul : aucune donnée existante n'est modifiée.
-- Le crédit du photographe (« Photo : X sur Unsplash (@pseudo) »), affiché sous la photo comme Unsplash le demande.
alter table presence.method_modules add column if not exists cover_credit text not null default '';
