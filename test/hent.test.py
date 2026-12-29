# Melder den natlige hentning fejl, når data står stille? Kører uden net: python3 test/hent.test.py
import datetime as dt, io, json, os, sys, tempfile, urllib.error
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts"))
import hent_data as h

h.DATA = tempfile.mkdtemp()
nu = dt.datetime.now(dt.timezone.utc)
foer = lambda t: (nu - dt.timedelta(hours=t)).isoformat(timespec="seconds")


def saet(aftaler, dk1, dk2):
    h.skriv("meta.json", {"opdateret": foer(aftaler), "mangler": 7})
    h.skriv("spot/status.json", {"DK1": foer(dk1), "DK2": foer(dk2)})


def afvist(*a, **k):
    raise urllib.error.HTTPError("https://stromligning.dk", 403, "nej", {}, io.BytesIO())


saet(1, 1, 1); assert h.staar_stille() == [] and h.slut() == 0
saet(26, 26, 2); assert h.slut() == 0, "én mislykket nat er i orden"
saet(50, 1, 1); assert h.slut() == 1 and "Strømligning" in h.staar_stille()[0]
saet(1, 1, 50); assert h.slut() == 1 and "DK2" in h.staar_stille()[0]
h.hent_spot, h.hent_katalog = lambda: "friske", afvist
saet(26, 1, 1); assert h.main() == 0
h.fejl.clear(); saet(50, 1, 1); assert h.main() == 1
m = h.laes("meta.json"); assert m["mangler"] == 7 and m["opdateret"] == foer(50) and "403" in m["fejl"][0], "gamle data skal blive liggende"
os.remove(os.path.join(h.DATA, "meta.json")); assert h.slut() == 1
print("hentningen: 8 tjek bestået")
