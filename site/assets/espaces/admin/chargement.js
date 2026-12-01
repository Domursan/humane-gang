// ===== Humane Gang — administration : sections chargées à la demande =====
// Le panel ne charge au démarrage que la coquille (plateau, pages de lieu, palette, compteurs, temps réel). Le code de
// chaque section est importé à sa première visite. Les feuilles de style restent dans admin.html (une seule feuille
// regroupée une fois publiée) : beaucoup sont partagées entre sections, et leur ordre compte.
//
//   const quiz = chargeur(() => import('./admin-quiz.js'));             // import() LITTÉRAL : la construction
//   registerSub('fete/questions', differee(quiz, {                       // (outils/build/construire.mjs) en fait un
//     main: (m, el) => m.mountQuizSection($('#quiz-root')),              // morceau séparé, chargé par son adresse
//     open: (m, el, route) => …,                                         // regroupée
//   }));
//
// chargeur(importer) : un module (ou plusieurs, réunis par l'importeur), importé une seule fois.
//   c.mod : le module une fois chargé (null avant) ; c.charger() : la promesse (un échec n'est pas gardé).
// differee(c, { group, main, open, list, info }) : fournisseur pour registerSub (admin/shell.js). Chaque fonction reçoit
//   d'abord le module chargé. Le module est chargé (load) avant que la coquille place la section : pendant l'import,
//   « Chargement… » occupe la zone. Si le module ne se charge pas (réseau coupé, site mis à jour entre-temps), un
//   message en français et un bouton « Recharger la page » s'affichent à la place ; main, open, list et info ne sont
//   alors pas appelés.
//   Une sous-section d'un groupe (group) partage le chargeur de ses voisines : le montage (main) reste unique.
// deleguer(c, prendre, { group, list, info }) : idem pour un module qui exporte déjà un fournisseur complet
//   ({ main, open, list?, info? }) ; prendre(m) le renvoie. list / info : vrais si le fournisseur en a (la coquille
//   doit le savoir avant le chargement, pour la mise en page).

/**
 * Chargeur d'un module de section : import unique, partagé par toutes les sous-sections qui en ont besoin.
 * @param {() => Promise<object>} importer Fonction qui fait l'import() (littéral, voir l'en-tête).
 * @returns {{mod: object|null, charger: () => Promise<object>}}
 */
export function chargeur(importer) {
  const c = { mod: null, p: null };
  c.charger = () => {
    c.p ??= importer()
      .then((m) => { c.mod = m; return m; })
      .catch((err) => { c.p = null; throw err; });
    return c.p;
  };
  return c;
}

/**
 * Affiche le message d'échec dans le conteneur du groupe (la section reste rangée hors de l'écran).
 * @param {HTMLElement} el Conteneur du groupe (admin/shell.js).
 * @param {Error} err
 */
function afficherEchec(el, err) {
  console.error('[panel] section indisponible :', err);
  const box = document.createElement('div');
  box.className = 'empty';
  box.setAttribute('role', 'alert');
  box.dataset.chargement = 'echec';
  box.innerHTML = '<p>Cette section n’a pas pu se charger : la connexion a peut-être été coupée, ou le site vient d’être mis à jour.</p>'
    + '<button class="btn btn-ghost btn-sm" type="button">Recharger la page</button>';
  box.querySelector('button').addEventListener('click', () => location.reload());
  el.append(box);
}

/**
 * Fonction `load` des fournisseurs (admin/shell.js) : charge le module avant que la section soit placée, avec un état
 * neutre (« Chargement… » dans le conteneur du groupe, vide à ce moment) le temps de l'import. La section est placée et
 * montée ensuite, d'un seul tenant, comme avant le chargement à la demande.
 * @param {{mod: object|null, charger: () => Promise<object>}} c
 * @param {HTMLElement} el Conteneur du groupe.
 * @returns {Promise<boolean>} Faux si le module n'a pas pu se charger (le message d'échec est alors affiché).
 */
async function chargerDans(c, el) {
  if (c.mod) return true;
  const attente = document.createElement('div');
  attente.className = 'empty';
  attente.setAttribute('role', 'status');
  attente.dataset.chargement = 'attente';
  attente.textContent = 'Chargement…';
  el.append(attente);
  el.setAttribute('aria-busy', 'true');
  try {
    await c.charger();
    return true;
  } catch (err) {
    afficherEchec(el, err);
    return false;
  } finally {
    attente.remove();
    el.removeAttribute('aria-busy');
  }
}

/**
 * Fournisseur de sous-section (registerSub) dont le module se charge à la première visite.
 * @param {{mod: object|null, charger: () => Promise<object>}} c Chargeur (voir chargeur).
 * @param {{group?: string, main?: Function, open?: Function, list?: Function|null, info?: Function|null}} f
 *   Fonctions de la sous-section ; chacune reçoit le module en premier argument, puis les arguments de la coquille.
 * @returns {object} Fournisseur { group?, load, main, open?, list?, info? }.
 */
export function differee(c, { group, main, open, list, info } = {}) {
  const p = {
    load: (el) => chargerDans(c, el),
    main: (el) => (c.mod ? main?.(c.mod, el) : undefined),
  };
  if (group) p.group = group;
  if (open) p.open = (el, r) => (c.mod ? open(c.mod, el, r) : undefined);
  if (list) p.list = (el) => (c.mod ? list(c.mod, el) : undefined);
  if (info) p.info = (el) => (c.mod ? info(c.mod, el) : undefined);
  return p;
}

/**
 * Fournisseur différé pour un module qui exporte un fournisseur complet ({ main, open, list?, info? }).
 * @param {{mod: object|null, charger: () => Promise<object>}} c Chargeur.
 * @param {(m: object) => object} prendre Renvoie le fournisseur à partir du module chargé.
 * @param {{group?: string, list?: boolean, info?: boolean}} [opts] list / info : le fournisseur a une liste, un panneau.
 */
export function deleguer(c, prendre, { group, list = false, info = false } = {}) {
  return differee(c, {
    group,
    main: (m, el) => prendre(m).main?.(el),
    open: (m, el, r) => prendre(m).open?.(el, r),
    list: list ? (m, el) => prendre(m).list?.(el) : null,
    info: info ? (m, el) => prendre(m).info?.(el) : null,
  });
}
