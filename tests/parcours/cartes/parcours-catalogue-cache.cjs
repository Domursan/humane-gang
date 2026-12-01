// Catalogue des cartes gardé sur l'appareil (cartes-catalogue.js, migration 227), faux Supabase.
// - 1re ouverture : empreinte lue, cartes lues, copie IndexedDB « catalogue:<compte> » écrite (séries ouvertes seulement).
// - 2e ouverture : aucune lecture de hg_cards, même collection.
// - Carte modifiée (cardImages) : la série est relue, la modification apparaît.
// - Série ouverte en plus (set2Open) : une lecture, la carte de la Saison 2 apparaît.
// - Série refermée : sa carte disparaît même si elle est dans la copie, et la copie la retire.
// - Sans la RPC (sansCatalogueVersion) : lecture complète, pas d'erreur.
// - Réglage « copie hors ligne » coupé : rien n'est écrit. Déconnexion : copie effacée.
const { ORIGIN, PREFIX, check, finish, openPage, sleep, chromium } = require('../../lib/harness.cjs');

const ME = '11111111-1111-4111-8111-111111111111';
const cells = (p) => p.locator('#cartes-p-collection .cz-cell').count();
const lecturesCartes = (p) => p.evaluate(() => (window.__LOG || []).filter((l) => l[0] === 'select' && l[1] === 'hg_cards').length);
const rpcVersion = (p) => p.evaluate(() => (window.__LOG || []).some((l) => l[0] === 'rpc' && l[1] === 'hg_catalogue_version'));
/** Copie du catalogue dans IndexedDB (null si absente). */
const copie = (p) => p.evaluate((uid) => new Promise((res) => {
  const rq = indexedDB.open('hg-offline');
  rq.onsuccess = () => {
    const db = rq.result;
    if (!db.objectStoreNames.contains('copies')) { db.close(); res(null); return; }
    const g = db.transaction('copies').objectStore('copies').get(`catalogue:${uid}`);
    g.onsuccess = () => { db.close(); const v = g.result; res(v ? { series: Object.keys(v.series), n: Object.values(v.series).reduce((a, s) => a + s.cards.length, 0), cols: v.cols } : null); };
    g.onerror = () => { db.close(); res(null); };
  };
  rq.onerror = () => res(null);
}), ME);
/** Change le scénario pour les prochains chargements (init ajoutée après celle du harnais). */
const scenario = (p, extra) => p.ctx.addInitScript((x) => { window.__SCN = { ...(window.__SCN || {}), ...x }; }, extra);
const pret = async (p) => { await p.locator('#cartes-p-collection .cz-cell').first().waitFor({ timeout: 10000 }).catch(() => {}); await sleep(700); };

(async () => {
  const browser = await chromium.launch();
  {
    const p = await openPage(browser, { page: 'cartes', fixture: 'fake-sb-cartes.mjs', hash: '#collection' });
    await pret(p);
    const n1 = await cells(p);
    check(n1 > 0, `1re ouverture : ${n1} cartes`);
    check(await rpcVersion(p), '1re ouverture : empreinte du catalogue lue (hg_catalogue_version)');
    check(await lecturesCartes(p) >= 1, `1re ouverture : cartes lues (${await lecturesCartes(p)} lecture(s) de hg_cards)`);
    const c1 = await copie(p);
    check(c1 && c1.series.length === 1 && c1.series[0] === 'SET1' && c1.n === 12, `copie écrite : séries ${c1?.series} · ${c1?.n} cartes`);
    check(c1 && !/created_at|power/.test(c1.cols), 'copie : colonnes utiles seulement');

    await p.reload(); await pret(p);
    check(await cells(p) === n1, `2e ouverture : même collection (${await cells(p)} / ${n1})`);
    check(await lecturesCartes(p) === 0, `2e ouverture : aucune lecture de hg_cards (${await lecturesCartes(p)})`);

    // Carte modifiée par l'admin : images posées sur C1, C2, C3, C4, C7 (scénario cardImages)
    await scenario(p, { cardImages: true });
    await p.reload(); await pret(p);
    check(await lecturesCartes(p) >= 1, 'carte modifiée : série relue');
    const imgs = await p.evaluate(() => [...document.querySelectorAll('#cartes-p-collection .cz-cell img')].filter((i) => (i.getAttribute('src') || '').startsWith('data:image/svg')).length);
    check(imgs > 0, `carte modifiée : la nouvelle image apparaît (${imgs} vignette(s))`);
    await p.reload(); await pret(p);
    check(await lecturesCartes(p) === 0, 'carte modifiée puis rouverte : plus de lecture (copie à jour)');

    // Série 2 ouverte : une lecture (seule la nouvelle série manque), sa carte apparaît
    await scenario(p, { set2Open: true });
    await p.reload(); await pret(p);
    const c13 = () => p.locator('#cartes-p-collection [data-card="C13"]').count();
    check(await c13() > 0, 'série ouverte en plus : sa carte apparaît');
    check(await lecturesCartes(p) === 1, `série ouverte en plus : une seule lecture (${await lecturesCartes(p)})`);
    const c2 = await copie(p);
    check(c2 && c2.series.sort().join() === 'SET1,SET2', `copie : deux séries (${c2?.series})`);

    // Série 2 refermée : sa carte ne doit plus apparaître, même si elle est dans la copie
    await scenario(p, { set2Open: false });
    await p.reload(); await pret(p);
    check(await c13() === 0, 'série refermée : sa carte n’apparaît plus');
    check(await lecturesCartes(p) === 0, `série refermée : aucune lecture (${await lecturesCartes(p)})`);
    await sleep(300);
    const c3 = await copie(p);
    check(c3 && c3.series.join() === 'SET1', `série refermée : retirée de la copie (${c3?.series})`);

    // Sans la RPC : lecture complète, pas de nouvelle copie, page correcte
    await scenario(p, { sansCatalogueVersion: true });
    await p.reload(); await pret(p);
    check(await cells(p) > 0 && await lecturesCartes(p) >= 1, `sans empreinte : cartes relues (${await cells(p)} cartes)`);
    check(!p.errs.length, 'aucune erreur : ' + p.errs.join(' | '));

    // Déconnexion : la copie du catalogue est effacée
    await p.click('.site-header .nav-me');
    await p.click('.site-header .nav-logout');
    await p.waitForURL(/compte\.html/, { timeout: 8000 }).catch(() => {});
    await sleep(500);
    check(await copie(p) === null, 'déconnexion : copie du catalogue effacée');
    await p.ctx.close();
  }
  {
    // Réglage « Garder une copie hors ligne » coupé : rien n'est écrit
    const p = await openPage(browser, { page: 'cartes', fixture: 'fake-sb-cartes.mjs', hash: '#collection', scenario: { settingsExtra: { site_identite: { cartes_hors_ligne: false } } } });
    await pret(p);
    check(await cells(p) > 0, 'réglage coupé : collection affichée');
    check(await copie(p) === null, 'réglage coupé : aucune copie du catalogue');
    await p.reload(); await pret(p);
    check(await lecturesCartes(p) >= 1, 'réglage coupé : cartes relues à chaque ouverture');
    check(!p.errs.length, 'réglage coupé : aucune erreur : ' + p.errs.join(' | '));
    await p.ctx.close();
  }
  {
    // Grande collection (2 000 cartes, 5 000 exemplaires) : pages lues en parallèle, puis copie
    const p = await openPage(browser, { page: 'cartes', fixture: 'fake-sb-cartes.mjs', hash: '#collection', scenario: { bigCollection: true } });
    await pret(p);
    const lect = await lecturesCartes(p);
    check(lect >= 3, `grande collection : catalogue lu en ${lect} pages`);
    const c = await copie(p);
    check(c && c.n === 2012, `grande collection : copie de ${c?.n} cartes`);
    const copies = await p.evaluate(() => (window.__LOG || []).filter((l) => l[0] === 'select' && l[1] === 'hg_card_copies').length);
    check(copies >= 5, `grande collection : exemplaires lus en ${copies} pages`);
    await p.reload(); await pret(p);
    check(await lecturesCartes(p) === 0, 'grande collection rouverte : aucune lecture de hg_cards');
    check(!p.errs.length, 'grande collection : aucune erreur : ' + p.errs.join(' | '));
    await p.ctx.close();
  }
  await browser.close();
  finish();
})();
