-- Studio de l'Espace créatrice (maquette de Laura, 30 nov. 2026). Ajouts seuls : aucune donnée existante n'est modifiée.

-- 1. Les commentaires, activables leçon par leçon. Réglage gardé dans Présence seulement (choix de Laura), ouvert par défaut.
alter table presence.course_lessons add column if not exists comments_enabled boolean not null default true;

-- 2. La couverture d'un module : le champ « Couverture » ajouté à la base 🧱 Modules Présence, recopié dans notre stockage.
alter table presence.method_modules add column if not exists cover_url text not null default '';
alter table presence.method_modules add column if not exists cover_key text not null default '';
