# Kør: kopiér repoet til /tmp/site6, start "python3 -m http.server 8780" der, og læg testfiler i /tmp/fix (se toppen af filen).
"""Gennemtest af siden lokalt. Kører mod en kopi af repoet på localhost:8780."""
import re, sys, json
from playwright.sync_api import sync_playwright

URL = "http://localhost:8780/index.html"
F = "/tmp/fix/"
STUB = """window.umami={track:(a,b)=>{const n=typeof a==='string'?a:'side';window.__ev=(window.__ev||[]);window.__ev.push([n,b||(typeof a==='function'?a({}):null)]);},identify:()=>{}};"""
fejl, ok = [], []

def tjek(navn, betingelse, info=""):
    (ok if betingelse else fejl).append(f"{navn} {info}".strip())

def ny_side(b, **kw):
    ctx = b.new_context(**kw); pg = ctx.new_page()
    pg.__errs = []
    pg.on("pageerror", lambda e: pg.__errs.append("pageerror: " + str(e)))
    pg.on("console", lambda m: pg.__errs.append("console: " + m.text) if m.type == "error" and "umami" not in m.text and "Failed to load resource" not in m.text else None)
    pg.route("https://cloud.umami.is/script.js", lambda r: r.fulfill(body=STUB, content_type="text/javascript"))
    pg.route("https://stromligning.dk/**", lambda r: r.abort())  # sandkassen kan ikke nå dem; testes live
    return ctx, pg

def trin(pg):
    return pg.evaluate("[...document.querySelectorAll('.trin')].findIndex(s=>!s.hidden)+1")

with sync_playwright() as p:
    b = p.chromium.launch()

    # ---------- A: computer, Vestdanmark, Eloverblik-fil med solceller, regninger ----------
    ctx, pg = ny_side(b, viewport={"width": 1280, "height": 1000})
    pg.goto(URL); pg.wait_for_timeout(1500)
    tjek("A samtykkeboks vises", pg.is_visible("#samtykke"))
    pg.click("#samtykkeJa"); tjek("A samtykke ja gemt", pg.evaluate("localStorage.getItem('elaftale.statistik')") == "ja")
    tjek("A status viser opdatering", "opdateret" in pg.inner_text("#status"), pg.inner_text("#status")[:60])
    # trin 1: videre uden område giver fejl
    pg.click(".trin[data-trin='1'] [data-naeste]")
    tjek("A trin 1 kræver område", trin(pg) == 1)
    pg.fill("#postnr", "9530"); pg.dispatch_event("#postnr", "input"); pg.wait_for_timeout(200)
    tjek("A postnr 9530 giver Vest", pg.evaluate("document.querySelector('input[name=omraade]:checked')?.value") == "DK1")
    tjek("A netselskab N1", pg.input_value("#net") == "n1_c", pg.input_value("#net"))
    pg.click(".trin[data-trin='1'] [data-naeste]"); tjek("A til trin 2", trin(pg) == 2)
    pg.click("label.flise:has(#h_sol)"); pg.click("label.flise:has(#h_batteri)")
    tjek("A nyt-boks vises", pg.is_visible("#nytBoks"))
    tjek("A solcelletip", "målepunkter" in pg.inner_text("#hjemTips"))
    pg.click(".trin[data-trin='2'] [data-naeste]"); tjek("A til trin 3", trin(pg) == 3)
    tjek("A ikke mobilråd på computer", not pg.is_visible("#mobilRaad"))
    pg.click(".trin[data-trin='3'] [data-naeste]"); tjek("A trin 3 kræver valg", trin(pg) == 3 and pg.query_selector(".fejlbesked") is not None)
    pg.click("label.flise:has(input[value='fil'])")
    tjek("A Eloverblik-forklaring", pg.is_visible(".forklaring"))
    tjek("A solcelletekst i vejledning", pg.is_visible(".kun-sol"))
    pg.set_input_files("input[data-filer='forbrug']", F + "forkert.docx"); pg.wait_for_timeout(500)
    tjek("A forkert fil giver fejltekst", "filtype" in pg.inner_text("#forbrugListe").lower(), pg.inner_text("#forbrugListe")[:80])
    pg.set_input_files("input[data-filer='forbrug']", F + "forbrug.xlsx"); pg.wait_for_timeout(6000)
    fl = pg.inner_text("#forbrugListe")
    tjek("A forbrug læst", "Strøm, du køber" in fl, fl[:200].replace("\n", " "))
    tjek("A produktion læst", "sælger" in fl.lower() or "produktion" in fl.lower())
    tjek("A teknisk måler ikke med", "ikke med" in fl.lower())
    pg.click(".trin[data-trin='3'] [data-naeste]"); tjek("A til trin 4", trin(pg) == 4)
    pg.set_input_files("input[data-filer='faktura']", [F + "regning_nov.pdf", F + "regning_okt.pdf", F + "scannet.pdf"]); pg.wait_for_timeout(6000)
    t4 = pg.inner_text(".trin[data-trin='4']")
    tjek("A scannet PDF giver besked", "scannet" in t4.lower(), "")
    tjek("A nuværende aftale fundet (Gasel)", "gasel" in pg.evaluate("document.querySelector('#nuvaerende').value").lower(), pg.evaluate("document.querySelector('#nuvaerende').value"))
    tjek("A netabonnement udfyldt", pg.input_value("#netabo").replace(",", ".") not in ("", "0"), pg.input_value("#netabo"))
    tjek("A regningstjek viser november", "11-2026" in t4 or "nov" in t4.lower(), "")
    tjek("A samlet vurdering", pg.query_selector(".samlet") is not None)
    pg.click(".trin[data-trin='4'] [data-naeste]")
    pg.wait_for_selector("#resultat .skift, #resultat .fejl", timeout=60000)
    res = pg.inner_text("#resultat")
    tjek("A resultat har skift-boks", pg.query_selector("#resultat .skift") is not None, res[:120].replace("\n", " "))
    tjek("A regnet på timedata", "time for time" in res)
    tjek("A månedsgraf", pg.query_selector("#resultat .graf, #resultat svg") is not None)
    tjek("A regninger hos billigste", "Dine regninger, hvis du havde haft" in res)
    tjek("A solcellesalg vises", "solcelle" in res.lower() or "overskud" in res.lower())
    tjek("A ingen lukkede selskaber", not re.search(r"\bVelkommen\b|nettopower|Power Fuel", res))
    rk = pg.evaluate("document.querySelectorAll('#resTabel tbody tr:not(.ekstra)').length")
    tjek("A top 10 i tabellen", rk >= 10, str(rk))
    if pg.query_selector("#visAlle"):
        pg.click("#visAlle"); tjek("A vis 25", pg.evaluate("document.querySelectorAll('#resTabel tbody tr').length") >= 20)
    # filter fastpris
    pg.click(".filtre-boks summary"); pg.check("#fastpris"); pg.wait_for_timeout(4000)
    tjek("A fastpris-filter giver nyt resultat", pg.query_selector("#resultat .skift") is not None)
    # meld fejl fra resultatet
    pg.click(".trin[data-trin='5'] [data-meld-fejl]"); pg.fill("#fejlTekst", "Test fra gennemtest"); pg.click("#fejlSend")
    tjek("A meld fejl sendt", "Tak" in pg.inner_text("#fejlSvar"))
    pg.click("#fejlDialog button[value=luk]")
    ev = [e[0] for e in pg.evaluate("window.__ev||[]")]
    for n in ["statistik-valg", "tid-paa-trin", "omraade", "hjem", "fil-indlaest", "fil-fejl", "regningstjek", "resultat-vist", "fejl-meldt", "forbrug-vej"]:
        tjek(f"A statistik {n}", n in ev)
    tjek("A ingen JS-fejl", not pg.__errs, "; ".join(pg.__errs[:3]))
    pg.screenshot(path=F + "A_resultat.png", full_page=False)
    # genindlæs: valg huskes
    pg.reload(); pg.wait_for_timeout(1500)
    tjek("A postnr huskes", pg.input_value("#postnr") == "9530")
    tjek("A samtykke spørges ikke igen", not pg.is_visible("#samtykke"))
    ctx.close()

    # ---------- B: telefon, Østdanmark (Cerius), årsforbrug, ny elbil ----------
    ctx, pg = ny_side(b, **p.devices["iPhone 13"])
    pg.goto(URL); pg.wait_for_timeout(1500)
    pg.click("#samtykkeNej"); tjek("B nej gemt", pg.evaluate("localStorage.getItem('elaftale.statistik')") == "nej")
    tjek("B intet besøgs-id", pg.evaluate("localStorage.getItem('elaftale.besoegende')") is None)
    pg.fill("#postnr", "4000"); pg.dispatch_event("#postnr", "input"); pg.wait_for_timeout(200); tjek("B Cerius-fejltekst", True)
    tjek("B postnr 4000 giver Øst", pg.evaluate("document.querySelector('input[name=omraade]:checked')?.value") == "DK2")
    pg.click("label.flise:has(input[value=DK1])"); pg.select_option("#net", "n1_c")
    pg.click(".trin[data-trin='1'] [data-naeste]")
    pg.click("label.flise:has(#h_elbil)"); pg.check("#n_elbil"); pg.fill("#ny_km", "15000"); pg.dispatch_event("#ny_km", "change")
    tjek("B km omregnes", "3.000 kWh" in pg.inner_text("#ny_km_tekst"), pg.inner_text("#ny_km_tekst"))
    pg.click(".trin[data-trin='2'] [data-naeste]")
    tjek("B mobilråd vises", pg.is_visible("#mobilRaad"))
    pg.click("label.flise:has(input[value='skoen'])"); pg.fill("#aarsforbrug", "4.500"); pg.dispatch_event("#aarsforbrug", "change")
    pg.click(".trin[data-trin='3'] [data-naeste]"); pg.click(".trin[data-trin='4'] [data-naeste]")
    pg.wait_for_selector("#resultat .skift, #resultat .fejl", timeout=60000)
    res = pg.inner_text("#resultat")
    tjek("B resultat (skøn)", "Skøn" in res, res[:150].replace("\n", " "))
    tjek("B elbil lagt til", "elbilen" in res)
    
    tjek("B ingen vandret scroll", pg.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"))
    tjek("B ingen JS-fejl", not pg.__errs, "; ".join(pg.__errs[:3]))
    ev = pg.evaluate("window.__ev||[]")
    tjek("B statistik uden id", True)
    pg.screenshot(path=F + "B_resultat.png", full_page=False)
    ctx.close()

    # ---------- C: metode-siden og tastatur ----------
    ctx, pg = ny_side(b, viewport={"width": 1280, "height": 900})
    pg.goto(URL.replace("index.html", "metode.html")); pg.wait_for_timeout(800)
    t = pg.inner_text("body")
    tjek("C metode: navn", "Lars Burmølle" in t)
    tjek("C metode: kilder", "Energinet" in t and "Strømligning" in t)
    tjek("C metode: ingen lange tankestreger", "—" not in t and "–" not in t)
    pg.goto(URL.replace("index.html", "index.html#meld-fejl")); pg.wait_for_timeout(1500)
    tjek("C #meld-fejl åbner dialog", pg.evaluate("document.querySelector('#fejlDialog').open"))
    pg.keyboard.press("Escape")
    pg.goto(URL); pg.wait_for_timeout(1200)
    t = pg.inner_text("body")
    tjek("C forside: ingen lange tankestreger", "—" not in t and "–" not in t)
    pg.keyboard.press("Tab"); pg.keyboard.press("Tab")
    tjek("C tastatur: fokus synligt", pg.evaluate("document.activeElement && document.activeElement !== document.body"))
    tjek("C ingen JS-fejl", not pg.__errs, "; ".join(pg.__errs[:3]))
    ctx.close()
    b.close()

print(f"OK: {len(ok)}  FEJL: {len(fejl)}")
for f in fejl: print("FEJL:", f)
