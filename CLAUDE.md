# Billigste elaftale: noter til Claude

Repoet er Lars' private, ikke-kommercielle side på GitHub Pages. Arbejdsstationen i Lars' Dokumenter hedder "Billigste EL-aftale" og har sin egen CLAUDE.md og MEMORY.md; læs dem, hvis du har adgang.

- Lars er nybegynder i git og GitHub. Gør selv det, der kan gøres (push, Pages, kør workflowet i hans Chrome), og giv ham kun vejledninger klik for klik.
- Kør `node test/calc.test.mjs` før hvert push.
- Elregninger og forbrugsfiler må aldrig committes. De rummer navn, adresse, målepunkt-ID og DataHub-kode.
- Strømligning-data er CC BY-NC 4.0: siden skal altid nævne Strømligning med link, og intet må gøres kommercielt uden aftale.
- Strømlignings `/prices` tager intervallet, der starter på `to`, med. Slut derfor et sekund før månedsskiftet, og læg kvarterer sammen til timer selv (ikke `aggregation=1h`).
- 4xx-svar må ikke forsøges igen; 429 betyder vent 15 minutter.
- Al tekst på siden er på dansk, i almindeligt sprog, uden lange tankestreger.
