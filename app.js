// Billigste elaftale: guiden i fem trin. Alt regnes i browseren.
import { sammenlign, beregnProdukt, beregnSalg, syntetiskForbrug, fraLokal, lokal, maanedNoegle, omregnTilAar, tilNutidspriser, tilfoejEkstra } from './calc.js?v=20';
import { samlMaalepunkter, samlFakturaer, maalerNoegle } from './filer.js?v=20';
import { tegnHus, bobleHtml } from './figurer.js?v=20';
import * as stat from './statistik.js?v=20';
import { laesMaaledata, csvTilRaekker, laesFaktura, pdfSiderTilTekst, tal, omraadeFraPostnr } from './parse.js?v=20';

const PDFJS = new URL('./vendor/pdfjs/pdf.min.mjs', import.meta.url).href; // pdf.js 4.10.38, Apache 2.0
const PDFJS_WORKER = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
const XLSX_URL = new URL('./vendor/xlsx/xlsx.full.min.js?v=0.20.3', import.meta.url).href; // SheetJS 0.20.3, Apache 2.0
const STROMLIGNING = 'https://stromligning.dk/api';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kr = x => isFinite(x) ? x.toLocaleString('da-DK', { maximumFractionDigits: 0 }) + ' kr.' : '-';
const kr2 = x => isFinite(x) ? x.toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' kr.' : '-';
const oere = x => isFinite(x) ? (x * 100).toLocaleString('da-DK', { maximumFractionDigits: 1 }) + ' øre' : '-';
const kwhTekst = x => x.toLocaleString('da-DK', { maximumFractionDigits: 0 }) + ' kWh';

const S = {
  netselskaber: [], firmaer: { DK1: [], DK2: [] }, meta: null,
  filer: [], art: new Map(), maalepunkter: [], fakturaer: [], dobbelt: new Map(), // udledes af filer og art, se opdaterFiler
  prisCache: new Map(), spotCache: new Map(), salgCache: new Map(), trin: 1
};

// ---------- Hukommelse i browseren (kun valg, aldrig filer) ----------

function gem(k, v) {
  try {
    if (v === undefined) return localStorage.getItem('elaftale.' + k);
    localStorage.setItem('elaftale.' + k, v);
  } catch { return null; }
}

// ---------- Opstart ----------

async function hentJson(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

async function start() {
  try {
    const [lev, dk1, dk2, meta] = await Promise.all([
      hentJson('data/suppliers.json'), hentJson('data/companies_DK1.json'),
      hentJson('data/companies_DK2.json'), hentJson('data/meta.json').catch(() => null)
    ]);
    S.netselskaber = lev.filter(s => !/udgået/i.test(s.name)).sort((a, b) => a.name.localeCompare(b.name, 'da'));
    S.firmaer = { DK1: dk1, DK2: dk2 };
    S.meta = meta;
  } catch (e) {
    $('#status').innerHTML = `<span class="fejl">Kunne ikke hente elaftalerne (${esc(e.message)}). Prøv igen senere.</span>`;
    melding('Jeg kan ikke hente elaftalerne lige nu. Prøv igen senere.', { fejl: true });
    return;
  }

  $$('[data-ikon]').forEach(x => { x.innerHTML = bobleHtml(x.dataset.ikon); });

  // Gendan valg fra sidste besøg
  if (gem('postnr')) $('#postnr').value = gem('postnr');
  saetOmraade(gem('omraade') || omraadeFraPostnr($('#postnr').value) || null);
  for (const id of ['h_elbil', 'h_sol', 'h_batteri', 'h_varme', 'intro', 'binding', 'fastpris', 'fraraadede', 'kunBagud'])
    if (gem(id) === '1') $('#' + id).checked = true;
  if (gem('minScore') != null && $(`#minScore option[value="${gem('minScore')}"]`)) $('#minScore').value = gem('minScore');
  if (gem('elbil')) { const r = $(`input[name=elbil][value="${gem('elbil')}"]`); if (r) r.checked = true; }
  if (gem('betaling') != null) $('#betaling').value = gem('betaling');
  if (gem('netabo')) $('#netabo').value = gem('netabo');

  // Trin 1
  $('#postnr').addEventListener('input', () => {
    const p = $('#postnr').value.trim(); gem('postnr', p);
    const o = omraadeFraPostnr(p);
    if (o) saetOmraade(o); else if (p.length === 4) visFejl(1, 'Det postnummer kender jeg ikke. Tjek det, eller vælg område under "Ret område eller netselskab".');
  });
  $('#postnr').addEventListener('keydown', e => { if (e.key === 'Enter') gaaTil(2, true); });
  $$('input[name=omraade]').forEach(r => r.addEventListener('change', () => saetOmraade(r.value)));
  $('#net').addEventListener('change', () => { gem('net', $('#net').value); fyldNuvaerende(); visOmraade(); });

  // Trin 2
  for (const id of ['h_elbil', 'h_sol', 'h_batteri', 'h_varme'])
    $('#' + id).addEventListener('change', () => { gem(id, $('#' + id).checked ? '1' : '0'); visHjem(); visHus($('#' + id).closest('.flise')); });
  $$('input[name=elbil]').forEach(r => r.addEventListener('change', () => { gem('elbil', r.value); visHjem(); }));
  for (const id of ['n_elbil', 'n_sol', 'n_batteri', 'n_varme']) {
    if (gem(id) === '1') $('#' + id).checked = true;
    $('#' + id).addEventListener('change', () => { gem(id, $('#' + id).checked ? '1' : '0'); visHjem(); });
  }
  for (const id of ['ny_km', 'ny_lader', 'ny_elbil_dato', 'ny_varme_kwh', 'ny_varme_dato']) {
    if (gem(id)) $('#' + id).value = gem(id);
    $('#' + id).addEventListener('change', () => { gem(id, $('#' + id).value); visHjem(); });
  }
  $('#betaling').addEventListener('change', () => { gem('betaling', $('#betaling').value); kontrol(); });
  visHjem();

  // Datoerne til Eloverblik: de seneste 12 hele måneder op til i går
  const iGaar = new Date(Date.now() - 86400000), etAar = new Date(iGaar); etAar.setFullYear(iGaar.getFullYear() - 1); etAar.setDate(etAar.getDate() + 1);
  const dmy = d => `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
  $('#elFra').textContent = dmy(etAar); $('#elTil').textContent = dmy(iGaar);

  // Trin 3 og 4: filer
  for (const zone of $$('[data-slip]')) {
    const slags = zone.dataset.slip;
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('over'); laesFiler([...e.dataTransfer.files], slags); });
  }
  for (const inp of $$('[data-filer]')) inp.addEventListener('change', () => { const filer = [...inp.files]; inp.value = ''; laesFiler(filer, inp.dataset.filer); });
  // En fil, der slippes ved siden af feltet, må ikke få browseren til at forlade siden.
  for (const h of ['dragover', 'drop']) window.addEventListener(h, e => { if (!e.target.closest?.('[data-slip]')) e.preventDefault(); });
  for (const liste of $$('.filer')) liste.addEventListener('click', e => { const k = e.target.closest('[data-fjern]'); if (k) fjernFil(+k.dataset.fjern); });
  $('#netabo').addEventListener('change', () => { gem('netabo', $('#netabo').value); kontrol(); });
  $('#nuvaerende').addEventListener('change', () => { gem('egen', $('#nuvaerende').value === 'egen' ? '1' : '0'); visEgen(); kontrol(); });
  for (const id of ['egenTillaeg', 'egenAbo']) {
    if (gem(id)) $('#' + id).value = gem(id);
    $('#' + id).addEventListener('change', () => { gem(id, $('#' + id).value); kontrol(); });
  }
  if (gem('egen') === '1') $('#nuvaerende').value = 'egen';
  visEgen();
  $('#aarsforbrug').addEventListener('change', () => { gem('aarsforbrug', $('#aarsforbrug').value); visHus($('#aarsforbrug').parentElement); });
  if (gem('aarsforbrug')) $('#aarsforbrug').value = gem('aarsforbrug');
  $$('input[name="vej"]').forEach(r => r.addEventListener('change', () => { gem('vej', r.value); visVej(); $('.fejlbesked')?.remove(); stat.haendelse('forbrug-vej', { vej: r.value, mobil: erMobil() }); }));
  const vej = gem('vej') || (tal($('#aarsforbrug').value) > 0 ? 'skoen' : null);
  if (vej) { const r = $(`input[name="vej"][value="${vej}"]`); if (r) r.checked = true; }
  visVej();
  $('#mobilRaad').hidden = !erMobil();
  $('#vejledning').open = !erMobil();
  $('#sendLink').addEventListener('click', sendLink);
  $$('[data-meld-fejl]').forEach(b => b.addEventListener('click', aabnFejl));
  $('#fejlSend').addEventListener('click', sendFejl);
  if (location.hash === '#meld-fejl') setTimeout(aabnFejl, 300);

  // Trin 5
  for (const id of ['intro', 'binding', 'fastpris', 'fraraadede', 'kunBagud'])
    $('#' + id).addEventListener('change', () => { gem(id, $('#' + id).checked ? '1' : '0'); stat.haendelse('krav-valgt', { valg: id + ':' + ($('#' + id).checked ? 'til' : 'fra') }); beregn(); });
  $('#minScore').addEventListener('change', () => { gem('minScore', $('#minScore').value); stat.haendelse('krav-valgt', { valg: 'score:' + ($('#minScore').value || 'alle') }); beregn(); });
  $('#nulstil').addEventListener('click', () => { S.filer = []; S.art.clear(); opdaterFiler(); gaaTil(1); });

  // Navigation
  $$('[data-gaa]').forEach(b => b.addEventListener('click', () => gaaTil(+b.dataset.gaa)));
  $$('[data-naeste]').forEach(b => b.addEventListener('click', () => gaaTil(S.trin + 1, true)));
  $$('[data-tilbage]').forEach(b => b.addEventListener('click', () => gaaTil(S.trin - 1)));
  stat.start();
  window.addEventListener('pagehide', () => stat.haendelse('forlod-siden', { trin: S.trin, sekunder: Math.round((Date.now() - S.trinStart) / 1000) }));
  document.addEventListener('click', e => { const k = e.target.closest('[data-til]'); if (k) gaaTil(+k.dataset.til); });
  visHus();
  gaaTil(1);
  visStatus();
}

function erMobil() {
  return matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
}

function visVej() {
  const v = $('input[name="vej"]:checked')?.value;
  $('#vejFil').hidden = v !== 'fil';
  $('#vejSkoen').hidden = v !== 'skoen';
}

function aabnFejl() {
  $('#fejlSvar').textContent = '';
  $('#fejlDialog').showModal();
}

// Fjern det, der ligner mail, telefon- eller kontonumre, før beskeden sendes
const rens = t => t.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[fjernet]').replace(/\d[\d .-]{6,}\d/g, '[fjernet]').trim();

async function sendFejl() {
  const svar = $('#fejlSvar');
  const tekst = rens($('#fejlTekst').value).slice(0, 400), selskab = rens($('#fejlSelskab').value).slice(0, 80);
  if (!tekst && !selskab) { svar.textContent = 'Skriv lidt om, hvad der er galt, før du sender.'; return; }
  svar.textContent = 'Sender ...';
  if (!await stat.haendelse('fejl-meldt', { emne: $('#fejlEmne').value, selskab, tekst, trin: S.trin })) {
    svar.textContent = 'Beskeden kunne ikke sendes. Måske blokerer din browser statistik. Fortæl det i stedet til Lars.'; return;
  }
  $('#fejlTekst').value = ''; $('#fejlSelskab').value = '';
  svar.textContent = 'Tak. Beskeden er sendt.';
}

async function sendLink() {
  const url = location.origin + location.pathname;
  const svar = $('#sendLinkSvar');
  try {
    if (navigator.share) { await navigator.share({ title: 'Find din billigste elaftale', url }); svar.textContent = ''; return; }
    await navigator.clipboard.writeText(url);
    svar.textContent = 'Linket er kopieret. Sæt det ind i en mail eller besked til dig selv.';
  } catch (e) {
    if (e.name !== 'AbortError') svar.textContent = 'Skriv adressen af: ' + url;
  }
}

const TRIN_NAVN = ['', 'Hvor bor du', 'Dit hjem', 'Dit forbrug', 'Tjek regninger', 'Resultat'];

function gaaTil(n, fraKnap = false) {
  n = Math.max(1, Math.min(5, n));
  if (n > 1 && !omraade()) { visFejl(1, 'Skriv dit postnummer først, så jeg ved, hvilke priser der gælder hos dig.'); if (S.trin === 1 && S.harVist) { $('#postnr').focus(); return; } n = 1; }
  if (fraKnap && n === 4 && S.trin === 3 && !harForbrug()) {
    visFejl(3, $('input[name="vej"]:checked')?.value === 'skoen'
      ? 'Skriv dit årsforbrug i kWh, så regner jeg videre.'
      : $('input[name="vej"]:checked') ? 'Der ligger ingen brugbar fil endnu. Læg filen fra Eloverblik ind, eller vælg "Skriv et tal".'
      : 'Vælg, om du vil hente en fil eller skrive et tal.');
    return;
  }
  if (fraKnap && S.trin === 4 && n === 5 && !S.fakturaer.length) stat.haendelse('spring-over-regninger');
  $$('.fejlbesked').forEach(e => e.remove());
  if (n !== S.trin) $('#melding').hidden = true;
  if (S.trinStart && n !== S.trin) {
    stat.haendelse('tid-paa-trin', { trin: S.trin, sekunder: Math.round((Date.now() - S.trinStart) / 1000) });
    if (S.trin === 1) stat.haendelse('omraade', { omraade: omraade(), net: $('#net').value });
    if (S.trin === 2) stat.haendelse('hjem', { elbil: $('#h_elbil').checked, sol: $('#h_sol').checked, batteri: $('#h_batteri').checked, elvarme: $('#h_varme').checked,
      nyt: ['elbil', 'sol', 'batteri', 'varme'].filter(x => $('#h_' + x).checked && $('#n_' + x).checked).join(',') || 'intet' });
  }
  if (n !== S.trin || !S.trinStart) { stat.sidevisning('/trin-' + n, `Trin ${n}: ${TRIN_NAVN[n]}`); S.trinStart = Date.now(); }
  S.trin = n;
  $$('.trin').forEach(s => { s.hidden = +s.dataset.trin !== n; });
  $$('[data-gaa]').forEach(b => {
    b.classList.toggle('aktiv', +b.dataset.gaa === n);
    b.classList.toggle('faerdig', +b.dataset.gaa < n);
    if (+b.dataset.gaa === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  });
  $('#tilbageTop').hidden = n === 1;
  if (n !== 5) visHus();
  $('#trintaeller').textContent = `Trin ${n} af 5`;
  if (n === 4) kontrol();
  if (n === 5) beregn();
  // Nyt trin: op til toppen, og flyt fokus til spørgsmålet, så det også bliver læst op.
  if (S.harVist) { window.scrollTo(0, 0); $(`.trin[data-trin="${n}"] h1`).focus({ preventScroll: true }); }
  S.harVist = true;
}

function harForbrug() {
  return S.maalepunkter.some(m => !m.fejl && !m.ingen && !m.produktion) || tal($('#aarsforbrug').value) > 0;
}

function visFejl(trin, tekst) {
  const s = $(`.trin[data-trin="${trin}"] [data-naeste]`);
  let p = s.previousElementSibling;
  if (!p || !p.classList.contains('fejlbesked')) { p = document.createElement('p'); p.className = 'fejlbesked'; p.setAttribute('role', 'alert'); s.before(p); }
  p.textContent = tekst;
}

// Huset øverst viser det, man har fortalt og lagt ind.
function visHus(fra, ekstra = []) {
  const ud = omraade() ? ['hus'] : [];
  for (const x of ['elbil', 'sol', 'batteri', 'varme']) if ($('#h_' + x).checked) ud.push(x);
  const ok = S.filer.filter(f => f.status === 'ok');
  ud.push(...ok.filter(f => f.mp).map(() => 'forbrug'));
  if (!ok.some(f => f.mp) && tal($('#aarsforbrug').value) > 0) ud.push('tal');
  ud.push(...ok.filter(f => f.faktura).map(() => 'regning'), ...ekstra);
  tegnHus(ud, fra);
}

// Kort besked nederst på skærmen, evt. med en knap.
let meldingUr;
function melding(tekst, { fejl = false, knap, klik } = {}) {
  const m = $('#melding');
  m.className = fejl ? 'fejl' : ''; m.replaceChildren(Object.assign(document.createElement('span'), { textContent: tekst }));
  if (knap) { const k = document.createElement('button'); k.textContent = knap; k.addEventListener('click', () => { m.hidden = true; klik(); }); m.append(k); }
  m.hidden = false; clearTimeout(meldingUr); meldingUr = setTimeout(() => { m.hidden = true; }, knap || fejl ? 9000 : 5000);
}

// ---------- Trin 1: område og netselskab ----------

function omraade() { return $('input[name=omraade]:checked')?.value || null; }
function firmaer() { return S.firmaer[omraade()] || []; }

function saetOmraade(o) {
  if (!o) { fyldNet(); return; }
  $$('input[name=omraade]').forEach(r => { r.checked = r.value === o; });
  gem('omraade', o);
  $('.fejlbesked')?.remove();
  fyldNet(); visOmraade(); visHus($('#omraadeSvar'));
}

function visOmraade() {
  const svar = $('#omraadeSvar'); if (!omraade()) return;
  svar.hidden = false;
  svar.innerHTML = `<b>${omraade() === 'DK1' ? 'Vestdanmark' : 'Østdanmark'}.</b> Jeg regner med ${esc((netselskab()?.name || '').replace(/ C$/, ''))} som dit netselskab. Er det et andet, så ret det herunder.`;
}

function fyldNet() {
  const o = omraade();
  const liste = o ? S.netselskaber.filter(s => s.priceArea === o) : S.netselskaber;
  const valgt = gem('net');
  $('#net').innerHTML = (o ? '' : '<option value="">Vælg først prisområde</option>') +
    liste.map(s => `<option value="${esc(s.id)}" ${s.id === valgt ? 'selected' : ''}>${esc(s.name.replace(/ C$/, ''))}</option>`).join('');
  if (valgt && liste.some(s => s.id === valgt)) $('#net').value = valgt;
  else if (o === 'DK1' && liste.some(s => s.id === 'n1_c')) $('#net').value = 'n1_c';
  else if (o === 'DK2' && liste.some(s => s.id === 'radius_c')) $('#net').value = 'radius_c';
  fyldNuvaerende();
  visStatus();
}

function netselskab() { return S.netselskaber.find(s => s.id === $('#net').value); }

// Hentes elaftalerne ikke i tre døgn, siger siden det tydeligt i stedet for at regne videre i stilhed.
const FOR_GAMLE = 3 * 864e5;
function visStatus() {
  const m = S.meta, tid = Date.parse(m?.opdateret), gamle = !(Date.now() - tid < FOR_GAMLE);
  $('#gamleData').hidden = !gamle;
  if (gamle) $('#gamleData').textContent = (tid ? `Elaftalerne er ikke blevet opdateret siden ${new Date(tid).toLocaleDateString('da-DK', { dateStyle: 'long' })}. ` : 'Jeg ved ikke, hvornår elaftalerne sidst blev opdateret. ') +
    'Priserne kan have ændret sig, så tjek dem hos elselskabet, før du skifter.';
  const antal = firmaer().reduce((n, f) => n + (f.products || []).length, 0);
  $('#status').textContent = m
    ? `Elaftalerne er opdateret ${new Date(m.opdateret).toLocaleString('da-DK', { dateStyle: 'long', timeStyle: 'short' })}` +
      (omraade() ? `: ${firmaer().length} elselskaber og ${antal} aftaler.` : '.')
    : '';
}

// ---------- Trin 2: hjemmet ----------

function visHjem() {
  const elbil = $('#h_elbil').checked, sol = $('#h_sol').checked, bat = $('#h_batteri').checked, varme = $('#h_varme').checked;
  $$('[data-vis="h_elbil"]').forEach(d => { d.hidden = !elbil; });
  $$('.kun-sol').forEach(d => { d.hidden = !sol; });
  $('#nytBoks').hidden = !(elbil || sol || bat || varme);
  $$('[data-ny]').forEach(l => { l.hidden = !$('#' + l.dataset.ny).checked; });
  $$('[data-vis-ny]').forEach(d => { d.hidden = !d.dataset.visNy.split(' ').some(id => $('#' + id).checked && $('#h_' + id.slice(2)).checked); });
  const km = tal($('#ny_km').value);
  $('#ny_km_tekst').textContent = km > 0
    ? `Det svarer til cirka ${Math.round(km * 0.2).toLocaleString('da-DK')} kWh om året, som jeg lægger oven i dit forbrug.`
    : 'En elbil bruger cirka 0,2 kWh pr. km, når man regner lidt ladetab med.';
  const betal = $('input[name=elbil]:checked')?.value;
  const t = [];
  if (elbil && betal === 'regning') t.push('Elbilen bruger meget strøm, og ofte om aftenen eller natten. Derfor er det vigtigt at regne time for time: en aftale med lavt tillæg om natten kan spare mange penge.');
  if (elbil && betal === 'lade') t.push('Med en ladeaftale går strømmen til bilen normalt stadig gennem husets elmåler. Så er den med i dine data fra Eloverblik og i sammenligningen. Ladeselskabets eget abonnement regner jeg ikke med.');
  if (elbil && betal === 'egenmaaler') t.push('Har bilen sin egen måler og elregning, så hent kun husets målepunkt i Eloverblik. Bilens aftale kan du sammenligne for sig, med bilens eget målepunkt.');
  if (sol) t.push('Med solceller har du to målepunkter i Eloverblik: et for den strøm, du køber, og et for den, du sælger. Hent begge, så regner jeg også ud, hvilket selskab der betaler mest for din overskudsstrøm.');
  if (bat) t.push('Batteriet flytter dit forbrug til andre timer. Dine data fra Eloverblik viser forbruget, som det er med batteriet, så det er med i beregningen.');
  if (varme) t.push('Med varmepumpe eller elvarme bruger du meget mere strøm om vinteren. Hent derfor et helt år, ellers bliver årsbeløbet forkert.');
  $('#tipsBoks').hidden = !t.length;
  $('#hjemTips').innerHTML = t.map(x => `<p>${esc(x)}</p>`).join('');
}

// ---------- Filer ----------

// S.filer er den eneste sandhed om, hvad der er lagt ind. Målere og regninger udledes af den.
let filNr = 0;
async function laesFiler(filer, felt) {
  const nye = filer.map(fil => ({ id: ++filNr, navn: fil.name, fil, felt, status: 'laeser' }));
  S.filer.push(...nye); visFiler();
  let ok = 0, sidst = '';
  for (const p of nye) {
    const type = (p.navn.match(/\.([a-z0-9]+)$/i) || [, '?'])[1].toLowerCase();
    try {
      if (!/^(pdf|xlsx|xls|csv|txt)$/.test(type)) throw new Error('Den filtype kan jeg ikke læse. Brug PDF til regninger og Excel (xlsx) eller CSV til forbrug.');
      const data = await p.fil.arrayBuffer();
      p.aftryk = await aftryk(data, p.fil);
      const ens = S.filer.find(x => x !== p && x.status === 'ok' && x.aftryk === p.aftryk);
      if (ens) { // Præcis samme fil igen: læg den ikke ind, men vis, hvor den ligger.
        S.filer = S.filer.filter(x => x !== p); visFiler(); blink(ens.id);
        melding(`${p.navn} ligger her allerede, så jeg har ikke lagt den ind igen.`);
        stat.haendelse('fil-dobbelt', { felt, type }); continue;
      }
      if (type === 'pdf') { p.faktura = await laesPdf(data); p.laestTotal = p.faktura.total; }
      else p.mp = type === 'csv' || type === 'txt' ? laesMaaledata(csvTilRaekker(await p.fil.text())) : await laesXlsx(data);
      p.status = 'ok';
      if (!S.filer.includes(p)) continue; // fjernet, mens den blev læst
      ok++; sidst = p.navn;
      if (p.faktura) brugRegning(p.faktura);
      stat.haendelse('fil-indlaest', { felt, type });
    } catch (e) {
      p.status = 'fejl'; p.fejl = e.message; p.mp = p.faktura = undefined;
      stat.haendelse('fil-fejl', { felt, type, fejl: e.message.slice(0, 120) });
      if (S.filer.includes(p)) melding(`${p.navn} kunne ikke læses. Se hvorfor ved filen.`, { fejl: true });
    }
    opdaterFiler(p.status === 'ok' ? p.id : null);
    visRaekke(p.id);
  }
  $('.fejlbesked')?.remove();
  if (ok && ok === nye.length) melding(ok === 1 ? `${sidst} er lagt ind.` : `${ok} filer er lagt ind.`);
  if (felt === 'forbrug') $('#vejledning').open &&= !ok;
}

async function aftryk(data, fil) {
  if (!crypto.subtle) return [fil.name, fil.size, fil.lastModified].join('|');
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Rul filen ind midt på skærmen, så den ikke ligger bag knappen eller beskeden nederst.
function visRaekke(id) { const li = $$(`li[data-fil="${id}"]`).find(x => x.offsetParent); li?.scrollIntoView({ block: 'center' }); return li; }
function blink(id) { visRaekke(id)?.classList.add('blink'); }

// Regningen kan fortælle, hvilken aftale man har, og hvad netabonnementet er.
function brugRegning(f) {
  if (f.netabonnement && !$('#netabo').value) { $('#netabo').value = f.netabonnement.toFixed(2).replace('.', ','); gem('netabo', $('#netabo').value); S.netaboFra = $('#netabo').value; }
  const v = f.firmaSlug && f.produktId ? f.firmaSlug + '|' + f.produktId : '';
  if (v && $('#nuvaerende').value !== 'egen' && [...$('#nuvaerende').options].some(o => o.value === v)) { $('#nuvaerende').value = v; S.aftaleFra = v; }
}

function fjernFil(id) {
  const i = S.filer.findIndex(f => f.id === id); if (i < 0) return;
  const [f] = S.filer.splice(i, 1);
  const foer = { aftale: $('#nuvaerende').value, netabo: $('#netabo').value, aftaleFra: S.aftaleFra, netaboFra: S.netaboFra };
  // Det, der kun stod på den fjernede regning, skal ikke blive hængende i felterne.
  if (f.faktura) {
    if (S.aftaleFra && $('#nuvaerende').value === S.aftaleFra) { $('#nuvaerende').value = ''; S.aftaleFra = null; }
    if (S.netaboFra && $('#netabo').value === S.netaboFra) { $('#netabo').value = ''; gem('netabo', ''); S.netaboFra = null; }
    for (const x of S.filer) if (x.status === 'ok' && x.faktura) brugRegning(x.faktura);
  }
  if (f.url) { URL.revokeObjectURL(f.url); f.url = null; }
  opdaterFiler();
  $(`[data-slip="${f.felt}"] h2`)?.setAttribute('tabindex', '-1'); $(`[data-slip="${f.felt}"] h2`)?.focus({ preventScroll: true });
  stat.haendelse('fil-fjernet', { felt: f.felt });
  melding(`${f.navn} er fjernet.`, { knap: 'Fortryd', klik: () => {
    S.filer.splice(Math.min(i, S.filer.length), 0, f);
    if (f.faktura) { $('#nuvaerende').value = foer.aftale; $('#netabo').value = foer.netabo; gem('netabo', foer.netabo); S.aftaleFra = foer.aftaleFra; S.netaboFra = foer.netaboFra; visEgen(); }
    opdaterFiler(f.id);
  } });
}

function opdaterFiler(nyId) {
  const ok = S.filer.filter(f => f.status === 'ok');
  const m = samlMaalepunkter(ok, S.art), r = samlFakturaer(ok);
  S.maalepunkter = m.maalepunkter; S.fakturaer = r.fakturaer; S.dobbelt = m.dobbelt; S.dobbeltRegning = r.dobbelt;
  visFiler();
  visHus(nyId ? $$(`li[data-fil="${nyId}"]`).find(li => li.offsetParent) : null);
  kontrol();
}

function visFiler() {
  const aabne = new Set($$('.filer details[open]').map(d => d.closest('li').dataset.fil));
  const tegn = (el, filer) => { el.innerHTML = filer.map(filRaekke).join(''); for (const d of el.querySelectorAll('details')) if (aabne.has(d.closest('li').dataset.fil)) d.open = true; };
  tegn($('#forbrugListe'), S.filer.filter(f => f.felt === 'forbrug' || f.mp));
  tegn($('#fakturaListe'), S.filer.filter(f => f.felt === 'faktura' || f.faktura));
  $$('.filer [data-mp]').forEach(el => el.addEventListener('change', () => { S.art.set(el.dataset.mp, el.value); opdaterFiler(); }));
}

function filRaekke(f) {
  const ramme = (klasse, ikon, linje, mere = '') => `<li data-fil="${f.id}" class="${klasse}"><div class="filhoved">${bobleHtml(ikon)}
    <span><strong>${esc(f.navn).replace(/[_.]/g, '<wbr>$&')}</strong><small>${linje}</small></span><button class="fjern" data-fjern="${f.id}" aria-label="Fjern ${esc(f.navn)}">Fjern</button></div>${mere}</li>`;
  if (f.status === 'laeser') return ramme('laeser', f.felt === 'faktura' ? 'regning' : 'forbrug', 'Læser filen');
  if (f.status === 'fejl') return ramme('fejl', 'fejl', 'Kunne ikke læses', `<p class="tekst">${esc(f.fejl)}</p>`);
  return f.faktura ? regningRaekke(f, ramme) : forbrugRaekke(f, ramme);
}

function regningRaekke(f, ramme) {
  const x = f.faktura, periode = x.fra && x.til ? `${pDato(x.fra)} til ${pDato(x.til)}` : '';
  const firma = [...S.firmaer.DK1, ...S.firmaer.DK2].find(y => y.slug === x.firmaSlug)?.name;
  f.url ||= URL.createObjectURL(new Blob([f.fil], { type: 'application/pdf' }));
  const mangler = !periode ? 'Jeg kan ikke finde perioden i regningen, så jeg kan ikke regne den efter.' : !x.total ? 'Jeg kan ikke finde beløbet. Skriv det selv herunder.' : '';
  const ens = S.dobbeltRegning?.get(f.id);
  const obs = ens ? `Det er den samme regning som i ${esc(ens)}. Den tæller kun én gang, så du kan roligt fjerne den ene.` : mangler;
  return ramme(obs ? 'obs' : 'ok', 'regning', `<b>✓ Lagt ind</b>${periode ? '<br>' + periode : ''}`, `${obs ? `<p class="tekst">${obs}</p>` : ''}
    <details><summary>Se filen</summary><p>${firma ? `Elselskab: ${esc(firma)}<br>` : ''}Forbrug: ${x.kwh ? kwhTekst(x.kwh) : 'ikke fundet'}<br>Beløb: ${x.total ? kr2(x.total) : 'ikke fundet'}</p>
      <p><a href="${f.url}" target="_blank" rel="noopener">Åbn regningen</a></p>${f.felt === 'forbrug' ? '<p>Den hører til regningerne, så du ser den også i næste trin.</p>' : ''}</details>`);
}

function forbrugRaekke(f, ramme) {
  const maalere = f.mp.map(m => ({ m, x: S.maalepunkter.find(y => y.noegle === maalerNoegle(m)) || m, d: S.dobbelt.get(f.id + '|' + maalerNoegle(m)) }));
  const kwh = m => m.raekker.reduce((s, r) => s + r.kwh, 0);
  const slags = x => x.produktion ? 'Du solgte' : x.ingen ? 'Ikke med' : 'Du købte';
  const vigtige = maalere.filter(y => !y.x.ingen);
  const linje = vigtige.length ? vigtige.map(({ m, x }) => `${slags(x)} ${kwhTekst(kwh(m))}`).join('<br>') : 'Ingen målere fra filen er med';
  const obs = [];
  for (const { m, x, d } of vigtige) {
    if (d) obs.push(d.alle ? `Alle timerne ligger også i ${esc(d.med)}. De tæller kun én gang, så du kan roligt fjerne den ene fil.` : `${d.ens.toLocaleString('da-DK')} af timerne ligger også i ${esc(d.med)}. De tæller kun én gang.`);
    const dage = Math.round(x.raekker.length / 24);
    if (dage < 300) obs.push(`Der er kun ${dage} dage med. Hent gerne et helt år, så alle årstider er med.`);
  }
  const mere = maalere.map(({ m, x }) => `<p><b>Måler ...${esc(String(m.id).slice(-4))}</b><br>${esc(dato(m.raekker[0]?.t))} til ${esc(dato(m.raekker.at(-1)?.t))}, ${kwhTekst(kwh(m))}</p>${x.ingen ? '' : maanedsBarer(m.raekker)}
    <label>Det er <select data-mp="${esc(maalerNoegle(m))}"><option value="forbrug" ${!x.produktion && !x.ingen ? 'selected' : ''}>strøm, jeg køber</option>
      <option value="produktion" ${x.produktion ? 'selected' : ''}>strøm, jeg sælger (solceller)</option><option value="ingen" ${x.ingen ? 'selected' : ''}>ikke med</option></select></label>`).join('');
  return ramme(obs.length ? 'obs' : 'ok', 'forbrug', `<b>✓ Lagt ind</b><br>${linje}`, `${[...new Set(obs)].map(o => `<p class="tekst">${o}</p>`).join('')}<details><summary>Se filen</summary>${mere}</details>`);
}

const pDato = iso => iso.split('-').reverse().map(Number).join('.');

let pdfjs;
async function laesPdf(data) {
  pdfjs = pdfjs || await import(PDFJS);
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  const sider = [];
  for (let i = 1; i <= doc.numPages; i++) sider.push((await (await doc.getPage(i)).getTextContent()).items);
  const tekst = pdfSiderTilTekst(sider);
  if (tekst.replace(/\s/g, '').length < 50) throw new Error('PDF\'en har ingen tekst, den er nok scannet som et billede. Hent regningen som PDF hos elselskabet i stedet.');
  return laesFaktura(tekst, [...S.firmaer.DK1, ...S.firmaer.DK2], S.netselskaber);
}

async function laesXlsx(data) {
  if (!window.XLSX) await new Promise((ok, fejl) => {
    const s = document.createElement('script'); s.src = XLSX_URL; s.onload = ok; s.onerror = () => fejl(new Error('Kunne ikke hente Excel-læseren. Tjek internetforbindelsen.'));
    document.head.appendChild(s);
  });
  const wb = window.XLSX.read(data, { type: 'array' });
  const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
  return laesMaaledata(rows);
}

function dato(t) {
  if (!isFinite(t)) return '?';
  const l = lokal(t); return `${l.d}.${l.m}.${l.y}`;
}

// ---------- Priser ----------

async function hentPriser(netId, maaneder, slags) {
  const cache = slags === 'salg' ? S.salgCache : S.prisCache;
  const kort = new Map(); const mangler = [];
  for (const mk of maaneder) {
    const noegle = netId + '/' + mk;
    if (!cache.has(noegle)) {
      let rows = null;
      let fil = null;
      try { fil = await hentJson(`data/${slags}/${netId}/${mk}.json`); } catch { fil = null; }
      rows = fil?.rows || null;
      // En ufærdig fil, der er mere end et døgn gammel, bliver ikke opdateret af siden selv.
      // Så henter brugerens browser måneden hos Strømligning og bruger filen, hvis det ikke lykkes.
      const gammel = fil && !fil.komplet && (Date.now() - Date.parse(fil.hentet || 0)) > 86400e3;
      if (!rows || gammel) {
        const live = await hentLive(netId, mk, slags).catch(() => null);
        if (live && live.length >= (rows?.length || 1)) rows = live;
      }
      cache.set(noegle, rows);
    }
    const rows = cache.get(noegle);
    if (!rows || !rows.length) { mangler.push(mk); continue; }
    const spot = slags === 'priser' ? await hentSpot(netId, mk) : null;
    for (const r of rows) kort.set(r[0], slags === 'salg' ? r[1] : { spot: spot?.get(r[0]) ?? r[1], net: r[2], afgift: r[3] });
  }
  return { kort, mangler };
}

// Spotpris fra Energinet (Energi Data Service). Mangler filen, bruges Strømlignings spotpris.
async function hentSpot(netId, mk) {
  const omr = S.netselskaber.find(s => s.id === netId)?.priceArea;
  if (!omr) return null;
  const noegle = omr + '/' + mk;
  if (!S.spotCache.has(noegle)) {
    let kort = null;
    try { kort = new Map((await hentJson(`data/spot/${omr}/${mk}.json`)).rows); } catch { kort = null; }
    S.spotCache.set(noegle, kort);
  }
  return S.spotCache.get(noegle);
}

// Reserve: hent direkte fra Strømligning, hvis måneden ikke ligger i data-mappen.
async function hentLive(netId, mk, slags) {
  const [y, m] = mk.split('-').map(Number);
  const fra = new Date(fraLokal(y, m, 1) * 1000).toISOString();
  const til = new Date((fraLokal(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - 1) * 1000).toISOString();
  const sti = slags === 'salg' ? '/prices/production' : '/prices';
  const d = await hentJson(`${STROMLIGNING}${sti}?supplierId=${encodeURIComponent(netId)}&from=${fra}&to=${til}`);
  const timer = new Map();
  for (const p of d.prices || []) {
    const t = Math.floor(Date.parse(p.date) / 1000);
    const det = p.details || {};
    const v = x => (x && typeof x.value === 'number') ? x.value : 0;
    const r = slags === 'salg' ? [p.price.value]
      : [v(det.electricity), v(det.transmission?.systemTariff) + v(det.transmission?.netTariff) + v(det.distribution), v(det.electricityTax)];
    const h = t - t % 3600;
    if (!timer.has(h)) timer.set(h, []);
    timer.get(h).push(r);
  }
  return [...timer.entries()].sort((a, b) => a[0] - b[0])
    .map(([h, vs]) => [h, ...vs[0].map((_, i) => vs.reduce((s, x) => s + x[i], 0) / vs.length)]);
}

function maanederMellem(fraT, tilT) {
  const ud = new Set();
  for (let t = fraT; t < tilT; t += 86400 * 25) ud.add(maanedNoegle(t));
  ud.add(maanedNoegle(tilT - 1));
  return [...ud].sort();
}

// ---------- Grundlaget ----------

function saml(liste) {
  const m = new Map();
  for (const mp of liste) for (const r of mp.raekker) m.set(r.t, (m.get(r.t) || 0) + r.kwh);
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([t, kwh]) => ({ t, kwh }));
}

// Regningerne er med vilje ikke med her. De bruges kun til at tjekke aftalen og beregningen i trin 4.
function forbrugsgrundlag() {
  const ok = S.maalepunkter.filter(m => !m.fejl && !m.ingen);
  const brug = ok.filter(m => !m.produktion), salg = ok.filter(m => m.produktion);
  if (brug.length) return { forbrug: saml(brug), produktion: saml(salg), kilde: 'timedata' };
  const aar = tal($('#aarsforbrug').value);
  if (aar > 0) {
    const nu = lokal(Date.now() / 1000);
    const til = fraLokal(nu.y, nu.m, 1), fra = fraLokal(nu.y - 1, nu.m, 1);
    return { forbrug: syntetiskForbrug(fra, til, aar * (til - fra) / (8766 * 3600)), produktion: saml(salg), kilde: 'aarsforbrug' };
  }
  return null;
}

function nytTekst(n) {
  if (!n) return '';
  const dele = [];
  const MDR_LANG = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
  const fra = x => x.fra ? ` for tiden før 1. ${MDR_LANG[lokal(x.fra).m - 1]} ${lokal(x.fra).y}, hvor den ikke var med i dit forbrug` : ' for hele året';
  if (n.elbil?.kwh > 0) dele.push(`Jeg har lagt ${kwhTekst(n.elbil.kwh)} om året til elbilen${fra(n.elbil)}, med opladning ${n.elbil.lader === 'aften' ? 'om aftenen' : 'om natten'}.`);
  else if (n.elbil) dele.push('Du har sat kryds ved ny elbil, men ikke skrevet, hvor langt du kører. Så er bilen ikke med i beregningen.');
  if (n.varme?.kwh > 0) dele.push(`Jeg har lagt ${kwhTekst(n.varme.kwh)} om året til varmepumpen eller elvarmen${fra(n.varme)}, mest om vinteren.`);
  else if (n.varme) dele.push('Du har sat kryds ved ny varmepumpe eller elvarme, men ikke skrevet, hvor meget den bruger. Så er den ikke med i beregningen.');
  if (n.sol || n.batteri) dele.push(`Nye ${n.sol && n.batteri ? 'solceller og batteri' : n.sol ? 'solceller' : 'batteri'} er ikke regnet med. Beløbene er derfor for høje, men listen over de billigste kan stadig bruges.`);
  return dele.length ? `<p class="advarsel-boks"><b>Nyt i hjemmet.</b> ${dele.map(esc).join(' ')}</p>` : '';
}

// Nyt i hjemmet, som ikke er med i sidste års tal
function nyt() {
  const maaned = v => { if (!v) return null; const [y, m] = v.split('-').map(Number); return fraLokal(y, m, 1); };
  const er = id => $('#h_' + id).checked && $('#n_' + id).checked;
  return {
    elbil: er('elbil') ? { kwh: tal($('#ny_km').value) * 0.2, fra: maaned($('#ny_elbil_dato').value), lader: $('#ny_lader').value } : null,
    varme: er('varme') ? { kwh: tal($('#ny_varme_kwh').value), fra: maaned($('#ny_varme_dato').value) } : null,
    sol: er('sol'), batteri: er('batteri')
  };
}

function medNyt(forbrug) {
  const n = nyt();
  let f = forbrug;
  if (n.elbil?.kwh > 0) f = tilfoejEkstra(f, n.elbil.kwh, 'elbil', n.elbil.fra, n.elbil.lader);
  if (n.varme?.kwh > 0) f = tilfoejEkstra(f, n.varme.kwh, 'varme', n.varme.fra);
  return { forbrug: f, n };
}

function gyldigeFakturaer() {
  return S.fakturaer.filter(f => !f.fejl && f.fra && f.til).map(f => {
    const [y1, m1, d1] = f.fra.split('-').map(Number); const [y2, m2, d2] = f.til.split('-').map(Number);
    return { ...f, a: fraLokal(y1, m1, d1), b: fraLokal(y2, m2, d2) + 86400 };
  });
}

function valgene() {
  return {
    betaling: $('#betaling').value, netabonnement: tal($('#netabo').value) || 0,
    fastpris: $('#fastpris').checked, binding: $('#binding').checked, fraraadede: $('#fraraadede').checked,
    intro: $('#intro').checked, omraade: omraade(),
    kunBagud: $('#kunBagud').checked, minScore: $('#minScore').value === '' ? null : Number($('#minScore').value)
  };
}

function fyldNuvaerende() {
  const valgt = $('#nuvaerende').value;
  const opt = ['<option value="">Ved ikke</option>', '<option value="egen">Min aftale står ikke på listen</option>'];
  for (const f of [...firmaer()].sort((a, b) => a.name.localeCompare(b.name, 'da')))
    for (const p of f.products || [])
      if (p.productType !== 'production') opt.push(`<option value="${esc(f.slug + '|' + p.id)}">${esc(f.name)}: ${esc(p.name)}</option>`);
  $('#nuvaerende').innerHTML = opt.join('');
  if (valgt) $('#nuvaerende').value = valgt;
  if ($('#nuvaerende').selectedIndex < 0) $('#nuvaerende').value = '';
}

function visEgen() { $('#egenAftale').hidden = $('#nuvaerende').value !== 'egen'; }

// En spotprisaftale, brugeren selv skriver ind. Felterne er med moms, beregningen regner uden.
function egenAftale() {
  const tillaeg = tal($('#egenTillaeg').value), abo = tal($('#egenAbo').value);
  if (!Number.isFinite(tillaeg) || !Number.isFinite(abo)) return null;
  return {
    f: { name: 'dit elselskab', slug: 'egen', products: [] },
    p: { id: 'egen', name: 'din aftale i dag', productType: 'variable', consumptionSurcharge: tillaeg / 125, subscriptionMonthly: abo / 1.25, feesMonthly: 0, prices: [], fees: [] }
  };
}

function nuvaerendeAftale() {
  const v = $('#nuvaerende').value; if (!v) return null;
  if (v === 'egen') return egenAftale();
  const [slug, id] = v.split('|');
  const f = firmaer().find(x => x.slug === slug); const p = f?.products.find(x => x.id === id);
  return f && p ? { f, p } : null;
}

// ---------- Trin 4: kontrol af regningerne ----------

let kontrolNr = 0;
async function kontrol() {
  const nr = ++kontrolNr, boks = $('#kontrol'), fakt = gyldigeFakturaer();
  if (!fakt.length) { boks.innerHTML = ''; return; }
  const nu = nuvaerendeAftale(), net = $('#net').value;
  const g = saml(S.maalepunkter.filter(m => !m.ingen && !m.produktion));
  const rk = [], domme = [];
  for (const f of fakt) {
    const egne = g.filter(x => x.t >= f.a && x.t < f.b), kwhData = egne.reduce((s, x) => s + x.kwh, 0);
    let beregnet = null;
    if (nu && (egne.length || f.kwh > 0)) {
      const del = egne.length ? egne : syntetiskForbrug(f.a, f.b, f.kwh);
      const { kort } = await hentPriser(net, maanederMellem(f.a, f.b), 'priser');
      if (nr !== kontrolNr) return; // der er ændret noget imens
      const r = beregnProdukt(nu.f, nu.p, del, kort, valgene());
      if (r.timerMedPris) beregnet = r.ialt;
    }
    const afv = beregnet != null && f.total > 0 ? Math.abs(beregnet - f.total) / f.total : null;
    if (afv != null) domme.push(afv <= 0.03);
    const dom = afv == null ? '' : afv <= 0.03 ? '<span class="dom god">Passer</span>' : afv <= 0.08 ? '<span class="dom obs">Tæt på</span>' : '<span class="dom skidt">Passer ikke</span>';
    rk.push(`<div class="regn"><p><b>${pDato(f.fra)} til ${pDato(f.til)}</b>${dom}</p>
      <label>Regningens beløb <input inputmode="decimal" data-f="${f.filId}" value="${f.total ? f.total.toFixed(2).replace('.', ',') : ''}"></label>
      <p><span>Jeg får</span><b>${beregnet != null ? kr2(beregnet) : '-'}</b></p>
      ${egne.length && f.kwh > 0 && Math.abs(kwhData - f.kwh) / f.kwh > 0.02 ? `<p class="lille">Regningen siger ${kwhTekst(f.kwh)}, men filen fra Eloverblik siger ${kwhTekst(kwhData)}.</p>` : ''}</div>`);
  }
  const noegle = domme.join(',');
  if (domme.length && noegle !== S.sidsteDom) { S.sidsteDom = noegle; stat.haendelse('regningstjek', { passer: domme.filter(Boolean).length, afviger: domme.filter(d => !d).length }); }
  const alle = domme.length && domme.every(Boolean);
  boks.innerHTML = `<div class="plade"><h2>${!nu ? 'Hvilken aftale er regningerne for?' : !domme.length ? 'Jeg kan ikke regne dem efter endnu' : alle ? 'Det passer. Du kan stole på mit svar.' : 'Ikke alle regninger passer'}</h2>
    ${!nu ? `<p>${$('#nuvaerende').value === 'egen' ? 'Skriv både tillæg og abonnement herunder, så regner jeg efter.' : 'Jeg kunne ikke se det på regningen. Vælg aftalen herunder, så regner jeg efter.'}</p>` : ''}
    ${nu && !g.length ? '<p class="lille">Uden en fil fra Eloverblik bliver tjekket kun omtrentligt.</p>' : ''}${rk.join('')}
    ${domme.length && !alle ? `<details><summary>Hvad kan jeg gøre?</summary><ol><li>Tjek regningens beløb herover. Jeg kan have læst det forkert, og så kan du rette det.</li><li>Tjek, at aftalen herunder er den rigtige.</li>
      <li>Tjek netabonnementet. Står det ikke på regningen, så lad feltet være tomt.</li><li>Er der andet end strøm på regningen, fx solcellestrøm, aconto eller rykkergebyr, passer beløbet ikke, selv om jeg regner rigtigt.</li></ol>
      <p>Du kan sagtens gå videre. Passer det stadig ikke, vil jeg gerne have, at du <button class="tekstknap" data-fejl>melder en fejl</button>.</p></details>` : ''}
    ${domme.length ? '<p class="lille">"Passer" betyder, at jeg rammer inden for 3 %.</p>' : ''}</div>`;
  $('#kontrol [data-fejl]')?.addEventListener('click', aabnFejl);
  $$('#kontrol [data-f]').forEach(el => el.addEventListener('change', () => { const f = S.filer.find(x => x.id === +el.dataset.f); f.faktura.total = tal(el.value); opdaterFiler(); }));
}

// ---------- Omdømme og skift ----------

const sikkerLink = u => /^https?:\/\//i.test(u || '') ? u : '';
function trustpilotLink(navn) { return `https://dk.trustpilot.com/search?query=${encodeURIComponent(navn)}`; }
function klagerLink(navn) { return `https://www.google.com/search?q=${encodeURIComponent(`"${navn}" elselskab påbud OR politianmeldelse OR dom OR Ankenævnet`)}`; }
const omdoemmeLinks = x => `<a data-stat="trustpilot-klik" data-stat-info="${esc(x.firma)}" href="${trustpilotLink(x.firma)}" target="_blank" rel="noopener">Trustpilot</a> og
  <a data-stat="klager-klik" data-stat-info="${esc(x.firma)}" href="${klagerLink(x.firma)}" target="_blank" rel="noopener">klager og domme</a>`;
const pointTekst = x => x.score != null ? `<span class="score ${x.score >= 80 ? 'god' : x.score >= 60 ? '' : 'svag'}">${x.score} point</span> hos Strømligning` : '';
function faktorTekst(x) { return esc((x.faktorer || []).filter(f => f && f.reason).map(f => `${f.name || f.shortName}: ${f.reason}`).join('. ')); }
// Strømlignings minuspunkter med korte navne, fx "Skjulte udgifter".
function minusTekst(x) {
  const m = (x.faktorer || []).filter(f => f && typeof f.ratingFactor === 'number' && f.ratingFactor < 0).sort((a, b) => a.ratingFactor - b.ratingFactor).map(f => f.shortName || f.name);
  return m.length ? `Minuspoint for: ${esc([...new Set(m)].join(', '))}` : '';
}

function skiftBoks(x, solceller) {
  const tlf = x.kontakt?.phone ? ` eller ring på <a href="tel:${esc(x.kontakt.phone.replace(/\s/g, ''))}">${esc(x.kontakt.phone)}</a>` : '', link = sikkerLink(x.link);
  return `<div class="plade skift"><h2>${esc(x.firma)}, ${esc(x.produkt)}</h2>
    <p>${pointTekst(x)}${pointTekst(x) ? '. ' : ''}Se også ${omdoemmeLinks(x)}, før du skifter.</p>
    ${minusTekst(x) || faktorTekst(x) ? `<p class="lille">${[minusTekst(x), faktorTekst(x)].filter(Boolean).join('. ')}</p>` : ''}
    ${x.forud ? '<p class="advarsel-boks"><b>Du betaler forud.</b> Selskabet opkræver penge, før du har brugt strømmen. Går det galt hos selskabet, er det dine penge, der står hos dem. Forbrugerrådet Tænk anbefaler aftaler, hvor du betaler bagud.</p>' : ''}
    ${solceller && !x.koeberSol ? `<p class="advarsel-boks"><b>Køber de din solcellestrøm?</b> Strømligning har ikke registreret, at ${esc(x.firma)} gør det. Spørg dem, før du skifter.</p>` : ''}
    ${link ? `<p class="knapper"><a class="knap stor" data-stat="skift-klik" data-stat-info="${esc(x.firma)}" href="${esc(link)}" target="_blank" rel="noopener">Gå til ${esc(x.firma)}</a></p>` : ''}
    <details><summary>Sådan skifter du</summary><ol>
      <li>Tjek først, om din aftale i dag har binding eller opsigelsesvarsel.</li>
      <li>Bestil den nye aftale på deres hjemmeside${tlf}. Det tager typisk 5 minutter.</li>
      <li>Hav din adresse og dit målepunkt-ID klar. Det er 18 cifre, der starter med 57, og det står på elregningen og på eloverblik.dk.</li>
      <li>Du skal ikke selv opsige den gamle aftale. Det nye selskab klarer skiftet og skriver, hvornår det sker.</li>
      ${solceller ? '<li>Spørg, om de køber din overskudsstrøm, og til hvilken pris.</li>' : ''}</ol></details></div>`;
}

const MDR = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

// Søjler pr. måned. maaneder: [{navn, v: [tal, ...]}], klasser: farven på hver serie.
function soejler(maaneder, klasser, enhed, titel) {
  if (!maaneder.length) return '';
  const max = Math.max(1, ...maaneder.flatMap(m => m.v)), B = 340, bund = 120, bredde = Math.min(40, B / maaneder.length), b = bredde * .74 / klasser.length, spring = maaneder.length > 7 ? 2 : 1;
  const g = maaneder.map((m, i) => m.v.map((v, k) => { const h = Math.max(1, v / max * 112); return `<rect class="${klasser[k]}" x="${i * bredde + bredde * .13 + k * b}" y="${bund - h}" width="${b - 1}" height="${h}" rx="2"><title>${m.navn}: ${enhed(v)}</title></rect>`; }).join('') +
    (i % spring ? '' : `<text x="${(i + .5) * bredde}" y="${bund + 15}">${m.navn}</text>`)).join('');
  return `<svg viewBox="0 0 ${B} 140" role="img" aria-label="${titel}">${g}<line x1="0" x2="${B}" y1="${bund}" y2="${bund}"/></svg>`;
}
function prMaaned(raekker) { const m = new Map(); for (const r of raekker) { const k = maanedNoegle(r.t); if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return [...m.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1); }
const mdNavn = k => MDR[+k.slice(5) - 1];
function maanedsBarer(raekker) {
  return `<div class="graf">${soejler(prMaaned(raekker).slice(-14).map(([k, r]) => ({ navn: mdNavn(k), v: [r.reduce((s, x) => s + x.kwh, 0)] })), ['bedst'], kwhTekst, 'kWh pr. måned')}</div>`;
}

// ---------- Trin 5: resultat ----------

const tale = (h, p = '') => { const f = document.activeElement?.closest?.('#resTale'); $('#resTale').innerHTML = `<h1 tabindex="-1">${h}</h1>${p ? `<p>${p}</p>` : ''}`; if (f) $('#resTale h1').focus({ preventScroll: true }); };

let beregnNr = 0;
async function beregn() {
  const nr = ++beregnNr, ud = $('#resultat');
  $('#resListe').innerHTML = '';
  let g = forbrugsgrundlag();
  $('#kravBoks').hidden = !g?.forbrug.length;
  if (!g || !g.forbrug.length) {
    tale('Jeg mangler dit forbrug', S.fakturaer.length ? 'Regningerne bruger jeg kun til at tjekke, om jeg regner rigtigt. Skriv dit årsforbrug, eller læg filen fra Eloverblik ind.' : 'Så kan jeg regne ud, hvad der er billigst for dig.');
    ud.innerHTML = '<p><button class="stor" data-til="3">Fortæl om dit forbrug</button></p>'; return;
  }
  tale('Jeg regner', 'Time for time hos alle elselskaberne.'); ud.innerHTML = '';
  const net = $('#net').value, fraT = g.forbrug[0].t, tilT = g.forbrug.at(-1).t + 3600;
  const { kort: prisHistorik, mangler } = await hentPriser(net, maanederMellem(fraT, tilT), 'priser');
  if (nr !== beregnNr) return;
  if (!prisHistorik.size) {
    tale('Jeg kan ikke hente priserne lige nu', `Det gælder timepriserne for ${esc(netselskab()?.name)}. Prøv igen om 15 minutter.`);
    ud.innerHTML = '<p class="midt"><button class="stille" data-fejl>Meld en fejl, hvis det bliver ved</button></p>'; ud.querySelector('[data-fejl]').addEventListener('click', aabnFejl); return;
  }
  const valg = valgene(), priser = tilNutidspriser(prisHistorik);
  const { forbrug: medNye, n } = medNyt(g.forbrug);
  g = { ...g, original: g.forbrug, forbrug: medNye, nyt: n };
  const res = sammenlign(firmaer(), g.forbrug, priser, valg);
  let salg = null;
  if (g.produktion.length) {
    const { kort } = await hentPriser(net, maanederMellem(g.produktion[0].t, g.produktion.at(-1).t + 3600), 'salg');
    if (nr !== beregnNr) return;
    if (kort.size) salg = beregnSalg(firmaer(), g.produktion, kort);
  }
  visResultat(res, g, valg, priser, mangler, salg, prisHistorik);
}

function visResultat(res, g, valg, priser, mangler, salg, prisHistorik = priser) {
  const r = res.resultater;
  valg = { ...valg, aarsforbrug: res.aarsforbrug }; // abonnementer, der afhænger af årsforbruget
  const ud = { bagud: res.fravalgt.filter(x => x.grund.startsWith('Betaling forud')).length, score: res.fravalgt.filter(x => x.grund.includes('du har valgt mindst')).length };
  const antal = n => `${n} ${n === 1 ? 'aftale' : 'aftaler'}`;
  const kravLinje = ud.bagud || ud.score ? `<p class="lille">Dine krav har sorteret ${[ud.bagud ? `${antal(ud.bagud)} med betaling forud` : '', ud.score ? `${antal(ud.score)} fra selskaber med for få point` : ''].filter(Boolean).join(' og ')} fra.</p>` : '';
  if (!r.length) { tale('Ingen aftaler passer til dine krav', 'Prøv at slække lidt på dem herunder.'); $('#resultat').innerHTML = ''; $('#resListe').innerHTML = kravLinje; $('#kravBoks').open = true; return; }
  const timer = r[0].timerMedPris, bedst = r[0], aar = x => omregnTilAar(x, timer);
  const nu = nuvaerendeAftale(), nuRes = nu ? beregnProdukt(nu.f, nu.p, g.forbrug, priser, valg) : null;
  const besparelse = nuRes ? aar(nuRes.ialt - bedst.ialt) : null, skift = nuRes && besparelse >= 50;
  stat.haendelse('resultat-vist', { grundlag: g.kilde, nuvaerende_kendt: !!nuRes, besparelse: besparelse == null ? 'ukendt' : besparelse < 100 ? 'under 100' : besparelse < 500 ? '100-500' : besparelse < 1500 ? '500-1500' : 'over 1500' });
  const nuNavn = nu ? (nu.f.slug === 'egen' ? 'Aftalen, du selv skrev ind' : `${nu.f.name}, ${nu.p.name}`) : '';
  if (skift) tale(`Du kan spare ${kr(besparelse)} om året`, `Skift til ${esc(bedst.firma)}. Det er den billigste aftale for dig.`);
  else if (nuRes) tale('Bliv, hvor du er', 'Du har allerede en af de billigste aftaler, så det kan ikke betale sig at skifte.');
  else tale(`${esc(bedst.firma)} er billigst for dig`, `Cirka ${kr(aar(bedst.ialt))} om året.`);
  visHus(null, [skift ? 'penge' : 'svar']);

  const html = [], solceller = g.produktion.length > 0 || $('#h_sol').checked;
  if (nuRes) html.push(`<div class="plade"><dl class="par stort"><div><dt>I dag<br><small>${esc(nuNavn)}</small></dt><dd>${kr(aar(nuRes.ialt))}</dd></div>
    ${skift ? `<div><dt>Billigst<br><small>${esc(bedst.firma)}, ${esc(bedst.produkt)}</small></dt><dd>${kr(aar(bedst.ialt))}</dd></div>` : ''}</dl><p class="lille">Pr. år for ${kwhTekst(res.aarsforbrug)}.</p></div>`);
  else html.push('<div class="plade"><p>Fortæl, hvilken aftale du har i dag, så viser jeg, hvad du kan spare.</p><p><button class="let" data-til="4">Vælg min aftale</button></p></div>');
  const obs = [];
  if (g.kilde !== 'timedata') obs.push('Det er et skøn. Jeg har gættet på, hvornår på døgnet du bruger strømmen.');
  if (timer < 300 * 24) obs.push(`Jeg har kun ${Math.round(timer / 24)} dage at regne på, så beløbene er usikre. Rækkefølgen er mere sikker.`);
  if (mangler.length) obs.push(`Der manglede priser for ${esc(mangler.join(', '))}.`);
  if (obs.length) html.push(`<div class="plade"><p>${obs.join(' ')}</p></div>`);
  html.push(nytTekst(g.nyt));
  if (!nuRes || skift) html.push(skiftBoks(bedst, solceller));

  if (skift) {
    const bedstF = firmaer().find(f => f.slug === bedst.firmaSlug), bedstP = bedstF?.products.find(p => p.id === bedst.produktId);
    const mdr = prMaaned(g.forbrug).map(([k, rk]) => ({ navn: mdNavn(k), v: [beregnProdukt(nu.f, nu.p, rk, priser, valg).ialt, beregnProdukt(bedstF, bedstP, rk, priser, valg).ialt] })).filter(m => m.v[0] > 0);
    html.push(`<details class="plade"><summary>Måned for måned</summary><figure class="graf">${soejler(mdr, ['nu', 'bedst'], kr, 'Pris pr. måned med din aftale i dag og med den billigste')}
      <figcaption><span><span class="prik nu"></span>Din aftale i dag</span><span><span class="prik bedst"></span>${esc(bedst.firma)}</span></figcaption></figure></details>`);
    const rk = gyldigeFakturaer().map(f => {
      const egne = g.kilde === 'timedata' ? (g.original || g.forbrug).filter(x => x.t >= f.a && x.t < f.b) : [], del = egne.length ? egne : f.kwh > 0 ? syntetiskForbrug(f.a, f.b, f.kwh) : [];
      if (!del.length) return '';
      const hos = beregnProdukt(bedstF, bedstP, del, prisHistorik, valg).ialt; // samme afgift og tarif som på regningen
      return `<div class="regn"><p><b>${pDato(f.fra)} til ${pDato(f.til)}</b></p><dl class="par"><div><dt>Du betalte</dt><dd>${f.total ? kr2(f.total) : '-'}</dd></div><div><dt>Hos ${esc(bedst.firma)}</dt><dd>${kr2(hos)}</dd></div>
        <div><dt>Forskel</dt><dd>${f.total ? kr2(f.total - hos) : '-'}</dd></div></dl></div>`;
    }).join('');
    if (rk) html.push(`<details class="plade"><summary>Dine regninger, hvis du havde haft ${esc(bedst.firma)}</summary>${rk}<p class="lille">En regning kan rumme andet end strøm, fx betaling for solcellestrøm eller aconto.</p></details>`);
  }
  html.push(`<details class="plade"><summary>Sådan har jeg regnet</summary>
    <p>${g.kilde === 'timedata' ? 'Jeg har regnet time for time på dit forbrug' : 'Jeg har fordelt dit forbrug efter et almindeligt døgn i en husstand'} fra ${esc(dato(g.forbrug[0].t))} til ${esc(dato(g.forbrug.at(-1).t))}, som bud på det næste år. Priser, tariffer og elafgift er dem, der gælder i dag.</p>
    <p>Beløbene er med strøm, tillæg, transport, afgift, ${valg.netabonnement ? 'alle abonnementer' : 'elselskabets abonnement'} og moms.${valg.netabonnement ? '' : ' Netabonnementet er ikke med. Det er ens hos alle elselskaber og ændrer ikke, hvem der er billigst.'}</p>
    <p>Elafgiften er nede på 1 øre pr. kWh i 2026 og 2027 og stiger igen fra 2028. Det rammer alle elselskaber ens.</p><p><a href="metode.html">Læs mere om beregningen</a></p></details>`);
  $('#resultat').innerHTML = html.join('');

  // Alle aftaler. Den nuværende er med, også når kravene ellers sorterer den fra.
  const er = x => nuRes && x.produktId === nuRes.produktId && x.firmaSlug === nuRes.firmaSlug;
  const alle = nuRes && !r.some(er) ? [...r, nuRes].sort((a, b) => a.ialt - b.ialt) : r;
  const raekke = x => {
    const plads = r.indexOf(x) + 1, noter = [], egen = x.firmaSlug === 'egen', link = sikkerLink(x.link);
    if (x.type === 'fixed') noter.push('Fastpris, regnet med dagens pris');
    if (x.binding) noter.push(esc(x.binding));
    if (x.intro) noter.push('Introtilbud, prisen stiger senere');
    if (x.oprettelse) noter.push(x.oprettelse < 0 ? `Velkomstbonus ${kr(-x.oprettelse)}` : `Oprettelse ${kr(x.oprettelse)}`);
    if (x.forud) noter.push('Du betaler forud (aconto)');
    if (x.fraraadet) noter.push(`Strømligning fraråder selskabet${x.fraraadetGrund ? ': ' + esc(x.fraraadetGrund) : ''}`);
    if (minusTekst(x)) noter.push(minusTekst(x)); if (faktorTekst(x)) noter.push(faktorTekst(x));
    const forskel = aar(x.ialt - bedst.ialt);
    return `<li class="${er(x) ? 'nu' : ''} ${(plads > 10 || !plads) && !er(x) ? 'ekstra' : ''}"><details><summary><span class="plads">${plads || '-'}</span><span class="navn"><b>${esc(egen ? 'Din aftale i dag' : x.firma)}</b><small>${egen ? 'Skrevet ind af dig' : esc(x.produkt)}${er(x) && !egen ? '. Din aftale i dag' : ''}</small></span>
      <span class="beloeb"><b>${kr(aar(x.ialt))}</b><small>${x === bedst ? 'om året' : Math.abs(forskel) < 1 ? 'samme pris' : `${forskel > 0 ? '+' : '-'}${kr(Math.abs(forskel))}`}</small></span></summary>
      <div class="mere"><dl class="par"><div><dt>Tillæg i snit</dt><dd>${oere(x.snitTillaeg * 1.25)} pr. kWh</dd></div><div><dt>Abonnement</dt><dd>${kr2(x.abonnementMd * 1.25)} pr. måned</dd></div><div><dt>Gebyr</dt><dd>${kr2(x.gebyrMd * 1.25)} pr. måned</dd></div></dl>
      ${noter.map(n => `<p>${n}</p>`).join('')}${egen ? '' : `<p>${pointTekst(x)}${pointTekst(x) ? '. ' : ''}Se ${omdoemmeLinks(x)}.</p>${link ? `<p><a class="knap let" data-stat="selskab-klik" data-stat-info="${esc(x.firma)}" href="${esc(link)}" target="_blank" rel="noopener">Gå til ${esc(x.firma)}</a></p>` : ''}`}</div></details></li>`;
  };
  $('#resListe').innerHTML = `<h2 class="listetitel">De billigste aftaler for dig</h2>${kravLinje}<ol class="aftaler" id="aftaler">${alle.map(raekke).join('')}</ol>
    ${r.length > 10 ? `<p class="midt"><button class="let" id="visAlle" data-stat="vis-alle-aftaler">Vis alle ${r.length} aftaler</button></p>` : ''}
    ${salg?.length ? `<details class="plade"><summary>Hvem betaler mest for din solcellestrøm?</summary><p class="lille">Du solgte ${kwhTekst(salg[0].kwh)} i perioden. Prisen er spotprisen minus gebyrer til netselskab og Energinet og selskabets eget fradrag. Der er ikke moms på.</p>
      ${salg.slice(0, 10).map(s => `<div class="regn"><p><b>${esc(s.firma)}</b><b>${kr(aar(s.kr))} om året</b></p><p class="lille">Fradrag ${oere(s.fradrag)} pr. kWh, abonnement ${kr2(s.abonnement)} pr. måned</p>${s.betingelser ? `<p class="lille">${esc(s.betingelser.slice(0, 160))}</p>` : ''}</div>`).join('')}</details>` : ''}
    ${res.fravalgt.length ? `<details class="plade"><summary>${antal(res.fravalgt.length)} er ikke med</summary><ul class="lille">${res.fravalgt.map(x => `<li>${esc(x.firma)}, ${esc(x.produkt)}: ${esc(x.grund)}</li>`).join('')}</ul></details>` : ''}`;
  $('#visAlle')?.addEventListener('click', e => { const til = $('#aftaler').classList.toggle('alle'); e.target.textContent = til ? 'Vis kun de 10 billigste' : `Vis alle ${r.length} aftaler`; });
}

start();
