# family-cookbook-prices

Prices of supermarket chains in Israel, for the shopping list of [family-cookbook](https://github.com/omonzon/family-cookbook).

The chains must publish their prices by law (the price transparency regulations). This repository will
fetch those public files once a day, keep only the products that match the cookbook's ingredient
dictionary, and publish one small JSON file per branch. The app reads them straight in the browser.

**Status: first step.** `Probe` (Actions, run by hand) only checks that the chains' portals answer
requests coming from GitHub's runners. Nothing is fetched or stored yet.

Prices are indicative: promotions and club prices are not included, and a chain's file may be a day old.

## License
GNU Affero General Public License v3.0 only. See [LICENSE](LICENSE).
