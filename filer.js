// Regner ud, hvad de indlagte filer giver tilsammen. Alt udledes af listen over filer,
// så en fjernet fil er helt væk, og det samme aldrig tæller to gange.

// Nøglen siger, hvilken måler rækkerne hører til. Uden målepunkt-ID er to ens serier den samme måler.
export function maalerNoegle(m) {
  if (m.id && m.id !== 'målepunkt') return m.id;
  const sum = m.raekker.reduce((s, r) => s + r.kwh, 0);
  return `ukendt|${m.raekker[0]?.t}|${m.raekker.at(-1)?.t}|${sum.toFixed(3)}`;
}

// filer: [{id, navn, mp: [{id, raekker, produktion, ingen}]}]. art: det, brugeren selv har valgt om en måler.
export function samlMaalepunkter(filer, art = new Map()) {
  const ud = new Map(), dobbelt = new Map();
  for (const f of filer) for (const m of f.mp || []) {
    const noegle = maalerNoegle(m);
    if (!ud.has(noegle)) ud.set(noegle, { ...m, noegle, timer: new Map(), kilder: [] });
    const x = ud.get(noegle);
    // Ligger timerne der allerede, tæller de kun én gang. Den senest indlagte fil gælder.
    let ens = 0;
    for (const r of m.raekker) { if (x.timer.has(r.t)) ens++; x.timer.set(r.t, r); }
    if (ens) dobbelt.set(f.id + '|' + noegle, { ens, alle: ens === m.raekker.length, med: x.kilder.at(-1) });
    x.kilder.push(f.navn);
  }
  const maalepunkter = [...ud.values()].map(({ timer, ...x }) => {
    const a = art.get(x.noegle);
    return { ...x, raekker: [...timer.values()].sort((p, q) => p.t - q.t), ...(a ? { produktion: a === 'produktion', ingen: a === 'ingen' } : {}) };
  });
  return { maalepunkter, dobbelt };
}

// Den samme regning to gange: samme periode, samme forbrug og samme beløb.
export function samlFakturaer(filer) {
  const set = new Map(), fakturaer = [], dobbelt = new Map();
  for (const f of filer) {
    if (!f.faktura) continue;
    const { fra, til, kwh } = f.faktura;
    const noegle = fra && til ? [fra, til, kwh, f.laestTotal].join('|') : null;
    if (noegle && set.has(noegle)) { dobbelt.set(f.id, set.get(noegle)); continue; }
    if (noegle) set.set(noegle, f.navn);
    fakturaer.push({ ...f.faktura, navn: f.navn, filId: f.id });
  }
  return { fakturaer, dobbelt };
}
