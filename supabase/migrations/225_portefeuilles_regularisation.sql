-- ===== Humane Gang — migration 225 : régularisation de deux portefeuilles (80 Paillettes chacun) =====
-- Constat du 01.12.2026 : sur 61 portefeuilles, 2 ont un solde inférieur de 80 Paillettes à la somme de leur journal
-- (hg_wallets.paillettes = somme de hg_wallet_log.delta − 80). Les 59 autres collent exactement.
--
-- Cause (prouvée par les données, rien à voir avec le calendrier de l'Avent) :
--   - Le 21.10.2026 (jour d'ouverture des cartes), l'attribution automatique des badges « Fidèle » et « Fondateur »
--     a écrit pour chaque membre deux lignes de journal de 40 Paillettes (14:07 et 15:07 UTC), en même temps que la
--     ligne « bienvenue » de son portefeuille.
--   - Pour ces deux membres seulement, la ligne « bienvenue » date de 19:43 et 19:51 UTC : leur portefeuille a été
--     (re)créé à zéro le soir, après les deux lignes de badge. Les 80 Paillettes sont donc dans le journal mais
--     n'ont jamais été dans le solde. Leurs badges ont été réattribués ensuite (19:57 et 21:07 UTC) : la récompense,
--     déjà journalisée (index hg_wallet_log_once), n'a pas été versée une seconde fois.
--   - Les relevés « solde_apres » de hg_admin_log (ajustements du 21.10 à 20:23 UTC et du 22.10) montrent déjà
--     l'écart de 80 exactement : il n'a pas bougé depuis, aucune fonction actuelle ne le produit.
--   - hg_wallet_add et hg_wallet_welcome actuelles sont correctes (portefeuille créé avant la ligne de journal) :
--     aucune fonction n'est modifiée ici.
--
-- Régularisation : la récompense était due (tous les autres membres l'ont reçue). On verse au solde ce que le
-- journal contient déjà, SANS nouvelle ligne de hg_wallet_log (elle recréerait l'écart dans l'autre sens).
-- La trace est dans hg_admin_log : « regularisation_portefeuille » (écrite ici) et « portefeuille_hors_journal »
-- (écrite par le déclencheur d'audit hg_wallets_audit de la migration 073).
--
-- Règle appliquée, sans identifiant en dur : un portefeuille est régularisé seulement si son solde est inférieur à
-- son journal d'un montant exactement égal à la somme des lignes « badge » écrites avant sa ligne « bienvenue ».
-- Rejouable : une fois le solde corrigé, l'écart est nul et la condition n'est plus remplie.

do $r$
declare
  r record;
  v_solde int;
  v_journal bigint;
  v_avant bigint;
begin
  for r in
    select w.user_id
    from public.hg_wallets w
    where w.paillettes < (select coalesce(sum(l.delta), 0) from public.hg_wallet_log l where l.user_id = w.user_id)
    order by w.user_id
  loop
    -- Verrou du portefeuille, puis relecture : un mouvement en cours se termine avant le calcul.
    select w.paillettes into v_solde from public.hg_wallets w where w.user_id = r.user_id for update;
    select coalesce(sum(l.delta), 0) into v_journal from public.hg_wallet_log l where l.user_id = r.user_id;
    select coalesce(sum(l.delta), 0) into v_avant
    from public.hg_wallet_log l
    where l.user_id = r.user_id and l.reason = 'badge' and l.delta > 0
      and l.created_at < (select min(b.created_at) from public.hg_wallet_log b
                          where b.user_id = r.user_id and b.reason = 'bienvenue');

    if v_avant > 0 and v_journal - v_solde = v_avant then
      update public.hg_wallets set paillettes = paillettes + v_avant::int, updated_at = now() where user_id = r.user_id;
      insert into public.hg_admin_log(admin_id, action, target_user, target_ref, details)
      values (null, 'regularisation_portefeuille', r.user_id, 'migration_225',
              jsonb_build_object('motif', 'Récompenses de badges journalisées avant la création du portefeuille, jamais versées',
                                 'verse', v_avant, 'solde_avant', v_solde, 'solde_apres', v_solde + v_avant, 'journal', v_journal));
    end if;
  end loop;
end $r$;
