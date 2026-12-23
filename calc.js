// Beregning af elaftaler time for time.
// Alle beløb fra Strømligning er i kr ekskl. moms. Moms (25 %) lægges på til sidst.
// Bruges både i browseren og i node-testen (test/calc.test.mjs).

export const MOMS = 0.25;
const TZ = 'Europe/Copenhagen';

// ---------- Tid ----------

const dtf = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

// Dansk lokal tid for et UTC-tidspunkt (sekunder) -> {y, m, d, h}.
// Huskes, fordi samme timer regnes igennem for hver af de flere hundrede aftaler.
const lokalCache = new Map();
export function lokal(t) {
  let v = lokalCache.get(t);
  if (v) return v;
  const p = Object.fromEntries(dtf.formatToParts(new Date(t * 1000)).map(x => [x.type, x.value]));
  v = { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute };
  if (lokalCache.size > 200000) lokalCache.clear();
  lokalCache.set(t, v);
  return v;
}

// Dansk lokal tid -> UTC-sekunder. Ved sommertid/vintertid vælges første mulighed.
export function fraLokal(y, m, d, h = 0, min = 0) {
  let gaet = Date.UTC(y, m - 1, d, h, min) / 1000;
  for (let i = 0; i < 3; i++) {
    const l = lokal(gaet);
    const diff = (Date.UTC(l.y, l.m - 1, l.d, l.h, l.min) / 1000) - gaet;
    const ny = Date.UTC(y, m - 1, d, h, min) / 1000 - diff;
    if (ny === gaet) break;
    gaet = ny;
  }
  return gaet;
}

export function timerIMaaned(mk) {
  const [y, m] = mk.split('-').map(Number);
  return (fraLokal(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1) - fraLokal(y, m, 1)) / 3600;
}

export function maanedNoegle(t) {
  const l = lokal(t);
  return `${l.y}-${String(l.m).padStart(2, '0')}`;
}

// ---------- Forbrug ----------

// Lægger kvarter- eller timeværdier sammen til hele timer (UTC-sekunder for timens start).
export function tilTimer(raekker) {
  const m = new Map();
  for (const { t, kwh } of raekker) {
    const time = Math.floor(t / 3600) * 3600;
    m.set(time, (m.get(time) || 0) + kwh);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([t, kwh]) => ({ t, kwh }));
}

// Typisk dansk husstand: andel af døgnets forbrug pr. time (0-23).
// Det er en grov profil (lavt om natten, top omkring aftensmad). Bruges kun,
// når der ikke er timedata fra Eloverblik, og resultatet markeres som et skøn.
const DOEGNPROFIL = [
  2.6, 2.3, 2.2, 2.2, 2.3, 2.7, 3.6, 4.6, 4.4, 4.0, 3.9, 3.9,
  4.0, 3.9, 3.9, 4.2, 5.0, 6.4, 7.2, 6.6, 5.6, 4.8, 4.0, 3.2
];

// Fordeler et samlet forbrug fra en faktura ud over periodens timer.
export function syntetiskForbrug(fraT, tilT, kwhIalt) {
  const timer = [];
  for (let t = Math.floor(fraT / 3600) * 3600; t < tilT; t += 3600) timer.push(t);
  const vaegt = timer.map(t => DOEGNPROFIL[lokal(t).h]);
  const sum = vaegt.reduce((a, b) => a + b, 0) || 1;
  return timer.map((t, i) => ({ t, kwh: kwhIalt * vaegt[i] / sum }));
}

// Ekstra forbrug til noget nyt (elbil eller varmepumpe), som ikke er med i sidste års tal.
// Lægges på timerne før datoen 'fraT' (står den tom, på alle timer). Efter datoen er det allerede med i målingerne.
// Elbil: lader om natten (kl. 0-5) eller om aftenen (kl. 17-22).
// Varmepumpe: 80 % fordelt efter graddage i et normalår (Teknologisk Institut), 20 % jævnt til varmt vand. Et groft skøn.
const GRADDAGE = [525, 480, 460, 302, 79, 1, 0, 0, 0, 219, 349, 455];
function ekstraVaegt(t, slags, lader) {
  const l = lokal(t);
  if (slags === 'elbil') return lader === 'aften' ? (l.h >= 17 && l.h <= 22 ? 1 : 0) : (l.h <= 5 ? 1 : 0);
  return 0.8 * GRADDAGE[l.m - 1] / 2870 / timerIMaaned(maanedNoegle(t)) + 0.2 / 8766;
}
export function tilfoejEkstra(forbrug, kwhAar, slags, fraT = null, lader = 'nat') {
  if (!(kwhAar > 0) || !forbrug.length) return forbrug;
  const fuld = forbrug.map(({ t }) => ekstraVaegt(t, slags, lader));
  const sumFuld = fuld.reduce((a, b) => a + b, 0) || 1;
  const faktor = kwhAar * (forbrug.length / 8766) / sumFuld; // hele perioden svarer til årsforbruget
  return forbrug.map((r, i) => (fraT && r.t >= fraT) || !fuld[i] ? r : { t: r.t, kwh: r.kwh + fuld[i] * faktor });
}

// ---------- Produkter ----------

function erSpotLinje(p) { return /^spotpris$/i.test((p.name || '').trim()); }

// Tillæg pr. time i døgnet (0-23) i kr/kWh ekskl. moms.
// Strømlignings consumptionSurcharge er gennemsnittet over døgnet af alle tillæg,
// også dem, Strømligning selv har fundet (fx "Skjult tillæg"). Formen over døgnet
// tages fra prislinjerne med fromHour/toHour, og niveauet fra consumptionSurcharge.
export function tillaegProfil(produkt, nu = Date.now() / 1000, omraade = null) {
  const form = new Array(24).fill(0);
  let regional = false;
  // Fastprisprodukter: prislinjerne er selve fastprisen, som regnes for sig. Tillægget er consumptionSurcharge.
  if (produkt.productType === 'fixed') return new Array(24).fill(typeof produkt.consumptionSurcharge === 'number' ? produkt.consumptionSurcharge : 0);
  for (const p of produkt.prices || []) {
    if (erSpotLinje(p) || p.amount == null || p.enabled === false) continue;
    if (p.region) { regional = true; if (omraade && p.region !== omraade) continue; }
    if (p.toDate && Date.parse(p.toDate) / 1000 < nu) continue;
    if (p.fromDate && Date.parse(p.fromDate) / 1000 > nu) continue;
    const fra = Number.isInteger(p.fromHour) ? p.fromHour : 0;
    const til = Number.isInteger(p.toHour) ? p.toHour : 23;
    for (let h = 0; h < 24; h++) {
      const inde = fra <= til ? (h >= fra && h <= til) : (h >= fra || h <= til);
      if (inde) form[h] += p.amount;
    }
  }
  const snit = form.reduce((a, b) => a + b, 0) / 24;
  // Har produktet forskellige tillæg i Vest- og Østdanmark, gælder Strømlignings
  // fælles gennemsnit ikke, og så bruges områdets egne linjer.
  const niveau = (typeof produkt.consumptionSurcharge === 'number' && !(regional && omraade)) ? produkt.consumptionSurcharge : snit;
  return form.map(v => v - snit + niveau);
}

function spotGraenser(produkt, omraade = null) {
  const linjer = (produkt.prices || []).filter(p => erSpotLinje(p) && p.enabled !== false && (!p.region || !omraade || p.region === omraade));
  const s = linjer[0];
  return {
    min: s && typeof s.minPrice === 'number' ? s.minPrice : null,
    max: s && typeof s.maxPrice === 'number' ? s.maxPrice : null // prisloft på spotprisen
  };
}

// Gebyr pr. måned for den valgte betalingsform (ekskl. moms).
export function betalingsgebyr(produkt, betaling) {
  if (betaling) {
    const g = (produkt.fees || []).find(f => f.feeType === 'payment' &&
      (f.name || '').toLowerCase() === betaling.toLowerCase());
    if (g) return maanedligt(g);
  }
  return typeof produkt.feesMonthly === 'number' ? produkt.feesMonthly : 0;
}

function maanedligt(f) {
  const n = f.paymentsPerYear || { monthly: 12, quarterly: 4, daily: 365, yearly: 1 }[f.frequency] || 12;
  return f.amount * n / 12;
}

// Strømlignings subscriptionMonthly gælder ved 3.000 kWh om året. Afhænger abonnementet af
// årsforbruget (gebyrer med fromYearlyConsumption/toYearlyConsumption), vælges trinnet, der passer.
export function abonnement(produkt, aarsforbrug = null) {
  const abo = (produkt.fees || []).filter(f => f.feeType === 'subscription');
  const trin = abo.some(f => f.fromYearlyConsumption != null || f.toYearlyConsumption != null);
  if (trin && aarsforbrug > 0) {
    return abo.filter(f => (f.fromYearlyConsumption == null || aarsforbrug >= f.fromYearlyConsumption) &&
      (f.toYearlyConsumption == null || aarsforbrug < f.toYearlyConsumption)).reduce((s, f) => s + maanedligt(f), 0);
  }
  if (typeof produkt.subscriptionMonthly === 'number') return produkt.subscriptionMonthly;
  return abo.reduce((s, f) => s + maanedligt(f), 0);
}

// Hvilke produkter der kan sammenlignes, og hvorfor andre er sorteret fra.
export function produktStatus(firma, produkt, aarsforbrug, valg = {}) {
  if (firma.closed) return 'Selskabet er lukket';
  if (produkt.disabled === true || produkt.disabled === 'true') return 'Produktet er slået fra';
  if (produkt.productType === 'production') return 'Salgsaftale';
  if (produkt.existingCustomersOnly) return 'Kun for eksisterende kunder';
  if (produkt.excludeInComparison || produkt.liveViewOnly) return 'Strømligning sammenligner det ikke';
  if ((produkt.prices || []).some(p => p.fromConsumption != null || p.toConsumption != null))
    return 'Fast månedspris op til en forbrugsgrænse. Kan ikke regnes præcist';
  if (!valg.fastpris && produkt.productType === 'fixed') return 'Fastpris (slået fra i filteret)';
  if (produkt.minConsumption && aarsforbrug < produkt.minConsumption) return `Kræver mindst ${produkt.minConsumption} kWh om året`;
  if (produkt.maxConsumption && aarsforbrug > produkt.maxConsumption) return `Højst ${produkt.maxConsumption} kWh om året`;
  if (!valg.binding && produkt.bindingPeriod) return 'Binding (slået fra i filteret)';
  if (!valg.intro && produkt.introductoryOffer) return 'Introtilbud (slået fra i filteret)';
  if (!valg.fraraadede && firma.avoid) return 'Strømligning fraråder selskabet';
  // Brugerens krav til selskabet
  if (valg.kunBagud && produkt.paymentType === 'advance') return 'Betaling forud eller aconto (du har valgt kun bagudbetaling)';
  if (valg.minScore != null && typeof firma.complianceScore === 'number' && firma.complianceScore < valg.minScore)
    return `Strømligning giver selskabet ${firma.complianceScore} point (du har valgt mindst ${valg.minScore})`;
  return null;
}

// Timepriser med nutidens tariffer og elafgift. Spotprisen beholdes time for time.
// Tariffen tages fra den nyeste måned med samme kalendermåned og samme time, så sæsontariffer følger med.
// Elafgiften er den nyeste sats for alle timer. Bruges til resultatet, ikke til tjek af gamle regninger.
export function tilNutidspriser(priser) {
  const t = [...priser.keys()].sort((a, b) => a - b);
  if (!t.length) return priser;
  const nyeste = priser.get(t.at(-1));
  const tarif = new Map(), tarifTime = new Map();
  for (const ti of t) { const l = lokal(ti); tarif.set(l.m * 100 + l.h, priser.get(ti).net); tarifTime.set(l.h, priser.get(ti).net); }
  const ud = new Map();
  for (const ti of t) {
    const l = lokal(ti), p = priser.get(ti);
    ud.set(ti, { spot: p.spot, net: tarif.get(l.m * 100 + l.h) ?? tarifTime.get(l.h) ?? p.net, afgift: nyeste.afgift });
  }
  return ud;
}

// ---------- Selve beregningen ----------

// forbrug: [{t, kwh}] i hele timer. priser: Map t -> {spot, net, afgift} (kr/kWh ekskl. moms).
// Returnerer omkostningen for perioden og pr. måned.
export function beregnProdukt(firma, produkt, forbrug, priser, valg = {}) {
  const profil = tillaegProfil(produkt, Date.now() / 1000, valg.omraade || null);
  const { min: minSpot, max: maxSpot } = spotGraenser(produkt, valg.omraade || null);
  const fast = produkt.productType === 'fixed' && typeof produkt.fixedPrice === 'number';
  let el = 0, tillaeg = 0, net = 0, afgift = 0, kwh = 0, timerMedPris = 0, timerIalt = 0;
  const maaneder = new Map(), daekning = new Map();
  for (const { t, kwh: k } of forbrug) {
    timerIalt++;
    const p = priser.get(t);
    if (!p) continue;
    timerMedPris++;
    const h = lokal(t).h;
    let spot = fast ? produkt.fixedPrice : p.spot;
    if (!fast && minSpot != null) spot = Math.max(spot, minSpot);
    if (!fast && maxSpot != null) spot = Math.min(spot, maxSpot);
    const eEl = k * spot, eTil = k * profil[h], eNet = k * p.net, eAfg = k * p.afgift;
    el += eEl; tillaeg += eTil; net += eNet; afgift += eAfg; kwh += k;
    const mk = maanedNoegle(t);
    maaneder.set(mk, (maaneder.get(mk) || 0) + (eEl + eTil + eNet + eAfg) * (1 + MOMS));
    daekning.set(mk, (daekning.get(mk) || 0) + 1);
  }
  // Faste beløb pr. måned tælles i kalendermåneder: en hel august er én måned.
  let antalMdr = 0;
  for (const [mk, n] of daekning) antalMdr += n / timerIMaaned(mk);
  const aboMd = abonnement(produkt, valg.aarsforbrug);
  const abo = aboMd * antalMdr;
  const gebyr = betalingsgebyr(produkt, valg.betaling) * antalMdr;
  const faelles = (valg.netabonnement || 0) * antalMdr; // netselskab + Energinet, ens for alle
  const exMoms = el + tillaeg + net + afgift + abo + gebyr + faelles;
  return {
    firma: firma.name, firmaSlug: firma.slug, produktId: produkt.id, produkt: produkt.name,
    type: produkt.productType, link: produkt.link || firma.link,
    kwh, timerMedPris, timerIalt,
    dele: { el, tillaeg, net, afgift, abo, gebyr, faelles },
    ialt: exMoms * (1 + MOMS),
    // Det, der skiller aftalerne ad: tillæg, abonnement og gebyrer (inkl. moms)
    aftaleDel: (tillaeg + abo + gebyr + (fast ? el : 0)) * (1 + MOMS),
    snitTillaeg: kwh ? tillaeg / kwh : 0,
    abonnementMd: aboMd, gebyrMd: betalingsgebyr(produkt, valg.betaling),
    binding: produkt.bindingPeriod || null,
    intro: !!produkt.introductoryOffer,
    oprettelse: produkt.creationFee ?? null,
    fraraadet: !!firma.avoid, fraraadetGrund: firma.avoidReason || '',
    score: firma.complianceScore ?? null,
    forud: produkt.paymentType === 'advance', koeberSol: !!firma.surplusProduction,
    kontakt: firma.kontakt || null, faktorer: firma.factors || [], certificeret: !!firma.certified,
    maaneder
  };
}

export function sammenlign(firmaer, forbrug, priser, valg = {}) {
  const kwhIalt = forbrug.reduce((s, r) => s + r.kwh, 0);
  const timer = forbrug.length || 1;
  const aarsforbrug = kwhIalt * 8766 / timer;
  const med = [], uden = [];
  for (const f of firmaer) {
    for (const p of f.products || []) {
      const grund = produktStatus(f, p, aarsforbrug, valg);
      if (grund) { if (grund !== 'Salgsaftale') uden.push({ firma: f.name, produkt: p.name, grund }); continue; }
      med.push(beregnProdukt(f, p, forbrug, priser, { ...valg, aarsforbrug }));
    }
  }
  med.sort((a, b) => a.ialt - b.ialt);
  return { resultater: med, fravalgt: uden, aarsforbrug, kwhIalt };
}

// Salg af overskudsstrøm: produktionspris (spot minus produktionstariffer) minus selskabets fradrag.
export function beregnSalg(firmaer, produktion, salgspriser) {
  const ud = [];
  for (const f of firmaer) {
    const s = f.surplusProduction;
    if (!s || f.closed) continue;
    let kr = 0, kwh = 0, timer = 0;
    for (const { t, kwh: k } of produktion) {
      const p = salgspriser.get(t);
      if (p == null) continue;
      timer++;
      kr += k * (p - (s.surcharge || 0));
      kwh += k;
    }
    kr -= (s.subscription || 0) * timer / 730.5;
    ud.push({ firma: f.name, fradrag: s.surcharge || 0, abonnement: s.subscription || 0, kwh, kr, betingelser: s.conditions || '' });
  }
  return ud.sort((a, b) => b.kr - a.kr);
}

export function omregnTilAar(beloeb, timer) {
  return timer ? beloeb * 8766 / timer : 0;
}
