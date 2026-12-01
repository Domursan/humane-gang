// Vignettes des illustrations de cartes : fabrique les versions légères affichées dans les listes du jeu de cartes.
//
// Pourquoi : les illustrations font jusqu'à 500 px de côté (27 Ko en moyenne pour les .webp, jusqu'à 116 Ko) alors que
// les cartes des listes les montrent dans une fenêtre de 60 à 170 px. La grande carte (fenêtre zoom, détail : taille lg)
// garde l'original.
//
// Convention (lue par vignetteCarte() de site/assets/espaces/cartes/cartes-ui.js) :
//   original  site/assets/cartes/<série>/<nom>.<webp|png|jpg>
//   vignette  site/assets/cartes/<série>/min/<nom>.webp   (TAILLE px de côté au plus, webp qualité QUALITE)
// Une vignette n'est faite que si l'original dépasse TAILLE px de côté (les petites images pixel 192 × 128 en .png,
// qui pèsent moins d'un Ko, restent telles quelles) et si elle pèse au moins 20 % de moins que l'original.
// Les .svg ne sont jamais réduits. Un nom de fichier en double dans une série (001.png et 001.webp) est ignoré.
//
// Fichiers écrits :
//   - les vignettes (dossiers min/ créés au besoin ; vignettes orphelines retirées) ;
//   - site/assets/espaces/cartes/cartes-vignettes.js : la liste des vignettes disponibles, par série (plages de numéros),
//     reconstruite à chaque passage à partir des fichiers présents. Sans elle, le site garde l'original : une nouvelle
//     image sans vignette ne provoque donc aucune requête en erreur ;
//   - outils/images/vignettes-cartes.json (non publié) : empreinte de chaque original déjà traité, pour refaire la vignette
//     quand une image est remplacée à la même adresse (cas du rapatriement d'une image modifiée dans l'admin).
//
// Moteur : Chrome par Playwright (dépendance de tests/, rien d'autre à installer) : décodage, réduction de qualité
// « high » (createImageBitmap), puis canvas.toBlob('image/webp'). Le Chromium de Playwright est essayé d'abord,
// puis le Chrome installé sur le poste.
//
// Lancer (depuis la racine du dépôt, après `npm ci` dans tests/) :
//   node outils/images/vignettes-cartes.mjs              fait les vignettes manquantes ou périmées, met la liste à jour
//   node outils/images/vignettes-cartes.mjs --verifier   ne change rien ; liste ce qui manque (code de sortie 1 si besoin)
//   node outils/images/vignettes-cartes.mjs --tout       refait toutes les vignettes
//   node outils/images/vignettes-cartes.mjs --serie musiques,pays   refait seulement ces séries (la liste reste complète)
// Puis committer site/assets/cartes/*/min/, site/assets/espaces/cartes/cartes-vignettes.js et outils/images/vignettes-cartes.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ICI = path.dirname(fileURLToPath(import.meta.url));
const RACINE = path.resolve(ICI, '../..');
const CARTES = path.join(RACINE, 'site', 'assets', 'cartes');
const LISTE = path.join(RACINE, 'site', 'assets', 'espaces', 'cartes', 'cartes-vignettes.js');
const EMPREINTES = path.join(ICI, 'vignettes-cartes.json');

/** Côté maximal d'une vignette (px). Fenêtre d'une carte md de 180 px : 149 px de large, soit 298 px sur écran ×2. */
const TAILLE = 320;
/** Qualité webp (0 à 1). */
const QUALITE = 0.8;
/** Une vignette n'est gardée que si elle pèse au plus cette part de l'original. */
const GAIN_MIN = 0.8;
/** Nombre d'images envoyées à Chrome à chaque aller-retour (traitées l'une après l'autre dans la page). */
const LOT = 25;
/** Petite pause toutes les PAUSE_TOUS images, pour ne pas accaparer le poste (une seule instance de Chrome, une seule page). */
const PAUSE_TOUS = 50, PAUSE_MS = 300;
const EXT = /\.(webp|png|jpe?g)$/i;

const args = process.argv.slice(2);
const verifier = args.includes('--verifier');
const tout = args.includes('--tout');
const iSerie = args.indexOf('--serie');
const seulement = iSerie >= 0 ? new Set(String(args[iSerie + 1] || '').split(',').filter(Boolean)) : null;

/* ---------- Lecture des fichiers ---------- */

/** Taille d'une image lue dans son en-tête (png, webp), sans la décoder. null si inconnue (jpeg : décodée par Chrome). */
function dimensions(buf, ext) {
  try {
    if (ext === 'png') return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (ext === 'webp') {
      const f = buf.toString('ascii', 12, 16);
      if (f === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (f === 'VP8L') { const v = buf.readUInt32LE(21); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
      if (f === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
    }
  } catch { /* en-tête illisible */ }
  return null;
}

const empreinte = (buf) => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);
const cle = (serie, fichier) => `${serie}/${fichier}`;

/** Originaux de chaque série : [{ serie, nom, fichier, ext, abs }], doublons de nom écartés. */
function originaux() {
  const out = [];
  for (const serie of fs.readdirSync(CARTES).sort()) {
    const dossier = path.join(CARTES, serie);
    if (!fs.statSync(dossier).isDirectory()) continue;
    const vus = new Map();
    for (const fichier of fs.readdirSync(dossier).sort()) {
      if (!EXT.test(fichier)) continue;
      const abs = path.join(dossier, fichier);
      if (!fs.statSync(abs).isFile()) continue;
      const nom = fichier.replace(EXT, '');
      if (!/^[a-z0-9_-]+$/i.test(nom) || /^\d+-\d+$/.test(nom)) { console.warn(`  nom ignoré : ${serie}/${fichier}`); continue; }
      if (vus.has(nom)) { console.warn(`  nom en double, ignoré : ${serie}/${vus.get(nom)} et ${fichier}`); vus.set(nom, null); continue; }
      vus.set(nom, fichier);
      out.push({ serie, nom, fichier, ext: fichier.split('.').pop().toLowerCase(), abs });
    }
    // Doublons : aucun des deux n'a de vignette.
    for (let i = out.length - 1; i >= 0; i--) if (out[i].serie === serie && vus.get(out[i].nom) === null) out.splice(i, 1);
  }
  return out;
}

const fichierVignette = (o) => path.join(CARTES, o.serie, 'min', `${o.nom}.webp`);

/* ---------- Liste publiée (cartes-vignettes.js) ---------- */

/** Plages compactes « 1-197,200,a-b » à partir d'une liste de noms (numériques regroupés, autres noms tels quels). */
function plages(noms) {
  const nums = noms.filter((n) => /^\d+$/.test(n)).map(Number).sort((a, b) => a - b);
  const autres = noms.filter((n) => !/^\d+$/.test(n)).sort();
  const out = [];
  for (let i = 0; i < nums.length; i++) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
    out.push(i === j ? String(nums[i]) : `${nums[i]}-${nums[j]}`);
    i = j;
  }
  return [...out, ...autres].join(',');
}

/** Contenu de cartes-vignettes.js : séries triées, une ligne par série. */
function listeJs(parSerie) {
  const lignes = Object.keys(parSerie).sort().map((s) => `  '${s}': '${plages(parSerie[s])}',`);
  return `// Fichier produit par outils/images/vignettes-cartes.mjs : ne pas modifier à la main (relancer le script).
// Vignettes disponibles des illustrations de cartes : pour chaque série (dossier de site/assets/cartes/), les noms de
// fichier (numéros, en plages « début-fin ») qui ont une vignette site/assets/cartes/<série>/min/<nom>.webp.
// Lu par vignetteCarte() de cartes-ui.js : une image absente de cette liste garde son adresse d'origine.
// Exporte : VIGNETTES (objet série → plages).
export const VIGNETTES = {
${lignes.join('\n')}
};
`;
}

/* ---------- Chrome ---------- */

async function lancerChrome() {
  const require = createRequire(path.join(RACINE, 'tests', 'package.json'));
  let chromium;
  try { ({ chromium } = require('playwright')); } catch {
    throw new Error('Playwright introuvable : lancer `npm ci` dans tests/ d\'abord.');
  }
  try { return await chromium.launch(); } catch { return chromium.launch({ channel: 'chrome' }); }
}

/**
 * Réduit un lot d'images dans la page : décodage, réduction (qualité « high »), encodage webp.
 * Entrée et sortie en base64 (les Buffer ne traversent pas page.evaluate).
 */
async function reduireLot(page, lot) {
  return page.evaluate(async ({ lot, taille, qualite }) => {
    const out = [];
    for (const it of lot) {
      try {
        const bin = Uint8Array.from(atob(it.b64), (c) => c.charCodeAt(0));
        const blob = new Blob([bin], { type: it.type });
        const src = await createImageBitmap(blob);
        const k = Math.min(1, taille / Math.max(src.width, src.height));
        const w = Math.max(1, Math.round(src.width * k)), h = Math.max(1, Math.round(src.height * k));
        const bmp = k < 1 ? await createImageBitmap(blob, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }) : src;
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(bmp, 0, 0);
        const res = await new Promise((r) => cv.toBlob(r, 'image/webp', qualite));
        if (!res || res.type !== 'image/webp') throw new Error('encodage webp refusé');
        const u8 = new Uint8Array(await res.arrayBuffer());
        let s = '';
        for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
        out.push({ ok: true, b64: btoa(s), w, h, sw: src.width, sh: src.height });
      } catch (e) { out.push({ ok: false, erreur: String(e?.message || e) }); }
    }
    return out;
  }, { lot, taille: TAILLE, qualite: QUALITE });
}

/* ---------- Programme ---------- */

const ancien = fs.existsSync(EMPREINTES) ? JSON.parse(fs.readFileSync(EMPREINTES, 'utf8')) : {};
// Taille ou qualité changées depuis le dernier passage : toutes les vignettes sont refaites.
const reglagesChanges = ancien.taille !== TAILLE || ancien.qualite !== QUALITE;
const vieilles = (reglagesChanges ? {} : ancien.fichiers) || {};
const nouvelles = {};

const liste = originaux();
const aFaire = [];
for (const o of liste) {
  const buf = fs.readFileSync(o.abs);
  const d = dimensions(buf, o.ext);
  if (d && Math.max(d.w, d.h) <= TAILLE) continue; // déjà petite : pas de vignette
  o.buf = buf;
  o.hash = empreinte(buf);
  const k = cle(o.serie, o.fichier);
  const connu = vieilles[k];
  const existe = fs.existsSync(fichierVignette(o));
  const force = tout || (seulement && seulement.has(o.serie));
  // Entrée connue : « <empreinte> » (vignette faite) ou « <empreinte> sans » (vignette pas assez légère, écartée).
  const aJour = connu && connu.split(' ')[0] === o.hash && (connu.endsWith(' sans') ? !existe : existe);
  if (aJour && !force) { nouvelles[k] = connu; continue; }
  aFaire.push(o);
}

// Vignettes orphelines : fichier de min/ sans original qui en demande une.
const attendues = new Set();
for (const o of liste) if (o.hash) attendues.add(path.normalize(fichierVignette(o)));
const orphelines = [];
for (const serie of fs.readdirSync(CARTES)) {
  const min = path.join(CARTES, serie, 'min');
  if (!fs.existsSync(min)) continue;
  for (const f of fs.readdirSync(min)) {
    const abs = path.normalize(path.join(min, f));
    if (!attendues.has(abs)) orphelines.push(abs);
  }
}

console.log(`${liste.length} originaux, ${liste.filter((o) => o.hash).length} au-dessus de ${TAILLE} px, ${aFaire.length} vignette(s) à faire, ${orphelines.length} orpheline(s)`);

if (verifier) {
  for (const o of aFaire.slice(0, 30)) console.log(`  à faire : ${o.serie}/${o.fichier}`);
  if (aFaire.length > 30) console.log(`  … et ${aFaire.length - 30} autres`);
  for (const f of orphelines.slice(0, 30)) console.log(`  orpheline : ${path.relative(CARTES, f)}`);
  process.exitCode = aFaire.length || orphelines.length ? 1 : 0;
} else {
  for (const f of orphelines) fs.rmSync(f);
  let faites = 0, ecartees = 0, echecs = 0, avant = 0, apres = 0;
  if (aFaire.length) {
    const browser = await lancerChrome();
    try {
      const page = await browser.newPage();
      await page.setContent('<!doctype html><title>vignettes</title>');
      for (let i = 0; i < aFaire.length; i += LOT) {
        const lot = aFaire.slice(i, i + LOT);
        const res = await reduireLot(page, lot.map((o) => ({ b64: o.buf.toString('base64'), type: o.ext === 'jpg' ? 'image/jpeg' : `image/${o.ext}` })));
        res.forEach((r, j) => {
          const o = lot[j];
          const k = cle(o.serie, o.fichier);
          const dest = fichierVignette(o);
          if (!r.ok) { echecs++; console.warn(`  échec : ${k} (${r.erreur})`); return; }
          const out = Buffer.from(r.b64, 'base64');
          if (Math.max(r.sw, r.sh) <= TAILLE || out.length > o.buf.length * GAIN_MIN) {
            ecartees++;
            if (fs.existsSync(dest)) fs.rmSync(dest);
            nouvelles[k] = `${o.hash} sans`;
            return;
          }
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, out);
          nouvelles[k] = o.hash;
          faites++; avant += o.buf.length; apres += out.length;
        });
        process.stdout.write(`\r  ${Math.min(i + LOT, aFaire.length)} / ${aFaire.length}`);
        if ((i + LOT) % PAUSE_TOUS === 0) await new Promise((r) => setTimeout(r, PAUSE_MS));
      }
      process.stdout.write('\n');
    } finally { await browser.close(); }
  }
  // Dossiers min/ vides : retirés.
  for (const serie of fs.readdirSync(CARTES)) {
    const min = path.join(CARTES, serie, 'min');
    if (fs.existsSync(min) && !fs.readdirSync(min).length) fs.rmdirSync(min);
  }
  console.log(`${faites} faite(s)${faites ? ` (${Math.round(avant / 1024)} Ko → ${Math.round(apres / 1024)} Ko)` : ''}, ${ecartees} écartée(s) (pas assez légères), ${echecs} échec(s), ${orphelines.length} orpheline(s) retirée(s)`);

  // Liste publiée : reconstruite à partir des vignettes présentes sur le disque.
  const parSerie = {};
  for (const o of liste) if (o.hash && fs.existsSync(fichierVignette(o))) (parSerie[o.serie] ||= []).push(o.nom);
  fs.writeFileSync(LISTE, listeJs(parSerie));
  const fichiers = Object.fromEntries(Object.keys(nouvelles).sort().map((k) => [k, nouvelles[k]]));
  fs.writeFileSync(EMPREINTES, JSON.stringify({ _note: 'Produit par vignettes-cartes.mjs : empreinte (sha1, 12 car.) de chaque original traité ; « sans » = vignette écartée (pas assez légère).', taille: TAILLE, qualite: QUALITE, fichiers }, null, 1) + '\n');
  console.log(`Liste : ${path.relative(RACINE, LISTE)} (${Object.values(parSerie).reduce((n, l) => n + l.length, 0)} vignettes, ${Object.keys(parSerie).length} séries)`);
  if (echecs) process.exitCode = 1;
}
