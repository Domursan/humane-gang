// ===== Cartes à collectionner — catalogue des séries ouvertes, gardé sur l'appareil =====
/*
 * Rôle : donne à la page Cartes les cartes actives des séries ouvertes sans relire tout le catalogue (≈ 2 300 cartes,
 *   1,3 Mo de JSON) à chaque ouverture : seules les séries dont l'empreinte a changé sont relues.
 * - Empreinte : RPC hg_catalogue_version (migration 227) → { <id de série>: { n: cartes actives, h: empreinte } } pour
 *   chaque série ouverte (≈ 3 Ko). Lue à chaque ouverture, en même temps que la liste des séries. Toute modification
 *   d'une carte (admin) change l'empreinte de sa série : elle est relue à l'ouverture suivante.
 * - Copie : IndexedDB « hg-offline », magasin « copies » (celui de offline-store.js), clé « catalogue:<id du compte> » :
 *   { user_id: 'catalogue:<id>', format, cols, at, series: { <id de série>: { h, cards } } }.
 *   Même magasin que la collection hors ligne : clearOffline() l'efface avec elle (déconnexion, changement de compte,
 *   réglage « Garder une copie hors ligne » coupé par l'admin). Réglage coupé : rien n'est lu ni écrit.
 * - Sécurité : la liste des séries ouvertes vient toujours de la base (cartes.js la relit à chaque ouverture). Une carte
 *   de la copie n'est rendue que si sa série est dans cette liste ET que l'empreinte de la série n'a pas changé.
 *   La requête des cartes est celle d'avant (cartes actives des séries ouvertes) : seule la relecture est évitée.
 * - Lecture complète : pages de 1 000 lignes lues en parallèle (nombre de lignes connu par l'empreinte, sinon par la
 *   première page, avec count=exact).
 * - Repli : sans la RPC (migration pas encore appliquée), sans IndexedDB ou si la copie est illisible, tout est relu
 *   comme avant, sans copie. Rien ici ne bloque la page : la copie est lue avec un délai maximal et écrite sans attendre.
 * Page : /pages/cartes/cartes.html (cartes.js).
 * Exporte : CARD_COLS, lireToutes, preparerCatalogue.
 */
import { offlineAllowed } from '../../commun/offline-store.js';

/* ---------- Constantes ---------- */
/**
 * Colonnes de hg_cards lues par la page (au lieu de select('*')) : tout ce que la page et ses modules affichent ou
 * testent (vignette, fiche, fabrication, échanges, cartes uniques, regroupement par jeu, lien vers le moment).
 * Pas lues : created_at, power (l'Arène lit ses propres données). Une colonne ajoutée ici invalide les copies gardées.
 */
export const CARD_COLS = 'id,set_id,number,name,family,rarity,image_url,flavor,caption,member_id,moment_id,tag,can_shiny,tradeable,craftable,max_copies,active';
/** Taille d'une page de lecture (plafond de l'API). */
const PAGE = 1000;
/** Base et magasin de offline-store.js (effacés ensemble par clearOffline). */
const DB_NAME = 'hg-offline';
const STORE = 'copies';
/** Format de la copie : à changer si sa forme change (les copies d'un autre format sont ignorées). */
const FORMAT = 1;
/** Délai maximal de lecture de la copie : au-delà, la page relit le catalogue plutôt que d'attendre. */
const DELAI_COPIE_MS = 1500;
/** Clé de la copie d'un compte (distincte de la copie hors ligne, rangée sous l'identifiant seul). */
const cle = (uid) => `catalogue:${uid}`;

/* ---------- Lecture par pages ---------- */
/**
 * Lit toutes les lignes d'une requête (l'API renvoie au plus 1 000 lignes par appel), pages lues en parallèle.
 * Nombre de lignes connu (total) : toutes les pages partent ensemble. Sinon la première page demande le compte
 * (count=exact), puis les suivantes partent ensemble. Si la dernière page est pleine (lignes ajoutées entre-temps, ou
 * compte inconnu), la lecture continue page par page.
 * @param {(opts?: {count?: string}) => object} build renvoie une nouvelle requête ; opts va dans select(colonnes, opts)
 * @param {{total?: number|null, page?: number}} [o] total : nombre de lignes attendu, s'il est connu
 * @returns {Promise<object[]>} lève la première erreur de lecture
 */
export async function lireToutes(build, { total = null, page = PAGE } = {}) {
  const lire = async (i, opts) => {
    const { data, error, count } = await build(opts).range(i * page, (i + 1) * page - 1);
    if (error) throw error;
    return { rows: data || [], count };
  };
  const suivantes = (de, a) => Promise.all(Array.from({ length: Math.max(0, a - de) }, (_, i) => lire(de + i)));
  let pages;
  if (total != null && Number.isFinite(total)) {
    pages = await suivantes(0, Math.max(1, Math.ceil(total / page)));
  } else {
    const p0 = await lire(0, { count: 'exact' });
    const n = p0.rows.length === page && Number.isFinite(p0.count) ? Math.ceil(p0.count / page) : 1;
    pages = [p0, ...await suivantes(1, n)];
  }
  while (pages.at(-1).rows.length === page) pages.push(await lire(pages.length));
  return pages.flatMap((p) => p.rows);
}

/* ---------- Copie sur l'appareil (IndexedDB) ---------- */
/** Ouvre la base de offline-store.js à sa version actuelle (créée au premier usage, même forme que là-bas). */
function ouvrirBase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB indisponible')); return; }
    const rq = indexedDB.open(DB_NAME);
    rq.onupgradeneeded = () => { if (!rq.result.objectStoreNames.contains(STORE)) rq.result.createObjectStore(STORE, { keyPath: 'user_id' }); };
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => reject(rq.error);
  });
}
/** Lance une opération sur le magasin et attend la fin de la transaction (résultat de la requête renvoyée par fn). */
async function tx(mode, fn) {
  const db = await ouvrirBase();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const out = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(out?.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally { db.close(); }
}
/** Copie du catalogue d'un compte, ou null (absente, illisible, trop lente). Ne lève jamais d'erreur. */
async function lireCopie(uid) {
  try {
    const lue = await Promise.race([tx('readonly', (s) => s.get(cle(uid))), new Promise((r) => setTimeout(() => r(null), DELAI_COPIE_MS))]);
    return lue && lue.format === FORMAT && lue.cols === CARD_COLS && lue.series && typeof lue.series === 'object' ? lue : null;
  } catch { return null; }
}
/** Remplace la copie d'un compte (séries ouvertes et leur empreinte). Ne lève jamais d'erreur. */
async function ecrireCopie(uid, series) {
  if (!offlineAllowed()) return;
  try {
    await tx('readwrite', (s) => s.put({ user_id: cle(uid), format: FORMAT, cols: CARD_COLS, at: new Date().toISOString(), series }));
  } catch (e) { console.warn('[catalogue] copie non enregistrée :', e?.message || e); }
}

/* ---------- Catalogue ---------- */
/** Ordre de la base (order by number, id) : numéro croissant (sans numéro en dernier), puis identifiant. */
const rang = (k) => (k.number == null ? Infinity : Number(k.number));
const ordre = (a, b) => (rang(a) - rang(b)) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Lance tout de suite la lecture de l'empreinte du catalogue et de la copie de l'appareil (pendant que la page lit la
 * liste des séries), puis donne les cartes des séries ouvertes.
 * @param {object} sb client Supabase
 * @param {string|null} uid identifiant du compte connecté (clé de la copie)
 * @returns {{cartes: (setIds: string[]) => Promise<object[]>}} cartes(setIds) : cartes actives de ces séries, dans
 *   l'ordre de la base ; lève la première erreur de lecture des cartes
 */
export function preparerCatalogue(sb, uid) {
  const garder = !!uid && offlineAllowed() && typeof indexedDB !== 'undefined';
  const empreinte = Promise.resolve()
    .then(() => sb.rpc('hg_catalogue_version'))
    .then(({ data, error } = {}) => (!error && data && typeof data === 'object' && !Array.isArray(data) ? data : null), () => null);
  const copie = garder ? lireCopie(uid) : Promise.resolve(null);
  return { cartes: (setIds) => chargerCartes({ sb, uid, setIds, empreinte, copie, garder }) };
}

/**
 * Cartes actives des séries demandées : celles de la copie quand l'empreinte de leur série n'a pas changé, les autres
 * relues en une requête (pages en parallèle). La copie est ensuite remise à jour, sans attendre.
 * @returns {Promise<object[]>}
 */
async function chargerCartes({ sb, uid, setIds, empreinte, copie, garder }) {
  const ids = [...new Set(setIds)];
  if (!ids.length) return [];
  const [v, c] = await Promise.all([empreinte, copie]);
  const gardees = c?.series || {};
  const parSerie = new Map();
  const aLire = [];
  for (const id of ids) {
    const h = v?.[id]?.h, g = gardees[id];
    if (h && g?.h === h && Array.isArray(g.cards)) parSerie.set(id, g.cards.filter((k) => k && k.set_id === id));
    else aLire.push(id);
  }
  if (aLire.length) {
    const connu = !!v && aLire.every((id) => Number.isFinite(Number(v[id]?.n)));
    const total = connu ? aLire.reduce((a, id) => a + Number(v[id].n), 0) : null;
    const rows = total === 0 ? [] : await lireToutes((o) => sb.from('hg_cards').select(CARD_COLS, o)
      .eq('active', true).in('set_id', aLire).order('number').order('id'), { total });
    for (const id of aLire) parSerie.set(id, []);
    for (const k of rows) parSerie.get(k.set_id)?.push(k);
  }
  // Copie remise à jour si une série a été relue, ou si une série gardée n'est plus ouverte (elle en sort).
  if (garder && v && (aLire.length || Object.keys(gardees).some((id) => !parSerie.has(id)))) {
    const series = {};
    for (const id of ids) if (v[id]?.h) series[id] = { h: v[id].h, cards: parSerie.get(id) };
    ecrireCopie(uid, series);
  }
  const vues = new Set();
  return [...parSerie.values()].flat().filter((k) => !vues.has(k.id) && vues.add(k.id)).sort(ordre);
}
