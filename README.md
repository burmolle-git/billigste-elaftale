# Billigste elaftale

Privat, ikke-kommerciel side, der sammenligner danske elaftaler ud fra ens eget forbrug.

- Upload elregninger (PDF) og timedata fra Eloverblik (Excel eller CSV). Filerne læses kun i browseren.
- Elaftaler, tillæg, gebyrer og timepriser hentes hver nat fra [Strømligning](https://stromligning.dk) (CC BY-NC 4.0) af `scripts/hent_data.py` via GitHub Actions.
- Hver aftale regnes time for time: spotpris + selskabets tillæg (med døgnform) + nettarif + elafgift + abonnement + gebyr + moms.

## Netselskaber

Timepriserne hentes kun for de netselskaber, der står i `config.json`. Tilføj et netselskabs id (se `data/suppliers.json`), og kør workflowet "Opdater elaftaler og priser" i fanen Actions. `"netselskaber": "alle"` henter alle, men det tager flere nætter.

## Test

    node test/calc.test.mjs

Kilde til priser og elaftaler: Strømligning (stromligning.dk).
