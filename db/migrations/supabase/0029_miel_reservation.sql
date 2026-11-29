-- Réserver sa prochaine séance avec Laura rapporte du miel, une fois par rendez-vous (référence : la page Sessions).
-- Ajout seul : une règle de plus au barème, modifiable ou désactivable ensuite dans honey_rules.
insert into presence.honey_rules (action, amount, position) values ('seance_reservee', 10, 10)
on conflict (action) do nothing;
