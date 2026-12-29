#!/usr/bin/env python3
"""Henter elaftaler og timepriser til mappen data/.

Spotpriser kommer fra Energinets Energi Data Service (CC BY 4.0) og hentes én gang i døgnet.
Elaftaler, nettariffer og afgifter kommer fra Strømligning (CC BY-NC 4.0).

Køres hver nat af GitHub Actions (.github/workflows/opdater.yml), men kan også
køres i hånden: python scripts/hent_data.py

Kun Pythons standardbibliotek. Data fra Strømligning er CC BY-NC 4.0 og bruges
privat og ikke-kommercielt med kildeangivelse på siden.

Filer:
  data/suppliers.json                netselskaber
  data/companies_DK1.json / DK2      elselskaber og deres produkter (tillæg, gebyrer ...)
  data/priser/<net>/<ÅÅÅÅ-MM>.json   timepriser: [utc-sekunder, spot, nettarif i alt, elafgift]
                                     alle i kr/kWh ekskl. moms
  data/salg/<net>/<ÅÅÅÅ-MM>.json     salgspris for solcellestrøm: [utc-sekunder, kr/kWh]
  data/spot/<DK1|DK2>/<ÅÅÅÅ-MM>.json spotpris fra Energinet: [utc-sekunder, kr/kWh ekskl. moms]
  data/meta.json                     hvornår og hvad der blev hentet
"""
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

BASE = "https://stromligning.dk/api"
ROD = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROD, "data")
DK = ZoneInfo("Europe/Copenhagen")
UA = "BilligsteElaftale/1.0 (privat, ikke-kommerciel)"
KEY = os.environ.get("STROMLIGNING_API_KEY") or None

with open(os.path.join(ROD, "config.json"), encoding="utf-8") as fh:
    CFG = json.load(fh)

kald = 0
fejl = []


def hent(sti, params=None):
    global kald
    if kald >= CFG.get("max_kald_pr_koersel", 120):
        raise RuntimeError("loft over kald i denne kørsel")
    url = BASE + sti + ("?" + urllib.parse.urlencode(params) if params else "")
    headers = {"User-Agent": UA, "Accept": "application/json"}
    if KEY:
        headers["Authorization"] = "Bearer " + KEY
    for forsoeg in range(3):
        kald += 1
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120) as r:
                data = json.load(r)
            time.sleep(CFG.get("pause_sekunder", 2))
            return data
        except urllib.error.HTTPError as e:
            if 400 <= e.code < 500 or forsoeg == 2:
                raise
            time.sleep(15)
        except urllib.error.URLError:
            if forsoeg == 2:
                raise
            time.sleep(15)


def skriv(sti, data):
    fuld = os.path.join(DATA, sti)
    os.makedirs(os.path.dirname(fuld), exist_ok=True)
    tmp = fuld + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, fuld)


def laes(sti):
    try:
        with open(os.path.join(DATA, sti), encoding="utf-8") as fh:
            return json.load(fh)
    except (FileNotFoundError, json.JSONDecodeError):
        return None


# Felter, siden bruger. Resten (logoer, åbningstider, regningslayout) gemmes ikke.
FIRMA_FELTER = ["name", "slug", "link", "avoid", "avoidReason", "closed", "closedReason",
                "complianceScore", "verified", "surplusProduction", "factors", "certified", "dataAgreement"]
PRODUKT_FELTER = ["id", "name", "productType", "fixedPriceKind", "fixedPrice", "consumptionSurcharge",
                  "subscriptionMonthly", "feesMonthly", "creationFee", "bindingPeriod", "durationMonths",
                  "introductoryOffer", "introductoryOfferConditions", "existingCustomersOnly",
                  "excludeInComparison", "disabled", "unverified", "minConsumption", "maxConsumption",
                  "paymentType", "paymentFrequency", "resolution", "link", "updated", "remarks",
                  "prices", "fees", "region", "liveViewOnly", "comparisonOnly"]


def hent_katalog():
    lev = hent("/suppliers")
    skriv("suppliers.json", [{k: s.get(k) for k in ("id", "name", "companyName", "priceArea", "customerGroups")} for s in lev])
    for omr in ("DK1", "DK2"):
        firmaer = hent("/companies", {"region": omr, "includeProduction": "true"})
        ud = []
        for f in firmaer:
            ff = {k: f.get(k) for k in FIRMA_FELTER if k in f}
            info = f.get("additionalInfo") or {}
            ff["kontakt"] = {k: info.get(k) for k in ("phone", "email") if info.get(k)}
            ff["products"] = [{k: p.get(k) for k in PRODUKT_FELTER if k in p} for p in f.get("products", [])]
            ud.append(ff)
        skriv(f"companies_{omr}.json", ud)
    return lev


def maaned_graenser(aar, md):
    fra = dt.datetime(aar, md, 1, tzinfo=DK)
    til = dt.datetime(aar + (md == 12), 1 if md == 12 else md + 1, 1, tzinfo=DK)
    return fra, til


def iso(t):
    return t.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def vaerdi(x):
    return x.get("value", 0) if isinstance(x, dict) else 0


def hent_maaned(net, aar, md, slags):
    fra, til = maaned_graenser(aar, md)
    sti = "/prices/production" if slags == "salg" else "/prices"
    # Strømligning tager intervallet, der starter på "to", med. Derfor slutter vi et
    # sekund før månedsskiftet og lægger selv kvartererne sammen til hele timer.
    slut = til - dt.timedelta(seconds=1)
    d = hent(sti, {"supplierId": net, "from": iso(fra), "to": iso(slut)})
    timer = {}
    for p in d.get("prices", []):
        t = int(dt.datetime.fromisoformat(p["date"].replace("Z", "+00:00")).timestamp())
        if t < fra.timestamp() or t >= til.timestamp():
            continue
        if slags == "salg":
            v = [vaerdi(p.get("price"))]
        else:
            det = p.get("details", {})
            tr = det.get("transmission", {}) or {}
            v = [vaerdi(det.get("electricity")),
                 vaerdi(tr.get("systemTariff")) + vaerdi(tr.get("netTariff")) + vaerdi(det.get("distribution")),
                 vaerdi(det.get("electricityTax"))]
        time_start = t - t % 3600
        timer.setdefault(time_start, []).append(v)
    rows = []
    for t in sorted(timer):
        vs = timer[t]
        rows.append([t] + [round(sum(x[i] for x in vs) / len(vs), 5) for i in range(len(vs[0]))])
    timer_i_maaned = int((til.timestamp() - fra.timestamp()) // 3600)
    return {"rows": rows,
            "komplet": til <= dt.datetime.now(DK) and len(rows) >= timer_i_maaned - 1,
            "hentet": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")}


def maaneder_tilbage(antal):
    nu = dt.datetime.now(DK)
    aar, md = nu.year, nu.month
    ud = []
    for _ in range(antal + 1):
        ud.append((aar, md))
        md -= 1
        if md == 0:
            aar, md = aar - 1, 12
    return ud  # nyeste først


EDS = "https://api.energidataservice.dk/dataset/DayAheadPrices"
EDS_FRA = dt.datetime(2025, 10, 1, tzinfo=DK)  # datasættet starter her


def hent_spot():
    """Spotpriser fra Energinet. Højst én gang i døgnet pr. prisområde, ét kald pr. område.
    Får vi 429 (for mange kald), stopper vi og prøver igen i næste kørsel. Kvarterer lægges sammen til timer."""
    status = laes("spot/status.json") or {}
    (aar, md) = maaneder_tilbage(CFG.get("maaneder_tilbage", 13))[-1]
    fra = max(maaned_graenser(aar, md)[0], EDS_FRA)
    til = dt.datetime.now(DK) + dt.timedelta(days=2)
    ud = []
    for omr in ("DK1", "DK2"):
        sidst = status.get(omr)
        if sidst and dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(sidst) < dt.timedelta(hours=20):
            ud.append(f"{omr} er frisk")
            continue
        params = {"start": fra.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M"),
                  "end": til.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M"),
                  "filter": json.dumps({"PriceArea": [omr]}), "columns": "TimeUTC,DayAheadPriceDKK",
                  "sort": "TimeUTC asc", "limit": 0}
        url = EDS + "?" + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=180) as r:  # 4xx forsøges ikke igen
            recs = json.load(r).get("records", [])
        timer = {}
        for rec in recs:
            if rec.get("DayAheadPriceDKK") is None:
                continue
            t = int(dt.datetime.fromisoformat(rec["TimeUTC"]).replace(tzinfo=dt.timezone.utc).timestamp())
            timer.setdefault(t - t % 3600, []).append(rec["DayAheadPriceDKK"] / 1000)
        pr_maaned = {}
        for h, vs in sorted(timer.items()):
            mk = dt.datetime.fromtimestamp(h, DK).strftime("%Y-%m")
            pr_maaned.setdefault(mk, []).append([h, round(sum(vs) / len(vs), 6)])
        nu = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
        for mk, rows in pr_maaned.items():
            skriv(f"spot/{omr}/{mk}.json", {"rows": rows, "kilde": "Energinet, Energi Data Service (DayAheadPrices), CC BY 4.0", "hentet": nu})
        status[omr] = nu
        skriv("spot/status.json", status)
        ud.append(f"{omr} hentet ({len(timer)} timer)")
        time.sleep(60)
    return ", ".join(ud)


# Så længe må data stå stille, før kørslen melder fejl. Én mislykket nat er i orden, to i træk er ikke.
TAALMOD = dt.timedelta(hours=40)


def staar_stille(nu=None):
    """Hvad er ikke blevet opdateret i for lang tid? Tom liste, når alt er, som det skal være."""
    nu = nu or dt.datetime.now(dt.timezone.utc)
    spot = laes("spot/status.json") or {}
    kilder = {"elaftaler fra Strømligning": (laes("meta.json") or {}).get("opdateret"),
              "spotpriser DK1 fra Energinet": spot.get("DK1"), "spotpriser DK2 fra Energinet": spot.get("DK2")}
    return [f"{navn}: sidst hentet {tid or 'aldrig'}" for navn, tid in kilder.items()
            if not tid or nu - dt.datetime.fromisoformat(tid) > TAALMOD]


def slut():
    """Slutkoden. 1 gør kørslen rød på GitHub, og GitHub sender ejeren en mail. Data gemmes stadig."""
    gamle = staar_stille()
    for x in gamle:
        print("STÅR STILLE", x, file=sys.stderr)
    return 1 if gamle else 0


def main():
    try:
        print("Spotpriser fra Energinet:", hent_spot())
    except Exception as e:  # noqa: BLE001
        fejl.append(f"spot fra Energinet: {e}")
        print("FEJL spot fra Energinet", e, file=sys.stderr)
    try:
        lev = hent_katalog()
    except urllib.error.HTTPError as e:
        # Strømligning afviser os (fx forkert API-nøgle eller for mange kald). 4xx forsøges ikke igen.
        # De gamle data bliver liggende, og spotpriserne fra Energinet gemmes stadig.
        fejl.append(f"Strømligning svarede {e.code} på elaftalerne")
        print("FEJL Strømligning", e.code, file=sys.stderr)
        gammel = laes("meta.json") or {}
        gammel.update({"fejl": fejl[:20], "sidste_forsoeg": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")})
        skriv("meta.json", gammel)
        return slut()
    alle = [s["id"] for s in lev if "udgået" not in s["name"].lower()]
    net_liste = alle if CFG.get("netselskaber") == "alle" else CFG.get("netselskaber", [])
    salg_liste = CFG.get("salg_netselskaber", [])
    prioritet = CFG.get("prioritet", [])
    opgaver = []
    for nr, (aar, md) in enumerate(maaneder_tilbage(CFG.get("maaneder_tilbage", 13))):
        for slags, liste in (("priser", net_liste), ("salg", salg_liste)):
            for net in liste:
                sti = f"{slags}/{net}/{aar}-{md:02d}.json"
                gammel = laes(sti)
                if gammel and gammel.get("komplet"):
                    continue
                # Rækkefølge: prioriterede netselskaber først, så filer, der skal opdateres
                # (ældst hentede først), så nye filer med de nyeste måneder først.
                noegle = (0 if net in prioritet else 1, 0 if gammel else 1,
                          gammel.get("hentet", "") if gammel else "", nr)
                opgaver.append((noegle, sti, net, aar, md, slags, gammel))
    opgaver.sort(key=lambda x: x[0])
    hentet = 0
    for _, sti, net, aar, md, slags, gammel in opgaver:
        try:
            data = hent_maaned(net, aar, md, slags)
        except RuntimeError:
            print("Loftet over kald er nået. Resten hentes i næste kørsel.")
            break
        except Exception as e:  # noqa: BLE001
            fejl.append(f"{sti}: {e}")
            print("FEJL", sti, e, file=sys.stderr)
            if isinstance(e, urllib.error.HTTPError) and e.code == 429:
                print("Strømligning beder os vente. Resten hentes i næste kørsel.")
                break
            continue
        if data["rows"] or not gammel:
            skriv(sti, data)
            hentet += 1
    mangler = len(opgaver) - hentet
    skriv("meta.json", {"opdateret": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                        "netselskaber": net_liste, "salg_netselskaber": salg_liste,
                        "maaneder_hentet": hentet, "mangler": mangler, "kald": kald, "fejl": fejl[:20],
                        "kilde": "Elaftaler, tariffer og afgifter: Strømligning (stromligning.dk), CC BY-NC 4.0. Spotpriser: Energinet (energidataservice.dk), CC BY 4.0"})
    print(f"Færdig: {hentet} måneder hentet med {kald} kald, {len(fejl)} fejl.")
    return slut()


if __name__ == "__main__":
    sys.exit(main())
