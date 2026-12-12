// Billigste elaftale: brugerfladen. Alt regnes i browseren.
import { sammenlign, beregnProdukt, beregnSalg, syntetiskForbrug, fraLokal, lokal, maanedNoegle, omregnTilAar } from './calc.js';
import { laesMaaledata, csvTilRaekker, laesFaktura, pdfSiderTilTekst, tal } from './parse.js';

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
const XLSX_URL = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
const STROMLIGNING = 'https://stromligning.dk/api';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kr = x => isFinite(x) ? x.toLocaleString('da-DK', { maximumFractionDigits: 0 }) + ' kr' : '-';
const kr2 = x => isFinite(x) ? x.toLocaleString('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' kr' : '-';
const oere = x => isFinite(x) ? (x * 100).toLocaleString('da-DK', { maximumFractionDigits: 1 }) + ' øre' : '-';

const S = {
  netselskaber: [], firmaer: { DK1: [], DK2: [] }, meta: null,
  maalepunkter: [],  // fra Eloverblik
  fakturaer: [],     // fra PDF
  prisCache: new Map(), salgCache: new Map()
};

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
    $('#status').innerHTML = `<p class="fejl">Kunne ikke hente elaftalerne. Er data-mappen tom? (${esc(e.message)})</p>`;
    return;
  }
  const valgt = gem('net') || 'n1_c';
  $('#net').innerHTML = S.netselskaber.map(s =>
    `<option value="${esc(s.id)}" ${s.id === valgt ? 'selected' : ''}>${esc(s.name)} (${esc(s.priceArea)})</option>`).join('');
  $('#betaling').value = gem('betaling') || 'Betalingsservice';
  if (gem('netabo')) $('#netabo').value = gem('netabo');
  visStatus();
  opdaterNuvaerende();
  for (const id of ['#net', '#betaling', '#netabo', '#fastpris', '#binding', '#intro', '#fraraadede', '#aarsforbrug', '#nuvaerende'])
    $(id).addEventListener('change', () => { gemValg(); if (id === '#net') opdaterNuvaerende(); });
  $('#filer').addEventListener('change', e => laesFiler([...e.target.files]));
  const zone = $('#slip');
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('over'); laesFiler([...e.dataTransfer.files]); });
  $('#beregn').addEventListener('click', beregn);
  $('#nulstil').addEventListener('click', () => { S.maalepunkter = []; S.fakturaer = []; visFiler(); $('#resultat').innerHTML = ''; });
}

function gem(k, v) {
  try {
    if (v === undefined) return localStorage.getItem('elaftale.' + k);
    localStorage.setItem('elaftale.' + k, v);
  } catch { return null; }
}
function gemValg() {
  gem('net', $('#net').value); gem('betaling', $('#betaling').value); gem('netabo', $('#netabo').value);
}

function netselskab() { return S.netselskaber.find(s => s.id === $('#net').value); }
function omraade() { return netselskab()?.priceArea || 'DK1'; }
function firmaer() { return S.firmaer[omraade()] || []; }

function visStatus() {
  const m = S.meta;
  const antal = firmaer().reduce((n, f) => n + (f.products || []).length, 0);
  $('#status').innerHTML = m
    ? `Elaftaler opdateret ${esc(new Date(m.opdateret).toLocaleString('da-DK'))}. ${firmaer().length} selskaber og ${antal} produkter i ${esc(omraade())}.`
    : 'Elaftalerne er indlæst, men tidspunktet for opdateringen kendes ikke.';
}

function opdaterNuvaerende() {
  visStatus();
  const valgt = $('#nuvaerende').value;
  const opt = ['<option value="">Ved ikke / ikke valgt</option>'];
  for (const f of [...firmaer()].sort((a, b) => a.name.localeCompare(b.name, 'da')))
    for (const p of f.products || [])
      if (p.productType !== 'production') opt.push(`<option value="${esc(f.slug + '|' + p.id)}">${esc(f.name)}: ${esc(p.name)}</option>`);
  $('#nuvaerende').innerHTML = opt.join('');
  if (valgt) $('#nuvaerende').value = valgt;
}

// ---------- Filer ----------

async function laesFiler(filer) {
  for (const fil of filer) {
    try {
      if (/\.pdf$/i.test(fil.name)) await laesPdf(fil);
      else if (/\.(xlsx|xls)$/i.test(fil.name)) await laesXlsx(fil);
      else if (/\.(csv|txt)$/i.test(fil.name)) tilfoejMaaledata(fil.name, laesMaaledata(csvTilRaekker(await fil.text())));
      else throw new Error('Kun PDF, Excel (xlsx) og CSV kan læses.');
    } catch (e) {
      S.fakturaer.push({ navn: fil.name, fejl: e.message });
    }
  }
  $('#filer').value = '';
  visFiler();
}

let pdfjs;
async function laesPdf(fil) {
  pdfjs = pdfjs || await import(PDFJS);
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
  const doc = await pdfjs.getDocument({ data: await fil.arrayBuffer() }).promise;
  const sider = [];
  for (let i = 1; i <= doc.numPages; i++) sider.push((await (await doc.getPage(i)).getTextContent()).items);
  const tekst = pdfSiderTilTekst(sider);
  if (tekst.replace(/\s/g, '').length < 50) throw new Error('PDF\'en har ingen tekst (den er nok scannet). Indtast tallene i hånden.');
  const alle = [...S.firmaer.DK1, ...S.firmaer.DK2];
  const f = laesFaktura(tekst, alle, S.netselskaber);
  if (f.netId && !gem('net')) { $('#net').value = f.netId; opdaterNuvaerende(); }
  if (f.netabonnement && !$('#netabo').value) $('#netabo').value = f.netabonnement.toFixed(2).replace('.', ',');
  if (f.firmaSlug && f.produktId) $('#nuvaerende').value = f.firmaSlug + '|' + f.produktId;
  S.fakturaer.push({ navn: fil.name, ...f });
}

async function laesXlsx(fil) {
  if (!window.XLSX) await new Promise((ok, fejl) => {
    const s = document.createElement('script'); s.src = XLSX_URL; s.onload = ok; s.onerror = () => fejl(new Error('Kunne ikke hente Excel-læseren.'));
    document.head.appendChild(s);
  });
  const wb = window.XLSX.read(await fil.arrayBuffer(), { type: 'array', cellDates: false });
  const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
  tilfoejMaaledata(fil.name, laesMaaledata(rows));
}

function tilfoejMaaledata(navn, mp) {
  for (const m of mp) S.maalepunkter.push({ ...m, fil: navn });
}

function visFiler() {
  const ud = [];
  for (const [i, m] of S.maalepunkter.entries()) {
    const kwh = m.raekker.reduce((s, r) => s + r.kwh, 0);
    const fra = m.raekker[0]?.t, til = m.raekker.at(-1)?.t;
    ud.push(`<div class="fil"><b>${esc(m.fil)}</b>: målepunkt ${esc(m.id)}, ${m.raekker.length} timer
      (${esc(dato(fra))} til ${esc(dato(til))}), ${kwh.toLocaleString('da-DK', { maximumFractionDigits: 0 })} kWh.
      <label>Brug som <select data-mp="${i}">
        <option value="forbrug" ${!m.produktion ? 'selected' : ''}>forbrug</option>
        <option value="produktion" ${m.produktion ? 'selected' : ''}>solcelle-overskud (salg)</option>
        <option value="ingen">bruges ikke</option></select></label></div>`);
  }
  for (const [i, f] of S.fakturaer.entries()) {
    if (f.fejl) { ud.push(`<div class="fil fejl"><b>${esc(f.navn)}</b>: ${esc(f.fejl)}</div>`); continue; }
    const firma = [...S.firmaer.DK1, ...S.firmaer.DK2].find(x => x.slug === f.firmaSlug);
    ud.push(`<div class="fil"><b>${esc(f.navn)}</b> ${firma ? 'fra ' + esc(firma.name) : ''}
      <div class="felter">
        <label>Fra <input type="date" data-f="${i}" data-k="fra" value="${esc(f.fra || '')}"></label>
        <label>Til <input type="date" data-f="${i}" data-k="til" value="${esc(f.til || '')}"></label>
        <label>Forbrug (kWh) <input inputmode="decimal" data-f="${i}" data-k="kwh" value="${esc(f.kwh ?? '')}"></label>
        <label>Total inkl. moms (kr) <input inputmode="decimal" data-f="${i}" data-k="total" value="${esc(f.total != null ? String(f.total).replace('.', ',') : '')}"></label>
      </div>
      ${f.advarsler?.length ? `<p class="advarsel">${esc(f.advarsler.join(' '))} Ret felterne, hvis de er forkerte.</p>` : '<p class="lille">Tjek tallene. De er læst automatisk og kan være forkerte.</p>'}
    </div>`);
  }
  $('#filliste').innerHTML = ud.join('') || '<p class="lille">Ingen filer endnu.</p>';
  $('#filliste').querySelectorAll('[data-mp]').forEach(el => el.addEventListener('change', () => {
    const m = S.maalepunkter[+el.dataset.mp]; m.produktion = el.value === 'produktion'; m.ingen = el.value === 'ingen';
  }));
  $('#filliste').querySelectorAll('[data-f]').forEach(el => el.addEventListener('change', () => {
    const f = S.fakturaer[+el.dataset.f]; const k = el.dataset.k;
    f[k] = (k === 'kwh' || k === 'total') ? tal(el.value) : el.value;
  }));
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
      try { rows = (await hentJson(`data/${slags}/${netId}/${mk}.json`)).rows; }
      catch { rows = await hentLive(netId, mk, slags).catch(() => null); }
      cache.set(noegle, rows);
    }
    const rows = cache.get(noegle);
    if (!rows || !rows.length) { mangler.push(mk); continue; }
    for (const r of rows) kort.set(r[0], slags === 'salg' ? r[1] : { spot: r[1], net: r[2], afgift: r[3] });
  }
  return { kort, mangler };
}

// Reserve: hent direkte fra Strømligning, hvis måneden ikke ligger i data-mappen.
async function hentLive(netId, mk, slags) {
  const [y, m] = mk.split('-').map(Number);
  const fra = new Date(fraLokal(y, m, 1) * 1000).toISOString();
  const til = new Date((fraLokal(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - 1) * 1000).toISOString();
  const sti = slags === 'salg' ? '/prices/production' : '/prices';
  const d = await hentJson(`${STROMLIGNING}${sti}?supplierId=${encodeURIComponent(netId)}&from=${fra}&to=${til}`);
  const timer = new Map();
  for (const r of (d.prices || []).map(p => {
    const t = Math.floor(Date.parse(p.date) / 1000);
    if (slags === 'salg') return [t, p.price.value];
    const det = p.details || {};
    const v = x => (x && typeof x.value === 'number') ? x.value : 0;
    return [t, v(det.electricity), v(det.transmission?.systemTariff) + v(det.transmission?.netTariff) + v(det.distribution), v(det.electricityTax)];
  })) {
    const h = r[0] - r[0] % 3600;
    if (!timer.has(h)) timer.set(h, []);
    timer.get(h).push(r.slice(1));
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

// ---------- Beregning ----------

function forbrugsgrundlag() {
  const brug = S.maalepunkter.filter(m => !m.produktion && !m.ingen);
  const salg = S.maalepunkter.filter(m => m.produktion && !m.ingen);
  const saml = liste => {
    const m = new Map();
    for (const mp of liste) for (const r of mp.raekker) m.set(r.t, (m.get(r.t) || 0) + r.kwh);
    return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([t, kwh]) => ({ t, kwh }));
  };
  if (brug.length) return { forbrug: saml(brug), produktion: saml(salg), kilde: 'timedata' };
  const fakt = S.fakturaer.filter(f => !f.fejl && f.fra && f.til && f.kwh > 0);
  if (fakt.length) {
    const ud = [];
    for (const f of fakt) {
      const [y1, m1, d1] = f.fra.split('-').map(Number); const [y2, m2, d2] = f.til.split('-').map(Number);
      ud.push(...syntetiskForbrug(fraLokal(y1, m1, d1), fraLokal(y2, m2, d2) + 86400, f.kwh));
    }
    return { forbrug: ud.sort((a, b) => a.t - b.t), produktion: saml(salg), kilde: 'faktura' };
  }
  const aar = tal($('#aarsforbrug').value);
  if (aar > 0) {
    const nu = lokal(Date.now() / 1000);
    const til = fraLokal(nu.y, nu.m, 1), fra = fraLokal(nu.y - 1, nu.m, 1);
    return { forbrug: syntetiskForbrug(fra, til, aar * (til - fra) / (8766 * 3600)), produktion: saml(salg), kilde: 'aarsforbrug' };
  }
  return null;
}

async function beregn() {
  gemValg();
  const g = forbrugsgrundlag();
  if (!g || !g.forbrug.length) { $('#resultat').innerHTML = '<p class="fejl">Upload en elregning eller timedata fra Eloverblik, eller skriv dit årsforbrug.</p>'; return; }
  $('#resultat').innerHTML = '<p>Regner ...</p>';
  const net = $('#net').value;
  const fraT = g.forbrug[0].t, tilT = g.forbrug.at(-1).t + 3600;
  const { kort: priser, mangler } = await hentPriser(net, maanederMellem(fraT, tilT), 'priser');
  if (!priser.size) {
    $('#resultat').innerHTML = `<p class="fejl">Der er ingen timepriser for ${esc(netselskab()?.name)} i perioden. Netselskabet skal nok tilføjes i config.json, så de hentes i nat.</p>`;
    return;
  }
  const valg = {
    betaling: $('#betaling').value, netabonnement: tal($('#netabo').value) || 0,
    fastpris: $('#fastpris').checked, binding: $('#binding').checked, fraraadede: $('#fraraadede').checked,
    intro: $('#intro').checked, omraade: omraade()
  };
  const res = sammenlign(firmaer(), g.forbrug, priser, valg);
  let salg = null;
  if (g.produktion.length) {
    const { kort } = await hentPriser(net, maanederMellem(g.produktion[0].t, g.produktion.at(-1).t + 3600), 'salg');
    if (kort.size) salg = beregnSalg(firmaer(), g.produktion, kort);
  }
  visResultat(res, g, valg, priser, mangler, salg);
}

function nuvaerendeAftale() {
  const v = $('#nuvaerende').value; if (!v) return null;
  const [slug, id] = v.split('|');
  const f = firmaer().find(x => x.slug === slug); const p = f?.products.find(x => x.id === id);
  return f && p ? { f, p } : null;
}

function visResultat(res, g, valg, priser, mangler, salg) {
  const r = res.resultater;
  if (!r.length) { $('#resultat').innerHTML = '<p class="fejl">Ingen aftaler passede til filtrene.</p>'; return; }
  const timer = r[0].timerMedPris;
  const nu = nuvaerendeAftale();
  const nuRes = nu ? beregnProdukt(nu.f, nu.p, g.forbrug, priser, valg) : null;
  const bedst = r[0];
  const skoen = g.kilde !== 'timedata';
  const html = [];

  html.push(`<div class="kort">
    <p class="stor">Billigst: <b>${esc(bedst.firma)}, ${esc(bedst.produkt)}</b></p>
    <p>${kr(omregnTilAar(bedst.ialt, timer))} om året for ${res.aarsforbrug.toLocaleString('da-DK', { maximumFractionDigits: 0 })} kWh, alt inklusive
      (elpris, tillæg, nettarif, afgift, abonnementer og moms).</p>
    ${nuRes ? (nuRes.produktId === bedst.produktId ? `<p>Din nuværende aftale (${esc(nu.f.name)}, ${esc(nu.p.name)}) er den billigste. Bliv, hvor du er.</p>`
      : `<p>Din nuværende aftale (${esc(nu.f.name)}, ${esc(nu.p.name)}) ville have kostet ${kr(omregnTilAar(nuRes.ialt, timer))} om året.
      Forskellen er <b>${kr(omregnTilAar(nuRes.ialt - bedst.ialt, timer))} om året</b>.</p>`) : ''}
    ${timer < 300 * 24 ? `<p class="lille">Omregnet til et helt år ud fra ${Math.round(timer / 24)} dage. Årstiden påvirker tallet, så rækkefølgen er mere sikker end beløbet.</p>` : ''}
    <p class="lille">Regnet på ${esc(dato(g.forbrug[0].t))} til ${esc(dato(g.forbrug.at(-1).t))} med dagens tillæg og gebyrer, som om du havde haft aftalen i hele perioden.
      ${skoen ? '<b>Skøn:</b> forbruget er fordelt over døgnet efter en typisk husstand, fordi der ikke er timedata. Aftaler med forskellige tillæg over døgnet regnes derfor kun omtrent rigtigt. Upload timedata fra Eloverblik for et præcist svar.' : 'Regnet time for time på dine egne målinger.'}
      ${mangler.length ? `Der manglede priser for ${esc(mangler.join(', '))}. ` : ''}
      ${r[0].timerMedPris < r[0].timerIalt ? `Priser for ${Math.round(100 * r[0].timerMedPris / r[0].timerIalt)} % af timerne.` : ''}</p>
  </div>`);

  html.push(`<table><thead><tr><th>#</th><th>Elselskab og aftale</th><th class="tal">Pr. år</th><th class="tal">Forskel til billigste</th>
    <th class="tal">Tillæg (snit)</th><th class="tal">Abonnement</th><th class="tal">Gebyr</th><th>Bemærk</th></tr></thead><tbody>`);
  const vis = r.slice(0, 40);
  if (nuRes && !vis.some(x => x.produktId === nuRes.produktId)) vis.push(nuRes);
  for (const [i, x] of vis.entries()) {
    const noter = [];
    if (x.type === 'fixed') noter.push('fastpris (regnet med dagens pris)');
    if (x.binding) noter.push(esc(x.binding));
    if (x.intro) noter.push('introtilbud');
    if (x.oprettelse) noter.push(x.oprettelse < 0 ? `bonus ${kr(-x.oprettelse)}` : `oprettelse ${kr(x.oprettelse)}`);
    if (x.fraraadet) noter.push(`<span class="advarsel">fraråddes af Strømligning${x.fraraadetGrund ? ': ' + esc(x.fraraadetGrund) : ''}</span>`);
    const er = nuRes && x.produktId === nuRes.produktId;
    html.push(`<tr class="${er ? 'nu' : ''}"><td>${r.indexOf(x) >= 0 ? r.indexOf(x) + 1 : '-'}</td>
      <td><a href="${esc(x.link || '#')}" target="_blank" rel="noopener">${esc(x.firma)}</a><br><span class="lille">${esc(x.produkt)}${er ? ' (din nuværende)' : ''}</span></td>
      <td class="tal">${kr(omregnTilAar(x.ialt, timer))}</td>
      <td class="tal">${x.ialt - bedst.ialt < 0.5 ? '' : '+' + kr(omregnTilAar(x.ialt - bedst.ialt, timer))}</td>
      <td class="tal">${oere(x.snitTillaeg * 1.25)}/kWh</td>
      <td class="tal">${kr2(x.abonnementMd * 1.25)}/md</td>
      <td class="tal">${kr2(x.gebyrMd * 1.25)}/md</td>
      <td class="lille">${noter.join(', ')}</td></tr>`);
  }
  html.push('</tbody></table><p class="lille">Tillæg, abonnement og gebyr er inkl. moms. Gebyret er for den valgte betalingsform.</p>');

  // Fakturakontrol
  if (nuRes) {
    const kontrol = [];
    for (const f of S.fakturaer.filter(f => !f.fejl && f.fra && f.til && f.total > 0)) {
      const [y1, m1, d1] = f.fra.split('-').map(Number); const [y2, m2, d2] = f.til.split('-').map(Number);
      const a = fraLokal(y1, m1, d1), b = fraLokal(y2, m2, d2) + 86400;
      let del = g.kilde === 'timedata' ? g.forbrug.filter(x => x.t >= a && x.t < b) : [];
      const egne = del.length > 0;
      if (!egne && f.kwh > 0) del = syntetiskForbrug(a, b, f.kwh);
      if (!del.length) continue;
      const k = beregnProdukt(nu.f, nu.p, del, priser, valg);
      if (!k.timerMedPris) continue;
      kontrol.push(`<tr><td>${esc(f.navn)}</td><td class="tal">${kr2(f.total)}</td><td class="tal">${kr2(k.ialt)}</td>
        <td class="tal">${kr2(f.total - k.ialt)}</td><td class="lille">${egne ? 'dine timedata' : 'skøn ud fra kWh'}</td></tr>`);
    }
    if (kontrol.length) html.push(`<h3>Tjek af dine elregninger</h3>
      <table><thead><tr><th>Regning</th><th class="tal">Regningen</th><th class="tal">Beregnet</th><th class="tal">Forskel</th><th>Grundlag</th></tr></thead>
      <tbody>${kontrol.join('')}</tbody></table>
      <p class="lille">Regningens total kan rumme acontoregulering, betaling for solcellestrøm, renter eller gebyrer, som ikke er med i beregningen.
      Netabonnementet er med med det beløb, du har skrevet. En forskel på mere end et par procent er værd at spørge elselskabet om.</p>`);
  }

  if (salg && salg.length) {
    html.push(`<h3>Salg af solcelle-overskud</h3><p class="lille">${salg[0].kwh.toLocaleString('da-DK', { maximumFractionDigits: 0 })} kWh solgt i perioden.
      Spotpris minus produktionstariffer minus selskabets fradrag. Moms er ikke lagt på (private sælgere betaler som regel ikke moms af salget).</p>
      <table><thead><tr><th>Elselskab</th><th class="tal">Fradrag</th><th class="tal">Abonnement</th><th class="tal">Indtægt pr. år</th><th>Betingelser</th></tr></thead><tbody>
      ${salg.slice(0, 15).map(s => `<tr><td>${esc(s.firma)}</td><td class="tal">${oere(s.fradrag)}/kWh</td><td class="tal">${kr2(s.abonnement)}/md</td>
        <td class="tal">${kr(omregnTilAar(s.kr, timer))}</td><td class="lille">${esc(s.betingelser).slice(0, 160)}</td></tr>`).join('')}
      </tbody></table>`);
  }

  if (res.fravalgt.length) {
    html.push(`<details><summary>${res.fravalgt.length} aftaler er sorteret fra</summary><ul class="lille">
      ${res.fravalgt.map(x => `<li>${esc(x.firma)}, ${esc(x.produkt)}: ${esc(x.grund)}</li>`).join('')}</ul></details>`);
  }
  $('#resultat').innerHTML = html.join('');
}

start();
