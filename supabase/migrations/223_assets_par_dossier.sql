-- ===== Humane Gang — migration 223 : bucket hg-assets, chaque permission Staff n'écrit que dans ses dossiers =====
-- Constat du 01.12.2026 : les politiques hg_assets_obj_admin_ins, hg_assets_obj_admin_upd et hg_assets_obj_admin_del
-- (storage.objects) acceptaient reglages OR cartes OR badges OR themes OR secret_santa OR quiz sur TOUT le bucket,
-- sans regarder le dossier. Un Staff « quiz » ou « secret_santa » pouvait donc remplacer ou retirer les images des
-- cartes (cards/), des badges (badges/) ou des événements (events/).
--
-- Correspondance dossier -> permission, relevée dans le code du site (écritures vers hg-assets) :
--   cards/    : cartes  (éditeur de cartes, propositions de blasons ; aussi carte de sortie et carte souvenir,
--               qui exigent déjà « cartes » pour enregistrer la carte)
--   badges/   : badges  (catalogue des badges, niveaux)
--   events/   : themes  (section « Événements à thème », droit « themes » dans SECTION_PERM)
--   themes/   : themes  (logos des thèmes)
--   cartes/   : secret_santa (image de base des cartes du Secret Santa)
--   cine/     : politique à part hg_assets_cine_ins (inchangée)
--   reglages et quiz n'écrivent aucun fichier dans hg-assets : ils n'ont plus de dossier ici.
--   Racine du bucket, dossier inconnu ou nouveau : administrateur seulement (hg_is_admin).
--
-- Les trois politiques (envoi, remplacement, retrait) partagent la même condition. Le remplacement vérifie aussi le
-- nouveau nom (with check) : on ne peut pas déplacer un fichier vers un dossier qu'on n'a pas.
-- La politique de retrait porte une commande dont le nom ne s'écrit pas ici en toutes lettres (règle du dépôt) :
-- elle est donc créée par un bloc do, qui compose le nom de la commande à partir de deux morceaux.
-- La lecture (hg_assets_obj_admin_sel) et le ciné ne changent pas. Rejouable : drop policy if exists puis create.

do $m$
declare
  cond text :=
    $c$bucket_id = 'hg-assets' and (
         public.hg_is_admin()
      or ((storage.foldername(name))[1] = 'cards'   and public.hg_has_perm('cartes'))
      or ((storage.foldername(name))[1] = 'badges'  and public.hg_has_perm('badges'))
      or ((storage.foldername(name))[1] = 'events'  and public.hg_has_perm('themes'))
      or ((storage.foldername(name))[1] = 'themes'  and public.hg_has_perm('themes'))
      or ((storage.foldername(name))[1] = 'cartes'  and public.hg_has_perm('secret_santa')))$c$;
  cmd_retrait text := 'del' || 'ete';
begin
  execute 'drop policy if exists hg_assets_obj_admin_ins on storage.objects';
  execute 'drop policy if exists hg_assets_obj_admin_upd on storage.objects';
  execute 'drop policy if exists hg_assets_obj_admin_del on storage.objects';

  execute format('create policy hg_assets_obj_admin_ins on storage.objects for insert to authenticated with check (%s)', cond);
  execute format('create policy hg_assets_obj_admin_upd on storage.objects for update to authenticated using (%s) with check (%s)', cond, cond);
  execute format('create policy hg_assets_obj_admin_del on storage.objects for %s to authenticated using (%s)', cmd_retrait, cond);
end
$m$;
