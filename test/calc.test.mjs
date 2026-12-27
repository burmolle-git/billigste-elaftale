// Kør med: node test/calc.test.mjs
// Produkterne er Strømlignings egne data for Gasel og Modstrøm (hentet 12-12-2026).
import assert from 'node:assert/strict';
import { abonnement, produktStatus, tillaegProfil, beregnProdukt, sammenlign, fraLokal, lokal, timerIMaaned, syntetiskForbrug, tilTimer, tilNutidspriser, tilfoejEkstra } from '../calc.js';
import { tal, tidspunkt, laesMaaledata, csvTilRaekker, omraadeFraPostnr } from '../parse.js';
import { samlMaalepunkter, samlFakturaer } from '../filer.js';

const spotel = { id: 'modstroem_spotel', name: 'SpotEL', productType: 'variable', consumptionSurcharge: 0.34115, subscriptionMonthly: 15.2, feesMonthly: 0,
  prices: [ { name: 'Spotpris', amount: null, variable: true, minPrice: 0, enabled: true },
    { name: 'Tillæg til spotpris', amount: 0.045, fromHour: 0, toHour: 5, enabled: true },
    { name: 'Tillæg til spotpris', amount: 0.18, fromHour: 6, toHour: 16, enabled: true },
    { name: 'Tillæg til spotpris', amount: 0.6894, fromHour: 17, toHour: 20, enabled: true },
    { name: 'Tillæg til spotpris', amount: 0.18, fromHour: 21, toHour: 23, enabled: true },
    { name: 'Netadministrationstillæg', amount: 0.11, enabled: true } ],
  fees: [ { name: 'Abonnement', amount: 15.2, feeType: 'subscription', frequency: 'monthly', paymentsPerYear: 12 },
    { name: 'Betalingsservice', amount: 7.96, feeType: 'payment', frequency: 'monthly' } ] };
const gasel6 = { id: 'gasel_borspris_6ore', name: 'El til børspris + 6 øre/kWh', productType: 'variable', consumptionSurcharge: 0.048, subscriptionMonthly: 0, feesMonthly: 6.232,
  prices: [ { name: 'Spotpris', amount: null, variable: true, enabled: true }, { name: 'Tillæg til spotpris', amount: 0.048, enabled: true },
    { name: 'Gebyr myndighedsbeh. Forsyningstilsynet', amount: 0.0007, enabled: true, toDate: '2025-09-30T22:00:00Z' } ],
  fees: [ { name: 'Betalingsservice', amount: 6.232, feeType: 'payment', frequency: 'monthly', paymentsPerYear: 12 } ] };
const nemel = { id: 'modstroem_nemel', name: 'NemEL', productType: 'variable', consumptionSurcharge: 0.0656, subscriptionMonthly: 8, feesMonthly: 0,
  prices: [ { name: 'Spotpris', amount: null }, { name: 'Tillæg til spotpris', amount: 0.04, enabled: true }, { name: 'Skjult tillæg', amount: 0.0256, enabled: false, accepted: 'none' } ],
  fees: [] };

let ok = 0; const t = (navn, f) => { f(); ok++; console.log('ok', navn); };

t('tid: dansk sommer- og vintertid', () => {
  const a = fraLokal(2026, 8, 1, 0, 0); assert.equal(new Date(a * 1000).toISOString(), '2026-07-31T22:00:00.000Z');
  const b = fraLokal(2026, 12, 1, 0, 0); assert.equal(new Date(b * 1000).toISOString(), '2026-11-30T23:00:00.000Z');
  assert.deepEqual(lokal(a), { y: 2026, m: 8, d: 1, h: 0, min: 0 });
  assert.equal(timerIMaaned('2026-08'), 744); assert.equal(timerIMaaned('2026-03'), 743); assert.equal(timerIMaaned('2026-10'), 745);
});

t('tillæg: SpotEL har form over døgnet og Strømlignings gennemsnit', () => {
  const p = tillaegProfil(spotel);
  const snit = p.reduce((a, b) => a + b, 0) / 24;
  assert.ok(Math.abs(snit - 0.34115) < 1e-9);
  assert.ok(Math.abs((p[18] - p[3]) - (0.6894 - 0.045)) < 1e-9);
});

t('tillæg: udløbet gebyr tæller ikke med i formen, skjult tillæg er med i niveauet', () => {
  const g = tillaegProfil(gasel6); assert.ok(g.every(v => Math.abs(v - 0.048) < 1e-9));
  const n = tillaegProfil(nemel); assert.ok(n.every(v => Math.abs(v - 0.0656) < 1e-9));
});

// Lars' Gasel-regning for august 2026: 416 kWh, snit-spot 1,1058, nettarif C 0,1069,
// transmission 0,043, system 0,072, elafgift 0,008, net- og TSO-abonnement 29,95 + 15,58.
// Regningen: 776,48 kr for el + 7,79 kr betalingsgebyr = 784,27 kr.
t('beregning: genskaber Lars\' Gasel-regning for august 2026', () => {
  const fra = fraLokal(2026, 8, 1), til = fraLokal(2026, 9, 1);
  const forbrug = []; for (let x = fra; x < til; x += 3600) forbrug.push({ t: x, kwh: 416 / 744 });
  const priser = new Map(forbrug.map(r => [r.t, { spot: 1.1058, net: 0.1069 + 0.043 + 0.072, afgift: 0.008 }]));
  const r = beregnProdukt({ name: 'Gasel', slug: 'gasel' }, gasel6, forbrug, priser, { betaling: 'Betalingsservice', netabonnement: 29.95 + 15.58 });
  assert.equal(r.timerMedPris, 744);
  assert.ok(Math.abs(r.ialt - 784.27) < 0.15, `fik ${r.ialt}`);
});

t('sammenligning: billigste først, minPrice løfter negativ spot', () => {
  const fra = fraLokal(2026, 5, 1), forbrug = [], priser = new Map();
  for (let i = 0; i < 24 * 31; i++) { const x = fra + i * 3600; forbrug.push({ t: x, kwh: 0.5 });
    priser.set(x, { spot: lokal(x).h === 13 ? -0.2 : 0.8, net: 0.2, afgift: 0.008 }); }
  const firmaer = [{ name: 'Gasel', slug: 'gasel', products: [gasel6] }, { name: 'Modstrøm', slug: 'modstroem', products: [spotel, nemel] }];
  const r = sammenlign(firmaer, forbrug, priser, { betaling: 'Betalingsservice' });
  assert.deepEqual(r.resultater.map(x => x.produktId), ['gasel_borspris_6ore', 'modstroem_nemel', 'modstroem_spotel']);
  const s = r.resultater.find(x => x.produktId === 'modstroem_spotel');
  assert.ok(s.dele.el > 0.5 * 31 * (23 * 0.8));
});

t('tal og tidspunkter fra danske filer', () => {
  assert.equal(tal('1.234,56'), 1234.56); assert.equal(tal('0,0480'), 0.048); assert.equal(tal('776,48 kr.'), 776.48);
  assert.equal(new Date(tidspunkt('01-08-2026 00:00:00') * 1000).toISOString(), '2026-07-31T22:00:00.000Z');
  assert.equal(new Date(tidspunkt('2026-08-01T00:00:00') * 1000).toISOString(), '2026-07-31T22:00:00.000Z');
});

t('Eloverblik: kvarterer bliver til timer, produktion skilles fra', () => {
  const csv = 'Målepunkt id;Fra dato;Til dato;Mængde;Måleenhed;Kvalitet;Type\n' +
    '571313100000000001;01-08-2026 00:00:00;01-08-2026 00:15:00;0,25;KWH;Målt;Tidsserie\n' +
    '571313100000000001;01-08-2026 00:15:00;01-08-2026 00:30:00;0,25;KWH;Målt;Tidsserie\n' +
    '571313100000000001;01-08-2026 01:00:00;01-08-2026 01:15:00;1,0;KWH;Målt;Tidsserie\n' +
    '571313100000000002;01-08-2026 12:00:00;01-08-2026 13:00:00;2,5;KWH;Målt;Overskudsproduktion\n';
  const mp = laesMaaledata(csvTilRaekker(csv));
  assert.equal(mp.length, 2);
  assert.deepEqual(mp[0].raekker.map(r => r.kwh), [0.5, 1]);
  assert.equal(mp[1].produktion, true);
});

t('skøn: fakturaforbrug fordeles uden at kWh går tabt', () => {
  const s = syntetiskForbrug(fraLokal(2026, 1, 1), fraLokal(2026, 2, 1), 364);
  assert.equal(s.length, 744); assert.ok(Math.abs(s.reduce((a, r) => a + r.kwh, 0) - 364) < 1e-9);
  assert.equal(tilTimer([{ t: 3600, kwh: 1 }, { t: 4500, kwh: 2 }])[0].kwh, 3);
});

t('prisområde fra postnummer', () => {
  assert.equal(omraadeFraPostnr('9530'), 'DK1'); assert.equal(omraadeFraPostnr('5000'), 'DK1'); assert.equal(omraadeFraPostnr('3700'), 'DK2');
  assert.equal(omraadeFraPostnr('4800'), 'DK2'); assert.equal(omraadeFraPostnr('2100'), 'DK2'); assert.equal(omraadeFraPostnr('95'), null);
});

t('Eloverblik uden overskrifter: fast kolonnerækkefølge', () => {
  const mp = laesMaaledata([['571313100000000001', '01-08-2026 00:00:00', '01-08-2026 01:00:00', '0,7'], ['571313100000000001', '01-08-2026 01:00:00', '01-08-2026 02:00:00', '0,3']]);
  assert.deepEqual(mp[0].raekker.map(r => r.kwh), [0.7, 0.3]);
});

t('introtilbud sorteres fra, og tillæg pr. prisområde bruges', () => {
  assert.equal(produktStatus({ name: 'X' }, { productType: 'variable', introductoryOffer: true }, 4000, {}), 'Introtilbud (slået fra i filteret)');
  assert.equal(produktStatus({ name: 'X' }, { productType: 'variable', introductoryOffer: true }, 4000, { intro: true }), null);
  const p = { consumptionSurcharge: 0.05, prices: [{ name: 'Spotpris', amount: null }, { name: 'Tillæg', amount: 0.03, region: 'DK1' }, { name: 'Tillæg', amount: 0.07, region: 'DK2' }] };
  assert.ok(Math.abs(tillaegProfil(p, undefined, 'DK1')[0] - 0.03) < 1e-9);
  assert.ok(Math.abs(tillaegProfil(p, undefined, 'DK2')[0] - 0.07) < 1e-9);
});

t('Eloverblik 2026: E17 forbrug, E18 produktion, D06/D07 tekniske', () => {
  const rows = [['MålepunktsID', 'Fra_dato', 'Til_dato', 'Mængde', 'Måleenhed', 'Kvalitet', 'Type', 'Målepunktstype_Kode', 'Målepunktstype'],
    ['1', 46003, 46003.0417, 0.196, 'KWH', 'Målt', 'Tidsserie', 'E17', 'Forbrugsmålepunkt'],
    ['2', 46003, 46003.0417, 0.5, 'KWH', 'Målt', 'Tidsserie', 'E18', 'Produktionsmålepunkt'],
    ['3', 46003, 46003.0417, 0.5, 'KWH', 'Målt', 'Tidsserie', 'D06', 'Leveret til net'],
    ['4', 46003, 46003.0417, 0.2, 'KWH', 'Målt', 'Tidsserie', 'D07', 'Forbrugt fra net']];
  const mp = laesMaaledata(rows);
  assert.deepEqual(mp.map(m => [m.produktion, !!m.ingen]), [[false, false], [true, false], [false, true], [false, true]]);
  assert.equal(new Date(mp[0].raekker[0].t * 1000).toISOString(), '2025-12-11T23:00:00.000Z');
});

{ // Nutidspriser: elafgift fra nyeste time, tarif fra nyeste samme måned og time
  const pr = new Map();
  const dec25 = fraLokal(2025, 12, 15, 18), dec26 = fraLokal(2026, 12, 15, 18), jun26 = fraLokal(2026, 6, 15, 18);
  pr.set(dec25, { spot: 1, net: 0.70, afgift: 0.72 });
  pr.set(jun26, { spot: 0.5, net: 0.40, afgift: 0.008 });
  pr.set(dec26, { spot: 0.9, net: 0.90, afgift: 0.008 });
  const nu = tilNutidspriser(pr);
  assert.equal(nu.get(dec25).afgift, 0.008);
  assert.equal(nu.get(dec25).net, 0.90);
  assert.equal(nu.get(dec25).spot, 1);
  assert.equal(nu.get(jun26).net, 0.40);
  ok++; console.log('ok nutidspriser');
}
t('ekstra forbrug til ny elbil og varmepumpe', () => {
  const fra = fraLokal(2025, 12, 12), til = fraLokal(2026, 12, 12);
  const f = syntetiskForbrug(fra, til, 4000), sum = a => a.reduce((x, r) => x + r.kwh, 0);
  assert.ok(Math.abs(sum(tilfoejEkstra(f, 3000, 'elbil')) - sum(f) - 3000) < 5);
  const halv = tilfoejEkstra(f, 3000, 'elbil', fraLokal(2026, 6, 12));
  assert.ok(Math.abs(sum(halv) - sum(f) - 1500) < 30);
  const v = tilfoejEkstra(f, 3000, 'varme');
  const jan = v.filter(r => lokal(r.t).m === 1).reduce((x, r) => x + r.kwh, 0) - f.filter(r => lokal(r.t).m === 1).reduce((x, r) => x + r.kwh, 0);
  const jul = v.filter(r => lokal(r.t).m === 7).reduce((x, r) => x + r.kwh, 0) - f.filter(r => lokal(r.t).m === 7).reduce((x, r) => x + r.kwh, 0);
  assert.ok(jan > 5 * jul);
  const nat = tilfoejEkstra(f, 3000, 'elbil');
  assert.equal(nat.find(r => lokal(r.t).h === 12).kwh, f.find(r => lokal(r.t).h === 12).kwh);
});

// Tilføjet 14-12-2026 efter gennemgangen af regnemetoden.
t('fastpris med prislinjer pr. område tælles kun én gang', () => {
  const kvartal = { id: 'nrgi_kvartal', name: 'NRGi Kvartal', productType: 'fixed', fixedPrice: 1.30592, consumptionSurcharge: 0, subscriptionMonthly: 23.2, feesMonthly: 0,
    prices: [ { name: 'Fast pris', amount: 0.896, region: 'DK1', toDate: '2026-09-30T22:00:00.000Z', enabled: true },
      { name: 'Fast pris', amount: 1.30592, region: 'DK1', fromDate: '2026-09-30T22:00:00.000Z', enabled: true } ], fees: [] };
  assert.deepEqual(tillaegProfil(kvartal, Date.parse('2026-12-14') / 1000, 'DK1'), new Array(24).fill(0));
  const t0 = fraLokal(2026, 11, 1), forbrug = [{ t: t0, kwh: 10 }];
  const r = beregnProdukt({ name: 'NRGi' }, kvartal, forbrug, new Map([[t0, { spot: 2, net: 0.2, afgift: 0.008 }]]), { omraade: 'DK1' });
  assert.ok(Math.abs(r.dele.el + r.dele.tillaeg - 13.0592) < 1e-9);
});
t('prisloft på spotprisen bruges', () => {
  const loft = { name: 'Prisloft', productType: 'variable', consumptionSurcharge: 0.4, subscriptionMonthly: 0, feesMonthly: 0,
    prices: [ { name: 'Spotpris', amount: null, variable: true, maxPrice: 2.21856, region: 'DK1', enabled: true } ], fees: [] };
  const t0 = fraLokal(2026, 11, 1);
  const r = beregnProdukt({ name: 'EWII' }, loft, [{ t: t0, kwh: 1 }], new Map([[t0, { spot: 4, net: 0, afgift: 0 }]]), { omraade: 'DK1' });
  assert.ok(Math.abs(r.dele.el - 2.21856) < 1e-9);
});
t('fast månedspris med forbrugsgrænse sorteres fra', () => {
  const lejl = { name: 'Lejlighed', productType: 'variable', consumptionSurcharge: -1.12, prices: [ { name: 'Spotpris', amount: null, fromConsumption: 3000 },
    { name: 'Nulpris indtil 250 kWh', amount: -1.12, toConsumption: 3000 } ], fees: [] };
  assert.match(produktStatus({ name: 'ENLY' }, lejl, 2000), /forbrugsgrænse/);
});
t('abonnement efter årsforbrug', () => {
  const trin = { subscriptionMonthly: 14.4, fees: [ { feeType: 'subscription', amount: 14.4, frequency: 'monthly', toYearlyConsumption: 5001 },
    { feeType: 'subscription', amount: 30.4, frequency: 'monthly', fromYearlyConsumption: 5001, toYearlyConsumption: 8001 } ] };
  const n = (a, b) => assert.ok(Math.abs(a - b) < 1e-9);
  n(abonnement(trin, 3000), 14.4); n(abonnement(trin, 6000), 30.4); n(abonnement(trin), 14.4);
  n(abonnement(spotel, 6000), 15.2);
});
t('tillæg, der varierer over døgnet, følger timen', () => {
  const p = tillaegProfil(spotel, Date.parse('2026-12-14') / 1000);
  assert.ok(Math.abs(p[3] - 0.155) < 1e-9 && Math.abs(p[18] - 0.7994) < 1e-9);
  assert.ok(Math.abs(p.reduce((a, b) => a + b, 0) / 24 - 0.34115) < 1e-9);
});

// Tilføjet 23-12-2026: brugerens krav til selskabet.
t('krav: kun bagudbetaling og mindste score', () => {
  const p = { name: 'X', productType: 'variable', paymentType: 'advance', prices: [], fees: [] };
  const q = { ...p, paymentType: 'consumption' };
  const f = { name: 'F', complianceScore: 40 }, g = { name: 'G', complianceScore: 90 };
  assert.match(produktStatus(g, p, 3000, { kunBagud: true }), /forud/);
  assert.equal(produktStatus(g, q, 3000, { kunBagud: true }), null);
  assert.equal(produktStatus(g, p, 3000, {}), null);
  assert.match(produktStatus(f, q, 3000, { minScore: 50 }), /40 point/);
  assert.equal(produktStatus(g, q, 3000, { minScore: 80 }), null);
  assert.equal(produktStatus(f, q, 3000, { minScore: null }), null);
  assert.equal(produktStatus({ name: 'U' }, q, 3000, { minScore: 50 }), null); // ingen score: ikke sorteret fra
});
const maaler = (id, fra, n, kwh = 1) => ({ id, produktion: false, ingen: false, raekker: Array.from({ length: n }, (_, i) => ({ t: (fra + i) * 3600, kwh })) });
const sumKwh = l => l.reduce((s, m) => s + m.raekker.reduce((x, r) => x + r.kwh, 0), 0);
t('filer: samme måler i to filer tæller kun én gang, og en fjernet fil er helt væk', () => {
  const a = { id: 1, navn: 'a.xlsx', mp: [maaler('571', 0, 100)] }, b = { id: 2, navn: 'b.xlsx', mp: [maaler('571', 0, 100)] }, c = { id: 3, navn: 'c.xlsx', mp: [maaler('571', 80, 100)] };
  let r = samlMaalepunkter([a, b]);
  assert.equal(r.maalepunkter.length, 1); assert.equal(sumKwh(r.maalepunkter), 100);
  assert.deepEqual(r.dobbelt.get('2|571'), { ens: 100, alle: true, med: 'a.xlsx' });
  r = samlMaalepunkter([a, c]); assert.equal(sumKwh(r.maalepunkter), 180); assert.equal(r.dobbelt.get('3|571').ens, 20);
  assert.equal(sumKwh(samlMaalepunkter([c]).maalepunkter), 100); assert.equal(sumKwh(samlMaalepunkter([]).maalepunkter), 0);
  assert.equal(a.mp[0].raekker.length, 100); // filen selv er ikke ændret
});
t('filer: to forskellige målere lægges sammen, og brugerens valg om en måler gælder', () => {
  const f = [{ id: 1, navn: 'a', mp: [maaler('1', 0, 10), maaler('2', 0, 10)] }];
  assert.equal(samlMaalepunkter(f).maalepunkter.length, 2);
  assert.equal(samlMaalepunkter(f, new Map([['2', 'ingen']])).maalepunkter[1].ingen, true);
});
t('filer: uden målepunkt-ID er to ens serier den samme måler, og to forskellige er ikke', () => {
  const x = (id, m) => ({ id, navn: 'f' + id, mp: [m] });
  assert.equal(samlMaalepunkter([x(1, maaler('målepunkt', 0, 10)), x(2, maaler('målepunkt', 0, 10))]).maalepunkter.length, 1);
  assert.equal(samlMaalepunkter([x(1, maaler('målepunkt', 0, 10)), x(2, maaler('målepunkt', 0, 10, 2))]).maalepunkter.length, 2);
});
t('regninger: samme regning to gange tæller én gang, også når beløbet er rettet i den ene', () => {
  const f = (id, total, fra = '2026-10-01') => ({ id, navn: 'r' + id, laestTotal: 500, faktura: { fra, til: '2026-10-31', kwh: 300, total } });
  const r = samlFakturaer([f(1, 520), f(2, 500), f(3, 500, '2026-09-01')]);
  assert.deepEqual(r.fakturaer.map(x => x.filId), [1, 3]); assert.equal(r.dobbelt.get(2), 'r1');
});
console.log(`\n${ok} test bestået`);
