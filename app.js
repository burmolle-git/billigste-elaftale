// Billigste elaftale: guiden i fem trin. Alt regnes i browseren.
import { sammenlign, beregnProdukt, beregnSalg, syntetiskForbrug, fraLokal, lokal, maanedNoegle, omregnTilAar, tilNutidspriser, tilfoejEkstra } from './calc.js?v=16';
import * as stat from './statistik.js?v=16';
import { laesMaaledata, csvTilRaekker, laesFaktura, pdfSiderTilTekst, tal, omraadeFraPostnr } from './parse.js?v=16';

const PDFJS = new URL('./vendor/pdfjs/pdf.min.mjs', import.meta.url).href; // pdf.js 4.10.38, Apache 2.0
const PDFJS_WORKER = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
const XLSX_URL = new URL('./vendor/xlsx/xlsx.full.min.js', import.meta.url).href; // SheetJS 0.18.5, Apache 2.0
const STROMLIGNING = 'https://stromligning.dk/api';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kr = x => isFinite(x) ? x.toLocaleString('da-DK', { maximumFractionDigits: 0 }) + ' kr' : '-';
const kr2 = x => isFinite(x) ? x.toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' kr' : '-';
const oere = x => isFinite(x) ? (x * 100).toLocaleString('da-DK', { maximumFractionDigits: 1 }) + ' øre' : '-';
const kwhTekst = x => x.toLocaleString('da-DK', { maximumFractionDigits: 0 }) + ' kWh';

const S = {
  netselskaber: [], firmaer: { DK1: [], DK2: [] }, meta: null,
  maalepunkter: [], fakturaer: [],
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
    return;
  }

  // Gendan valg fra sidste besøg
  if (gem('postnr')) $('#postnr').value = gem('postnr');
  saetOmraade(gem('omraade') || omraadeFraPostnr($('#postnr').value) || null, false);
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
    if (o) saetOmraade(o, true);
  });
  $$('input[name=omraade]').forEach(r => r.addEventListener('change', () => saetOmraade(r.value, false)));
  for (const g of $$('.landsdel')) {
    g.addEventListener('click', () => saetOmraade(g.dataset.omraade, false));
    g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); saetOmraade(g.dataset.omraade, false); } });
  }
  $('#net').addEventListener('change', () => { gem('net', $('#net').value); fyldNuvaerende(); });

  // Trin 2
  for (const id of ['h_elbil', 'h_sol', 'h_batteri', 'h_varme'])
    $('#' + id).addEventListener('change', () => { gem(id, $('#' + id).checked ? '1' : '0'); visHjem(); });
  $$('input[name=elbil]').forEach(r => r.addEventListener('change', () => { gem('elbil', r.value); visHjem(); }));
  for (const id of ['n_elbil', 'n_sol', 'n_batteri', 'n_varme']) {
    if (gem(id) === '1') $('#' + id).checked = true;
    $('#' + id).addEventListener('change', () => { gem(id, $('#' + id).checked ? '1' : '0'); visHjem(); });
  }
  for (const id of ['ny_km', 'ny_lader', 'ny_elbil_dato', 'ny_varme_kwh', 'ny_varme_dato']) {
    if (gem(id)) $('#' + id).value = gem(id);
    $('#' + id).addEventListener('change', () => { gem(id, $('#' + id).value); visHjem(); });
  }
  $('#betaling').addEventListener('change', () => gem('betaling', $('#betaling').value));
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
  for (const inp of $$('[data-filer]')) inp.addEventListener('change', e => laesFiler([...e.target.files], inp.dataset.filer));
  $('#netabo').addEventListener('change', () => { gem('netabo', $('#netabo').value); kontrol(); });
  $('#nuvaerende').addEventListener('change', kontrol);
  $('#aarsforbrug').addEventListener('change', () => { gem('aarsforbrug', $('#aarsforbrug').value); visForbrug(); });
  if (gem('aarsforbrug')) $('#aarsforbrug').value = gem('aarsforbrug');
  $$('input[name="vej"]').forEach(r => r.addEventListener('change', () => { gem('vej', r.value); visVej(); stat.haendelse('forbrug-vej', { vej: r.value, mobil: erMobil() }); }));
  const vej = gem('vej') || (tal($('#aarsforbrug').value) > 0 ? 'skoen' : null);
  if (vej) { const r = $(`input[name="vej"][value="${vej}"]`); if (r) r.checked = true; }
  visVej();
  $('#mobilRaad').hidden = !erMobil();
  $('#sendLink').addEventListener('click', sendLink);
  $$('[data-meld-fejl]').forEach(b => b.addEventListener('click', aabnFejl));
  $('#fejlSend').addEventListener('click', sendFejl);
  if (location.hash === '#meld-fejl') setTimeout(aabnFejl, 300);

  // Trin 5
  for (const id of ['intro', 'binding', 'fastpris', 'fraraadede', 'kunBagud'])
    $('#' + id).addEventListener('change', () => { gem(id, $('#' + id).checked ? '1' : '0'); stat.haendelse('krav-valgt', { valg: id + ':' + ($('#' + id).checked ? 'til' : 'fra') }); beregn(); });
  $('#minScore').addEventListener('change', () => { gem('minScore', $('#minScore').value); stat.haendelse('krav-valgt', { valg: 'score:' + ($('#minScore').value || 'alle') }); beregn(); });
  $('#nulstil').addEventListener('click', () => { S.maalepunkter = []; S.fakturaer = []; visForbrug(); visFakturaer(); gaaTil(1); });

  // Navigation
  $$('[data-gaa]').forEach(b => b.addEventListener('click', () => gaaTil(+b.dataset.gaa)));
  $$('[data-naeste]').forEach(b => b.addEventListener('click', () => gaaTil(S.trin + 1, true)));
  $$('[data-tilbage]').forEach(b => b.addEventListener('click', () => gaaTil(S.trin - 1)));
  stat.start();
  window.addEventListener('pagehide', () => stat.haendelse('forlod-siden', { trin: S.trin, sekunder: Math.round((Date.now() - S.trinStart) / 1000) }));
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

function sendFejl() {
  const svar = $('#fejlSvar');
  const tekst = rens($('#fejlTekst').value).slice(0, 400), selskab = rens($('#fejlSelskab').value).slice(0, 80);
  if (!tekst && !selskab) { svar.textContent = 'Skriv lidt om, hvad der er galt, før du sender.'; return; }
  if (!stat.aktiv()) { svar.textContent = 'Beskeden kunne ikke sendes. Måske blokerer din browser statistik. Fortæl det i stedet til Lars.'; return; }
  stat.haendelse('fejl-meldt', { emne: $('#fejlEmne').value, selskab, tekst, trin: S.trin });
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
  if (n > 1 && !omraade()) { visFejl(1, 'Vælg først, om du bor i Vest- eller Østdanmark.'); n = 1; }
  if (fraKnap && n === 4 && S.trin === 3 && !harForbrug() && !S.fakturaer.length) {
    visFejl(3, $('input[name="vej"]:checked')?.value === 'skoen'
      ? 'Skriv dit årsforbrug i kWh. Har du kun elregninger, så klik på 4 i rækken øverst.'
      : 'Vælg, om du vil hente dit forbrug eller skrive dit årsforbrug. Har du kun elregninger, så klik på 4 i rækken øverst.');
    return;
  }
  $$('.fejlbesked').forEach(e => e.remove());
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
  document.documentElement.style.setProperty('--frem', (n - 1) / 4);
  $('#forberedelse').hidden = n !== 1;
  $('#trintaeller').textContent = `Trin ${n} af 5`;
  if (n === 4) kontrol();
  if (n === 5) beregn();
  // Rul op til trinrækken, så det nye trin står øverst. Ved første visning bliver siden stående øverst.
  const raekke = $('#trinliste');
  const top = n === 1 || !raekke ? 0 : Math.max(0, raekke.getBoundingClientRect().top + window.scrollY - 8);
  if (S.harVist) window.scrollTo({ top, behavior: 'smooth' });
  S.harVist = true;
}

function harForbrug() {
  return S.maalepunkter.some(m => !m.fejl && !m.ingen && !m.produktion) || tal($('#aarsforbrug').value) > 0;
}

function visFejl(trin, tekst) {
  const s = $(`.trin[data-trin="${trin}"] .knapper`);
  let p = s.previousElementSibling;
  if (!p || !p.classList.contains('fejlbesked')) { p = document.createElement('p'); p.className = 'fejlbesked fejl'; s.before(p); }
  p.textContent = tekst;
}

// ---------- Trin 1: område og netselskab ----------

function omraade() { return $('input[name=omraade]:checked')?.value || null; }
function firmaer() { return S.firmaer[omraade()] || []; }

function saetOmraade(o, fraPostnr) {
  if (!o) { fyldNet(); return; }
  $$('input[name=omraade]').forEach(r => { r.checked = r.value === o; });
  $$('.landsdel').forEach(g => g.classList.toggle('valgt', g.dataset.omraade === o));
  gem('omraade', o);
  const navn = o === 'DK1' ? 'Vestdanmark (Jylland og Fyn)' : 'Østdanmark (Sjælland, Lolland-Falster, Møn og Bornholm)';
  const svar = $('#omraadeSvar');
  svar.hidden = false;
  svar.textContent = fraPostnr ? `Postnummeret ligger i ${navn}. Er det forkert, så ret det herunder.` : `Du har valgt ${navn}.`;
  $('.fejlbesked')?.remove();
  fyldNet();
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

function visStatus() {
  const m = S.meta;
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
  $('#hjemTips').innerHTML = t.map(x => `<p>${esc(x)}</p>`).join('');
}

// ---------- Filer ----------

async function laesFiler(filer, slags) {
  for (const fil of filer) {
    const ext = (fil.name.match(/\.([a-z0-9]+)$/i) || [, '?'])[1].toLowerCase();
    try {
      if (/\.pdf$/i.test(fil.name)) await laesPdf(fil);
      else if (/\.(xlsx|xls)$/i.test(fil.name)) await laesXlsx(fil);
      else if (/\.(csv|txt)$/i.test(fil.name)) tilfoejMaaledata(fil.name, laesMaaledata(csvTilRaekker(await fil.text())));
      else throw new Error('Den filtype kan jeg ikke læse. Brug PDF til regninger og Excel (xlsx) eller CSV til forbrug.');
      stat.haendelse('fil-indlaest', { felt: slags, type: ext });
    } catch (e) {
      (slags === 'faktura' ? S.fakturaer : S.maalepunkter).push({ navn: fil.name, fil: fil.name, fejl: e.message, raekker: [] });
      stat.haendelse('fil-fejl', { felt: slags, type: ext, fejl: e.message.slice(0, 120) });
    }
  }
  $$('[data-filer]').forEach(i => { i.value = ''; });
  visForbrug(); visFakturaer();
  if (slags === 'faktura') kontrol();
}

let pdfjs;
async function laesPdf(fil) {
  pdfjs = pdfjs || await import(PDFJS);
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  const doc = await pdfjs.getDocument({ data: await fil.arrayBuffer() }).promise;
  const sider = [];
  for (let i = 1; i <= doc.numPages; i++) sider.push((await (await doc.getPage(i)).getTextContent()).items);
  const tekst = pdfSiderTilTekst(sider);
  if (tekst.replace(/\s/g, '').length < 50) throw new Error('PDF\'en har ingen tekst, den er nok scannet. Skriv tallene i hånden i felterne.');
  const f = laesFaktura(tekst, [...S.firmaer.DK1, ...S.firmaer.DK2], S.netselskaber);
  if (f.netabonnement && !$('#netabo').value) { $('#netabo').value = f.netabonnement.toFixed(2).replace('.', ','); gem('netabo', $('#netabo').value); }
  if (f.firmaSlug && f.produktId) {
    const v = f.firmaSlug + '|' + f.produktId;
    if ([...$('#nuvaerende').options].some(o => o.value === v)) $('#nuvaerende').value = v;
  }
  S.fakturaer.push({ navn: fil.name, ...f });
}

async function laesXlsx(fil) {
  if (!window.XLSX) await new Promise((ok, fejl) => {
    const s = document.createElement('script'); s.src = XLSX_URL; s.onload = ok; s.onerror = () => fejl(new Error('Kunne ikke hente Excel-læseren. Tjek internetforbindelsen.'));
    document.head.appendChild(s);
  });
  const wb = window.XLSX.read(await fil.arrayBuffer(), { type: 'array' });
  const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
  tilfoejMaaledata(fil.name, laesMaaledata(rows));
}

function tilfoejMaaledata(navn, mp) {
  for (const m of mp) S.maalepunkter.push({ ...m, fil: navn });
}

function dato(t) {
  if (!isFinite(t)) return '?';
  const l = lokal(t); return `${l.d}.${l.m}.${l.y}`;
}

function visForbrug() {
  const ud = S.maalepunkter.map((m, i) => {
    if (m.fejl) return `<div class="fil fejl"><b>${esc(m.fil)}</b>: ${esc(m.fejl)}</div>`;
    const kwh = m.raekker.reduce((s, r) => s + r.kwh, 0);
    const dage = Math.round(m.raekker.length / 24);
    const art = m.produktion ? 'Solcellestrøm, du sælger' : m.ingen ? 'Teknisk måler (bruges ikke)' : 'Strøm, du køber';
    return `<div class="fil ${m.ingen ? '' : 'ok'}"><b>${esc(art)}</b>, målepunkt ...${esc(String(m.id).slice(-4))}<br>
      ${esc(dato(m.raekker[0]?.t))} til ${esc(dato(m.raekker.at(-1)?.t))} (${dage} dage), i alt ${kwhTekst(kwh)}.
      ${dage < 300 ? '<span class="advarsel">Mindre end et år. Hent gerne 12 måneder, så alle årstider er med.</span>' : ''}
      <label>Det er <select data-mp="${i}">
        <option value="forbrug" ${!m.produktion && !m.ingen ? 'selected' : ''}>strøm, jeg køber</option>
        <option value="produktion" ${m.produktion ? 'selected' : ''}>strøm, jeg sælger (solceller)</option>
        <option value="ingen" ${m.ingen ? 'selected' : ''}>ikke med</option></select></label></div>`;
  });
  const pdf = S.fakturaer.filter(f => !f.fejl).length;
  if (pdf) ud.push(`<p class="lille">Du har også lagt ${pdf} elregning${pdf > 1 ? 'er' : ''} ind. ${pdf > 1 ? 'Dem' : 'Den'} tjekker jeg i trin 4.</p>`);
  $('#forbrugListe').innerHTML = ud.join('');
  $$('#forbrugListe [data-mp]').forEach(el => el.addEventListener('change', () => {
    const m = S.maalepunkter[+el.dataset.mp]; m.produktion = el.value === 'produktion'; m.ingen = el.value === 'ingen';
  }));
}

function visFakturaer() { /* vises i kontrollen i trin 4 */ }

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

function forbrugsgrundlag() {
  const ok = S.maalepunkter.filter(m => !m.fejl && !m.ingen);
  const brug = ok.filter(m => !m.produktion), salg = ok.filter(m => m.produktion);
  if (brug.length) return { forbrug: saml(brug), produktion: saml(salg), kilde: 'timedata' };
  const fakt = gyldigeFakturaer().filter(f => f.kwh > 0);
  if (fakt.length) {
    const ud = [];
    for (const f of fakt) ud.push(...syntetiskForbrug(f.a, f.b, f.kwh));
    return { forbrug: ud.sort((x, y) => x.t - y.t), produktion: saml(salg), kilde: 'faktura' };
  }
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
  const opt = ['<option value="">Ved ikke</option>'];
  for (const f of [...firmaer()].sort((a, b) => a.name.localeCompare(b.name, 'da')))
    for (const p of f.products || [])
      if (p.productType !== 'production') opt.push(`<option value="${esc(f.slug + '|' + p.id)}">${esc(f.name)}: ${esc(p.name)}</option>`);
  $('#nuvaerende').innerHTML = opt.join('');
  if (valgt) $('#nuvaerende').value = valgt;
}

function nuvaerendeAftale() {
  const v = $('#nuvaerende').value; if (!v) return null;
  const [slug, id] = v.split('|');
  const f = firmaer().find(x => x.slug === slug); const p = f?.products.find(x => x.id === id);
  return f && p ? { f, p } : null;
}

// ---------- Trin 4: kontrol af regningerne ----------

async function kontrol() {
  const boks = $('#kontrol');
  const fakt = gyldigeFakturaer();
  const fejl = S.fakturaer.filter(f => f.fejl);
  const html = [];
  for (const f of fejl) html.push(`<p class="fejl"><b>${esc(f.navn)}</b>: ${esc(f.fejl)}</p>`);
  if (!S.fakturaer.length) { boks.innerHTML = ''; return; }
  const nu = nuvaerendeAftale();
  if (!nu) html.push('<p class="advarsel">Jeg kunne ikke se, hvilken aftale regningen er for. Vælg den i listen ovenfor, så kan jeg regne efter.</p>');
  const net = $('#net').value;
  const g = S.maalepunkter.some(m => !m.fejl && !m.ingen && !m.produktion) ? saml(S.maalepunkter.filter(m => !m.fejl && !m.ingen && !m.produktion)) : [];
  const rk = []; const domme = [];
  for (const [i, f] of fakt.entries()) {
    const egne = g.filter(x => x.t >= f.a && x.t < f.b);
    const kwhData = egne.reduce((s, x) => s + x.kwh, 0);
    let beregnet = null, grundlag = '';
    if (nu && (egne.length || f.kwh > 0)) {
      const del = egne.length ? egne : syntetiskForbrug(f.a, f.b, f.kwh);
      const { kort } = await hentPriser(net, maanederMellem(f.a, f.b), 'priser');
      const r = beregnProdukt(nu.f, nu.p, del, kort, valgene());
      if (r.timerMedPris) { beregnet = r.ialt; grundlag = egne.length ? 'dine timedata' : 'kun kWh fra regningen'; }
    }
    const afv = beregnet != null && f.total > 0 ? (beregnet - f.total) / f.total : null;
    const kwhAfv = egne.length && f.kwh > 0 ? Math.abs(kwhData - f.kwh) / f.kwh : null;
    if (afv != null) domme.push(Math.abs(afv) <= 0.03);
    let dom = '<span class="lille">Kan ikke tjekkes endnu</span>';
    if (afv != null) dom = Math.abs(afv) <= 0.03 ? '<span class="ok">Passer</span>'
      : Math.abs(afv) <= 0.08 ? '<span class="advarsel">Tæt på</span>' : '<span class="fejl">Afviger</span>';
    rk.push(`<tr>
      <td>${esc(f.navn)}<br><span class="lille">${esc(f.fra)} til ${esc(f.til)}</span></td>
      <td class="tal">${f.kwh ? kwhTekst(f.kwh) : '-'}${kwhAfv != null && kwhAfv > 0.02 ? `<br><span class="advarsel">Eloverblik: ${kwhTekst(kwhData)}</span>` : ''}</td>
      <td class="tal"><input class="lilleinput" inputmode="decimal" data-f="${i}" value="${f.total ? String(f.total).replace('.', ',') : ''}"> kr</td>
      <td class="tal">${beregnet != null ? kr2(beregnet) : '-'}</td>
      <td>${dom}<br><span class="lille">${esc(grundlag)}</span></td></tr>`);
  }
  const domNoegle = domme.join(',');
  if (domme.length && domNoegle !== S.sidsteDom) { S.sidsteDom = domNoegle; stat.haendelse('regningstjek', { passer: domme.filter(Boolean).length, afviger: domme.filter(d => !d).length }); }
  if (domme.length && domme.every(Boolean)) html.push(`<div class="samlet god">Alle regninger passer. Du kan stole på sammenligningen. Klik "Vis mit resultat".</div>`);
  else if (domme.some(d => !d)) html.push(`<div class="samlet daarlig">Mindst én regning passer ikke. Prøv dette:
    <ol><li>Tjek beløbet i kolonnen "Regningens beløb". Jeg kan have læst det forkert. Ret det, hvis det ikke er beløbet for strøm på regningen.</li>
    <li>Tjek, at "Din nuværende aftale" ovenfor er den rigtige.</li>
    <li>Tjek netabonnementet. Står det ikke på regningen, så prøv at lade feltet være tomt.</li>
    <li>Passer det stadig ikke, så tag et skærmbillede af denne side, og send det til den, der har delt siden med dig. Du kan sagtens gå videre til resultatet imens.</li></ol></div>`);
  if (rk.length) html.push(`<div class="tabel"><table class="kontrol"><thead><tr><th>Regning</th><th class="tal">Forbrug</th><th class="tal">Regningens beløb</th>
    <th class="tal">Mit beløb</th><th>Passer det?</th></tr></thead><tbody>${rk.join('')}</tbody></table></div>
    <p class="lille">"Passer" betyder, at jeg rammer inden for 3 %. Ret regningens beløb, hvis jeg har læst det forkert.
    En regning kan også rumme andet end strøm, fx betaling for solcellestrøm, acontoregulering eller rykkergebyrer. Så passer det ikke, selvom beregningen er rigtig.
    ${g.length ? '' : '<b>Uden timedata fra trin 3 bliver tjekket kun omtrentligt.</b>'}</p>`);
  boks.innerHTML = html.join('');
  $$('#kontrol [data-f]').forEach(el => el.addEventListener('change', () => {
    const f = S.fakturaer.filter(x => !x.fejl && x.fra && x.til)[+el.dataset.f]; f.total = tal(el.value); kontrol();
  }));
}

// ---------- Omdømme og skift ----------

function trustpilotLink(navn) { return `https://dk.trustpilot.com/search?query=${encodeURIComponent(navn)}`; }
function klagerLink(navn) {
  return `https://www.google.com/search?q=${encodeURIComponent(`"${navn}" elselskab påbud OR politianmeldelse OR dom OR Ankenævnet`)}`;
}
function omdoemme(x) {
  const dele = [];
  if (x.score != null) dele.push(`<span class="score ${x.score >= 80 ? 'god' : x.score >= 60 ? 'middel' : 'svag'}" title="Strømlignings vurdering af lovlydighed, markedsføring og gennemsigtighed. Højst 100, og den kan blive negativ">${x.score}</span>`);
  dele.push(`<a data-stat="trustpilot-klik" data-stat-info="${esc(x.firma)}" href="${trustpilotLink(x.firma)}" target="_blank" rel="noopener">Trustpilot</a>`);
  dele.push(`<a data-stat="klager-klik" data-stat-info="${esc(x.firma)}" href="${klagerLink(x.firma)}" target="_blank" rel="noopener">Klager og domme</a>`);
  return dele.join(' ');
}
function faktorTekst(x) {
  const r = (x.faktorer || []).filter(f => f && f.reason).map(f => `${f.name || f.shortName}: ${f.reason}`);
  return r.length ? `<span class="advarsel">${esc(r.join('. '))}</span>` : '';
}
// Strømlignings minuspunkter med korte navne, fx "Skjulte udgifter". Bruges ved hvert selskab i resultatet.
function minusTekst(x) {
  const m = (x.faktorer || []).filter(f => f && typeof f.ratingFactor === 'number' && f.ratingFactor < 0)
    .sort((a, b) => a.ratingFactor - b.ratingFactor).map(f => f.shortName || f.name);
  return m.length ? `<span class="minus" title="Strømlignings minuspunkter til selskabet">Minus: ${esc([...new Set(m)].join(', '))}</span>` : '';
}

function skiftBoks(x, solceller) {
  const tlf = x.kontakt?.phone ? ` eller ring på <a href="tel:${esc(x.kontakt.phone.replace(/\s/g, ''))}">${esc(x.kontakt.phone)}</a>` : '';
  return `<div class="skift">
    <h3>Sådan skifter du til ${esc(x.firma)}</h3>
    <div class="omdoemme-boks">
      <p><b>Se først, hvad andre kunder siger om ${esc(x.firma)}.</b>${x.score != null ? ` Strømligning giver selskabet ${omdoemme({ score: x.score }).split('<a')[0]} ud af 100 for lovlydighed, markedsføring og gennemsigtighed.` : ''}</p>
      <p class="knapper"><a class="knap lys lille-knap trustpilot" data-stat="trustpilot-klik" data-stat-info="${esc(x.firma)}" href="${trustpilotLink(x.firma)}" target="_blank" rel="noopener"><span aria-hidden="true">★</span> Læs anmeldelser på Trustpilot</a>
        <a class="knap lys lille-knap" data-stat="klager-klik" data-stat-info="${esc(x.firma)}" href="${klagerLink(x.firma)}" target="_blank" rel="noopener">Søg efter klager og domme</a></p>
    </div>
    <p><a class="knap" data-stat="skift-klik" data-stat-info="${esc(x.firma)}" href="${esc(x.link || '#')}" target="_blank" rel="noopener">Gå til ${esc(x.firma)}s aftale "${esc(x.produkt)}"</a></p>
    <ol class="tjekliste">
      <li>Bestil aftalen på deres hjemmeside${tlf}. Det tager typisk 5 minutter.</li>
      <li>Hav din adresse og dit målepunkt-ID klar. Målepunkt-ID er 18 cifre, der starter med 57, og står på din elregning og på eloverblik.dk.</li>
      <li>Du skal ikke selv opsige din gamle aftale. Det nye selskab klarer skiftet og giver dig besked om startdatoen.</li>
      <li>Tjek først, om din nuværende aftale har binding eller opsigelsesvarsel. Aftaler med variabel pris må ikke have binding.</li>
      ${solceller ? '<li>Du har solceller: spørg, om de også køber din overskudsstrøm, og til hvilken pris. Se tabellen over salg længere nede.</li>' : ''}
    </ol>
    ${x.forud ? '<p class="advarsel-boks"><b>Du betaler forud.</b> Selskabet opkræver aconto, altså før du har brugt strømmen. Går det galt hos selskabet, er det dine penge, der står hos dem. Forbrugerrådet Tænk anbefaler aftaler, hvor du betaler bagud for dit faktiske forbrug.</p>' : ''}
    ${solceller && !x.koeberSol ? `<p class="advarsel-boks"><b>Køber de din solcellestrøm?</b> Strømligning har ingen aftale om køb af overskudsstrøm registreret for ${esc(x.firma)}. Spørg dem, før du skifter. Ellers skal du finde en anden køber til din solcellestrøm.</p>` : ''}
    ${faktorTekst(x) ? `<p class="lille">${faktorTekst(x)}</p>` : ''}
  </div>`;
}

const MDR = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

// Søjler pr. måned: nuværende aftale mod den billigste
function maanedsGraf(maaneder) {
  if (!maaneder.length) return '';
  const max = Math.max(...maaneder.flatMap(m => [m.nu, m.bedst]));
  const B = 640, H = 200, bund = 170, bredde = B / maaneder.length;
  const sojle = (v, x, kl) => { const h = Math.max(1, (v / max) * 150); return `<rect class="${kl}" x="${x}" y="${bund - h}" width="${bredde * 0.32}" height="${h}" rx="3"><title>${kr(v)}</title></rect>`; };
  const g = maaneder.map((m, i) => {
    const x0 = i * bredde + bredde * 0.16;
    return sojle(m.nu, x0, 'nu') + sojle(m.bedst, x0 + bredde * 0.34, 'bedst') +
      `<text x="${i * bredde + bredde / 2}" y="${bund + 18}">${m.navn}</text>`;
  }).join('');
  return `<figure class="graf"><svg viewBox="0 0 ${B} ${H}" role="img" aria-label="Pris pr. måned med din nuværende aftale og den billigste">${g}
    <line x1="0" x2="${B}" y1="${bund}" y2="${bund}" class="akse"/></svg>
    <figcaption><span class="prik nu"></span> Din nuværende aftale <span class="prik bedst"></span> Billigste aftale</figcaption></figure>`;
}

// ---------- Trin 5: resultat ----------

async function beregn() {
  let g = forbrugsgrundlag();
  if (!g || !g.forbrug.length) {
    $('#resultat').innerHTML = '<p class="fejl">Jeg mangler dit forbrug. Gå tilbage til trin 3 og hent dine data fra Eloverblik, eller skriv dit årsforbrug.</p>';
    return;
  }
  $('#resultat').innerHTML = '<p>Regner ...</p>';
  const net = $('#net').value;
  const fraT = g.forbrug[0].t, tilT = g.forbrug.at(-1).t + 3600;
  const { kort: prisHistorik, mangler } = await hentPriser(net, maanederMellem(fraT, tilT), 'priser');
  if (!prisHistorik.size) {
    $('#resultat').innerHTML = `<p class="fejl">Jeg kunne ikke hente timepriser for ${esc(netselskab()?.name)} lige nu. Strømligning tillader kun et vist antal opslag pr. kvarter, så prøv igen om 15 minutter. Bliver det ved, så <button class="tekstknap" data-meld-fejl>meld en fejl</button>.</p>`;
    $$('#resultat [data-meld-fejl]').forEach(b => b.addEventListener('click', aabnFejl));
    return;
  }
  const valg = valgene();
  const priser = tilNutidspriser(prisHistorik);
  const { forbrug: medNye, n } = medNyt(g.forbrug);
  g = { ...g, original: g.forbrug, forbrug: medNye, nyt: n };
  const res = sammenlign(firmaer(), g.forbrug, priser, valg);
  let salg = null;
  if (g.produktion.length) {
    const { kort } = await hentPriser(net, maanederMellem(g.produktion[0].t, g.produktion.at(-1).t + 3600), 'salg');
    if (kort.size) salg = beregnSalg(firmaer(), g.produktion, kort);
  }
  visResultat(res, g, valg, priser, mangler, salg, prisHistorik);
}

function visResultat(res, g, valg, priser, mangler, salg, prisHistorik = priser) {
  const r = res.resultater;
  valg = { ...valg, aarsforbrug: res.aarsforbrug }; // abonnementer, der afhænger af årsforbruget
  const kravUd = { bagud: res.fravalgt.filter(x => x.grund.startsWith('Betaling forud')).length, score: res.fravalgt.filter(x => x.grund.includes('du har valgt mindst')).length };
  const kravLinje = (kravUd.bagud || kravUd.score) ? `<p class="lille krav-linje">Ud fra dine krav til selskabet er ${[
    kravUd.bagud ? `${kravUd.bagud} ${kravUd.bagud === 1 ? 'aftale' : 'aftaler'} med betaling forud` : '',
    kravUd.score ? `${kravUd.score} ${kravUd.score === 1 ? 'aftale' : 'aftaler'} fra selskaber med for lav score` : ''].filter(Boolean).join(' og ')} sorteret fra. Du kan ændre kravene herover.</p>` : '';
  if (!r.length) { $('#resultat').innerHTML = kravLinje + '<p class="fejl">Ingen aftaler passede til dine krav og filtre. Prøv at slække lidt på kravene herover.</p>'; return; }
  const timer = r[0].timerMedPris;
  const nu = nuvaerendeAftale();
  const nuRes = nu ? beregnProdukt(nu.f, nu.p, g.forbrug, priser, valg) : null;
  const bedst = r[0];
  const html = [kravLinje];

  const besparelse = nuRes ? omregnTilAar(nuRes.ialt - bedst.ialt, timer) : null;
  stat.haendelse('resultat-vist', { grundlag: g.kilde, nuvaerende_kendt: !!nuRes,
    besparelse: besparelse == null ? 'ukendt' : besparelse < 100 ? 'under 100' : besparelse < 500 ? '100-500' : besparelse < 1500 ? '500-1500' : 'over 1500' });
  const skalSkifte = nuRes && besparelse >= 50;
  const stortTal = skalSkifte
    ? `<div class="stort-tal">${kr(besparelse)}<small>kan du spare om året</small></div>`
    : `<div class="stort-tal">${kr(omregnTilAar(bedst.ialt, timer))}<small>om året, ${valg.netabonnement ? 'alt inklusive' : 'uden netabonnement'}</small></div>`;
  html.push(`<div class="kort">
    ${stortTal}
    <p class="stor">${nuRes && !skalSkifte ? 'Du har allerede en af de billigste aftaler. Det kan ikke betale sig at skifte.' : `Billigst for dig: <b>${esc(bedst.firma)}</b>, ${esc(bedst.produkt)}`}</p>
    <p>${skalSkifte
      ? `Den koster cirka ${kr(omregnTilAar(bedst.ialt, timer))} om året mod ${kr(omregnTilAar(nuRes.ialt, timer))} hos ${esc(nu.f.name)} (${esc(nu.p.name)}).`
      : nuRes ? `Din aftale hos ${esc(nu.f.name)} (${esc(nu.p.name)}) koster cirka ${kr(omregnTilAar(nuRes.ialt, timer))} om året.`
      : `Vælg din nuværende aftale i trin 4, så viser jeg, hvor meget du kan spare.`}</p>
    <p>${kwhTekst(res.aarsforbrug)} om året. Prisen er med strøm, tillæg, transport, afgift, ${valg.netabonnement ? 'abonnementer' : 'elselskabets abonnement'} og moms.${valg.netabonnement ? '' : ' Netabonnementet til netselskabet og Energinet er ikke med, fordi det ikke er skrevet i trin 4. Det er ens hos alle elselskaber, så det ændrer ikke, hvem der er billigst.'}</p>
    <p class="lille">${g.kilde === 'timedata' ? 'Regnet time for time på dit forbrug det seneste år, som bud på det næste' : 'Skøn: regnet uden timedata, så jeg har gættet på, hvornår du bruger strømmen'},
      fra ${esc(dato(g.forbrug[0].t))} til ${esc(dato(g.forbrug.at(-1).t))}, med elselskabernes priser, nettariffer og elafgift, som de er i dag.
      Elafgiften er nede på 1 øre pr. kWh i 2026 og 2027 og stiger igen fra 2028. Det rammer alle elselskaber ens og ændrer ikke, hvem der er billigst.</p>
      ${nytTekst(g.nyt)}<p class="lille">
      ${timer < 300 * 24 ? `Perioden er kun ${Math.round(timer / 24)} dage og er regnet om til et år, så beløbene er usikre. Rækkefølgen er mere sikker.` : ''}
      ${mangler.length ? `Der manglede priser for ${esc(mangler.join(', '))}.` : ''}</p>
  </div>`);

  if (!nuRes || skalSkifte) html.push(skiftBoks(bedst, g.produktion.length > 0 || $('#h_sol').checked));

  if (nuRes && skalSkifte) {
    // Måned for måned
    const pr = new Map();
    for (const r of g.forbrug) { const k = maanedNoegle(r.t); if (!pr.has(k)) pr.set(k, []); pr.get(k).push(r); }
    const bedstF = firmaer().find(f => f.slug === bedst.firmaSlug), bedstP = bedstF?.products.find(p => p.id === bedst.produktId);
    const aarstal = new Set([...pr.keys()].map(k => k.slice(0, 4)));
    const mdr = [...pr.entries()].sort().map(([k, rk]) => ({
      navn: MDR[+k.slice(5) - 1] + (aarstal.size > 1 ? ' ' + k.slice(2, 4) : ''), nu: beregnProdukt(nu.f, nu.p, rk, priser, valg).ialt, bedst: beregnProdukt(bedstF, bedstP, rk, priser, valg).ialt
    })).filter(m => m.nu > 0);
    html.push(`<h3>Dit forbrug, måned for måned</h3>
      <p class="lille">Hvad hver måned ville have kostet med din nuværende aftale og med ${esc(bedst.firma)}${valg.netabonnement ? ', alt inklusive' : ''}.</p>${maanedsGraf(mdr)}`);
    // Regning for regning
    const fakt = gyldigeFakturaer();
    if (fakt.length) {
      const rk = fakt.map(f => {
        const egne = g.kilde === 'timedata' ? (g.original || g.forbrug).filter(x => x.t >= f.a && x.t < f.b) : [];
        const del = egne.length ? egne : (f.kwh > 0 ? syntetiskForbrug(f.a, f.b, f.kwh) : []);
        if (!del.length) return '';
        const hosBedst = beregnProdukt(bedstF, bedstP, del, prisHistorik, valg).ialt; // samme afgift og tarif som på regningen
        return `<tr><td>${esc(f.fra)} til ${esc(f.til)}</td><td class="tal">${f.total ? kr2(f.total) : '-'}</td><td class="tal">${kr2(hosBedst)}</td>
          <td class="tal sparet-tal">${f.total ? kr2(f.total - hosBedst) : '-'}</td></tr>`;
      }).join('');
      if (rk) html.push(`<h3>Dine regninger, hvis du havde haft ${esc(bedst.firma)}</h3><div class="tabel"><table><thead><tr><th>Periode</th>
        <th class="tal">Du betalte</th><th class="tal">Hos ${esc(bedst.firma)}</th><th class="tal">Forskel</th></tr></thead><tbody>${rk}</tbody></table></div>
        <p class="lille">Regningens beløb kan rumme andet end strøm, fx betaling for solcellestrøm eller acontoregulering.</p>`);
    }
  }

  html.push(`<h3>Alle aftaler for dit forbrug</h3>`);
  html.push(`<div class="tabel"><table class="resultat-tabel" id="resTabel"><thead><tr><th>#</th><th>Elselskab og aftale</th><th class="tal">Pr. år</th><th class="tal">Mere end billigste</th>
    <th class="tal">Tillæg</th><th class="tal">Abonnement</th><th class="tal">Gebyr</th><th>Omdømme og bemærk</th></tr></thead><tbody>`);
  const vis = r.slice(0, 25);
  if (nuRes && !vis.some(x => x.produktId === nuRes.produktId)) vis.push(nuRes);
  for (const [i, x] of vis.entries()) {
    const noter = [];
    if (x.type === 'fixed') noter.push('fastpris (regnet med dagens pris)');
    if (x.binding) noter.push(esc(x.binding));
    if (x.intro) noter.push('introtilbud: prisen stiger senere');
    if (x.oprettelse) noter.push(x.oprettelse < 0 ? `velkomstbonus ${kr(-x.oprettelse)}` : `oprettelse ${kr(x.oprettelse)}`);
    if (x.forud) noter.push('betaling forud (aconto)');
    if (x.fraraadet) noter.push(`<span class="advarsel">Strømligning fraråder${x.fraraadetGrund ? ': ' + esc(x.fraraadetGrund) : ''}</span>`);
    const er = nuRes && x.produktId === nuRes.produktId;
    const plads = r.indexOf(x) >= 0 ? r.indexOf(x) + 1 : r.findIndex(y => y.produktId === x.produktId) + 1 || '-';
    html.push(`<tr class="${er ? 'nu' : ''} ${i >= 10 && !er ? 'ekstra' : ''}"><td>${plads}</td>
      <td><a data-stat="selskab-klik" data-stat-info="${esc(x.firma)}" href="${esc(x.link || '#')}" target="_blank" rel="noopener">${esc(x.firma)}</a><br><span class="lille">${esc(x.produkt)}${er ? ' <b>(din nuværende)</b>' : ''}</span></td>
      <td class="tal">${kr(omregnTilAar(x.ialt, timer))}</td>
      <td class="tal">${x.ialt - bedst.ialt < 0.5 ? '' : '+' + kr(omregnTilAar(x.ialt - bedst.ialt, timer))}</td>
      <td class="tal">${oere(x.snitTillaeg * 1.25)}/kWh</td>
      <td class="tal">${kr2(x.abonnementMd * 1.25)}/md</td>
      <td class="tal">${kr2(x.gebyrMd * 1.25)}/md</td>
      <td class="lille">${omdoemme(x)}${noter.length ? '<br>' + noter.join(', ') : ''}${minusTekst(x) ? '<br>' + minusTekst(x) : ''}${faktorTekst(x) ? '<br>' + faktorTekst(x) : ''}</td></tr>`);
  }
  html.push(`</tbody></table></div>${vis.length > 10 ? '<p class="vis-alle"><button class="tekstknap" id="visAlle" data-stat="vis-alle-aftaler">Vis de 25 billigste</button></p>' : ''}<p class="lille">Tillæg er selskabets pris oven i spotprisen, i gennemsnit for dit forbrug. Tillæg, abonnement og gebyr er med moms.
    Det, der adskiller aftalerne, er tillæg, abonnement og gebyrer. Spotpris, transport og afgift er ens for alle.</p>`);

  if (salg && salg.length) {
    html.push(`<h3>Hvem betaler mest for din solcellestrøm?</h3><p class="lille">Du solgte ${kwhTekst(salg[0].kwh)} i perioden.
      Prisen er spotprisen minus netselskabets og Energinets gebyrer og minus selskabets eget fradrag. Der er ikke moms på.</p>
      <div class="tabel"><table><thead><tr><th>Elselskab</th><th class="tal">Fradrag</th><th class="tal">Abonnement</th><th class="tal">Du får pr. år</th><th>Betingelser</th></tr></thead><tbody>
      ${salg.slice(0, 10).map(s => `<tr><td>${esc(s.firma)}</td><td class="tal">${oere(s.fradrag)}/kWh</td><td class="tal">${kr2(s.abonnement)}/md</td>
        <td class="tal">${kr(omregnTilAar(s.kr, timer))}</td><td class="lille">${esc(s.betingelser).slice(0, 160)}</td></tr>`).join('')}
      </tbody></table></div>`);
  }

  if (res.fravalgt.length) {
    html.push(`<details><summary>${res.fravalgt.length} aftaler er ikke med (se hvorfor)</summary><ul class="lille">
      ${res.fravalgt.map(x => `<li>${esc(x.firma)}, ${esc(x.produkt)}: ${esc(x.grund)}</li>`).join('')}</ul></details>`);
  }
  $('#resultat').innerHTML = html.join('');
  $('#visAlle')?.addEventListener('click', e => {
    const t = $('#resTabel'); t.classList.toggle('alle');
    e.target.textContent = t.classList.contains('alle') ? 'Vis kun de 10 billigste' : 'Vis de 25 billigste';
  });
}

start();
