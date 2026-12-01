-- ===== Humane Gang — migration 219 : cartes limitées, les comptes admin et Staff ne comptent pas =====
-- Constat du 01.12.2026 : le don groupé du panier (hg_panier__creer) numérotait les exemplaires sans regarder le maximum.
-- Le 02.11.2026, le compte « Staff » a reçu tout le catalogue deux fois (normal puis brillant) : chaque carte unique
-- dépassait son maximum (Xayah 2 pour 1, FiveM 3 pour 1, Gaufre 8 pour 6…). Elles passaient pour déjà distribuées,
-- et l'éditeur du panel refusait de les enregistrer (« Des exemplaires sont déjà numérotés jusqu'au n° 2 »).
--
-- Règle (Ethan, 01.12.2026) : les exemplaires détenus par un compte admin ou Staff ne comptent pas dans le nombre
-- d'exemplaires d'une carte limitée (cartes uniques, Identité, toute carte avec un maximum).
--   1. hg_cartes__hors_compte(membre) : admin, ou Staff actif avec au moins une permission (même règle que hg_is_staff).
--   2. hg_cartes__restants(carte) : numéros encore libres (null = carte illimitée). Seuls les numéros comptent :
--      un exemplaire sans numéro est hors compte, même si son propriétaire n'est plus admin ou Staff (un changement
--      de statut ne change donc aucun compteur ; un membre promu garde ses numéros, qui comptent toujours).
--   3. Trigger hg_card_copies_numero, seul à poser les numéros des cartes limitées :
--      - chez un membre, un nouvel exemplaire prend le plus petit numéro libre, refusé s'il n'en reste plus ;
--      - chez un compte admin ou Staff, il n'a pas de numéro et ne compte pas (aucun maximum) ;
--      - un exemplaire numéroté qui passe à un membre (échange, cadeau, enchère) garde son numéro ;
--      - vers un compte admin ou Staff, le numéro est libéré ; un exemplaire sans numéro qui passe à un membre
--        prend un numéro libre (refusé s'il n'en reste plus).
--   4. Les fonctions qui vérifiaient le maximum (don, don groupé, panier, drop, codes cadeaux, enchères, boosters)
--      comptent désormais comme hg_cartes__restants. Le panier vérifie enfin le maximum.
--   5. Données : les numéros des exemplaires détenus par les comptes admin et Staff sont libérés ; l'ancien numéro
--      est gardé dans hg_card_copies_numeros_219 (sans accès depuis le site).
-- Rejouable : create or replace, trigger recréé, sauvegarde « on conflict do nothing ».

-- ---------- 1. Comptes hors compte ----------
create or replace function public.hg_cartes__hors_compte(p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p_user is not null and (
    coalesce((select p.is_admin from public.hg_profiles p where p.id = p_user), false)
    or exists (select 1 from public.hg_staff s where s.user_id = p_user and s.active and cardinality(s.perms) > 0))
$$;

-- ---------- 2. Exemplaires restants pour les membres ----------
-- Un numéro donné reste pris (même recyclé : l'index hg_card_copies_serial l'interdit à un autre exemplaire).
-- Au 01.12.2026, aucun exemplaire de membre d'une carte limitée n'est sans numéro : compter les numéros suffit.
create or replace function public.hg_cartes__restants(p_card uuid)
returns int language sql stable security definer set search_path = public, pg_temp as $$
  select case when k.max_copies is null then null else greatest(0, k.max_copies
    - (select count(*) from public.hg_card_copies x where x.card_id = k.id and x.serial is not null)::int) end
  from public.hg_cards k where k.id = p_card
$$;

-- ---------- 3. Numérotation des exemplaires des cartes limitées ----------
create or replace function public.hg_card_copies_numero()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare k public.hg_cards; v_num int;
begin
  if tg_op = 'UPDATE' and new.owner_id is not distinct from old.owner_id then return new; end if;
  if new.owner_id is null then return new; end if; -- compte effacé : l'exemplaire garde son numéro
  select * into k from public.hg_cards where id = new.card_id;
  if not found or k.max_copies is null then return new; end if; -- carte illimitée : rien à numéroter
  if public.hg_cartes__hors_compte(new.owner_id) then
    new.serial := null; -- compte admin ou Staff : hors compte, sans numéro
    return new;
  end if;
  if tg_op = 'UPDATE' and old.serial is not null then
    new.serial := old.serial; -- exemplaire déjà numéroté (d'un membre à un autre) : le numéro le suit
    return new;
  end if;
  -- L'exemplaire entre dans le compte (création, ou exemplaire sans numéro qui passe à un membre) : il lui faut une place libre.
  -- Verrou sur la carte : deux créations simultanées ne prennent pas le même numéro.
  perform 1 from public.hg_cards where id = new.card_id for update;
  if coalesce(public.hg_cartes__restants(new.card_id), 1) < 1 then
    raise exception 'Plus aucun exemplaire disponible pour « % »', k.name;
  end if;
  select min(g) into v_num from generate_series(1, k.max_copies) g
   where not exists (select 1 from public.hg_card_copies x where x.card_id = new.card_id and x.serial = g);
  if v_num is null then raise exception 'Plus aucun exemplaire disponible pour « % »', k.name; end if;
  new.serial := v_num;
  return new;
end $$;

revoke all on function public.hg_cartes__hors_compte(uuid) from public, anon, authenticated;
revoke all on function public.hg_cartes__restants(uuid) from public, anon, authenticated;
revoke all on function public.hg_card_copies_numero() from public, anon, authenticated;

-- ---------- 5. Données (avant le trigger) : numéros des comptes admin et Staff libérés, anciens numéros gardés ----------
create table if not exists public.hg_card_copies_numeros_219 (
  copy_id bigint primary key,
  card_id uuid not null,
  owner_id uuid,
  serial int not null,
  saved_at timestamptz not null default now()
);
alter table public.hg_card_copies_numeros_219 enable row level security; -- aucune politique : invisible depuis le site
revoke all on table public.hg_card_copies_numeros_219 from anon, authenticated;
insert into public.hg_card_copies_numeros_219(copy_id, card_id, owner_id, serial)
  select c.id, c.card_id, c.owner_id, c.serial
    from public.hg_card_copies c join public.hg_cards k on k.id = c.card_id
   where k.max_copies is not null and c.serial is not null and public.hg_cartes__hors_compte(c.owner_id)
  on conflict (copy_id) do nothing;
update public.hg_card_copies c set serial = null
  from public.hg_cards k
 where k.id = c.card_id and k.max_copies is not null and c.serial is not null and public.hg_cartes__hors_compte(c.owner_id);

drop trigger if exists hg_card_copies_numero on public.hg_card_copies;
create trigger hg_card_copies_numero before insert or update of owner_id on public.hg_card_copies
  for each row execute function public.hg_card_copies_numero();

-- ---------- 4. Fonctions qui comptent les exemplaires ----------
-- Don d'un exemplaire (toutes les sources passent par ici ou par hg_panier__creer) : numéro et maximum posés par le trigger.
create or replace function public.hg_card_give(p_user uuid, p_card uuid, p_shiny boolean, p_source text)
returns bigint language plpgsql security definer set search_path = public as $$
declare k hg_cards; cid bigint;
begin
  select * into k from hg_cards where id = p_card for update;
  if not found then raise exception 'Carte introuvable'; end if;
  -- 219 : carte limitée, numéro posé par hg_card_copies_numero (refus s'il n'en reste plus pour un membre).
  insert into hg_card_copies(card_id, owner_id, shiny, serial, source)
    values (p_card, p_user, coalesce(p_shiny, false) and k.can_shiny, null, p_source) returning id into cid;
  return cid;
end $$;

-- Tirage d'une carte d'une rareté (boosters simples) : une carte limitée n'est tirée que s'il en reste pour les membres.
create or replace function public.hg_card_pick(p_rarity text)
returns uuid language plpgsql security definer set search_path = public as $$
declare ord text[] := array['commune','peu_commune','rare','epique','legendaire','mythique','identite']; i int; cid uuid;
begin
  i := array_position(ord, p_rarity);
  while i >= 1 loop
    select k.id into cid from hg_cards k join hg_card_sets s on s.id = k.set_id
     where k.active and s.active and k.rarity = ord[i] and s.booster_scope is null
       and (s.starts_at is null or s.starts_at <= now()) and (s.ends_at is null or s.ends_at > now())
       and (k.max_copies is null or public.hg_cartes__restants(k.id) > 0)
     order by random() limit 1;
    if cid is not null then return cid; end if;
    i := i - 1;
  end loop;
  return null;
end $$;

create or replace function public.hg_booster_pick_one(p_rarity text, p_set uuid, p_user uuid, p_missing boolean, p_exclude uuid[], p_excl_sets text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  select k.id into cid
    from public.hg_cards k
    join public.hg_card_sets s on s.id = k.set_id
   where k.active and s.active
     and k.rarity = p_rarity and k.rarity <> 'unique'
     and (s.starts_at is null or s.starts_at <= now())
     and (s.ends_at is null or s.ends_at > now())
     and (p_set is null or k.set_id = p_set)
     and (s.booster_scope is null or (s.booster_scope = 'saison' and p_set is not null and s.id = p_set))
     and not (s.code = any(coalesce(p_excl_sets, '{}'::text[])))
     and not (k.id = any(coalesce(p_exclude, '{}'::uuid[])))
     and (k.max_copies is null or public.hg_cartes__restants(k.id) > 0)
     and (not p_missing or not exists (
           select 1 from public.hg_card_copies x
            where x.card_id = k.id and x.owner_id = p_user and x.recycled_at is null))
   order by random() limit 1;
  return cid;
end $$;

-- Panier (don groupé de l'admin, lots d'enchères) : vérifie enfin le maximum, pour les seuls membres comptés.
create or replace function public.hg_panier__creer(p_users uuid[], p_cartes jsonb, p_boosters jsonb, p_source text)
returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_u uuid; v_comptes int; r record;
begin
  if exists (select 1 from jsonb_each_text(coalesce(p_boosters, '{}'::jsonb))) then
    insert into hg_booster_stock(user_id, type_id, qty)
      select u, b.key, b.value::bigint::int from unnest(p_users) as u cross join jsonb_each_text(p_boosters) b
      on conflict (user_id, type_id) do update set qty = hg_booster_stock.qty + excluded.qty;
  end if;
  if exists (select 1 from jsonb_each_text(coalesce(p_cartes, '{}'::jsonb))) then
    -- Les cartes numérotées sont verrouillées dans un ordre fixe : deux dons simultanés ne prennent pas le même numéro.
    perform 1 from hg_cards k
      where k.max_copies is not null and k.id in (select split_part(e.key, '|', 1)::uuid from jsonb_each_text(p_cartes) e)
      order by k.id for update;
    -- 219 : cartes limitées, assez d'exemplaires pour les destinataires comptés (les comptes admin et Staff ne comptent pas).
    select count(*) into v_comptes from unnest(p_users) as u where not public.hg_cartes__hors_compte(u);
    if v_comptes > 0 then
      for r in
        select k.name, public.hg_cartes__restants(k.id) as restants, sum(e.value::bigint) * v_comptes as besoin
          from jsonb_each_text(p_cartes) e join hg_cards k on k.id = split_part(e.key, '|', 1)::uuid
         where k.max_copies is not null
         group by k.id, k.name
      loop
        if r.besoin > r.restants then
          raise exception 'Plus assez d''exemplaires pour « % » : il en reste %, il en faut %', r.name, r.restants, r.besoin;
        end if;
      end loop;
    end if;
    -- Numéros posés par le trigger hg_card_copies_numero (plus petit numéro libre).
    insert into hg_card_copies(card_id, owner_id, shiny, serial, source)
      select split_part(e.key, '|', 1)::uuid, u, split_part(e.key, '|', 2)::boolean, null, p_source
        from jsonb_each_text(p_cartes) e
        cross join unnest(p_users) as u
        cross join lateral generate_series(1::bigint, e.value::bigint) as g
       order by split_part(e.key, '|', 1)::uuid, u, split_part(e.key, '|', 2)::boolean, g;
    foreach v_u in array p_users loop
      perform hg_card_check_sets(v_u);
    end loop;
  end if;
end $$;

-- Remise du lot d'une enchère du Staff : les cartes uniques du lot doivent rester libres (comptées sans admin ni Staff).
create or replace function public.hg_auction__remettre(a public.hg_card_auctions, p_user uuid)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare u record; v_nouv int; v_series jsonb;
begin
  for u in
    select k.id, k.name, coalesce(public.hg_cartes__restants(k.id), 1) as restant,
      (select coalesce(sum(e.value::bigint), 0) from jsonb_each_text(a.lot_cartes) e where split_part(e.key, '|', 1)::uuid = k.id) as qte
      from hg_cards k where k.id = any(a.lot_uniques) order by k.id for update of k
  loop
    if u.qte > u.restant and not public.hg_cartes__hors_compte(p_user) then raise exception '« % » a déjà été attribuée', u.name; end if;
  end loop;
  select count(distinct split_part(e.key, '|', 1)) into v_nouv from jsonb_each_text(coalesce(a.lot_cartes, '{}'::jsonb)) e
   where not exists (select 1 from hg_card_copies x where x.card_id = split_part(e.key, '|', 1)::uuid and x.owner_id = p_user and x.recycled_at is null);
  if a.lot_paillettes > 0 then
    perform 1 from hg_wallets where user_id = p_user for update;
    if not hg_wallet_add(p_user, a.lot_paillettes, 'enchere_lot', 'auc:' || a.id) then raise exception 'Lot déjà remis'; end if;
  end if;
  perform hg_panier__creer(array[p_user], coalesce(a.lot_cartes, '{}'::jsonb), coalesce(a.lot_boosters, '{}'::jsonb), 'evenement');
  -- Séries complétées par ce lot : bonus versé dans cette transaction (même now()).
  select coalesce(jsonb_agg(s.name order by s.name), '[]'::jsonb) into v_series
    from hg_wallet_log l join hg_card_sets s on l.ref = 'set:' || s.id
   where l.user_id = p_user and l.reason = 'serie_complete' and l.created_at = now();
  return jsonb_build_object('paillettes', a.lot_paillettes,
    'cartes', (select coalesce(sum(e.value::bigint), 0) from jsonb_each_text(coalesce(a.lot_cartes, '{}'::jsonb)) e),
    'boosters', (select coalesce(sum(e.value::bigint), 0) from jsonb_each_text(coalesce(a.lot_boosters, '{}'::jsonb)) e),
    'nouvelles', v_nouv, 'series', v_series);
end $$;

-- Drop : l'exemplaire attrapé doit rester libre pour un membre (un compte admin ou Staff l'attrape sans compter).
create or replace function public.hg_drop_claim(p_drop uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me hg_profiles; d hg_card_drops; k hg_cards; sname text; n int; cid bigint; cp hg_card_copies;
begin
  select * into me from hg_profiles where id = auth.uid();
  if me.id is null or coalesce(me.is_ghost, false) then raise exception 'Réservé aux membres'; end if;
  select * into d from hg_card_drops where id = p_drop for update;
  if not found then raise exception 'Trop tard : ce drop n''existe plus.'; end if;
  if now() < d.starts_at or now() >= d.ends_at then raise exception 'Trop tard : ce drop est terminé.'; end if;
  if exists (select 1 from hg_card_drop_claims where drop_id = p_drop and user_id = auth.uid()) then
    raise exception 'Tu as déjà attrapé cette carte.';
  end if;
  select count(*) into n from hg_card_drop_claims where drop_id = p_drop;
  if n >= d.quantity then raise exception 'Trop tard, tous les exemplaires sont partis !'; end if;
  select * into k from hg_cards where id = d.card_id;
  if not k.active then raise exception 'Cette carte n''est plus disponible.'; end if;
  if k.max_copies is not null and not public.hg_cartes__hors_compte(auth.uid())
     and public.hg_cartes__restants(d.card_id) < 1 then
    raise exception 'Trop tard, tous les exemplaires sont partis !';
  end if;
  cid := public.hg_card_give(auth.uid(), d.card_id, d.shiny, 'drop');
  insert into hg_card_drop_claims(drop_id, user_id, copy_id) values (p_drop, auth.uid(), cid);
  perform public.hg_card_check_sets(auth.uid());
  select * into cp from hg_card_copies where id = cid;
  select st.name into sname from hg_card_sets st where st.id = k.set_id;
  if d.announce then
    insert into hg_activity(user_id, kind, text) values (auth.uid(), 'cartes', me.pseudo || ' a attrapé « ' || k.name || ' » !');
  end if;
  return jsonb_build_object('copy_id', cid, 'card_id', k.id, 'name', k.name, 'rarity', k.rarity, 'family', k.family,
    'image_url', k.image_url, 'flavor', k.flavor, 'number', k.number, 'max_copies', k.max_copies, 'set_name', sname,
    'shiny', cp.shiny, 'serial', cp.serial, 'remaining', d.quantity - n - 1);
end $$;

-- Don simple de l'admin (une carte à plusieurs membres) : maximum compté pour les seuls destinataires membres.
create or replace function public.hg_cards_admin_bulk_give(p_users uuid[] default null, p_kind text default null,
  p_amount integer default null, p_card uuid default null, p_shiny boolean default false, p_announce boolean default true,
  p_note text default null, p_booster text default 'classique')
returns jsonb language plpgsql security definer set search_path = public as $function$
declare
  v_me uuid := auth.uid();
  v_batch text := gen_random_uuid()::text;
  v_ids uuid[];
  v_n int;
  v_names text[];
  v_card hg_cards;
  v_type hg_booster_types;
  v_max int;
  v_left int;
  v_shiny boolean := coalesce(p_shiny, false);
  v_announce boolean := coalesce(p_announce, true);
  v_giver text;
  v_obj text;
  v_who text;
  v_text text;
  v_detail jsonb;
  v_u uuid;
  i int;
  j int;
begin
  if not public.hg_has_perm('cartes') then raise exception 'Réservé à l''admin'; end if;
  if p_kind is null or p_kind not in ('paillettes', 'boosters', 'carte') then raise exception 'Type de don inconnu'; end if;
  if p_amount is null then raise exception 'Indique un montant'; end if;
  if p_note is not null and char_length(p_note) > 200 then raise exception 'La note fait au plus 200 caractères'; end if;

  if p_kind = 'paillettes' and (p_amount < 1 or p_amount > 10000) then
    raise exception 'Paillettes : entre 1 et 10 000 par membre';
  elsif p_kind = 'boosters' and (p_amount < 1 or p_amount > 50) then
    raise exception 'Boosters : entre 1 et 50 par membre';
  elsif p_kind = 'carte' and (p_amount < 1 or p_amount > 10) then
    raise exception 'Carte : entre 1 et 10 exemplaires par membre';
  end if;
  if p_kind = 'carte' and p_card is null then raise exception 'Choisis une carte'; end if;
  if p_kind = 'boosters' then
    select * into v_type from hg_booster_types where id = coalesce(p_booster, 'classique');
    if not found then raise exception 'Type de booster inconnu'; end if;
  end if;

  if p_users is null then
    select array_agg(p.id order by p.pseudo) into v_ids from hg_profiles p where not p.is_ghost;
  else
    select array_agg(x.id) into v_ids
      from (select distinct u.id from unnest(p_users) as u(id)) x
      join hg_profiles p on p.id = x.id
      where not p.is_ghost;
  end if;
  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n = 0 then raise exception 'Aucun destinataire valide'; end if;
  if v_n > 200 then raise exception 'Au plus 200 membres par don (% choisis)', v_n; end if;

  if p_kind = 'carte' then
    select * into v_card from hg_cards where id = p_card for update;
    if not found then raise exception 'Carte introuvable'; end if;
    if v_card.max_copies is not null then
      -- 219 : seuls les destinataires membres comptent (les comptes admin et Staff ne prennent pas d'exemplaire).
      select count(*) into v_max from unnest(v_ids) as u where not public.hg_cartes__hors_compte(u);
      v_left := public.hg_cartes__restants(p_card);
      if v_left < v_max * p_amount then
        raise exception 'Plus assez d''exemplaires pour « % » : il en reste %, il en faut %', v_card.name, greatest(v_left, 0), v_max * p_amount;
      end if;
    end if;
  end if;

  if p_kind = 'boosters' then
    insert into hg_wallets(user_id) select u from unnest(v_ids) as u on conflict do nothing;
    perform 1 from hg_wallets where user_id = any(v_ids) order by user_id for update;
  end if;

  for i in 1..v_n loop
    v_u := v_ids[i];
    if p_kind = 'paillettes' then
      perform hg_wallet_add(v_u, p_amount, 'don_admin', 'don_groupe:' || v_batch);
    elsif p_kind = 'boosters' then
      insert into hg_booster_stock(user_id, type_id, qty) values (v_u, v_type.id, p_amount)
        on conflict (user_id, type_id) do update set qty = hg_booster_stock.qty + excluded.qty;
    else
      for j in 1..p_amount loop perform hg_card_give(v_u, p_card, v_shiny, 'admin'); end loop;
      perform hg_card_check_sets(v_u);
    end if;
  end loop;

  select array_agg(p.pseudo order by p.pseudo) into v_names from hg_profiles p where p.id = any(v_ids);
  perform hg_admin_audit('don_groupe', null, p_kind, jsonb_build_object(
    'lot', v_batch, 'montant', p_amount, 'carte', p_card, 'brillante', v_shiny and coalesce(v_card.can_shiny, false),
    'booster', case when p_kind = 'boosters' then v_type.id end,
    'membres', v_n, 'tout_le_gang', p_users is null, 'annonce', v_announce,
    'note', nullif(btrim(coalesce(p_note, '')), ''), 'destinataires', to_jsonb(v_ids)));

  if v_announce then
    select p.pseudo into v_giver from hg_profiles p where p.id = v_me;
    v_obj := case p_kind
      when 'paillettes' then p_amount || ' Paillettes'
      when 'boosters' then p_amount || ' booster' || case when p_amount > 1 then 's' else '' end || ' « ' || v_type.name || ' »'
      else (case when p_amount > 1 then p_amount || ' exemplaires de ' else '' end)
        || '« ' || v_card.name || ' » (' || hg_rarity_label(v_card.rarity)
        || case when v_shiny and coalesce(v_card.can_shiny, false) then ', brillante' else '' end || ')'
    end;
    if p_users is null then
      v_who := 'tout le gang';
    elsif v_n = 1 then
      v_who := v_names[1];
    elsif v_n <= 3 then
      v_who := array_to_string(v_names[1:v_n - 1], ', ') || ' et ' || v_names[v_n];
    else
      v_who := v_names[1] || ', ' || v_names[2] || ' et ' || (v_n - 2) || ' autres';
    end if;
    v_text := coalesce(v_giver, 'L''admin') || ' a offert ' || v_obj || ' à ' || v_who || ' !';
    insert into hg_activity(user_id, kind, text) values (v_me, 'cartes', v_text);
  end if;

  select jsonb_agg(jsonb_build_object('user_id', p.id, 'pseudo', p.pseudo) order by p.pseudo) into v_detail
    from hg_profiles p where p.id = any(v_ids);
  return jsonb_build_object('membres', v_n, 'type', p_kind, 'montant', p_amount, 'annonce', v_announce,
    'booster', case when p_kind = 'boosters' then v_type.id end,
    'batch', v_batch, 'detail', coalesce(v_detail, '[]'::jsonb));
end $function$;

-- Codes cadeaux : une carte limitée ne se met en codes que s'il en reste pour les membres.
create or replace function public.hg_gift_codes_create(p jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
declare
  v_kind text := p->>'kind';
  v_count int; v_amount int; v_uses int; v_exp timestamptz; v_note text; v_card hg_cards; v_shiny boolean;
  v_type text := nullif(p->>'type_id', ''); v_batch uuid; v_codes text[] := '{}'; c text; i int := 0; v_max int;
begin
  if not hg_has_perm('cartes') then raise exception 'Réservé au Staff « cartes »'; end if;
  if v_kind is null or v_kind not in ('booster', 'paillettes', 'carte') then raise exception 'Type de lot inconnu'; end if;
  if coalesce(p->>'count', '') !~ '^\d{1,4}$' then raise exception 'Nombre de codes : entre 1 et 200'; end if;
  v_count := (p->>'count')::int;
  if v_count < 1 or v_count > 200 then raise exception 'Nombre de codes : entre 1 et 200'; end if;
  if coalesce(p->>'max_uses', '1') !~ '^\d{1,4}$' then raise exception 'Utilisations par code : entre 1 et 500'; end if;
  v_uses := coalesce((p->>'max_uses')::int, 1);
  if v_uses < 1 or v_uses > 500 then raise exception 'Utilisations par code : entre 1 et 500'; end if;
  if coalesce(p->>'amount', '1') !~ '^\d{1,6}$' then raise exception 'Quantité invalide'; end if;
  v_amount := coalesce((p->>'amount')::int, 1);
  v_shiny := coalesce((p->>'shiny')::boolean, false);
  v_note := nullif(btrim(coalesce(p->>'note', '')), '');
  if v_note is not null and char_length(v_note) > 200 then raise exception 'La note fait au plus 200 caractères'; end if;
  if nullif(p->>'expires_at', '') is not null then
    v_exp := (p->>'expires_at')::timestamptz;
    if v_exp <= now() then raise exception 'La date d’expiration doit être dans le futur'; end if;
    if v_exp > now() + interval '2 years' then raise exception 'Expiration : deux ans au plus'; end if;
  end if;
  if v_kind = 'paillettes' then
    v_max := hg_eco_cap('code_paillettes', 1000);
    if v_amount < 1 or v_amount > v_max then raise exception 'Paillettes par code : entre 1 et %', v_max; end if;
    v_type := null;
  elsif v_kind = 'booster' then
    if v_amount < 1 or v_amount > 10 then raise exception 'Boosters par code : entre 1 et 10'; end if;
    if not exists (select 1 from hg_booster_types t where t.id = v_type and t.active) then raise exception 'Type de booster inconnu ou désactivé'; end if;
  else
    v_amount := 1; v_type := null;
    select * into v_card from hg_cards where id = nullif(p->>'card_id', '')::uuid;
    if not found then raise exception 'Choisis une carte'; end if;
    if v_card.rarity = 'identite' then raise exception 'Les cartes Identité ne se donnent pas par code'; end if;
    v_shiny := v_shiny and v_card.can_shiny;
    if v_card.max_copies is not null then
      if public.hg_cartes__restants(v_card.id) < v_count * v_uses then -- 219 : compté sans les comptes admin et Staff
        raise exception 'Pas assez d’exemplaires disponibles pour « % »', v_card.name;
      end if;
    end if;
  end if;
  insert into hg_gift_code_batches(kind, type_id, amount, card_id, shiny, codes, max_uses, one_per_member, expires_at, note, created_by)
    values (v_kind, v_type, v_amount, v_card.id, v_shiny, v_count, v_uses, coalesce((p->>'one_per_member')::boolean, false), v_exp, v_note, auth.uid())
    returning id into v_batch;
  while coalesce(array_length(v_codes, 1), 0) < v_count loop
    i := i + 1;
    if i > v_count * 5 + 20 then raise exception 'Génération des codes impossible, réessaie'; end if;
    c := hg_gift_code_new();
    insert into hg_gift_codes(code_hash, batch_id) values (hg_gift_code_hash(c), v_batch) on conflict do nothing;
    if found then v_codes := v_codes || hg_gift_code_fmt(c); end if;
  end loop;
  perform hg_admin_audit('codes_cadeaux', null, v_batch::text, jsonb_build_object('type', v_kind, 'quantite', v_amount,
    'type_booster', v_type, 'carte', v_card.id, 'brillante', v_shiny, 'codes', v_count, 'utilisations', v_uses,
    'expire', v_exp, 'note', v_note,
    'total_max', jsonb_build_object('paillettes', case when v_kind = 'paillettes' then v_amount * v_count * v_uses else 0 end,
      'boosters', case when v_kind = 'booster' then v_amount * v_count * v_uses else 0 end,
      'cartes', case when v_kind = 'carte' then v_count * v_uses else 0 end)));
  return jsonb_build_object('batch_id', v_batch, 'codes', to_jsonb(v_codes));
end $$;

-- Enchère du Staff : chaque carte limitée du lot doit avoir assez d'exemplaires libres (comptés sans admin ni Staff) ;
-- les cartes uniques sont en plus réservées jusqu'à la fin (lot_uniques). Sinon la remise échouerait à la clôture.
create or replace function public.hg_auction_create(p jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path to 'public'
as $$
declare v_start timestamptz; v_end timestamptz; v_min int; v_step int; v_id uuid;
  v_max int; v_pct int; v_ext int; v_extcap int; v_nb int; v_block boolean;
  v_lignes jsonb; v_nom text; v_paill int; r jsonb; v_ex bigint; v_bo bigint; u record; v_uniq uuid[] := '{}'; v_txt text;
begin
  if not hg_has_perm('cartes') then raise exception 'Réservé au Staff « cartes »'; end if;
  -- Une création à la fois : le contrôle des dates qui se chevauchent ne court pas.
  perform pg_advisory_xact_lock(hashtextextended('hg_auction_create', 0));
  if nullif(p->>'card_id', '') is not null and not (p ? 'lignes') then
    select k.name into v_nom from hg_cards k where k.id = (p->>'card_id')::uuid;
    if not found then raise exception 'Choisis une carte'; end if;
    v_lignes := jsonb_build_array(jsonb_build_object('type', 'carte', 'card', p->>'card_id', 'qte', 1));
  else
    v_lignes := coalesce(p->'lignes', '[]'::jsonb);
    v_nom := btrim(coalesce(p->>'nom', ''));
  end if;
  if coalesce(v_nom, '') = '' then raise exception 'Donne un nom au lot'; end if;
  if char_length(v_nom) > 60 then raise exception 'Le nom du lot fait au plus 60 caractères'; end if;
  if btrim(coalesce(p->>'paillettes', '')) = '' then v_paill := 0;
  elsif btrim(p->>'paillettes') ~ '^\d{1,9}$' then v_paill := btrim(p->>'paillettes')::int;
  else raise exception 'Indique un nombre entier de Paillettes';
  end if;
  if jsonb_typeof(v_lignes) <> 'array' then raise exception 'Lot illisible'; end if;
  if jsonb_array_length(v_lignes) > 500 then raise exception 'Au plus 500 lignes par lot'; end if;
  r := hg_panier__lire(v_lignes);
  v_ex := (r->>'ex')::bigint; v_bo := (r->>'bo')::bigint;
  if v_ex = 0 and v_bo = 0 then
    if v_paill > 0 then raise exception 'Un lot fait seulement de Paillettes n’est pas accepté : ajoute au moins une carte ou un booster.'; end if;
    raise exception 'Le lot est vide : ajoute des cartes, des boosters ou des Paillettes.';
  end if;
  if v_ex > 100000 then raise exception 'Ce lot crée % exemplaires : le maximum est de 100 000', v_ex; end if;

  v_start := coalesce(nullif(p->>'starts_at', '')::timestamptz, now());
  v_end := nullif(p->>'ends_at', '')::timestamptz;
  if v_end is null then raise exception 'Indique la fin de l’enchère'; end if;
  if v_end <= greatest(v_start, now()) + interval '30 minutes' then raise exception 'L’enchère dure au moins 30 minutes'; end if;
  if v_end - v_start > interval '7 days' then raise exception 'L’enchère dure 7 jours au plus'; end if;
  if v_start > now() + interval '60 days' then raise exception 'Début : dans 60 jours au plus'; end if;
  v_min := hg_auction_opt_int(p, 'min_bid', 1, 100000, 'Mise de départ');
  v_step := hg_auction_opt_int(p, 'step', 1, 10000, 'Pas minimal');
  if v_min is null then raise exception 'Mise de départ : de 1 à 100 000'; end if;
  if v_step is null then raise exception 'Pas minimal : de 1 à 10 000'; end if;
  if v_paill >= v_min then
    raise exception 'La mise de départ doit dépasser les Paillettes du lot (% Paillettes) : sinon le gagnant repart avec plus de Paillettes qu’il n’en a payé.', v_paill;
  end if;
  v_max := hg_auction_opt_int(p, 'max_bid', 1, 1000000, 'Mise maximale');
  if v_max is not null and v_max < v_min then raise exception 'La mise maximale doit être au moins la mise de départ'; end if;
  v_pct := case when p ? 'cap_pct' then hg_auction_opt_int(p, 'cap_pct', 1, 100, 'Plafond (% du solde)') else 50 end;
  v_ext := coalesce(hg_auction_opt_int(p, 'extend_min', 0, 60, 'Prolongation'), 5);
  v_extcap := coalesce(hg_auction_opt_int(p, 'extend_cap_min', 0, 1440, 'Prolongation totale'), 60);
  v_nb := hg_auction_opt_int(p, 'max_bids_user', 1, 1000, 'Offres par membre');
  v_block := coalesce((p->>'block_last_winner')::boolean, true);

  -- Cartes limitées (uniques, Identité…) : assez d'exemplaires libres (restants, 219 : sans les comptes admin et Staff).
  -- Cartes uniques : en plus hors drop en cours, réservées par l'enchère, pas déjà dans une autre enchère.
  for u in
    select k.id, k.name, k.rarity, coalesce(public.hg_cartes__restants(k.id), 1) as restant,
      (select coalesce(sum(e.value::bigint), 0) from jsonb_each_text(r->'cartes') e where split_part(e.key, '|', 1)::uuid = k.id) as qte
      from hg_cards k
     where (k.rarity = 'unique' or k.max_copies is not null)
       and k.id in (select split_part(e.key, '|', 1)::uuid from jsonb_each_text(r->'cartes') e)
     order by k.id for update of k
  loop
    if u.restant <= 0 then
      raise exception '« % » a déjà été attribuée (plus aucun exemplaire libre) : elle ne se met pas aux enchères. Retire-la du lot.', u.name;
    end if;
    if u.qte > u.restant then raise exception 'Plus que % exemplaires libres de « % » : retire les autres du lot.', u.restant, u.name; end if;
    if u.rarity = 'unique' then
      if exists (select 1 from hg_card_drops d where d.card_id = u.id and d.ends_at > now()) then
        raise exception '« % » est dans un drop en cours : attends sa fin.', u.name;
      end if;
      v_uniq := v_uniq || u.id;
    end if;
  end loop;
  v_txt := hg_panier__reservee(r->'cartes', null);
  if v_txt is not null then raise exception '« % » est déjà réservée par une autre enchère du Staff', v_txt; end if;
  v_txt := hg_auction__chevauche(v_start, v_end + make_interval(mins => v_extcap), null);
  if v_txt is not null then
    raise exception 'Une seule enchère du Staff à la fois : % occupe déjà ces dates.', v_txt;
  end if;

  insert into hg_card_auctions(card_id, starts_at, ends_at, hard_end_at, min_bid, step, created_by,
      max_bid, cap_pct, extend_min, extend_cap_min, max_bids_user, block_last_winner,
      lot_nom, lot_paillettes, lot, lot_cartes, lot_boosters, lot_uniques, lot_annonce)
    values (null, v_start, v_end, v_end + make_interval(mins => v_extcap), v_min, v_step, auth.uid(),
      v_max, v_pct, v_ext, v_extcap, v_nb, v_block,
      v_nom, v_paill, r->'lignes', r->'cartes', r->'boosters', v_uniq, coalesce((p->>'annonce')::boolean, true)) returning id into v_id;
  perform hg_admin_audit('enchere_creee', null, v_id::text, jsonb_build_object('nom', v_nom, 'paillettes', v_paill,
    'exemplaires', v_ex, 'boosters', v_bo, 'resume', r->'resume', 'debut', v_start, 'fin', v_end,
    'mise', v_min, 'pas', v_step, 'max', v_max, 'plafond_pct', v_pct, 'prolongation', v_ext, 'prolongation_max', v_extcap,
    'offres_par_membre', v_nb, 'gagnant_exclu', v_block));
  return v_id;
end $$;

-- ---------- 6. Lecture pour le site : exemplaires comptés et restants ----------
-- Le panel admin (« N / max », « Déjà attribuée », restants des sélecteurs) et la page Cartes des membres
-- (« Déjà attribuée », « n / max exemplaires attribués ») lisent ce compte au lieu de recompter les exemplaires :
-- même règle que hg_cartes__restants (numéros pris). Membres seulement ; sans liste : toutes les cartes limitées, Staff seulement.
create or replace function public.hg_cartes_limitees(p_cards uuid[] default null)
returns table(card_id uuid, pris int, restants int)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not (public.hg_is_member() or public.hg_is_staff()) then raise exception 'Réservé aux membres' using errcode = '42501'; end if;
  if p_cards is null and not public.hg_is_staff() then raise exception 'Réservé au Staff' using errcode = '42501'; end if;
  if cardinality(p_cards) > 5000 then raise exception 'Trop de cartes demandées'; end if;
  return query
    select k.id, n.pris, greatest(0, k.max_copies - n.pris)
      from public.hg_cards k
      cross join lateral (select (select count(*) from public.hg_card_copies x where x.card_id = k.id and x.serial is not null)::int as pris) n
     where k.max_copies is not null and (p_cards is null or k.id = any(p_cards));
end $$;
revoke all on function public.hg_cartes_limitees(uuid[]) from public, anon;
grant execute on function public.hg_cartes_limitees(uuid[]) to authenticated;

-- ---------- Vérification ----------
-- Après cette migration, aucun exemplaire d'un membre ne porte un numéro au-delà du maximum de sa carte
-- (le fichier est appliqué en une transaction : en cas d'écart, rien n'est changé et l'erreur est notée).
do $v$
declare v_txt text;
begin
  select string_agg(distinct k.name, ', ') into v_txt
    from public.hg_cards k join public.hg_card_copies x on x.card_id = k.id
   where k.max_copies is not null and x.serial > k.max_copies;
  if v_txt is not null then raise exception 'Numéros au-delà du maximum : %', v_txt; end if;
end $v$;