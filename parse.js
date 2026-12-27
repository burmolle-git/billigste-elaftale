// Læsning af elregninger (PDF-tekst) og timedata fra Eloverblik (xlsx/csv).
// Alt sker i browseren. Intet sendes nogen steder hen.

import { fraLokal, tilTimer } from './calc.js?v=19';

// ---------- Tal og datoer ----------

// "1.234,56" -> 1234.56, "0,0480" -> 0.048, "1234.5" -> 1234.5
export function tal(s) {
  if (s == null) return NaN;
  if (typeof s === 'number') return s;
  let x = String(s).trim().replace(/\s|kr\.?|dkk/gi, '');
  if (/,\d{1,6}$/.test(x)) x = x.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(x)) x = x.replace(/\./g, '');
  return parseFloat(x);
}

const DATO = /(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})/;

// Tidspunkt i dansk lokal tid -> UTC-sekunder. Forstår "01-08-2026 00:00:00",
// "01.08.2026 00:00", "2026-08-01T00:00:00", ISO med zone og Excel-serienumre.
export function tidspunkt(v) {
  if (v == null || v === '') return NaN;
  if (typeof v === 'number') { // Excel-serienummer (dage siden 1899-12-30), lokal tid
    const ms = Math.round((v - 25569) * 86400) * 1000;
    const d = new Date(ms);
    return fraLokal(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes());
  }
  if (v instanceof Date) return Math.floor(v.getTime() / 1000);
  const s = String(v).trim();
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) return Math.floor(Date.parse(s) / 1000);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})/);
  if (m) return fraLokal(+m[1], +m[2], +m[3], +m[4], +m[5]);
  m = s.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})(?:[ T](\d{1,2})[:.](\d{2}))?/);
  if (m) return fraLokal(+m[3], +m[2], +m[1], +(m[4] || 0), +(m[5] || 0));
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return fraLokal(+m[1], +m[2], +m[3]);
  return NaN;
}

// ---------- Eloverblik ----------

// rows: array af arrays (første række med overskrifter findes automatisk).
// Returnerer målepunkter: [{id, type, raekker: [{t, kwh}]}] i hele timer.
export function laesMaaledata(rows) {
  const norm = x => String(x ?? '').toLowerCase();
  let hi = rows.findIndex(r => r.some(c => /fra|start|from/.test(norm(c))) &&
                               r.some(c => /mængde|maengde|quantity|antal|kwh|værdi/.test(norm(c))));
  let hd;
  if (hi >= 0) hd = rows[hi].map(norm);
  else {
    // Ingen genkendelige overskrifter: brug Eloverbliks faste rækkefølge
    // (A målepunkt, B start, C slut, D mængde) fra første række med et tidspunkt.
    hi = rows.findIndex(r => r && isFinite(tidspunkt(r[1])) && isFinite(tal(r[3]))) - 1;
    if (hi < -1) throw new Error('Jeg kan ikke finde forbrug time for time i filen. Er det filen fra Eloverblik, hentet som Forbrug/produktion med tidsopløsning Time?');
    hd = ['målepunkt', 'fra', 'til', 'mængde'];
  }
  const kol = re => hd.findIndex(h => re.test(h));
  const cFra = kol(/fra|start|from/);
  const cMgd = kol(/mængde|maengde|quantity|antal|værdi/) >= 0 ? kol(/mængde|maengde|quantity|antal|værdi/) : kol(/kwh/);
  const cMp = kol(/målepunkt|maalepunkt|metering|mp.?id/);
  // Målepunktets art: Eloverblik har både en kode (E17 forbrug, E18 produktion, D0x tekniske)
  // og en tekst. Kolonnen "Type" rummer kun "Tidsserie" og bruges sidst.
  const cKode = kol(/målepunktstype_kode|typeofmp|kode/);
  const cArt = kol(/^målepunktstype$/);
  const cType = cKode >= 0 ? cKode : cArt >= 0 ? cArt : kol(/^type/);
  const cEnh = kol(/enhed|unit/);
  const grupper = new Map();
  for (const r of rows.slice(hi + 1)) {
    if (!r || r.length === 0) continue;
    const t = tidspunkt(r[cFra]);
    const kwh = tal(r[cMgd]);
    if (!isFinite(t) || !isFinite(kwh)) continue;
    if (cEnh >= 0 && r[cEnh] && !/kwh/i.test(String(r[cEnh]))) continue;
    const id = cMp >= 0 ? String(r[cMp] ?? '').trim() : 'målepunkt';
    const type = [cKode, cArt, cType].filter((c, i, a) => c >= 0 && a.indexOf(c) === i).map(c => String(r[c] ?? '').trim()).join(' ');
    if (!grupper.has(id)) grupper.set(id, { id, type, raekker: [] });
    grupper.get(id).raekker.push({ t, kwh });
  }
  const ud = [...grupper.values()].map(g => ({
    ...g,
    raekker: tilTimer(g.raekker),
    produktion: /\bE18\b|produktionsmålepunkt|overskud/i.test(g.type),
    // Tekniske målepunkter (D-koder, fx D06 "Leveret til net" og D07 "Forbrugt fra net") tælles ikke med
    ingen: /\bD\d\d\b|leveret til net|forbrugt fra net/i.test(g.type)
  }));
  if (!ud.length) throw new Error('Filen har ingen rækker med tidspunkt og forbrug. Hent den igen fra Eloverblik med tidsopløsning Time.');
  return ud;
}

export function csvTilRaekker(tekst) {
  const linjer = tekst.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  const sep = (linjer[0].match(/;/g) || []).length >= (linjer[0].match(/,/g) || []).length ? ';' : ',';
  return linjer.map(l => l.split(sep).map(c => c.replace(/^"|"$/g, '').trim()));
}

// ---------- Prisområde ----------

// Storebælt deler landet. Postnumre under 5000 (Sjælland, Lolland-Falster, Møn, Bornholm)
// ligger i Østdanmark (DK2); 5000 og derover (Fyn og Jylland) i Vestdanmark (DK1).
export function omraadeFraPostnr(p) {
  const n = parseInt(String(p || '').trim(), 10);
  if (!(n >= 1000 && n <= 9999)) return null;
  return n < 5000 ? 'DK2' : 'DK1';
}

// ---------- Elregning (PDF-tekst) ----------

// tekst: hele fakturaens tekst, linje for linje.
// firmaer: Strømlignings selskaber, leverandoerer: netselskaber. Returnerer et forslag,
// som brugeren altid kan rette i formularen.
export function laesFaktura(tekst, firmaer = [], netselskaber = []) {
  const t = tekst.replace(/ /g, ' ');
  const lav = t.toLowerCase();
  const ud = { advarsler: [] };

  // Periode: første "dd-mm-åååå - dd-mm-åååå"
  const per = t.match(/(\d{1,2}[.\-/]\d{1,2}[.\-/]\d{4})\s*[-–]\s*(\d{1,2}[.\-/]\d{1,2}[.\-/]\d{4})/);
  if (per) { ud.fra = isoDato(per[1]); ud.til = isoDato(per[2]); }

  // Forbrug: linjer med "Forbrug" eller elpris-linjer med kWh. Vælg det hyppigste store tal.
  const kwhTal = [...t.matchAll(/([\d.]+(?:,\d+)?)\s*kWh\b/gi)].map(m => tal(m[1])).filter(x => x > 1);
  if (kwhTal.length) {
    const optalt = new Map();
    for (const k of kwhTal) optalt.set(k, (optalt.get(k) || 0) + 1);
    ud.kwh = [...optalt.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  }

  // Total inkl. moms
  const altLinjer = t.split('\n').filter(l => /(i alt|total)/i.test(l));
  const medBeloeb = l => /\d,\d{2}/.test(l);
  const inklLinjer = altLinjer.filter(l => /inkl/i.test(l) && medBeloeb(l));
  const totalLinjer = inklLinjer.length ? inklLinjer : altLinjer;
  const beloeb = l => [...l.matchAll(/(\d{1,3}(?:\.\d{3})*,\d{2})/g)].map(m => tal(m[1]));
  for (const l of totalLinjer) {
    if (/moms\s*25|heraf moms/i.test(l)) continue;
    const b = beloeb(l);
    if (b.length) { ud.total = Math.max(ud.total || 0, b[b.length - 1]); }
  }
  // Står forbruget på sin egen linje med beløb (fx Modstrøm), så brug den: fakturatotalen
  // kan være trukket ned af egenproduktion og acontoregulering.
  const forbrugLinje = t.split('\n').find(l => /^\s*forbrug\b/i.test(l) && /kwh/i.test(l) && /\d,\d{2}\s*(dkk|kr)/i.test(l));
  if (forbrugLinje) { const b = beloeb(forbrugLinje); if (b.length) ud.total = b[b.length - 1]; }

  // Elselskab: det navn fra Strømlignings liste, der står flest gange
  let bedst = null, flest = 0;
  for (const f of firmaer) {
    const navn = f.name.toLowerCase();
    if (navn.length < 3) continue;
    const n = lav.split(navn).length - 1;
    if (n > flest) { flest = n; bedst = f; }
  }
  if (bedst) {
    ud.firmaSlug = bedst.slug;
    let bedstP = null, lgd = 0;
    for (const p of bedst.products || []) {
      const pn = p.name.toLowerCase();
      if (pn.length >= 3 && lav.includes(pn) && pn.length > lgd) { bedstP = p; lgd = pn.length; }
    }
    if (bedstP) ud.produktId = bedstP.id;
  }

  // Tillæg i øre/kWh, fx "+ 6 øre/kWh"
  const til = t.match(/\+\s*([\d,]+)\s*øre\s*\/\s*kwh/i);
  if (til) ud.tillaegOere = tal(til[1]);

  // Står produktnavnet ikke på regningen, så find produktet ud fra tillægget
  if (bedst && !ud.produktId && ud.tillaegOere != null) {
    const n = ud.tillaegOere;
    const p = (bedst.products || []).find(p => new RegExp(`\\+\\s*${String(n).replace('.', '[.,]')}\\s*øre`, 'i').test(p.name)) ||
      (bedst.products || []).find(p => typeof p.consumptionSurcharge === 'number' && Math.abs(p.consumptionSurcharge * 125 - n) < 0.3);
    if (p) ud.produktId = p.id;
  }

  // Netselskab: kun hvis navnet står på en linje om tarif (ellers rammer man reklame og nyheder)
  const tarifLinjer = t.split('\n').filter(l => /tarif/i.test(l)).join('\n').toLowerCase();
  for (const s of netselskaber) {
    const kandidater = [s.name, s.companyName.replace(/\s*-\s*\d+$/, '')].map(x => x.toLowerCase());
    if (kandidater.some(k => k.length >= 3 && tarifLinjer.includes(k))) { ud.netId = s.id; break; }
  }

  // Abonnementer hos netselskab og Energinet (ens for alle elselskaber)
  const netAbo = t.match(/net\s*abo[^\n]*?(\d+,\d{2})\s*(?:dkk|kr)/i);
  const tsoAbo = t.match(/tso[^\n]*abonnement[^\n]*?(\d+,\d{2})\s*(?:dkk|kr)/i);
  if (netAbo || tsoAbo) ud.netabonnement = (netAbo ? tal(netAbo[1]) : 0) + (tsoAbo ? tal(tsoAbo[1]) : 0);

  ud.egenproducent = /egenprod/i.test(t);
  if (!ud.kwh) ud.advarsler.push('Fandt ikke forbruget i kWh.');
  if (!ud.fra) ud.advarsler.push('Fandt ikke perioden.');
  if (!ud.firmaSlug) ud.advarsler.push('Kunne ikke genkende elselskabet.');
  return ud;
}

function isoDato(s) {
  const m = s.match(DATO);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

// PDF-tekst fra pdf.js: samler tekststykker til linjer efter y-koordinaten.
export function pdfSiderTilTekst(sider) {
  return sider.map(items => {
    const linjer = new Map();
    for (const it of items) {
      if (!it.str) continue;
      const y = Math.round(it.transform[5] / 3) * 3;
      if (!linjer.has(y)) linjer.set(y, []);
      linjer.get(y).push({ x: it.transform[4], s: it.str });
    }
    return [...linjer.entries()].sort((a, b) => b[0] - a[0])
      .map(([, l]) => l.sort((a, b) => a.x - b.x).map(x => x.s).join(' ').replace(/\s+/g, ' ').trim())
      .join('\n');
  }).join('\n');
}
