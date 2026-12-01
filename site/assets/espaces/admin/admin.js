// ===== Humane Gang — administration (point d'entrée) =====
// Coquille (rail, colonnes, routage) : admin/shell.js. Chaque sous-section est montée à sa première visite (registerSub) ;
// les données partagées sont chargées ici, pour les seules sections permises. Les sections « Comptes », « Cartes » et les
// modules autonomes restent à leur place ; le reste est dans assets/js/admin/. Palette « Aller à… » : admin/palette.js.
// Accès : admin, ou Staff avec des permissions. Droits : admin/perms.js (source unique).
// Ce fichier ne fait que brancher : il relie chaque sous-section à son fournisseur (registerSub), charge les données
// nécessaires, puis démarre le routage. Le code des sections est dans leurs propres modules.
//
// Chargement à la demande (admin/chargement.js) : seul ce qui sert dès l'ouverture est importé ici en statique (coquille,
// plateau et pages de lieu, palette, compteurs et « À faire », temps réel, données partagées). Le module de chaque section
// est importé à sa première visite (lien, palette ou adresse #lieu/sous-section) : `chargeur(() => import('./x.js'))`,
// puis `differee` ou `deleguer` pour registerSub. Les import() restent LITTÉRAUX : la construction (outils/build) en fait
// des morceaux séparés. Une section dont le module ne se charge pas affiche un message et « Recharger la page ».
// Les rafraîchissements venus d'ailleurs (temps réel, Comptes) ne touchent une section que si son module est chargé
// (`c.mod?.…`) : sinon elle est dessinée à jour à sa première visite.
import { initPage, $, toast, errMsg, hasPerm, getCachedPerms } from '../../commun/core.js';
import { S, pseudoOf } from './state.js';
import { sectionError } from './common.js';
import { loadMembers, loadInvites, loadEditionDetails, loadBadges, loadIdeas, loadSupport, ensureMembers, ensureInvites, ensureSS, ensureBadges, ensureIdeas, ensureSupport, safe } from './loaders.js';
import { loadCounts, refreshCounts, countTables } from './counts.js';
import './todos.js'; // « À faire » des 7 lieux (registerTodo, admin/lieux.js)
import { canSection, anySection, applyPanelAccess, lieuOf } from './perms.js';
import { initLive, onTableChange } from './live.js';
import { initShell, registerSub, startShell, navigate, setActions } from './shell.js';
import { setupPalette } from './palette.js';
import { chargeur, differee, deleguer } from './chargement.js';

/* ---------- Modules des sections (importés à la première visite) ---------- */
// Un chargeur par module ; les sous-sections qui partagent un module partagent son chargeur (un seul import).
// Plusieurs modules d'une même section sont réunis par Promise.all, sous des noms courts.
const comptes = chargeur(() => Promise.all([import('./admin-accounts.js'), import('./admin-ghosts.js'), import('./comptes/state.js')])
  .then(([acc, ghosts, etat]) => ({ acc, ghosts, A: etat.A })));
const acces = chargeur(() => import('./admin-access.js'));
const invitations = chargeur(() => Promise.all([import('./invites.js'), import('./admin-invite-links.js')])
  .then(([inv, liens]) => ({ inv, liens })));
const badges = chargeur(() => import('./badges.js'));
const evenements = chargeur(() => import('./admin-events.js'));
const secretSanta = chargeur(() => Promise.all([import('./ss-render.js'), import('./ss-events.js')])
  .then(([rendu, ev]) => ({ rendu, ev })));
const sorties = chargeur(() => import('./sorties/index.js'));
const souvenirs = chargeur(() => import('./souvenirs/index.js'));
const cartes = chargeur(() => Promise.all([import('./admin-cards.js'), import('./cartes/economy.js')])
  .then(([cards, econ]) => ({ cards, econ })));
const idees = chargeur(() => import('./ideas.js'));
const assistance = chargeur(() => import('./support.js'));
const journal = chargeur(() => import('./admin-log.js'));
const staff = chargeur(() => import('./admin-staff.js'));
const messagerie = chargeur(() => import('./admin-messages.js'));
const reglages = chargeur(() => import('./reglages/view.js'));

// Sous-sections simples (modules autonomes) : un module, sa fonction de montage, la racine où il se monte. url : l'import()
// LITTÉRAL du module. Deux sous-sections d'un même module (admin-social.js, admin-jeux.js…) l'importent chacune : le
// navigateur ne le charge et ne l'exécute qu'une fois. Une fonction de montage absente affiche le message d'erreur de la
// coquille à la visite (avant le chargement à la demande, la sous-section était retirée du panel au démarrage).
const SIMPLES = [
  { sub: 'secrets', url: () => import('./admin-eggs.js'), fn: 'mountEggsSection', root: '#eggs-root' },   // Autres jeux › Secrets (hg_settings.eggs)
  { sub: 'arcade', url: () => import('./admin-arcade.js'), fn: 'mountArcadeSection', root: '#arcade-root' }, // Arcade des pages 404 (hg_arcade_admin_board)
  { sub: 'modeles-reponse', url: () => import('./admin-modeles-reponse.js'), fn: 'mountModelesReponseSection', root: '#modeles-reponse-root' }, // La Poste › Modèles de réponse (migration 194)
  { sub: 'fil', url: () => import('./admin-fil.js'), fn: 'mountFilSection', root: '#fil-root' },         // La Poste › Fil d'activité (hg_activity)
  { sub: 'champs', url: () => import('./admin-champs.js'), fn: 'mountChampsSection', root: '#champs-root' }, // La Place › Champs du profil (profile_fields)
  { sub: 'geoguessr', url: () => import('./admin-jeux.js'), fn: 'mountGeoSection', root: '#geo-admin-root' },          // Autres jeux › GeoGuessr (migration 083)
  { sub: 'citations', url: () => import('./admin-jeux.js'), fn: 'mountCitationsSection', root: '#citations-admin-root' }, // Autres jeux › Citations « Qui a dit ça ? »
  { sub: 'preuves', url: () => import('./admin-proofs.js'), fn: 'mountProofsSection', root: '#proofs-root' },          // Autres jeux › Preuves de quêtes (J11)
  { sub: 'arene', url: () => import('./admin-bataille.js'), fn: 'mountBatailleSection', root: '#bataille-root' },      // Le jeu de cartes › Arène (J15)
  { sub: 'gestion', url: () => import('./admin-gestion.js'), fn: 'mountGestionSection', root: '#gestion-root' },       // Le jeu de cartes › Gestion globale (Give, résumé, derniers gives)
  { sub: 'social', url: () => import('./admin-social.js'), fn: 'mountSocialSection', root: '#social-root' },           // La Place › Vie sociale (hg_settings.social, migration 090)
  { sub: 'parrainage', url: () => import('./admin-social.js'), fn: 'mountParrainageSection', root: '#parrainage-root' },     // La Place › Entraide › Parrainage (idée P8)
  { sub: 'competences', url: () => import('./admin-social.js'), fn: 'mountCompetencesSection', root: '#competences-root' }, // La Place › Entraide › Compétences (idée P7)
  { sub: 'accueil', url: () => import('./admin-social.js'), fn: 'mountAccueilSection', root: '#accueil-root' },             // La Place › Accueil des membres (idées P9, P6)
  { sub: 'erreurs', url: () => import('./admin-errors.js'), fn: 'mountErrorsSection', root: '#errors-root' },  // La Mairie › Erreurs du site (hg_client_errors, A9)
  { sub: 'entretien', url: () => import('./admin-entretien.js'), fn: 'mountEntretienSection', root: '#entretien-root' }, // La Mairie › Technique › Entretien (migration 192)
  { sub: 'archives', url: () => import('./admin-archive.js'), fn: 'mountArchiveSection', root: '#archives-root' }, // La Mairie › Archives (fonction hg-archive, A8)
  { sub: 'loup-garou', url: () => import('./admin-loup-garou.js'), fn: 'mountLoupGarouSection', root: '#loup-garou-root' }, // La Fête foraine › Loup-Garou (administrateur)
  { sub: 'uno', url: () => import('./admin-uno.js'), fn: 'mountUnoSection', root: '#uno-root' },             // La Fête foraine › Uno (administrateur)
  { sub: 'nom-de-code', url: () => import('./admin-ndc.js'), fn: 'mountNdcSection', root: '#nom-de-code-root' }, // La Fête foraine › Codenames (administrateur)
  { sub: 'duels', url: () => import('./admin-duels.js'), fn: 'mountDuelsSection', root: '#duels-root' },     // La Fête foraine › Duels : Puissance 4, Morpion, Mastermind… (administrateur)
  { sub: 'plateaux', url: () => import('./admin-plateaux.js'), fn: 'mountPlateauxSection', root: '#plateaux-root' }, // La Fête foraine › Jeux de plateau (administrateur)
  { sub: 'rdv', url: () => import('./admin-vd.js'), fn: 'mountRdvSection', root: '#rdv-root' },              // La Fête foraine › Calendrier et cinéma (idées V8, V9)
  { sub: 'commandes', url: () => import('./admin-vd.js'), fn: 'mountCommandesSection', root: '#commandes-root' }, // La Poste › Commandes slash (idée D3)
  { sub: 'roles', url: () => import('./admin-roles.js'), fn: 'mountRolesSection', root: '#roles-root' },     // La Place › Rôles (migration 103)
  { sub: 'membres-irl', url: () => import('./admin-roles.js'), fn: 'mountMembresIrlSection', root: '#membres-irl-root' }, // Le Camp IRL › Membres IRL (migration 103)
];

// Démarrage : l'identité (et les droits) sont lus d'abord ; le reste suit.
const me = await initPage({ auth: 'admin' });
applyPanelAccess();
const has = canSection;
initShell({ me }); // rail et colonnes tout de suite ; le routage démarre quand les données sont chargées
setupPalette();    // « Aller à… » (Ctrl/Cmd+K, bouton du rail)

/* ---------- Actions rapides du plateau (hg:quick : Give, enchère, drop ; admin/quick.js) ---------- */
// admin/quick.js et ce qu'il emporte (cartes, visuels) se chargent au premier clic. Le plateau envoie « hg:quick » ; avec le
// droit « cartes », le clic est retenu (preventDefault) le temps du chargement, puis l'événement est renvoyé à quick.js,
// qui ouvre sa fenêtre. Sans le droit, rien n'est retenu : le bouton suit son lien (même repli que quick.js).
// Sa feuille (admin-quick.css) est posée dès le démarrage, au même rang qu'avant : le panier du don (give-panier.js :
// Gestion globale, tiroir de don, enchères) se sert aussi de ses classes qk-*. initQuick ne l'ajoute pas une seconde fois.
{
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = new URL('./admin-quick.css', import.meta.url).href;
  l.dataset.qkCss = '';
  document.head.append(l);
}
const QUICK = new Set(['give', 'enchere', 'drop']);
let quickPret = false;   // quick.js chargé : il écoute lui-même « hg:quick »
let quickP = null;       // chargement en cours
document.addEventListener('hg:quick', (e) => {
  if (quickPret) return;
  const action = e?.detail?.action;
  if (!QUICK.has(action) || !hasPerm('cartes', getCachedPerms())) return;
  e.preventDefault();
  if (quickP) return; // un seul chargement ; un second clic pendant l'attente est ignoré
  quickP = import('./quick.js')
    .then((m) => {
      m.initQuick();
      quickPret = true;
      document.dispatchEvent(new CustomEvent('hg:quick', { detail: { action }, cancelable: true }));
    })
    .catch((err) => {
      console.error('[panel] actions rapides indisponibles :', err);
      toast('Cette action n’a pas pu se charger. Recharge la page.', 'error');
    })
    .finally(() => { quickP = null; });
});

/* ---------- Comptes : fiche complète de chaque membre (initialisée à la première visite d'une sous-section qui en a besoin) ---------- */
// Promesse de l'initialisation des comptes : créée une seule fois (refaite seulement après un échec).
let accountsP = null;
/** Charge le module Comptes et l'initialise si la personne y a droit, une seule fois. Renvoie la promesse, ou undefined. */
function ensureAccounts() {
  if (!accountsP && has('comptes')) {
    accountsP = comptes.charger().then((m) => loadAccountsPanel(m.acc)).catch((e) => { accountsP = null; throw e; });
  }
  return accountsP ?? undefined;
}
/**
 * Lance le module Comptes. Après une modification, resynchronise les autres sections concernées
 * (membres, badges, Secret Santa, idées, assistance, statistiques) : celles dont le module est chargé sont redessinées,
 * les autres le seront à leur première visite.
 * @param {object} acc Module admin-accounts.js.
 */
function loadAccountsPanel(acc) {
  // Après une modification, on resynchronise les autres sections.
  return acc.initAccounts({
    me,
    onChange: async (kind) => {
      if (kind === 'members') {
        await acc.refreshAccounts();
        if (has('membres')) acces.mod?.refreshAccessSection();
        await loadMembers();
        invitations.mod?.inv.renderInvites();
        invitations.mod?.liens.refreshInviteLinks();
        badges.mod?.renderBadges();
        if (S.ssLoaded) secretSanta.mod?.rendu.renderSS();
        idees.mod?.renderIdeas();
        assistance.mod?.renderSupport();
        refreshCounts();
      }
      if (kind === 'badges') { await loadBadges(); badges.mod?.renderBadges(); }
      if (kind === 'ss') { await loadEditionDetails(); if (S.ssLoaded) secretSanta.mod?.rendu.renderSS(); refreshCounts(); }
      if (kind === 'ideas') { await loadIdeas(); idees.mod?.renderIdeas(); refreshCounts(); }
      if (kind === 'support') { await loadSupport(); assistance.mod?.renderSupport(); refreshCounts(); }
    },
  });
}
// Fournisseur `open` de Comptes : adresse #place/comptes/<id>[/<onglet>] ; sans identifiant, la zone principale est vide.
// Comptes inscrits et fantômes sont dans la même liste : un fantôme s'ouvre sur sa fiche (code, liaison), sauf avec un onglet.
// #place/comptes/nouveau ouvre le tiroir de création d'un fantôme (adresse transitoire).
/**
 * Affiche une fiche membre (ou la zone vide, ou le tiroir de création d'un fantôme) selon l'adresse.
 * @param {{acc: object, ghosts: object, A: object}} m Modules de Comptes (chargés).
 * @param {{id?: string, tab?: string}} route Segments de l'adresse.
 */
async function openFicheRoute(m, { id, tab }) {
  if (id === 'nouveau') { location.hash = '#place/comptes'; m.ghosts.openNewGhostDrawer(); return; }
  if (!id) { setActions(m.ghosts.ghostZoneActions(null)); m.acc.emptyDetail(); return; } // #place/comptes : la zone principale invite à choisir dans la liste
  await ensureAccounts();
  await m.ghosts.ensureGhosts();
  const acc = m.A.accounts.find((a) => a.id === id);
  if (!acc) { toast('Compte introuvable.', 'error'); navigate('place/comptes'); return; }
  setActions(m.ghosts.ghostZoneActions(acc.is_ghost ? null : id));
  if (acc.is_ghost && !tab) { m.acc.showGhostFiche(id); return; }
  m.acc.showAccount(id, tab);
}

/* ---------- Sous-sections : module chargé et section montée à la première visite ---------- */
// Chaque registerSub relie une adresse (lieu/sous-section) à ses fonctions : main (montage unique),
// open (à chaque visite), list (colonne 2), info (panneau de droite). Voir l'API en tête de admin/shell.js.
// Avec differee (admin/chargement.js), chaque fonction reçoit d'abord le module chargé.
// Plateau (#plateau) : contenu par défaut dans admin/lieux.js (renderPlateau) ; les compteurs sont chargés plus bas (loadCounts).
// Lieux : chaque sous-section est enregistrée par son identifiant (regSub, lieu déduit de LIEUX).
// Enregistrement d'une sous-section par son identifiant : le lieu est celui de LIEUX (admin/perms.js).
const regSub = (sub, provider) => registerSub(`${lieuOf(sub)}/${sub}`, provider);
/** Sous-section simple : le module (importer) monte sa section dans `racine` avec sa fonction `fn`. */
const seul = (importer, fn, racine) => differee(chargeur(importer), { main: (m) => m[fn]($(racine)) });
for (const s of SIMPLES) regSub(s.sub, seul(s.url, s.fn, s.root)); // modules autonomes (liste en tête de fichier)

regSub('journal', differee(journal, { main: (m) => m.mountLogSection($('#log-root')), open: (m, el, r) => m.openLog(el, r), list: (m, el) => m.listLog(el) }));
regSub('staff', differee(staff, { // administrateur seulement
  main: (m) => m.mountStaffSection($('#staff-root')),
  open: (m, el, r) => m.openStaff(el, r),
  list: (m, el) => m.listStaff(el),
  info: (m, el) => m.infoStaff(el),
}));
// Membres
regSub('comptes', differee(comptes, {
  main: () => ensureAccounts(),
  list: (m, el) => m.acc.mountAccountsList(el),
  open: (m, _el, r) => openFicheRoute(m, r),
  info: (m, el) => m.acc.mountAccountsInfo(el),
}));
// Invitations (section #membres) : codes (invites.js : recherche, liste, tiroir) et liens (admin-invite-links.js).
regSub('invitations', differee(invitations, {
  main: (m) => {
    m.inv.bindInvites(me);
    m.inv.renderInvites();
    return m.liens.mountInviteLinks($('#links-root'), { me, pseudoOf, onChange: async () => { await loadInvites(); m.inv.renderInvites(); refreshCounts(); } });
  },
  open: (m) => setActions(m.inv.inviteActions()), // « + Nouveau code » et « + Nouveau lien » (tiroirs)
}));
// Accès aux pages : une section, deux parties (Pages, Matrice membres × pages). La puce de vue de la section reste.
/** Affiche la vue `view` (pages | matrice) ; sans setAccessView, clique la puce de vue de la section. */
const accessView = (m, view) => {
  if (typeof m.setAccessView === 'function') m.setAccessView(view);
  else document.querySelector(`#access-root [data-pa-view="${view}"][aria-pressed="false"]`)?.click();
};
for (const [sub, view] of [['acces', 'pages'], ['acces-matrice', 'matrice']]) {
  regSub(sub, differee(acces, {
    group: 'acces',
    main: (m) => {
      ensureAccounts()?.catch((e) => console.error('[panel] comptes', e));
      m.mountAccessSection($('#access-root'), { openMember: (uid) => navigate(`place/comptes/${uid}/acces`) });
    },
    open: (m) => { accessView(m, view); setActions(m.accessActions()); },
  }));
}
// IRL (sorties, souvenirs, Secret Santa ; Membres IRL : SIMPLES)
regSub('sorties', differee(sorties, {
  main: (m) => m.mountSortiesSection($('#sorties-root'), { me }),
  open: (m, el, r) => m.openSortie(r),
  list: (m, el) => m.listSorties(el),
  info: (m, el) => m.infoSorties(el),
}));
regSub('souvenirs', differee(souvenirs, {
  main: (m) => m.mountSouvenirsSection($('#souvenirs-root'), { me }),
  open: (m, el, r) => m.openSouvenirs(r),
  list: (m, el) => m.listSouvenirs(el),
}));
// Secret Santa : écouteurs (ss-events.js) branchés au premier montage, puis le fournisseur de ss-render.js.
regSub('secret-santa', differee(secretSanta, {
  main: (m, el) => { m.ev.bindSecretSanta(); return m.rendu.ssSub.main(el); },
  list: (m, el) => m.rendu.ssSub.list(el),
  open: (m, el, r) => m.rendu.ssSub.open(el, r),
}));
// Événements : le fournisseur est créé une seule fois, au premier montage.
let eventsProv = null;
regSub('evenements', deleguer(evenements, (m) => (eventsProv ??= m.eventsSub({
  onBadgesChange: async () => { await loadBadges(); badges.mod?.renderBadges(); },
})), { list: true }));
// Badges (Membres) : une section, trois parties (Catalogue, Attribution, Critères automatiques). « + Nouveau badge » : Catalogue
// seulement (ou partout si la section ne sait pas encore se découper). Au premier montage : écouteurs, grille, critères.
for (const [sub, part] of [['badges', 'catalogue'], ['badges-attribution', 'attribution'], ['badges-criteres', 'criteres']]) {
  regSub(sub, differee(badges, {
    group: 'badges',
    main: (m, el) => { m.bindBadges(); m.renderBadges(); return m.badgesSub.main(el); },
    open: (m, el, r) => {
      const split = typeof m.showBadgesPart === 'function';
      if (split) m.showBadgesPart(part);
      if (!split || part === 'catalogue') m.badgesSub.open?.(el, r);
    },
  }));
}
// Le jeu de cartes : une seule section (#fabrique) montée une fois ; chaque partie est une sous-section qui ouvre son onglet.
const cardsGroup = { group: 'cartes', main: (m) => m.cards.mountCardsSection($('#cards-root'), { tabs: false }) };
for (const tab of ['series', 'cartes', 'boosters', 'quetes', 'stats', 'echanges', 'codes', 'recettes', 'encheres']) {
  regSub(tab, differee(cartes, { ...cardsGroup, open: (m) => m.cards.openCardsTab(tab) }));
}
// Économie : un seul formulaire (un enregistrement), quatre parties. La partie est choisie avant d'ouvrir l'onglet
// (econPanel l'applique au rendu) ; sans showEconPart, l'onglet montre tout le formulaire.
for (const [sub, part] of [['economie', 'paillettes'], ['tirage', 'tirage'], ['recyclage', 'recyclage'], ['limites', 'limites']]) {
  regSub(sub, differee(cartes, { ...cardsGroup, open: (m) => { m.econ.showEconPart?.(part); m.cards.openCardsTab('economie'); } }));
}
// Joueurs : liste en colonne 2 ; le membre choisi est dans l'adresse (#fabrique/joueurs/<id>).
regSub('joueurs', differee(cartes, { ...cardsGroup, list: (m, el) => m.cards.mountPlayersList(el), open: (m, _el, { id }) => m.cards.openCardsTab('joueurs', id) }));
// Rendez-vous saisonniers (migration 096) : une section, trois parties.
const saisons = chargeur(() => import('./admin-saisons.js'));
for (const [sub, part] of [['avent', 'avent'], ['saison-worlds', 'worlds'], ['anniv-gang', 'anniv']]) {
  regSub(sub, differee(saisons, { group: 'saisons', main: (m) => m.mountSaisonsSection($('#saisons-root')), open: (m) => m.showSaisonsPart(part) }));
}
regSub('drops', differee(cartes, { main: (m) => m.cards.mountDropsSection($('#drops-root')) })); // drops : un tirage manuel, les premiers qui cliquent
// Idées C13/C15 (cagnotte, bulletin) et C17 (cartes Champions)
regSub('cagnotte', seul(() => import('./cartes/pots.js'), 'mountPotsSection', '#pots-root'));
regSub('champions', seul(() => import('./cartes/champions.js'), 'mountChampionsSection', '#champions-root'));
regSub('defis', seul(() => import('./admin-challenges.js'), 'mountChallengesSection', '#challenges-root'));
// Challenges de la semaine (migration 218, administrateur) : liste, ou fiche de suivi avec #fabrique/challenges/<id>
regSub('challenges', differee(chargeur(() => import('./admin-wch.js')), { main: (m) => m.mountWchSection($('#wch-root')), open: (m, _el, { id }) => m.openWch(id) }));
// questions du gang : un onglet réponses et statistiques ; #fete/questions/jour ouvre l'onglet « Question du jour » (Programmation)
regSub('questions', differee(chargeur(() => import('./admin-quiz.js')), {
  main: (m) => m.mountQuizSection($('#quiz-root')),
  open: (_m, _el, { id }) => { if (id === 'jour') $('#adq-tab-j')?.click(); },
}));
regSub('sutom', seul(() => import('./admin-sutom.js'), 'mountSutomSection', '#sutom-root')); // Sutom du gang (J8) : banque de mots, programmation
// #fete/framed-heardle/heardle (ou /framed) choisit le jeu affiché (liens de la page Programmation)
regSub('framed-heardle', differee(chargeur(() => import('./admin-jeux-medias.js')), {
  main: (m) => m.mountJeuxMediasSection($('#jeux-medias-root')),
  open: (_m, _el, { id }) => { if (id) document.querySelector(`#jeux-medias-root [data-part="${CSS.escape(id)}"]`)?.click(); },
}));
// Pilotage › Assistance (demandes, idées, messagerie, fil)
regSub('assistance', deleguer(assistance, (m) => m.supportSub, { list: true, info: true })); // liste en colonne 2, détail et fiche rapide
regSub('idees', deleguer(idees, (m) => m.ideasSub, { list: true }));
regSub('messagerie', differee(messagerie, {
  main: (m, el) => { el.dataset.fill = ''; m.mountMessagesSection($('#messages-root')); },
  open: (m, el, r) => m.openMessages(el, r), list: (m, el) => m.listMessages(el), // liste en colonne 2, lecture dans la zone (createThread en lecture seule)
}));
regSub('bot', seul(() => import('./admin-bot.js'), 'mountBotSection', '#bot-root'));
// Pilotage › Site (Réglages du site)
// Réglages du site : une section, cinq parties (identité, textes, menu, état du site : un seul formulaire ; clés avancées :
// la liste brute de hg_settings, route d'origine #mairie/reglages). « + Nouvelle clé » : partie Clés avancées seulement.
for (const [sub, part] of [['identite', 'identite'], ['textes', 'textes'], ['menu', 'menu'], ['etat', 'etat'], ['reglages', 'cles']]) {
  regSub(sub, differee(reglages, {
    group: 'reglages',
    main: (m) => m.mountReglagesSection($('#reglages-root')),
    open: (m) => {
      if (typeof m.showReglagesPart !== 'function') { setActions(m.reglagesActions()); return; } // section entière
      m.showReglagesPart(part);
      setActions(part === 'cles' ? m.reglagesActions() : []);
    },
  }));
}
// Idées A2, A3, A4 (migration 092) : sous-sections livrées comme fournisseurs complets ({ main, open }).
// Réorganisation (migration 103) : les routes suivent les nouveaux domaines.
registerSub('mairie/planning', deleguer(chargeur(() => import('./planning.js')), (m) => m.planningSub));            // La Mairie › Planning
registerSub('fete/programmation', deleguer(chargeur(() => import('./admin-programme.js')), (m) => m.programmeSub)); // La Fête foraine › Jeux › Programmation (migration 183)
registerSub('place/relance', deleguer(chargeur(() => import('./comptes/remind.js')), (m) => m.remindSub));         // La Place du gang › À relancer
registerSub('fete/mes-jeux', deleguer(chargeur(() => import('./admin-mj.js')), (m) => m.mjSub));                   // La Fête foraine › Mes jeux
regSub('theme', differee(chargeur(() => import('./admin-themes.js')), { main: (m) => m.mountThemesSection($('#theme-root')), open: (m) => setActions(m.themeActions()) }));

/* ---------- Démarrage : seulement les données partagées des sections permises (chaque donnée se charge une fois) ---------- */
// Les réglages du bot et du thème se chargent avec leur section (admin-bot.js, admin-themes.js).
// Ces données servent aux compteurs, à la palette et aux sections ; les sections elles-mêmes les dessinent à leur montage.
const needMembers = anySection('comptes', 'membres', 'secret-santa', 'badges', 'idees', 'assistance', 'messagerie');
const needSS = has('secret-santa');
const needBadges = anySection('badges', 'evenements', 'comptes', 'membres');
// Chargement en parallèle. Une erreur n'arrête pas le démarrage : elle s'affiche dans la section concernée.
await Promise.all([
  needMembers ? safe(ensureMembers, (e) => toast(`Membres : ${errMsg(e)}`, 'error')) : null,
  has('membres') ? safe(ensureInvites, (e) => { $('#invite-list').innerHTML = sectionError(e); }) : null,
  needSS ? safe(ensureSS, (e) => { $('#ss-root').innerHTML = sectionError(e); }) : null,
  needBadges ? safe(ensureBadges, (e) => { $('#badge-grid').innerHTML = sectionError(e); }) : null,
  has('idees') ? safe(ensureIdeas, (e) => { $('#ideas-root').innerHTML = sectionError(e); }) : null,
  has('assistance') ? safe(ensureSupport, (e) => { $('#support-root').innerHTML = sectionError(e); }) : null,
]);

// Compteurs ; le routage démarre ensuite.
await loadCounts(); // compteurs « à traiter » (plateau) : échanges, alertes économie, demandes, idées
startShell();
if (has('erreurs')) import('./admin-errors.js').then((m) => m.countNewErrors()).catch(() => {}); // compteur du rail (A9)
// Temps réel : Boîte à idées, Assistance et Secret Santa sont redessinées si leur module est chargé (sinon à leur
// première visite, avec les données rechargées par live.js).
if (has('idees')) onTableChange('idees', ['hg_ideas'], () => idees.mod?.renderIdeas());
if (has('assistance')) onTableChange('assistance', ['hg_support', 'hg_support_replies'], () => assistance.mod?.renderSupport());
if (has('secret-santa')) onTableChange('secret-santa', ['hg_ss_participants'], () => { if (S.ssLoaded) secretSanta.mod?.rendu.renderSS(); });
initLive(); // temps réel du panel (voyant, compteurs, sections) ; sans effet si indisponible
if (countTables().length) onTableChange('plateau', countTables(), loadCounts); // compteurs du plateau (échanges, journal)
