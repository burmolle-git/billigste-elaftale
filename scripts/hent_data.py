#!/usr/bin/env python3
"""Henter elaftaler og timepriser fra Strømligning til mappen data/.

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
                  "prices", "fees", "region"]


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


def main():
    lev = hent_katalog()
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
                        "kilde": "Strømligning (stromligning.dk), CC BY-NC 4.0"})
    print(f"Færdig: {hentet} måneder hentet med {kald} kald, {len(fejl)} fejl.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
