-- ===== Humane Gang — migration 224 : sécurité, points bas du checkup du 01.12.2026 =====
-- 1. Un compte connecté n'est pas forcément membre : l'inscription Auth est ouverte, le code d'invitation n'est vérifié
--    qu'ensuite (hg_join, qui crée le profil ; hg_is_member() = « a un profil »). Les écritures ci-dessous n'exigeaient
--    que d'être connecté ; elles exigent désormais d'être membre :
--      - dépôt d'un avatar (hg_avatars_obj_write, bucket public hg-avatars) ;
--      - hg_profile_info (hg_pinfo_own) et hg_push_subscriptions (hg_push_own) ;
--      - le carnet du gang (dépôt humane-gang-tests) : tg_profils, tg_sorties, tg_reponses (création et modification).
--    Seule la condition d'écriture (with check) change : lecture et retrait de ses propres lignes restent comme avant.
--    L'inscription n'est pas touchée : hg_join crée le profil (fonction security definer), et le site ne dépose
--    l'avatar, les informations diverses et l'abonnement aux notifications qu'une fois le profil chargé.
--    Constat en production : aucun compte sans profil n'a de ligne ni de fichier concerné ; tous les comptes présents
--    dans les tables tg_ sont membres (le carnet n'a pas d'inscription, il se connecte avec un compte Humane Gang).
-- 2. hg_cards_admin_paillettes : pour le Staff « cartes », au plus 10 000 Paillettes par opération (comme le don groupé),
--    et plus de modification de son propre solde. L'admin n'a ni plafond ni interdit (le constat du
--    checkup visait le Staff). Un retrait reste limité au solde. Un montant vide ou nul est refusé (il vidait le solde).
-- 3. hg_home_layout : authenticated perd TRUNCATE, REFERENCES et TRIGGER (anon aussi, par précaution).
-- 4. hg_card_copies (environ 30 000 lignes) : les deux politiques de lecture appelaient hg_is_member() et
--    hg_has_perm('cartes') à chaque ligne. Même logique, évaluée une seule fois par requête (sous-requête).
-- Rejouable : alter policy, create or replace, revoke.

-- ---------- 1. Écritures réservées aux membres ----------
alter policy hg_avatars_obj_write on storage.objects
  with check (bucket_id = 'hg-avatars' and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.hg_is_member()));

alter policy hg_pinfo_own on public.hg_profile_info
  with check (user_id = (select auth.uid()) and (select public.hg_is_member()));

alter policy hg_push_own on public.hg_push_subscriptions
  with check (user_id = (select auth.uid()) and (select public.hg_is_member()));

-- Carnet du gang (tables tg_) : seulement si elles existent (elles viennent du dépôt humane-gang-tests).
do $tg$
declare r record;
begin
  for r in
    select * from (values
      ('tg_profils',  'tg_mon_profil',       'id'),
      ('tg_profils',  'tg_mon_profil_maj',   'id'),
      ('tg_sorties',  'tg_mes_sorties',      'cree_par'),
      ('tg_sorties',  'tg_mes_sorties_maj',  'cree_par'),
      ('tg_reponses', 'tg_mes_reponses',     'user_id'),
      ('tg_reponses', 'tg_mes_reponses_maj', 'user_id')) as v(tab, pol, col)
     where exists (select 1 from pg_policies p
                    where p.schemaname = 'public' and p.tablename = v.tab and p.policyname = v.pol)
  loop
    execute format('alter policy %I on public.%I with check (%I = (select auth.uid()) and (select public.hg_is_member()))',
      r.pol, r.tab, r.col);
  end loop;
end $tg$;

-- ---------- 2. Ajustement des Paillettes : plafond par opération, pas sur son propre solde ----------
create or replace function public.hg_cards_admin_paillettes(p_user uuid, p_delta integer, p_reason text default 'admin'::text)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare bal int; v_admin boolean := public.hg_is_admin();
begin
  if not public.hg_has_perm('cartes') then raise exception 'Réservé à l''admin'; end if;
  if p_user is null then raise exception 'Choisis un membre'; end if;
  if coalesce(p_delta, 0) = 0 then raise exception 'Indique un nombre de Paillettes'; end if;
  -- 224 : un Staff « cartes » ne touche pas à son propre solde (l'admin le peut).
  if p_user = auth.uid() and not v_admin then
    raise exception 'Tu ne peux pas modifier ton propre solde de Paillettes : demande à l''admin.';
  end if;
  -- 224 : même plafond que le don groupé, pour le Staff seulement (le retrait reste limité au solde).
  if not v_admin and abs(p_delta) > 10000 then
    raise exception 'Paillettes : au plus 10 000 par opération';
  end if;
  insert into hg_wallets(user_id) values (p_user) on conflict do nothing;
  select paillettes into bal from hg_wallets where user_id = p_user;
  perform hg_wallet_add(p_user, greatest(p_delta, -bal), coalesce(nullif(p_reason, ''), 'admin'), null);
  select paillettes into bal from hg_wallets where user_id = p_user;
  perform hg_admin_audit('ajustement_paillettes', p_user, null,
    jsonb_build_object('demande', p_delta, 'motif', coalesce(nullif(p_reason, ''), 'admin'), 'solde_apres', bal));
  return bal;
end $function$;
-- Droits inchangés (ceux de la production) : membres connectés seulement, le contrôle est dans la fonction.
revoke all on function public.hg_cards_admin_paillettes(uuid, integer, text) from public, anon;
grant execute on function public.hg_cards_admin_paillettes(uuid, integer, text) to authenticated;

-- ---------- 3. hg_home_layout : droits inutiles retirés ----------
revoke truncate, references, trigger on table public.hg_home_layout from anon, authenticated;

-- ---------- 4. hg_card_copies : conditions de lecture évaluées une fois par requête ----------
alter policy hg_card_copies_read on public.hg_card_copies using ((select public.hg_is_member()));
alter policy hg_card_copies_admin_read on public.hg_card_copies using ((select public.hg_has_perm('cartes')));
