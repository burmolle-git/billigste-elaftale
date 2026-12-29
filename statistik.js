// Anonym statistik med Umami (EU). Kun Lars kan se oversigten på cloud.umami.is.
//
// To lag:
// 1. Alle: anonym optælling af trin, klik og tid. Intet gemmes i browseren, og
//    ingen filer, tal eller beløb sendes. Umami bruger ingen cookies.
// 2. Kun med samtykke: et tilfældigt ID gemmes i browseren, så det kan ses, om
//    man kommer igen. Ja og Nej er lige store knapper, og valget kan ændres nederst på siden.
//
// Siden sender selv optællingen med et almindeligt kald. Til og med version 19 blev
// Umamis eget program hentet fra cloud.umami.is og kørt her på siden, hvor folk åbner
// deres elregninger. Nu kører der ingen fremmed kode. Formatet er det samme som i Umamis
// script.js (læst 29-12-2026): POST /api/send med {type, payload}.
//
// Står UMAMI_ID tom, er statistikken slået fra. Adressen skal også stå i
// Content-Security-Policy i index.html.

export const UMAMI_ID = '4ebf214f-a9e2-4442-86a5-3fc75dc4d86b';
export const UMAMI_SEND = 'https://gateway.umami.is/api/send';
const VAERT = 'burmolle-git.github.io';     // tæl kun på den rigtige side, ikke ved lokale test

const NOEGLE_VALG = 'elaftale.statistik';   // 'ja' eller 'nej' (selve valget er nødvendigt at huske)
const NOEGLE_ID = 'elaftale.besoegende';    // tilfældigt ID, kun ved 'ja'

let besoegende, session, stoppet = false;

function gem(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { return null; } }

export function valg() { return gem(NOEGLE_VALG); }

const udenSoeg = u => String(u || '').split(/[?#]/)[0];   // aldrig søgeparametre eller hash

function taeller() {
  let fra = null;
  try { fra = localStorage.getItem('umami.disabled'); } catch { /* ingen adgang til lageret */ }
  return !!UMAMI_ID && !stoppet && !fra && location.hostname === VAERT;
}

// Giver true, hvis Umami tog imod. Statistik må aldrig ødelægge siden, så fejl sluges her.
async function send(ekstra, type = 'event') {
  if (!taeller()) return false;
  const payload = {
    website: UMAMI_ID, hostname: location.hostname, screen: `${screen.width}x${screen.height}`, language: navigator.language,
    title: document.title, url: location.pathname, referrer: udenSoeg(document.referrer), id: besoegende, ...ekstra
  };
  try {
    const r = await fetch(UMAMI_SEND, {
      method: 'POST', keepalive: true, credentials: 'omit', body: JSON.stringify({ type, payload }),
      headers: { 'Content-Type': 'application/json', 'x-umami-website-id': UMAMI_ID, 'x-umami-hostname': location.hostname, ...(session && { 'x-umami-cache': session }) }
    });
    if (!r.ok) return false;
    const svar = await r.json().catch(() => null);
    if (svar?.cache) session = svar.cache;
    if (svar?.disabled) stoppet = true;
    return true;
  } catch { return false; }
}

export function sidevisning(sti, titel) { return send({ url: sti, title: titel }); }
export function haendelse(navn, data) { return send({ name: navn, data }); }

function identificer() {
  if (valg() !== 'ja') return;
  let id = gem(NOEGLE_ID);
  if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)); gem(NOEGLE_ID, id); }
  besoegende = id;
  send({}, 'identify');
}

export function saetValg(v) {
  gem(NOEGLE_VALG, v);
  if (v === 'ja') identificer(); else { gem(NOEGLE_ID, null); besoegende = undefined; }
  haendelse('statistik-valg', { valg: v });
  document.getElementById('samtykke')?.setAttribute('hidden', '');
}

export function start() {
  if (!UMAMI_ID) return;
  identificer();

  // Samtykkeboksen vises kun, hvis man ikke har valgt endnu
  const boks = document.getElementById('samtykke');
  if (boks && !valg()) boks.hidden = false;
  document.getElementById('samtykkeJa')?.addEventListener('click', () => saetValg('ja'));
  document.getElementById('samtykkeNej')?.addEventListener('click', () => saetValg('nej'));
  document.getElementById('statistikIndstil')?.addEventListener('click', e => { e.preventDefault(); if (boks) { boks.hidden = false; document.querySelector('footer').before(boks); boks.scrollIntoView({ block: 'center' }); } });

  // Klik på alt med data-stat, fx knapper og links
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-stat]');
    if (el) haendelse(el.dataset.stat, el.dataset.statInfo ? { info: el.dataset.statInfo } : undefined);
    const sum = e.target.closest('details > summary');
    if (sum && !sum.parentElement.open) haendelse('hjaelp-aabnet', { emne: sum.textContent.trim().slice(0, 80) });
  });
}
