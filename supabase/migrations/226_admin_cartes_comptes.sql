-- ===== Humane Gang — migration 226 : comptes d'exemplaires pour l'admin des cartes =====
-- Constat du checkup (01.12.2026) : le panel « Jeu de cartes » relisait tous les exemplaires (hg_card_copies, plus de
-- 32 000 lignes, environ 8 Mo, 33 pages lues l'une après l'autre) au chargement et après chaque action, seulement pour
-- compter : exemplaires en circulation par carte et par membre, plus grand numéro donné, carte supprimable ou non,
-- répartition par rareté des statistiques.
--
-- hg_admin_cartes_comptes() rend ces comptes en une seule réponse (environ 300 Ko) :
--   { "cartes":  [[card_id, total, vivants, max_serie], …],   -- total : recyclés compris ; vivants : recycled_at nul
--     "membres": [[owner_id, vivants], …] }                    -- exemplaires en circulation par membre
-- Le détail des exemplaires d'un membre (onglet Joueurs) est lu à la demande par le site, pour ce membre seulement.
-- Réponse jsonb (et non une table) : PostgREST ne coupe pas la réponse à 1000 lignes.
-- Réservé à l'admin et au Staff « cartes » (hg_has_perm), comme les autres fonctions du panel.
-- Si la fonction manque (site publié avant la migration), le site revient à l'ancienne lecture complète.
-- Rejouable : create or replace, droits redonnés à chaque passage.

create or replace function public.hg_admin_cartes_comptes()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.hg_has_perm('cartes') then raise exception 'Réservé au Staff « cartes »' using errcode = '42501'; end if;
  return jsonb_build_object(
    'cartes', coalesce((
      select jsonb_agg(jsonb_build_array(c.card_id, c.total, c.vivants, c.max_serie))
        from (select x.card_id,
                     count(*)::int as total,
                     (count(*) filter (where x.recycled_at is null))::int as vivants,
                     coalesce(max(x.serial), 0)::int as max_serie
                from public.hg_card_copies x
               group by x.card_id) c), '[]'::jsonb),
    'membres', coalesce((
      select jsonb_agg(jsonb_build_array(m.owner_id, m.vivants))
        from (select x.owner_id, count(*)::int as vivants
                from public.hg_card_copies x
               where x.owner_id is not null and x.recycled_at is null
               group by x.owner_id) m), '[]'::jsonb));
end $$;
revoke all on function public.hg_admin_cartes_comptes() from public, anon;
grant execute on function public.hg_admin_cartes_comptes() to authenticated;
