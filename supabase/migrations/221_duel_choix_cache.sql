-- ===== Humane Gang — migration 221 : le choix de l'adversaire au pierre-feuille-ciseaux n'est plus lisible =====
-- Constat du 01.12.2026 : la colonne etat de hg_duel_parties (etat.pfc.choix[joueur], écrit dès que le premier joueur
-- a joué, ou dès le début de la manche contre un robot) était lisible par tout joueur connecté et diffusée en temps
-- réel. La fonction serveur hg_duel_etat cache bien ce choix (elle renvoie « a_choisi »), mais la table le donnait
-- tel quel : le second joueur pouvait le lire avant de jouer et gagnait chaque manche.
--
-- Correction (même méthode que la migration 176 pour hg_lg_parties) :
--   - le droit de lecture sur toute la table est retiré à anon et authenticated, puis rendu colonne par colonne,
--     sans la colonne etat ;
--   - le temps réel (postgres_changes) ne diffuse que les colonnes lisibles : il ne sert plus que de signal, le site
--     relit l'état par hg_duel_etat (le site ne lit déjà jamais la table directement) ;
--   - une nouvelle colonne de la table n'est pas lisible par défaut : l'ajouter ici si le site doit la lire.
-- Rejouable : le droit est recalculé à chaque passage.

do $m$
declare v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'hg_duel_parties' and column_name <> 'etat';
  revoke select on public.hg_duel_parties from anon, authenticated;
  execute format('grant select (%s) on public.hg_duel_parties to authenticated', v_cols);
end $m$;
