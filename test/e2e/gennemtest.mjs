// Klikker siden igennem i en rigtig browser. Kør først: python3 test/e2e/lav_testfiler.py
// Så: PLAYWRIGHT=<sti til playwright-core/index.mjs> CHROME=<sti til Chrome> node test/e2e/gennemtest.mjs [mappe til skærmbilleder]
import fs from 'node:fs'; import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright-core');
const ROD = path.resolve(import.meta.dirname, '../..'), F = '/tmp/fix/', SKUD = process.argv[2];
const type = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', woff2: 'font/woff2' };
// Siden vises på sin rigtige adresse, men filerne kommer herfra. Så gælder de samme sikkerhedsregler (CSP) og den samme
// statistik som på nettet. Alt andet på nettet er spærret og tælles, så et ukendt kald bliver opdaget.
const URLEN = 'https://burmolle-git.github.io/billigste-elaftale/';
const vis = (r, meta) => { const p = path.join(ROD, decodeURIComponent(new URL(r.request().url()).pathname).replace('/billigste-elaftale', '').replace(/\/$/, '/index.html'));
  if (!p.startsWith(ROD) || !fs.existsSync(p)) return r.fulfill({ status: 404 });
  r.fulfill({ contentType: type[p.split('.').pop()] || 'text/plain', body: meta && p.endsWith('data/meta.json') ? JSON.stringify(meta) : fs.readFileSync(p) }); };
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox'] });
let ok = 0; const fejl = [];
const tjek = (navn, v, info = '') => { if (v) ok++; else { fejl.push(navn + ' ' + info); console.log('FEJL', navn, info); } };
async function ny(kl, opt = {}) {
  const c = await b.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 1.5, locale: 'da-DK', timezoneId: 'Europe/Copenhagen', ...opt });
  const s = await c.newPage(); s.fejl = []; let n = 0;
  s.on('pageerror', e => s.fejl.push(e.message)); s.on('console', m => m.type() === 'error' && !/Failed to load/.test(m.text()) && s.fejl.push(m.text()));
  s.ev = []; s.fremmed = [];
  await c.route('**/*', r => { s.fremmed.push(r.request().url()); r.abort(); });
  await c.route(URLEN + '**', r => vis(r, opt.meta));
  await c.route('https://gateway.umami.is/api/send', r => { const m = r.request().postDataJSON(); s.ev.push([m.payload.name || (m.type === 'event' ? 'side' : m.type), m]); r.fulfill({ status: opt.umami || 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"cache":"sess1"}' }); });
  await c.route('https://stromligning.dk/**', r => r.abort());
  await s.goto(URLEN); await s.waitForFunction(() => document.querySelector('#status').textContent);
  s.skud = async navn => { await s.waitForTimeout(600); const bred = await s.evaluate(() => document.documentElement.scrollWidth - innerWidth); tjek(`${kl} ${navn}: intet stikker ud til siden`, bred <= 0, bred); if (SKUD) await s.screenshot({ path: `${SKUD}/${kl}-${++n}-${navn}.png`, fullPage: true }); };
  s.videre = () => s.click('.trin:not([hidden]) [data-naeste]');
  s.t = q => s.innerText(q); s.trin = () => s.evaluate(() => +document.querySelector('.trin:not([hidden])').dataset.trin);
  s.laeg = async (felt, ...f) => { await s.setInputFiles(`[data-filer=${felt}]`, f.map(x => F + x)); await s.waitForFunction(() => !document.querySelector('li.laeser'), null, { timeout: 60000 }); await s.waitForTimeout(300); };
  s.antal = felt => s.locator(`#${felt}Liste li`).count();
  s.resultat = () => s.waitForSelector('#aftaler li', { timeout: 60000 });
  s.har = () => s.evaluate(() => document.querySelector('#scene').dataset.har || '');
  return s;
}

{ // Telefon med filer, dobbelte filer og fjernede filer
  const s = await ny('filer');
  await s.videre(); tjek('postnummer kræves', await s.trin() === 1 && await s.isVisible('.fejlbesked'));
  tjek('huset sover først', !await s.locator('#scene.vaagen').count()); await s.skud('start'); await s.fill('#postnr', '9530'); tjek('og vågner, når man skriver sit postnummer', await s.locator('#scene.vaagen').count()); tjek('9530 er Vest og N1', /Vestdanmark.*N1/s.test(await s.t('#omraadeSvar'))); await s.skud('postnr');
  await s.videre(); await s.click('.flise:has(#h_sol)'); await s.click('.flise:has(#h_elbil)'); await s.check('#n_elbil'); await s.fill('#ny_km', '15000'); await s.press('#ny_km', 'Tab');
  tjek('km regnes om', /3\.000 kWh/.test(await s.t('#ny_km_tekst'))); await s.waitForTimeout(600); tjek('huset har fået elbil og solceller', await s.har() === 'hus elbil sol' && await s.locator('.del.til').count() === 2, await s.har()); await s.skud('hjem');
  await s.uncheck('#n_elbil'); await s.videre(); await s.videre(); tjek('trin 3 kræver et valg', await s.trin() === 3); await s.click('.flise:has([value=fil])');
  await s.laeg('forbrug', 'Meterdata.xlsx'); tjek('besked om, at filen er lagt ind', (await s.t('#melding')).includes('Meterdata.xlsx er lagt ind')); const foerste = await s.t('#forbrugListe li small'); tjek('filen vises med købt og solgt', /Du købte.*Du solgte/s.test(foerste), foerste);
  const fri = await s.evaluate(() => { const r = document.querySelector('#forbrugListe li').getBoundingClientRect(), m = document.querySelector('#melding').getBoundingClientRect(); return r.top >= 0 && r.bottom <= m.top; }); tjek('beskeden dækker ikke filen', fri);
  if (SKUD) await s.screenshot({ path: `${SKUD}/filer-skaerm.png` }); await s.skud('fil');
  await s.laeg('forbrug', 'Meterdata.xlsx'); tjek('samme fil igen lægges ikke ind', await s.antal('forbrug') === 1 && /ligger her allerede/.test(await s.t('#melding')));
  await s.laeg('forbrug', 'Meterdata (1).xlsx'); tjek('samme data i en anden fil: to rækker og en forklaring', await s.antal('forbrug') === 2 && /tæller kun én gang/.test(await s.t('#forbrugListe li:nth-child(2)')));
  await s.laeg('forbrug', 'Noter.docx'); tjek('forkert filtype forklares', /filtype/.test(await s.t('#forbrugListe li.fejl'))); await s.skud('dobbelt');
  await s.click('li.fejl [data-fjern]'); await s.click('#forbrugListe li:nth-child(2) [data-fjern]'); tjek('fjernet', await s.antal('forbrug') === 1 && /er fjernet/.test(await s.t('#melding')));
  await s.click('#melding button'); tjek('fortryd', await s.antal('forbrug') === 2); await s.click('#forbrugListe li:nth-child(1) [data-fjern]');
  tjek('den anden fil står alene uden advarsel', await s.antal('forbrug') === 1 && !/én gang/.test(await s.t('#forbrugListe')) && await s.t('#forbrugListe li small') === foerste);
  await s.click('#forbrugListe summary'); await s.skud('se-den');
  await s.videre(); tjek('til trin 4', await s.trin() === 4);
  await s.laeg('faktura', 'Regning_oktober.pdf', 'Regning_november.pdf', 'Scannet.pdf'); tjek('tre filer, en scannet', await s.antal('faktura') === 3 && /scannet/.test(await s.t('#fakturaListe li.fejl')));
  tjek('aftalen er læst af regningen', /gasel/i.test(await s.inputValue('#nuvaerende'))); tjek('netabonnement læst', await s.inputValue('#netabo') === '45,53', await s.inputValue('#netabo'));
  await s.waitForSelector('#kontrol .regn .dom'); tjek('begge regninger tjekkes', await s.locator('#kontrol .regn').count() === 2); await s.skud('regninger');
  await s.click('li.fejl [data-fjern]'); await s.click('#fakturaListe li:nth-child(1) [data-fjern]'); await s.waitForFunction(() => document.querySelectorAll('#kontrol .regn').length === 1); tjek('aftalen bliver, når en regning er tilbage', /gasel/i.test(await s.inputValue('#nuvaerende')));
  await s.click('#fakturaListe li [data-fjern]'); await s.waitForFunction(() => !document.querySelector('#kontrol .regn')); tjek('fjernes alle, er aftale og netabonnement også væk', await s.inputValue('#nuvaerende') === '' && await s.inputValue('#netabo') === '');
  await s.laeg('faktura', 'Regning_oktober.pdf', 'Regning_november.pdf'); await s.videre(); await s.resultat(); await s.skud('resultat');
  tjek('ti eller elleve vises først', [10, 11].includes(await s.locator('#aftaler li:visible').count())); await s.click('#visAlle'); const alle = await s.locator('#aftaler li:visible').count(); tjek('alle aftaler kan vises', alle > 60, alle); tjek('Aura er med', /aura/i.test(await s.t('#aftaler'))); await s.click('#visAlle');
  await s.click('#aftaler li:nth-child(1) summary'); await s.click('#kravBoks > summary'); await s.check('#fastpris'); await s.resultat(); await s.skud('resultat-aaben');
  const ev = s.ev.map(x => x[0]); for (const n of ['fil-indlaest', 'fil-dobbelt', 'fil-fjernet', 'fil-fejl', 'regningstjek', 'resultat-vist', 'krav-valgt', 'hjem', 'omraade']) tjek('statistik ' + n, ev.includes(n));
  tjek('ingen filnavne i statistikken', !/Meterdata|Regning_|5713/.test(JSON.stringify(s.ev))); tjek('ingen JS-fejl', !s.fejl.length, s.fejl.join()); tjek('ingen ukendte kald på nettet', !s.fremmed.length, s.fremmed.join());
  await s.context().close();
}
{ // Skøn, egen aftale, computer
  const s = await ny('skoen', { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  await s.fill('#postnr', '9530'); await s.press('#postnr', 'Enter'); await s.videre(); await s.skud('valg'); await s.click('.flise:has([value=skoen])'); await s.fill('#aarsforbrug', '6300'); await s.videre(); await s.waitForTimeout(600); tjek('huset har fået en måler', await s.har() === 'hus tal');
  await s.selectOption('#nuvaerende', 'egen'); await s.fill('#egenTillaeg', '10'); await s.fill('#egenAbo', '28,5'); await s.press('#egenAbo', 'Tab'); await s.skud('egen-aftale'); await s.videre(); await s.resultat();
  tjek('egen aftale giver en besparelse', /Du kan spare/.test(await s.t('#resTale'))); const egen = await s.t('#aftaler li.nu .beloeb b'), listen = await s.t('#aftaler');
  await s.click('[data-gaa="4"]'); await s.laeg('faktura', 'Regning_oktober.pdf', 'Regning_november.pdf'); await s.selectOption('#nuvaerende', 'egen'); await s.evaluate(() => { const n = document.querySelector('#netabo'); n.value = ''; n.dispatchEvent(new Event('change')); }); await s.click('[data-gaa="5"]'); await s.resultat(); tjek('regninger ændrer ikke resultatet, når der er skrevet et årsforbrug', listen === await s.t('#aftaler')); await s.skud('resultat');
  await s.click('[data-gaa="4"]'); const v = await s.evaluate(() => [...document.querySelector('#nuvaerende').options].find(o => /^AURA.*FlexEl$/i.test(o.text))?.value); await s.selectOption('#nuvaerende', v); await s.videre(); await s.resultat(); /* 21 kr. + 7,50 kr. i gebyr */ tjek('egen aftale regnes som FlexEl med samme tal', egen === await s.t('#aftaler li.nu .beloeb b'), egen);
  await s.reload(); await s.waitForFunction(() => document.querySelector('#status').textContent); tjek('valg huskes', await s.inputValue('#postnr') === '9530' && await s.inputValue('#aarsforbrug') === '6300'); tjek('ingen JS-fejl', !s.fejl.length, s.fejl.join()); tjek('ingen ukendte kald på nettet', !s.fremmed.length, s.fremmed.join());
  await s.click('footer [data-meld-fejl]'); tjek('meld fejl åbner', await s.isVisible('#fejlDialog')); await s.skud('meld-fejl'); await s.keyboard.press('Escape'); await s.click('#statistikIndstil'); await s.click('#samtykkeNej'); tjek('nej gemmes', await s.evaluate(() => localStorage['elaftale.statistik']) === 'nej');
  for (const side of ['', 'metode.html']) { await s.goto(URLEN + side); tjek('ingen lange tankestreger ' + side, !/[—–]/.test(await s.t('body'))); } await s.skud('metode'); await s.context().close();
}
{ // Kun regninger: de må ikke blive til et årsforbrug
  const s = await ny('kunregninger'); await s.fill('#postnr', '9530'); await s.click('[data-gaa="4"]'); await s.laeg('faktura', 'Regning_oktober.pdf'); await s.waitForSelector('#kontrol .regn .dom'); tjek('regningen tjekkes stadig uden en forbrugsfil', true);
  await s.click('[data-gaa="5"]'); await s.waitForTimeout(500); tjek('kun regninger giver intet resultat, men en forklaring', /mangler dit forbrug.*kun til at tjekke/s.test(await s.t('#resTale')) && !await s.locator('#aftaler').count()); await s.skud('mangler');
  await s.click('[data-til="3"]'); tjek('knappen fører til forbruget', await s.trin() === 3); await s.goto(URLEN + 'metode.html'); await s.skud('metode'); await s.context().close();
}
{ // Lille telefon, mørk
  const s = await ny('lille', { viewport: { width: 320, height: 600 }, colorScheme: 'dark', hasTouch: true, isMobile: true });
  await s.skud('start'); await s.fill('#postnr', '9530'); await s.videre(); await s.skud('hjem'); await s.videre(); await s.click('.flise:has([value=fil])'); tjek('råd til telefon', await s.isVisible('#mobilRaad')); await s.laeg('forbrug', 'Foerste_halvaar.xlsx', 'Andet_halvaar.xlsx'); tjek('to halvår overlapper 200 timer', /200 af timerne/.test(await s.t('#forbrugListe'))); await s.skud('filer'); await s.videre(); await s.videre(); await s.resultat(); await s.skud('resultat'); tjek('ingen JS-fejl', !s.fejl.length, s.fejl.join()); tjek('ingen ukendte kald på nettet', !s.fremmed.length, s.fremmed.join());
}
{ // Statistik, gamle data og sikkerhedsregler
  const nyt = { opdateret: new Date(Date.now() - 6 * 36e5).toISOString() }, gl = { opdateret: new Date(Date.now() - 5 * 864e5).toISOString(), fejl: ['Strømligning svarede 403'] };
  let s = await ny('frisk', { meta: nyt }); tjek('friske data: ingen advarsel', await s.evaluate(() => document.querySelector('#gamleData').hidden));
  tjek('sidevisning har trin og ingen søgeparametre', s.ev[0][0] === 'side' && s.ev[0][1].payload.url === '/trin-1' && !/[?#]/.test(s.ev[0][1].payload.url + s.ev[0][1].payload.referrer), JSON.stringify(s.ev[0])); tjek('intet ID uden samtykke', s.ev.every(x => !x[1].payload.id));
  await s.click('#statistikIndstil'); await s.click('#samtykkeJa'); await s.waitForTimeout(200); const id = await s.evaluate(() => localStorage['elaftale.besoegende']); tjek('ja: ID sendes', !!id && s.ev.some(x => x[0] === 'identify' && x[1].payload.id === id));
  await s.click('footer [data-meld-fejl]'); await s.fill('#fejlTekst', 'Prisen er forkert, ring 12345678'); await s.click('#fejlSend'); await s.waitForFunction(() => /Tak/.test(document.querySelector('#fejlSvar').textContent)); const f = s.ev.find(x => x[0] === 'fejl-meldt')[1].payload.data; tjek('fejlmelding sendt uden telefonnummer', /Prisen er forkert/.test(f.tekst) && !/12345678/.test(f.tekst), f.tekst); await s.keyboard.press('Escape');
  await s.click('#statistikIndstil'); await s.click('#samtykkeNej'); await s.waitForTimeout(200); tjek('nej: ID er væk igen', !s.ev.at(-1)[1].payload.id && !await s.evaluate(() => localStorage['elaftale.besoegende']));
  // Selv hvis fremmed kode slap ind på siden, må den hverken køre eller sende noget ud.
  const ud = await s.evaluate(async () => { const x = document.createElement('script'); x.src = 'https://example.com/ond.js'; document.head.append(x); const y = document.createElement('script'); y.textContent = 'window.ond=1'; document.head.append(y); let sendt = true; await fetch('https://example.com/?d=1').catch(() => { sendt = false; }); await new Promise(r => setTimeout(r, 200)); return { sendt, ond: !!window.ond }; });
  tjek('fremmed kode og fremmede adresser er spærret', !ud.sendt && !ud.ond && !s.fremmed.length, JSON.stringify([ud, s.fremmed])); await s.context().close();
  s = await ny('gammel', { meta: gl, umami: 500 }); await s.fill('#postnr', '9530'); await s.videre(); await s.videre(); await s.click('.flise:has([value=skoen])'); await s.fill('#aarsforbrug', '4000'); await s.videre(); await s.videre(); await s.resultat(); tjek('gamle data: tydelig besked ved resultatet', await s.isVisible('#gamleData') && /ikke blevet opdateret siden/.test(await s.t('#gamleData'))); await s.skud('gamle-data');
  await s.click('footer [data-meld-fejl]'); await s.fill('#fejlTekst', 'x y'); await s.click('#fejlSend'); await s.waitForFunction(() => /kunne ikke sendes/.test(document.querySelector('#fejlSvar').textContent)); tjek('afviser Umami, siger siden det og beholder teksten', await s.inputValue('#fejlTekst') === 'x y'); await s.context().close();
}
await b.close(); console.log(`${ok} tjek bestået, ${fejl.length} fejl`); process.exit(fejl.length ? 1 : 0);
