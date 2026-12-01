// =====================================================================
// Cartes admin : état partagé de la section (séries, cartes, comptes d'exemplaires, portefeuilles, échanges, onglet).
// Un seul objet C, lu et modifié par les autres fichiers de admin-cards/. Les index (…ById, comptes) sont
// reconstruits par data.js, partie par partie (refresh ciblé).
// Exporte : C (état), H (hook de rendu, branché par view.js).
// =====================================================================

/* ---------- État ---------- */
// État de la section. Les listes contiennent les lignes lues ; les Map servent à retrouver une ligne par son identifiant.
// Les exemplaires ne sont plus lus en entier : seulement leurs comptes (cpt, cptOwner) et ceux du membre affiché (own).
export const C = {
  root: null, panel: null, tab: 'series',
  sets: [], cards: [], wallets: [], trades: [], items: [], profiles: [], cfgRaw: {},
  setById: new Map(), cardById: new Map(), walletById: new Map(), byId: new Map(),
  cpt: new Map(), // carte -> { total (recyclés compris), vivants (en circulation), maxSerie (plus grand numéro donné) }
  cptOwner: new Map(), // membre -> exemplaires en circulation
  own: { uid: '', rows: null, err: '' }, // exemplaires en circulation du membre affiché dans « Joueurs » (lus à la demande)
  limitees: new Map(), // cartes limitées : identifiant -> { pris, restants } (hg_cartes_limitees : admin et Staff ne comptent pas)
  f: { set: '', rarity: '', family: '' }, identSet: '', playerId: '',
  q: { series: '', cartes: '' }, shown: 50, // recherche par liste ; nombre de cartes affichées (par lots de 50)
};

/** Hook de rendu, renseigné par view.js (évite un import circulaire). */
export const H = { render: () => {} };
