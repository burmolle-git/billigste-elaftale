# Billigste elaftale

En privat, ikke-kommerciel side for Lars og familien, der finder den billigste elaftale ud fra ens eget forbrug.

**Siden:** https://burmolle-git.github.io/billigste-elaftale/

## Sådan virker guiden

1. **Hvor bor du?** Postnummeret afgør, om du bor i Vestdanmark (DK1: Jylland og Fyn) eller Østdanmark (DK2: Sjælland, Lolland-Falster, Møn og Bornholm). Så vælger du dit netselskab.
2. **Dit hjem.** Elbil, solceller, husbatteri og elvarme. Svarene giver råd om, hvilke data der skal hentes, og hvordan resultatet skal læses.
3. **Dit forbrug.** Trin for trin til at hente timedata fra eloverblik.dk (filen Meterdata.xlsx) og lægge den ind på siden, eller bare skrive sit årsforbrug.
   Alle indlagte filer står i upload-feltet med det, siden fandt i dem, og kan fjernes igen. Den samme fil, måler eller regning tæller kun én gang.
4. **Tjek regningerne.** Du uploader dine seneste elregninger som PDF. Siden regner hver regning efter med dit forbrug og din nuværende aftale og viser, om den rammer samme beløb. Så ved man, at beregningen er til at stole på. Regningerne indgår aldrig i selve resultatet.
5. **Resultat.** Alle elaftaler regnet time for time på dit forbrug, sorteret efter pris pr. år. Har du solceller, vises også, hvem der betaler mest for overskudsstrømmen.

Filerne læses kun i browseren. Intet sendes eller gemmes. Siden husker kun dine valg (postnummer, netselskab og afkrydsninger) i browseren.

## Beregningen

For hver time: (spotpris + selskabets tillæg i den time + nettarif + Energinets tariffer + elafgift) × forbrug, plus abonnement og betalingsgebyr pr. måned, plus moms. Tillæggene bruger dagens priser for hele perioden, så resultatet svarer på: "Hvad ville jeg have betalt, hvis jeg havde haft aftalen?"

Introtilbud, aftaler med binding, fastpris og selskaber, Strømligning fraråder, er skjult som standard og kan slås til.

## Statistik

`statistik.js` sender selv anonym statistik til Umami Cloud (EU) uden at køre Umamis program: trin, tid pr. trin, klik og fejl. Ingen filer, tal eller beløb. Uden samtykke gemmes intet i browseren; med samtykke gemmes et tilfældigt ID, så genbesøg kan ses. `UMAMI_ID` står i `statistik.js`; står den tom, er statistikken slået fra. Der tælles kun på burmolle-git.github.io, ikke ved lokale test. Kun ejeren af Umami-kontoen kan se oversigten.

## Sikkerhed

Siden kører kun sin egen kode. Reglen står som Content-Security-Policy øverst i `index.html` og `metode.html`: Den må kun hente data fra siden selv og Strømligning og kun sende statistik til Umami. Skal siden tale med en ny adresse, skal den skrives på listen. `vendor/xlsx` er SheetJS 0.20.3 fra cdn.sheetjs.com (ældre udgaver har kendte sårbarheder, og npm har kun 0.18.5).

## Data

Står elaftaler eller spotpriser stille i over 40 timer, ender den natlige kørsel rødt, men de data, der er hentet, gemmes stadig. Efter tre døgn viser siden selv en advarsel ved resultatet.

Spotpriserne kommer fra Energinets Energi Data Service (datasættet DayAheadPrices, CC BY 4.0) og hentes én gang i døgnet til `data/spot/<DK1|DK2>/<ÅÅÅÅ-MM>.json`. Mangler en fil, bruger siden Strømlignings spotpris.

Elaftaler, tillæg, gebyrer og timepriser kommer fra [Strømligning](https://stromligning.dk) og bruges efter deres licens, CC BY-NC 4.0: kun ikke-kommercielt og med kildeangivelse.

Workflowet **Opdater elaftaler og priser** (`.github/workflows/opdater.yml`) kører én gang i døgnet og gemmer data i `data/`. Den laver højst 10 kald til Strømligning med 70 sekunders pause, fordi Strømligning tillader højst 15 kald pr. kvarter pr. endpoint, og kun for netselskaberne i `config.json`. Andre netselskaber henter brugerens egen browser direkte:

| Fil | Indhold |
|---|---|
| `data/suppliers.json` | netselskaberne |
| `data/companies_DK1.json`, `companies_DK2.json` | elselskaber og aftaler |
| `data/priser/<netselskab>/<år-måned>.json` | timepriser: spot, tariffer i alt og elafgift, kr/kWh uden moms |
| `data/salg/<netselskab>/<år-måned>.json` | salgspris for solcellestrøm |
| `data/meta.json` | hvornår og hvad der blev hentet, og eventuelle fejl |

Hvilke netselskaber der hentes, står i `config.json`. Med `"alle"` hentes alle. Strømligning tillader kun omkring 20 kald ad gangen, også med API-nøglen (hemmeligheden `STROMLIGNING_API_KEY`), så hver kørsel henter en lille portion: først netselskaberne under `"prioritet"`, så de ældste data, så nye måneder. Mangler en måned, prøver siden at hente den direkte fra Strømligning.

En gratis API-nøgle fra Strømligning kan lægges som hemmelighed med navnet `STROMLIGNING_API_KEY` (Settings, Secrets and variables, Actions). Den er frivillig.

## Filer

| Fil | Hvad |
|---|---|
| `index.html`, `style.css` | siden og guiden |
| `app.js` | guidens trin, filer, kontrol og resultat |
| `filer.js` | hvad de indlagte filer giver tilsammen, uden at noget tæller dobbelt |
| `figurer.js`, `ikon.svg` | huset, der vokser med svarene, og boblerne |
| `calc.js` | beregningen (bruges også af testene) |
| `parse.js` | læsning af elregninger og Eloverblik-filer, postnummer til prisområde |
| `scripts/hent_data.py` | den natlige hentning |
| `test/calc.test.mjs`, `test/hent.test.py` | test: `npm test`. Køres også af GitHub ved hver ændring |
| `test/e2e/` | gennemklik af hele siden i en browser med opdigtede filer |

Elregninger og forbrugsfiler må aldrig lægges i repoet. `.gitignore` udelukker pdf, xlsx, xls og csv.
