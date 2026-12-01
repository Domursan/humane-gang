-- ===== Humane Gang — migration 227 : empreinte du catalogue des cartes (page Cartes) =====
-- Constat du checkup du 01.12.2026 : la page Cartes relisait à chaque ouverture toutes les cartes des séries ouvertes
-- (≈ 2 260 lignes, 1,3 Mo de JSON, en pages de 1 000 lues l'une après l'autre). hg_cards et hg_card_sets n'ont pas de
-- date de mise à jour : sans tout relire, la page ne pouvait pas savoir si le catalogue avait changé.
--
-- hg_catalogue_version() : pour chaque série ouverte (active, date de début passée), le nombre de ses cartes actives (n)
-- et une empreinte de ces cartes (h) : md5 des couples identifiant:xmin, triés par identifiant. xmin (colonne système)
-- change à chaque insertion ou mise à jour d'une ligne, quelle que soit la colonne modifiée ; une carte retirée ou
-- désactivée sort de la liste. Un simple verrou (select … for update, migration 219) ne change pas xmin.
-- La page (site/assets/espaces/cartes/cartes-catalogue.js) garde le catalogue sur l'appareil et ne relit que les séries
-- dont l'empreinte a changé : une modification de carte par l'admin apparaît dès l'ouverture suivante.
-- Rien n'est dit des séries fermées : elles sont absentes de la réponse.
-- Coût mesuré le 01.12.2026 : ≈ 3,5 ms (33 séries ouvertes, 2 261 cartes), réponse ≈ 3 Ko.
-- Rejouable : create or replace.

create or replace function public.hg_catalogue_version()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not (public.hg_is_member() or public.hg_is_staff()) then raise exception 'Réservé aux membres' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_object_agg(s.id, jsonb_build_object('n', e.n, 'h', e.h))
      from public.hg_card_sets s
      cross join lateral (
        select count(*)::int as n,
               md5(coalesce(string_agg(k.id::text || ':' || k.xmin::text, ',' order by k.id), '')) as h
          from public.hg_cards k
         where k.set_id = s.id and k.active) e
     where s.active and (s.starts_at is null or s.starts_at <= now())
  ), '{}'::jsonb);
end $$;
revoke all on function public.hg_catalogue_version() from public, anon;
grant execute on function public.hg_catalogue_version() to authenticated;

-- ---------- Vérification ----------
do $v$
begin
  if has_function_privilege('anon', 'public.hg_catalogue_version()', 'execute') then
    raise exception 'hg_catalogue_version ne doit pas être ouverte aux visiteurs';
  end if;
  if not has_function_privilege('authenticated', 'public.hg_catalogue_version()', 'execute') then
    raise exception 'hg_catalogue_version doit être ouverte aux comptes connectés';
  end if;
end $v$;
