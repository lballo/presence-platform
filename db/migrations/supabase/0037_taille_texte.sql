-- La « Taille du texte » d'une expérience (Laura, 30 nov. 2026) : Notion ne garde pas une taille par mot,
-- la taille se choisit donc pour toute l'expérience, comme la police. Vide : la taille normale.
alter table presence.course_lessons add column if not exists text_size varchar(16) not null default '';
