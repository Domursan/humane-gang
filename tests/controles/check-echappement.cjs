// Contrôle d'échappement des gabarits HTML du site (site/assets/, fichiers .js et .mjs).
// Un gabarit HTML est un modèle de chaîne (backticks) qui contient une balise (`<div …`, `</li>`), ou qui est écrit
// dans innerHTML, outerHTML ou insertAdjacentHTML sur la même ligne. Dans un tel gabarit, une interpolation
// `${…}` dont l'expression lit un champ de texte libre (pseudo, title, body, text, name, nom, titre, message,
// description, label) doit passer par esc() : sinon une valeur saisie par un membre (ou une annonce) peut injecter du
// HTML. Le champ compte qu'il soit lu comme propriété (`${p.pseudo}`) ou comme variable nue (`${nom}`, `${label}`) :
// une variable nue peut aussi contenir un pseudo ou un texte saisi. Ne comptent pas : un appel (`label(…)`), une clé
// d'objet (`{ nom: … }`), ni un mot écrit dans une chaîne fixe entre guillemets de l'expression (retirée avant le test).
// L'expression est considérée comme échappée dès qu'elle contient « esc( » ; une interpolation qui contient un
// autre gabarit est contrôlée à part (ce gabarit-là est lui-même analysé).
// Faux positifs : LISTE_BLANCHE ci-dessous (fichier, expression, raison). Une entrée « nu » (variable nue) ne couvre que
// l'interpolation exacte `${nom}` de ce fichier. Une ligne « // esc-ok: raison » juste au-dessus d'un gabarit
// l'exempte aussi.
// Sans analyse syntaxique complète : les expressions régulières (littéraux) ne sont pas interprétées ; les chaînes,
// commentaires et `${…}` imbriqués le sont.
//
// Lancer : node tests/controles/check-echappement.cjs   (ou ci.yml « Vérifications »)
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const ASSETS = path.join(ROOT, 'site', 'assets');

/**
 * Champs de texte libre à échapper dans un gabarit HTML : propriété (`.nom`) ou variable nue (`nom`), mais pas `$nom`,
 * `x_nom` ni un appel `nom(`. Les clés d'objet sont retirées avant (sansCles).
 */
const CHAMP = /(?:\.|^|[^\w.$])(pseudo|title|body|text|name|nom|titre|message|description|label)\b(?!\s*\()/;
/** Expression sans ses chaînes entre guillemets (un mot dans un texte fixe n'est pas un champ). */
const sansLitteraux = (e) => e.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''");
/**
 * Expression sans ses clés d'objet (`{ nom: …`, `, label: …`) : une clé n'est pas lue. Retirer la clé, plutôt que
 * d'ignorer tout mot suivi de « : », garde la branche « alors » d'un ternaire (`x ? p.nom : ''`), qui, elle, est écrite.
 */
const sansCles = (e) => e.replace(/([{,]\s*)[\w$]+\s*:/g, '$1');
/** Appels qui renvoient déjà du HTML sûr (leurs arguments sont échappés dans la fonction, convention « …Html() »). */
const RENVOIE_HTML = /\b\w*(Html|html|HTML)\s*\(/;
/** Écriture directe dans le DOM : le gabarit est la valeur affectée (ou l'argument de insertAdjacentHTML). */
const ECRIT_HTML = /(innerHTML|outerHTML)\s*\+?=\s*$|insertAdjacentHTML\([^,]*,\s*$/;

/**
 * Liste blanche : expressions qui ne sont pas des oublis. Chaque entrée : fichier (relatif à site/assets/), morceau
 * de l'expression (expr), ou variable nue (nu : seule l'interpolation exacte `${nu}` est couverte), et la raison.
 */
const LISTE_BLANCHE = [
  // Constantes du module, jamais saisies : libellés et décors fixes.
  { fichier: 'commun/core/search.js', expr: 'g.title', raison: 'GROUPS : titres fixes des sections de recherche' },
  { fichier: 'espaces/admin/admin-bot-regles.js', expr: 'grpHead(', raison: 'grpHead échappe lui-même le titre (esc(title)) ; titres fixes du module' },
  { fichier: 'commun/core/staff-dock.js', expr: 'r.label', raison: 'RACCOURCIS : libellés fixes' },
  { fichier: 'espaces/admin/admin-invite-links.js', expr: 'r.name', raison: 'clé fixe d\'une règle (INVITE_DEFAULTS)' },
  { fichier: 'espaces/admin/badges-criteres.js', expr: 'f.text', raison: 'booléen (type de champ), pas un texte' },
  { fichier: 'espaces/admin/cartes/boosters.js', expr: 'deco.body', raison: 'décor SVG fixe (themeDecor)' },
  { fichier: 'espaces/admin/visual-pick.js', expr: 'deco.body', raison: 'décor SVG fixe (themeDecor)' },
  { fichier: 'espaces/cartes/cartes.js', expr: 'deco.body', raison: 'décor SVG fixe (themeDecor)' },
  { fichier: 'espaces/cartes/enchere-lot.js', expr: 'deco.body', raison: 'décor SVG fixe (themeDecor)' },
  { fichier: 'espaces/admin/admin-saisons.js', expr: 't.name', raison: 'opt() échappe son libellé' },
  { fichier: 'espaces/admin/admin-saisons.js', expr: 'k.name', raison: 'opt() échappe son libellé' },
  { fichier: 'espaces/admin/cartes/list.js', expr: 'selField(', raison: 'selField() échappe chaque libellé' },
  { fichier: 'espaces/compte/profil-gaming.js', expr: 'j.nom', raison: 'booléen (case cochée), pas un texte' },
  { fichier: 'espaces/duels/vues/pfc.js', expr: 'g.nom', raison: 'GESTES : libellés fixes' },
  { fichier: 'espaces/irl/cine.js', expr: 'mine.body', raison: 'booléen dans un libellé fixe' },
  { fichier: 'espaces/jeux/nj-connexions.js', expr: 'g.titre', raison: 'bandeau() échappe g.titre et g.mots' },
  { fichier: 'espaces/jeux/simulateur.js', expr: 'd.name', raison: 'liste fixe d\'appareils du simulateur (outil de test)' },
  { fichier: 'espaces/loup-garou/vues/revelation.js', expr: 'c.label', raison: 'pastilleCamp() échappe le libellé' },
  { fichier: 'espaces/nom-de-code/vues/salle.js', expr: 'EQUIPES', raison: 'constante EQUIPES (noms fixes)' },
  { fichier: 'espaces/nom-de-code/vues/table.js', expr: 'EQUIPES', raison: 'constante EQUIPES (noms fixes)' },
  { fichier: 'espaces/duels/vues/accueil.js', expr: 'pseudo(', raison: 'pseudo() échappe le nom' },
  { fichier: 'espaces/duels/vues/stats.js', expr: 'pseudo(', raison: 'pseudo() échappe le nom' },

  // Variables nues (relevées depuis que CHAMP lit aussi `${nom}`, `${label}`…). Toutes vérifiées une à une.
  // Pictogramme lu dans une table fixe du module : le nom n'est qu'une clé.
  { fichier: 'commun/core/en-ligne.js', expr: 'PICTO[', raison: 'PICTO : tracés SVG fixes' },
  { fichier: 'commun/core/staff-dock.js', expr: 'PICTO[', raison: 'PICTO : tracés SVG fixes' },
  { fichier: 'espaces/admin/panel-icons.js', expr: 'ICON[', raison: 'ICON : tracés SVG fixes' },
  { fichier: 'espaces/loup-garou/ui.js', expr: 'ICONES[', raison: 'ICONES : tracés SVG fixes' },
  // Texte fixe du module, ou construit seulement à partir de nombres.
  { fichier: 'commun/spectateurs.js', nu: 'titre', raison: 'phrase fixe avec un nombre (« 3 membres regardent… »)' },
  { fichier: 'espaces/admin/admin-entretien.js', nu: 'titre', raison: 'en-tête HTML fixe de chaque carte' },
  { fichier: 'espaces/admin/admin-mj.js', nu: 'label', raison: 'stateOf() : libellés fixes (Annulée, Échec, Envoyée, Programmée)' },
  { fichier: 'espaces/admin/admin-quiz-stats.js', nu: 'label', raison: 'entete() : en-têtes de colonnes fixes' },
  { fichier: 'espaces/admin/cartes/view.js', nu: 'label', raison: 'TABS (constants.js) : libellés fixes' },
  { fichier: 'espaces/admin/list-tools.js', nu: 'message', raison: 'emptyHtml() : chaque appel passe un message fixe' },
  { fichier: 'espaces/admin/souvenirs/index.js', nu: 'label', raison: 'VIEWS : libellés fixes' },
  { fichier: 'espaces/cartes/cartes.js', nu: 'label', raison: 'TABS, TYPES_CARTE, VUES : libellés fixes ; bouton d\'achat : texte fixe ou pastilleHtml()' },
  { fichier: 'espaces/duels/vues/echecs.js', nu: 'nom', raison: '« Blancs » ou « Noirs »' },
  { fichier: 'espaces/duels/vues/fin.js', nu: 'titre', raison: 'en-tête HTML fixe de chaque bloc' },
  { fichier: 'espaces/duels/vues/quiestce.js', nu: 'titre', raison: 'GROUPES : titres fixes (ou « Autres »)' },
  { fichier: 'espaces/irl/cine.js', expr: 'hue(title)', raison: 'hue() renvoie un nombre (teinte 0-359)' },
  { fichier: 'espaces/irl/historique.js', nu: 'label', raison: 'libellé fixe (« Qui a offert à qui ? »)' },
  { fichier: 'espaces/irl/irl-history.js', nu: 'label', raison: 'tile() : chaque appel passe un libellé fixe ou des nombres' },
  { fichier: 'espaces/irl/irl.js', nu: 'label', raison: 'RSVP : libellés fixes' },
  { fichier: 'espaces/irl/secret-santa.js', nu: 'label', raison: 'STEPS : libellés fixes ; undo() : « envoyé » ou « reçu »' },
  { fichier: 'espaces/jeux/archives-jeux.js', expr: 'titre === \'Grilles passées\'', raison: 'comparaison : seules des phrases fixes sont écrites' },
  { fichier: 'espaces/jeux/classement-jeux.js', nu: 'titre', raison: 'titre fixe (« Classement… »)' },
  { fichier: 'espaces/loup-garou/vues/creer.js', nu: 'titre', raison: 'nombres de cartes ; champ() : titres fixes des durées' },
  { fichier: 'espaces/quiz/quiz.js', nu: 'label', raison: 'DIFF : libellés fixes' },
  { fichier: 'espaces/uno/vues/table.js', nu: 'nom', raison: 'COULEURS_ROUE : noms de couleur fixes' },
  // Nom de champ, clé ou identifiant fixe passé par le module (jamais un texte saisi).
  { fichier: 'espaces/admin/admin-entretien.js', nu: 'nom', raison: 'reessayer() : clés fixes (quotas, taches, regl)' },
  { fichier: 'espaces/admin/admin-invite-links.js', nu: 'name', raison: 'clés fixes du tiroir (lien_max_codes_defaut…)' },
  { fichier: 'espaces/admin/cartes/boosters.js', nu: 'name', raison: 'numField() : noms de champ fixes' },
  { fichier: 'espaces/admin/cartes/economy.js', nu: 'name', raison: 'fieldName() : clé fixe de ECON (constants.js)' },
  { fichier: 'espaces/cartes/cartes-champion.js', nu: 'name', raison: 'chipHtml() : noms de champ fixes' },
  { fichier: 'espaces/cartes/cartes-planche.js', nu: 'nom', raison: 'chip() : noms de champ fixes' },
  { fichier: 'espaces/cartes/cartes-propositions.js', nu: 'name', raison: 'swatches() : noms de champ fixes' },
  { fichier: 'espaces/cartes/cartes-recyclage.js', nu: 'nom', raison: 'chipHtml() : noms de champ fixes' },
  { fichier: 'espaces/duels/vues/creer.js', nu: 'nom', raison: 'choix() et interrupteur() : noms de champ fixes' },
  { fichier: 'espaces/jeux/devine.js', nu: 'label', raison: 'guessFormHtml() : libellé fixe à chaque appel' },
  { fichier: 'espaces/jeux/nj-motscroises.js', nu: 'titre', raison: 'colonne() : « Horizontalement » ou « Verticalement »' },
  { fichier: 'espaces/nom-de-code/vues/creer.js', nu: 'nom', raison: 'segments() et interrupteur() : noms de champ fixes' },
  { fichier: 'espaces/plateaux/jeux/shadow/table.js', nu: 'nom', raison: 'champSelect() : nom de champ fixe (cible)' },
  { fichier: 'espaces/quiz/quiz.js', nu: 'nom', raison: 'q-<id> : identifiant uuid de la question' },
  { fichier: 'espaces/uno/vues/creer.js', nu: 'nom', raison: 'segments() et interrupteur() : noms de champ fixes' },
  // Valeur déjà échappée plus haut, ou HTML fait par une fonction qui échappe.
  { fichier: 'espaces/admin/admin-bot-salons.js', nu: 'nom', raison: 'nom = esc(s.nom)' },
  { fichier: 'espaces/admin/admin-programme.js', nu: 'nom', raison: 'nom = esc(j.titre)' },
  { fichier: 'espaces/admin/give-panier.js', nu: 'nom', raison: 'retirer() : chaque appel passe esc(…)' },
  { fichier: 'espaces/duels/vues/p4.js', nu: 'nom', raison: '« Toi » ou nomJoueur() (échappe le pseudo)' },
  { fichier: 'espaces/duels/vues/pfc.js', nu: 'titre', raison: '« Toi », « Le robot » ou esc(pseudo)' },
  { fichier: 'espaces/jeux/en-direct.js', nu: 'nom', raison: 'nom = esc(d.nom)' },
  { fichier: 'espaces/jeux/mes-stats.js', nu: 'nom', raison: 'cellule HTML faite avec esc(info.titre)' },
  { fichier: 'espaces/jeux/nj-nerdle.js', nu: 'nom', raison: 'attribut fait avec esc(k) et LIBELLE (fixe)' },
  { fichier: 'espaces/jeux/reprendre.js', nu: 'nom', raison: 'nom = esc(p.nom)' },
  { fichier: 'espaces/loup-garou/vues/creer.js', nu: 'nom', raison: 'nom = esc(r.nom)' },
  { fichier: 'espaces/loup-garou/vues/stats.js', expr: 'avatar({', raison: 'avatar() passe par avatarHtml(), qui échappe' },
  { fichier: 'espaces/loup-garou/vues/stats.js', expr: 'pseudo({', raison: 'pseudo() échappe le nom' },
  { fichier: 'espaces/nom-de-code/vues/fin.js', nu: 'titre', raison: 'entete() : titre fait avec esc()' },
  { fichier: 'espaces/plateaux/jeux/catan/plateau.js', nu: 'nom', raison: 'balise <text> faite avec esc(res.nom)' },
  { fichier: 'espaces/plateaux/jeux/risk/table.js', nu: 'nom', raison: 'nom = esc(nomT(t))' },
  { fichier: 'espaces/uno/cartes.js', nu: 'nom', raison: 'nom = esc(nomCarte(c))' },
  // Contenu HTML voulu, assemblé plus haut (ses propres gabarits sont contrôlés à part).
  { fichier: 'espaces/admin/cartes/boosters.js', nu: 'body', raison: 'section() : HTML de l\'éditeur' },
  { fichier: 'espaces/admin/ui/list.js', nu: 'body', raison: 'HTML de la ligne (gabarit par défaut ou opts.render)' },
  { fichier: 'espaces/cartes/cartes-champion.js', nu: 'body', raison: 'HTML de l\'étape 2' },
  { fichier: 'espaces/cartes/cartes.js', nu: 'body', raison: 'HTML de la section (liste, grille ou message fixe)' },
  { fichier: 'espaces/compte/friendship.js', nu: 'body', raison: 'HTML des lignes' },
  { fichier: 'espaces/compte/social.js', nu: 'body', raison: 'openDialog() : contenu HTML déjà échappé par l\'appelant' },
  { fichier: 'espaces/irl/contenus-ui.js', nu: 'body', raison: 'formDialog() : HTML des champs, déjà échappé par l\'appelant' },
  { fichier: 'espaces/jeux/arene-v2.js', nu: 'body', raison: 'shell() : HTML de la vue' },
];

/** Tous les gabarits d'un fichier : { ligne, fixe (parties fixes), interpolations: [{ expr, ligne }], dansHtml }. */
function gabarits(src) {
  const out = [];
  const ligneDe = (i) => src.slice(0, i).split('\n').length;
  function finChaine(i, q) {
    i++;
    while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; i++; }
    return i + 1;
  }
  /** Lit du code JS jusqu'à la « } » fermante (profondeur 0). Renvoie l'indice de cette « } ». */
  function codeJusquA(i) {
    let profondeur = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === '"' || c === "'") { i = finChaine(i, c); continue; }
      if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) return src.length; continue; }
      if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 2; continue; }
      if (c === '`') { i = gabarit(i); continue; }
      if (c === '{') profondeur++;
      else if (c === '}') { if (profondeur === 0) return i; profondeur--; }
      i++;
    }
    return i;
  }
  /** Lit un gabarit commençant au backtick d'indice i ; renvoie l'indice après le backtick fermant. */
  function gabarit(i) {
    const debut = i;
    const avant = src.slice(src.lastIndexOf('\n', debut - 1) + 1, debut);
    const t = { ligne: ligneDe(debut), fixe: '', interpolations: [], dansHtml: ECRIT_HTML.test(avant) };
    i++;
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        const fin = codeJusquA(i + 2);
        t.interpolations.push({ expr: src.slice(i + 2, fin), ligne: ligneDe(i) });
        i = fin + 1;
        continue;
      }
      t.fixe += src[i];
      i++;
    }
    out.push(t);
    return i + 1;
  }
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") { i = finChaine(i, c); continue; }
    if (c === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 2; continue; }
    if (c === '`') { i = gabarit(i); continue; }
    i++;
  }
  return out;
}

/** Fichiers .js et .mjs d'un dossier, récursivement, hors vendor/ (bibliothèques tierces). */
function fichiers(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) { if (ent.name !== 'vendor') fichiers(p, out); } else if (/\.m?js$/.test(ent.name)) out.push(p);
  }
  return out;
}

const problemes = [];
let nbGabarits = 0;
for (const file of fichiers(ASSETS)) {
  const rel = path.relative(ASSETS, file).split(path.sep).join('/');
  const src = fs.readFileSync(file, 'utf8');
  const lignes = src.split('\n');
  for (const t of gabarits(src)) {
    const html = /<\/?[a-zA-Z][\w-]*[\s>/]/.test(t.fixe) || t.dansHtml;
    if (!html) continue;
    nbGabarits++;
    if (/\besc-ok\b/.test(lignes[t.ligne - 2] || '')) continue;
    for (const it of t.interpolations) {
      if (it.expr.includes('`') || it.expr.includes('esc(') || RENVOIE_HTML.test(it.expr)) continue;
      if (!CHAMP.test(sansCles(sansLitteraux(it.expr)))) continue;
      if (LISTE_BLANCHE.some((e) => e.fichier === rel && (e.nu ? it.expr.trim() === e.nu : it.expr.includes(e.expr)))) continue;
      problemes.push(`${rel}:${it.ligne} \${${it.expr.trim().slice(0, 90)}}`);
    }
  }
}

for (const p of problemes) console.log('ECHEC ' + p);
console.log(`\n${nbGabarits} gabarits HTML analysés, ${problemes.length} interpolation(s) sans esc()`);
process.exitCode = problemes.length ? 1 : 0;
