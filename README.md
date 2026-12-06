# family-cookbook-prices

Prices of supermarket chains in Israel, for the shopping list of [family-cookbook](https://github.com/omonzon/family-cookbook).

The chains must publish their prices by law (the price transparency regulations). This repository
fetches those public files once a day, keeps only the products that match the cookbook's ingredient
dictionary, and publishes one small JSON file per branch. The app reads them straight in the browser.
The file format is in [DATA_CONTRACT.md](DATA_CONTRACT.md).

## What runs where
- **The pipeline runs on a home Windows PC** (Node 22 or later, no dependencies). From GitHub's US runners
  only Shufersal answers (see the `Probe` workflow), so the job needs an Israeli IP.
- **`npm run build`** downloads each chain's Stores, PriceFull and PromoFull files (cached in `raw/<date>/`,
  not in git), matches items to the dictionary, adds a short display-only promotion text to a matched item
  when its chain has an active deal on that very product (`src/promo.mjs`), writes `out/stores.json` and `out/prices/<chain>/<storeId>.json`,
  validates every file against the contract and prints a run report (also `out/report.json`).
- **`npm run publish`** puts `out/` into ONE commit on an orphan `data` branch (built in `.publish/`, never
  in your working tree) and force-pushes it, so the branch never grows. GitHub Pages serves that branch at
  `https://omonzon.github.io/family-cookbook-prices/`.
- **`scripts/run-daily.ps1`** runs both and appends a short log to `logs/last-run.txt`.
- Nothing personal is stored or sent. The app picks the nearest stores in the browser.

| Chain | Portal | Module |
|---|---|---|
| Shufersal | prices.shufersal.co.il (HTML list, signed blob links) | `src/fetch/shufersal.mjs` |
| Rami Levi, Yochananof, Osher Ad, Tiv Taam | url.publishedprices.co.il (public user names from [gov.il](https://www.gov.il/he/pages/cpfta_prices_regulations), empty password) | `src/fetch/cerberus.mjs` |
| Carrefour | prices.carrefour.co.il (file list inside the page) | `src/fetch/carrefour.mjs` |
| Victory | laibcatalog.co.il (JSON API) | `src/fetch/victory.mjs` |

All requests use one User-Agent (`family-cookbook-prices/1.0 (+https://github.com/omonzon/family-cookbook-prices)`),
at most 2 at a time per host, a 30 s timeout and retries with backoff. A chain that fails is recorded in the
report and the others go on.

## Run by hand
```powershell
npm test                                  # unit tests (node:test, fixtures in test/fixtures)
npm run build                             # all chains; about 15-25 minutes on the first run of a day
npm run build -- --chains ramilevi,yochananof --max-stores 3 --geocode-minutes 1   # a quick try
npm run publish -- --dry-run              # build the data commit in .publish/ without pushing
npm run publish                           # push it to the data branch
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run-daily.ps1 -DryRun
```
Build options: `--chains` (comma list), `--max-stores N` per chain, `--geocode-minutes M` (Nominatim time
budget per run, default 25), `--min-items N` (a store file needs at least N matched ids, default 15, which
drops pharmacy-style branches), `--concurrency N` (stores in flight per chain, default 3).

Other scripts:
- `npm run export-dictionary -- <path to the family-cookbook repo>` regenerates `data/dictionary.json` from
  the app's `src/model/ingredients.ts` (read only).
- `node scripts/fetch-cbs.mjs` refreshes `data/cbs-settlements.json` (CBS settlement codes, data.gov.il).
- `node scripts/make-fixture.mjs prices|stores <raw file> <out.xml>` cuts a small test fixture from a download.

**Geocoding**: store addresses are placed once through Nominatim (OpenStreetMap), at most one request a
second, and cached in `data/geocache.json`, which is committed. Later runs only look up new addresses;
failed lookups are retried after 30 days. A result counts only when it lies in the store's city and is
not just the centre of a town or district; when the house number is unknown, the street is used. A store
that cannot be placed stays in `stores.json` without `lat`/`lng`. Commit the updated `data/geocache.json` now and then.

## Daily job (Task Scheduler)
Register it once from a PowerShell window in the repository folder (this README does not register it for
you). 10:00 is after every chain has published its PriceFull files (Victory publishes 08:00-09:00; Osher Ad's
portal is sometimes empty at night).
```powershell
$repo = (Get-Location).Path
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$repo\scripts\run-daily.ps1`"" -WorkingDirectory $repo
$trigger = New-ScheduledTaskTrigger -Daily -At 10:00
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName 'family-cookbook-prices' -Action $action -Trigger $trigger -Settings $settings
```
or with `schtasks`:
```
schtasks /Create /TN family-cookbook-prices /SC DAILY /ST 10:00 /TR "powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\path\to\family-cookbook-prices\scripts\run-daily.ps1"
```
The push uses your normal git credentials for `origin`. The script exits non-zero when every chain failed
or when publish refuses because the new run has fewer than half of the published stores; the published
data then stays as it was. Check `logs/last-run.txt`.

## Limitations
- **Indicative prices.** Shelf prices from the chains' PriceFull files, and a file can be up to a day old
  (`updated` in each file is the time of the chain's file). Promotions are display text only (`promo`), never
  part of a price; deals the structured fields cannot express reliably (coupons, buy X get Y, minimum
  basket or weight, some days or hours, app/online deals, Yochananof's employees' club, Shufersal's
  "תו זהב") are left out, and a deal's purchase limit ("מוגבל ל3") is not shown.
- **Matching is by name rules** (`data/match-rules.json`): the name must start with the ingredient's words,
  derived products are excluded, and the cheapest price per kg / litre / unit wins. It picks a sensible
  item, not necessarily the one a person would buy (for example the cheapest brand). Each decision that is
  not obvious has a `_why` in the rules file.
- **Sizes and units** come from the item name and its Quantity / UnitQty fields (`src/units.mjs`); the
  chains' own `UnitOfMeasurePrice` is never used.
- Online-only stores are left out. Stores whose address cannot be geocoded have no coordinates.
- Victory lists only the current day's files and publishes around 08:00-09:00; an earlier run finds none.

## Add a chain
1. Write `src/fetch/<chain>.mjs` exporting `id` (lower-case ASCII, also add it to DATA_CONTRACT.md), `name`
   (Hebrew), `listStores()` (parsed Stores records), `priceFullInfo(storeId)` (`{ file, updated }` or null)
   and `fetchPriceFull(storeId)` (the decoded XML), and optionally `promoFullInfo` / `fetchPromoFull` the
   same way for the store's PromoFull file. Use `request`, `cached` and `decodeBody` from
   `src/http.mjs`, and `parseStores`, `latestPerStore`, `stampToIso` from `src/parse.mjs`. Cerberus and
   laibcatalog chains need only one line each (`makeCerberus` / `makeLaib`).
2. Add it to `CHAINS` in `src/build.mjs`.
3. Cut fixtures with `scripts/make-fixture.mjs`, add them to the loops in `test/parse.test.mjs` and
   `test/match.test.mjs`, and run `npm test`.
4. Try it: `npm run build -- --chains <id> --max-stores 3`, then read a few matches by eye.

## License
GNU Affero General Public License v3.0 only. See [LICENSE](LICENSE).
