-- ===== Humane Gang — migration 222 : l'ID Discord d'assistance du bot n'est modifiable que par l'admin =====
-- Constat (checkup du 01.12.2026) : la politique hg_settings_admin laisse un Staff avec la permission « bot »
-- (hg_settings_perm('bot') = 'bot') modifier toute la clé bot de hg_settings, y compris admin_discord_id.
-- La fonction hg-support envoie à cet identifiant le pseudo, le contact et le message des demandes d'assistance :
-- un Staff « bot » pouvait donc détourner ces messages vers son propre compte Discord.
--
-- Correctif : un déclencheur BEFORE INSERT OR UPDATE sur hg_settings refuse, pour la clé bot, tout changement de
-- value->'admin_discord_id' quand l'appelant n'est pas administrateur.
--   - La valeur inchangée passe (le panel renvoie tout l'objet bot) ; une valeur absente et une valeur null sont équivalentes.
--   - Les appels sans utilisateur (service_role, tâches planifiées, migrations : auth.uid() nul) ne sont pas bloqués.
--   - Les autres champs de la clé bot restent modifiables par le Staff « bot ».
-- Fonction du déclencheur interne, refermée (aucun accès depuis le site). Rejouable : create or replace, déclencheur recréé.

create or replace function public.hg_settings__garde_bot_id()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_ancien jsonb;
  v_nouveau jsonb;
begin
  if new.key is distinct from 'bot' then return new; end if;
  if auth.uid() is null then return new; end if;
  if public.hg_is_admin() then return new; end if;
  v_ancien := case when tg_op = 'UPDATE' then coalesce(old.value -> 'admin_discord_id', 'null'::jsonb) else 'null'::jsonb end;
  v_nouveau := coalesce(new.value -> 'admin_discord_id', 'null'::jsonb);
  if v_nouveau is distinct from v_ancien then
    raise exception 'Seul l''administrateur peut modifier l''ID Discord d''assistance du bot.' using errcode = '42501';
  end if;
  return new;
end $$;

revoke all on function public.hg_settings__garde_bot_id() from public, anon, authenticated;

drop trigger if exists hg_settings_garde_bot_id on public.hg_settings;
create trigger hg_settings_garde_bot_id before insert or update on public.hg_settings
  for each row execute function public.hg_settings__garde_bot_id();
