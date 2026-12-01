-- ===== Humane Gang — migration 220 : les séries fermées ne sont plus lisibles par les membres =====
-- Constat du checkup du 01.12.2026 : les politiques hg_card_sets_read et hg_cards_read laissaient tout membre lire
-- toutes les séries et toutes les cartes (seule condition : hg_is_member()). En interrogeant l'API, un membre lisait
-- les noms, textes et images des 35 séries fermées (Musiques, Pays du monde, Capitales, Secrets…) et des séries
-- pas encore ouvertes (starts_at dans le futur). Le site filtrait seulement côté navigateur.
--
-- Règle de lecture pour un membre :
--   1. Une série est ouverte si active et commencée (starts_at vide ou passé). Ses cartes sont lisibles.
--   2. Une carte d'une série fermée (ou pas encore ouverte) reste lisible si au moins un membre la détient
--      (exemplaire non recyclé) : elle se voit dans les collections, les échanges, les enchères. Les exemplaires des
--      comptes admin et Staff ne comptent pas (hg_cartes__hors_compte, migration 219) : ils détiennent presque tout
--      le catalogue, sans quoi tout resterait lisible. Au 01.12.2026 : 13 exemplaires (Montagnes, Minéraux, Secrets).
--   3. Une série est lisible si elle est ouverte, si elle accepte des propositions (proposals_open, ex. « Campagne
--      Serge » : l'encart « Proposer une carte » affiche son nom), ou si une de ses cartes est détenue par un membre
--      (règle 2 : le nom de la série accompagne la carte). Ses autres cartes restent cachées.
--   4. Le Staff « cartes » et l'admin lisent tout (politiques hg_card_sets_admin et hg_cards_admin, inchangées sur
--      le fond). Les fonctions SECURITY DEFINER (boosters, drops, calendrier, enchères…) ne sont pas concernées.
-- Performance : les politiques sont évaluées ligne par ligne. Les conditions sans dépendance à la ligne sont donc
-- placées dans un « (select …) », calculé une seule fois par requête, et seulement s'il sert (une carte d'une série
-- ouverte ne déclenche pas le calcul des cartes détenues). Le calcul des cartes détenues passe par l'index
-- hg_card_copies_card_owner_live (card_id, owner_id, exemplaires non recyclés) : une dizaine de millisecondes.
-- Les fonctions appelées par les politiques sont accordées à authenticated (une politique s'évalue avec les droits du
-- membre) ; elles ne renvoient que des identifiants de séries ou de cartes déjà lisibles par lui.
-- Rejouable : create or replace, drop policy if exists puis create, alter policy.

-- ---------- 1. Interne : cartes des séries fermées détenues par au moins un membre ----------
create or replace function public.hg_cartes__fermees_detenues()
returns table (card_id uuid, set_id uuid)
language sql stable security definer set search_path = public, pg_temp as $$
  with membres as materialized (
    select p.id from public.hg_profiles p where not public.hg_cartes__hors_compte(p.id))
  select k.id, k.set_id
  from public.hg_card_sets s
  join public.hg_cards k on k.set_id = s.id
  where not (s.active and (s.starts_at is null or s.starts_at <= now()))
    and exists (select 1 from public.hg_card_copies x
                where x.card_id = k.id and x.recycled_at is null and x.owner_id in (select m.id from membres m))
$$;
revoke all on function public.hg_cartes__fermees_detenues() from public, anon, authenticated;

-- ---------- 2. Fonctions des politiques (identifiants seulement) ----------
-- Séries ouvertes : actives et commencées.
create or replace function public.hg_cartes_series_ouvertes()
returns uuid[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(s.id), '{}'::uuid[]) from public.hg_card_sets s
  where s.active and (s.starts_at is null or s.starts_at <= now())
$$;
-- Cartes des séries fermées détenues par au moins un membre.
create or replace function public.hg_cartes_fermees_detenues()
returns uuid[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(d.card_id), '{}'::uuid[]) from public.hg_cartes__fermees_detenues() d
$$;
-- Séries fermées dont au moins une carte est détenue par un membre.
create or replace function public.hg_cartes_series_detenues()
returns uuid[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct d.set_id), '{}'::uuid[]) from public.hg_cartes__fermees_detenues() d
$$;
revoke all on function public.hg_cartes_series_ouvertes() from public, anon;
revoke all on function public.hg_cartes_fermees_detenues() from public, anon;
revoke all on function public.hg_cartes_series_detenues() from public, anon;
grant execute on function public.hg_cartes_series_ouvertes() to authenticated;
grant execute on function public.hg_cartes_fermees_detenues() to authenticated;
grant execute on function public.hg_cartes_series_detenues() to authenticated;

-- ---------- 3. Lecture des membres ----------
-- « any ((select f())::uuid[]) » : le transtypage est nécessaire. Sans lui, « any ((select f())) » est lu comme
-- « any (sous-requête) » et compare un uuid à un uuid[] (erreur). Le (select …) reste calculé une fois par requête.
drop policy if exists hg_card_sets_read on public.hg_card_sets;
create policy hg_card_sets_read on public.hg_card_sets for select to authenticated
  using ((select public.hg_is_member()) and (
    (active and (starts_at is null or starts_at <= now()))
    or proposals_open
    or id = any ((select public.hg_cartes_series_detenues())::uuid[])));

drop policy if exists hg_cards_read on public.hg_cards;
create policy hg_cards_read on public.hg_cards for select to authenticated
  using ((select public.hg_is_member()) and (
    set_id = any ((select public.hg_cartes_series_ouvertes())::uuid[])
    or id = any ((select public.hg_cartes_fermees_detenues())::uuid[])));

-- ---------- 4. Staff « cartes » et admin : même droit, évalué une fois par requête ----------
alter policy hg_card_sets_admin on public.hg_card_sets
  using ((select public.hg_has_perm('cartes'))) with check ((select public.hg_has_perm('cartes')));
alter policy hg_cards_admin on public.hg_cards
  using ((select public.hg_has_perm('cartes'))) with check ((select public.hg_has_perm('cartes')));
