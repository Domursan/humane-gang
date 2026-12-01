// =====================================================================
// Cartes admin : chargement des données et rafraîchissement de la section.
// Chaque partie (séries, cartes, exemplaires, portefeuilles, échanges, réglages, membres) se relit seule : une action
// ne relit que ce qu'elle a touché (refresh({ cartes: true }) …) ; refresh() sans argument relit tout.
// Les tables longues se lisent par pages de 1000 lignes en parallèle (fetchAll). Les exemplaires ne sont pas lus en entier :
// leurs comptes viennent de la RPC hg_admin_cartes_comptes (migration 226), ceux du membre affiché sont lus à la demande.
// Dépendances : core.js (sb, toast, errMsg, esc), state.js (C, H), helpers.js (check, fetchAll, CARD_COLS).
// Lit : hg_card_sets, hg_cards, hg_wallets, hg_card_trades, hg_card_trade_items (offres ouvertes),
// RPC hg_admin_cartes_comptes (comptes d'exemplaires ; repli si elle manque : lecture de hg_card_copies),
// hg_card_copies (exemplaires du membre affiché), RPC hg_staff_directory (profils des membres),
// RPC hg_cartes_limitees (exemplaires comptés des cartes limitées), hg_settings (clé « cards », réglages de l'économie).
// Exporte : refresh (relire tout ou une partie, puis redessiner), boot (premier affichage), lireExemplairesDe.
// =====================================================================
import { sb, toast, errMsg, esc } from '../../../commun/core.js';
import { C, H } from './state.js';
import { check, fetchAll, CARD_COLS } from './helpers.js';

/* Colonnes des exemplaires d'un membre (détail « Joueurs » et retrait d'un exemplaire). */
const OWN_COLS = 'id, card_id, owner_id, shiny, serial, source, obtained_at, locked_trade';
/* Toutes les parties : premier chargement et refresh() sans argument. */
const TOUT = { series: true, cartes: true, exemplaires: true, portefeuilles: true, echanges: true, reglages: true, membres: true };

/**
 * Exemplaires en circulation d'un membre, dans l'ordre de leur identifiant.
 * @param {string} uid identifiant du membre.
 * @returns {Promise<object[]>} lignes de hg_card_copies (colonnes OWN_COLS).
 */
export function lireExemplairesDe(uid) {
  return fetchAll((o) => sb.from('hg_card_copies').select(OWN_COLS, o).eq('owner_id', uid).is('recycled_at', null).order('id'));
}

/**
 * Comptes d'exemplaires : par carte { total, vivants, maxSerie } et par membre (en circulation).
 * Une seule RPC (quelques centaines de Ko) au lieu de plus de 30 000 lignes. Si elle manque (migration 226 pas encore
 * appliquée) ou échoue, repli : lecture de tous les exemplaires (4 colonnes) et comptes faits ici.
 */
async function lireComptes() {
  const res = await sb.rpc('hg_admin_cartes_comptes');
  const d = res.error ? null : res.data;
  if (d && Array.isArray(d.cartes) && Array.isArray(d.membres)) {
    return {
      cpt: new Map(d.cartes.map(([id, total, vivants, maxSerie]) => [id, { total: Number(total) || 0, vivants: Number(vivants) || 0, maxSerie: Number(maxSerie) || 0 }])),
      cptOwner: new Map(d.membres.map(([id, n]) => [id, Number(n) || 0])),
    };
  }
  const rows = await fetchAll((o) => sb.from('hg_card_copies').select('card_id, owner_id, serial, recycled_at', o).order('id'));
  const cpt = new Map(), cptOwner = new Map();
  for (const x of rows) {
    let c = cpt.get(x.card_id);
    if (!c) cpt.set(x.card_id, (c = { total: 0, vivants: 0, maxSerie: 0 }));
    c.total++;
    if (!x.recycled_at) c.vivants++;
    if ((x.serial || 0) > c.maxSerie) c.maxSerie = x.serial;
    if (x.owner_id && !x.recycled_at) cptOwner.set(x.owner_id, (cptOwner.get(x.owner_id) || 0) + 1);
  }
  return { cpt, cptOwner };
}

/* ---------- Lectures, partie par partie ---------- */
// Chaque lecture renvoie une fonction qui range son résultat dans C. On ne range qu'une fois toutes les lectures
// réussies : une erreur laisse les données précédentes intactes.
const LECTURES = {
  series: async () => {
    const sets = await fetchAll((o) => sb.from('hg_card_sets').select('*', o).order('id'));
    return () => {
      C.sets = sets.sort((a, b) => (a.sort - b.sort) || a.code.localeCompare(b.code));
      C.setById = new Map(C.sets.map((s) => [s.id, s]));
      if (!C.sets.some((s) => s.id === C.identSet)) C.identSet = C.sets[0]?.id || '';
    };
  },
  cartes: async () => {
    const cards = await fetchAll((o) => sb.from('hg_cards').select(CARD_COLS, o).order('id'));
    return () => { C.cards = cards; C.cardById = new Map(cards.map((k) => [k.id, k])); };
  },
  // Relue avec les cartes (maximum changé) et avec les exemplaires (numéros donnés).
  limitees: async () => {
    const lim = await sb.rpc('hg_cartes_limitees');
    // Compte des cartes limitées (admin et Staff hors compte). Lecture en échec : repli sur les numéros (prisOf).
    const m = new Map((lim.error ? [] : lim.data || []).map((r) => [r.card_id, { pris: Number(r.pris) || 0, restants: Number(r.restants) || 0 }]));
    return () => { C.limitees = m; };
  },
  // Comptes, et exemplaires du membre affiché si l'onglet Joueurs est ouvert (sinon ils seront lus à l'affichage).
  exemplaires: async () => {
    const uid = C.tab === 'joueurs' ? C.playerId : '';
    const [cp, own] = await Promise.all([
      lireComptes(),
      uid ? lireExemplairesDe(uid).then((rows) => ({ uid, rows, err: '' }), (e) => ({ uid, rows: null, err: errMsg(e) })) : null,
    ]);
    return () => { C.cpt = cp.cpt; C.cptOwner = cp.cptOwner; C.own = own || { uid: '', rows: null, err: '' }; };
  },
  portefeuilles: async () => {
    const wallets = await fetchAll((o) => sb.from('hg_wallets').select('user_id, paillettes, boosters_opened, pity_epique', o).order('user_id'));
    return () => { C.wallets = wallets; C.walletById = new Map(wallets.map((w) => [w.user_id, w])); };
  },
  echanges: async () => {
    const trades = await fetchAll((o) => sb.from('hg_card_trades').select('id, from_user, to_user, status, from_paillettes, to_paillettes, message, created_at', o).order('id'));
    const openIds = trades.filter((t) => t.status === 'proposee').map((t) => t.id);
    const items = openIds.length ? (check(await sb.from('hg_card_trade_items').select('trade_id, side').in('trade_id', openIds)) ?? []) : [];
    return () => { C.trades = trades; C.items = items; };
  },
  reglages: async () => {
    const stv = check(await sb.from('hg_settings').select('value').eq('key', 'cards').maybeSingle());
    return () => { C.cfgRaw = stv?.value && typeof stv.value === 'object' && !Array.isArray(stv.value) ? structuredClone(stv.value) : {}; };
  },
  membres: async () => {
    const profiles = check(await sb.rpc('hg_staff_directory')) ?? [];
    return () => {
      C.profiles = profiles.sort((a, b) => a.pseudo.localeCompare(b.pseudo, 'fr'));
      C.byId = new Map(C.profiles.map((p) => [p.id, p]));
    };
  },
};

/* ---------- Chargement ---------- */
/**
 * Lit les parties demandées (en parallèle) puis reconstruit leurs index.
 * Lève une erreur si une lecture échoue ; l'appelant décide quoi afficher.
 * @param {object} parts parties à relire : { series, cartes, exemplaires, portefeuilles, echanges, reglages, membres }.
 */
async function load(parts) {
  const noms = Object.keys(LECTURES).filter((n) => (n === 'limitees' ? parts.cartes || parts.exemplaires : parts[n]));
  const ranger = await Promise.all(noms.map((n) => LECTURES[n]()));
  ranger.forEach((f) => f());
}
/**
 * Relit puis redessine la section. Une erreur s'affiche en toast.
 * @param {object} [parts] parties touchées par l'action, par exemple { cartes: true } ou { exemplaires: true, portefeuilles: true }
 *   (series, cartes, exemplaires, portefeuilles, echanges, reglages, membres). Sans argument : tout est relu.
 */
export async function refresh(parts) {
  try { await load(parts || TOUT); H.render(); } catch (e) { toast(errMsg(e), 'error'); }
}
/** Premier affichage : message de chargement, puis données. En cas d'échec, propose de réessayer. */
export async function boot() {
  C.panel.innerHTML = '<div class="empty">Chargement…</div>';
  try { await load(TOUT); H.render(); } catch (e) {
    C.panel.innerHTML = `<div class="empty">Impossible de charger les cartes : ${esc(errMsg(e))}
      <div class="btn-row acd-center"><button class="btn btn-ghost btn-sm" type="button" data-act="retry">Réessayer</button></div></div>`;
  }
}
