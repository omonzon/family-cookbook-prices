# Data contract (schema 1)

The pipeline in this repository writes these files; the app in `omonzon/family-cookbook` reads them in the
browser. Both sides code against this document. Change it only together with both sides.

Served by GitHub Pages from the `data` branch (one commit, force-pushed every run, so history never grows):
`https://omonzon.github.io/family-cookbook-prices/`

## `stores.json`
```json
{
  "schema": 1,
  "updated": "2026-12-06T04:10:00Z",
  "chains": [{ "id": "shufersal", "name": "שופרסל" }],
  "stores": [
    { "chain": "shufersal", "id": "001", "name": "שופרסל דיל רמת אביב", "city": "תל אביב", "address": "איינשטיין 40", "lat": 32.1135, "lng": 34.8, "online": false }
  ]
}
```
- `chain` ids: lower-case ASCII (`shufersal`, `ramilevi`, `yochananof`, `victory`, `osherad`, `tivtaam`, `carrefour`).
- `id` is the chain's own store number as a string, exactly as in its Stores file (leading zeros kept).
- `lat`/`lng` are WGS84 decimals, or both omitted when the address could not be placed (the app lists such
  a store under its `city` only). `online: true` marks an online-only "store", which the app never offers.
- Only stores that also have a file under `prices/` are listed.

## `prices/<chain>/<storeId>.json`
```json
{
  "schema": 1,
  "chain": "shufersal",
  "store": "001",
  "updated": "2026-12-06T03:00:00Z",
  "items": {
    "flour-white": { "name": "קמח לבן אלומה 1 ק\"ג", "price": 5.0, "unit": "kg", "unitPrice": 5.0, "size": 1000, "sizeUnit": "g", "promo": { "text": "2 ב-8.90 ₪", "club": false } },
    "lemon":       { "name": "לימון", "price": 12.9, "unit": "kg", "unitPrice": 12.9, "weighted": true }
  }
}
```
- Keys of `items` are ids from `src/model/ingredients.ts` of the app (never display text). One item per id:
  the cheapest sensible match for the store.
- `price`: shelf price in ILS (₪) of ONE pack, or of one kilogram / litre when `weighted` is true.
- `unit`: what `unitPrice` is per: `kg`, `l` or `each`. `unitPrice`: ILS per that unit, computed by the pipeline.
- `size` + `sizeUnit` (`g`, `ml` or `each`): the pack size, when known. Absent for weighted items.
- `weighted: true` for items sold by weight (vegetables, fruit, meat counter): the app multiplies the
  needed amount by `unitPrice`.
- `updated`: ISO time of the chain's price file this was made from (not of the run).
- `promo` (optional, added with schema 1 kept): one active promotion of the chain on THIS shelf product
  (the same item code the price is for), as `{ "text": string, "club": boolean }`. Display only: `price`
  and `unitPrice` are always the shelf price, and the app never adds a promotion into a total. `text` is
  short Hebrew (at most 40 characters) built from the PromoFull file's structured fields, never from the
  chain's own description: `"2 ב-8.90 ₪"` (MinQty units for that sum), `"מבצע: 22.90 ₪"` (one unit),
  `"מבצע: 32.90 ₪ לק״ג"` (weighted), `"50% הנחה"`; a club deal starts with `"מבצע מועדון: "` and has
  `club: true`. Only deals active on the run day, on every day of the week and for the whole day, below the
  shelf price, without a coupon, a minimum basket, an app or online condition, or a second group. One per
  item: the lowest price per unit, the one for everyone on a tie. Readers must ignore a `promo` they cannot
  read (an older app ignores the key altogether).
- A file is 10–30 KB, a few hundred items at most.

## Not in the contract
Barcodes, manufacturer, coupons, promotion ids and dates. Nothing personal is ever stored or sent: the app picks the nearest
stores in the browser from `stores.json`, and the location never leaves the device.
