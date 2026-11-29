-- Marquer une expérience comme terminée rapporte du miel, une seule fois par expérience (référence : le module).
-- Ajout seul : une règle de plus au barème, modifiable ou désactivable ensuite dans honey_rules.
insert into presence.honey_rules (action, amount, position) values ('experience_vecue', 20, 12)
on conflict (action) do nothing;

-- Les relances parlent d'expériences, jamais de « briques » (mot interne). La clé et la variable {{brique}} restent.
update presence.workflows set name = 'Nouvelle expérience disponible',
  description = 'Prévient le membre le jour où sa nouvelle expérience s’ouvre.',
  email_subject = 'Votre nouvelle expérience est ouverte : {{brique}}',
  email_body = E'Bonjour {{prenom}},\n\nVotre nouvelle expérience, « {{brique}} », vous attend dans votre parcours « {{formation}} ».\n\nPrenez le temps qu’il vous faut : elle reste ouverte.\n\nÀ très vite,\nLaura',
  title = 'Votre nouvelle expérience est ouverte : {{brique}}'
  where key = 'nouvelle_section';
