# FloodSight

**Live:** https://floodsight.nadellasripad11.workers.dev

See the water before it comes. Type an address, fly into a photoreal 3D twin of your street, and raise the water to see exactly when your door floods.

Built for GenHacks 2026 (started Dec 18, 2026).

## Run it

```bash
npm install
echo "VITE_CESIUM_ION_TOKEN=<your Cesium ion token>" > .env.local
npm run dev
```

## Flow

1. **Landing:** type an address (or pick Toronto, Miami Beach, Lower Manhattan).
2. **Survey report:** before any simulation, FloodSight shows real results for that address: how far the local water must rise to reach your door (Cesium World Terrain), the strongest shaking the region's biggest mapped quakes produced there (USGS ShakeMap), and how many M3+ quakes USGS has recorded within 300 km since 1900.
3. **3D simulation:** jump straight into flood, quake or tornado mode from the report.

## Three hazards

- **Flood · rising water (bathtub model):** raise the water and see when your door floods.
- **Flood · rainstorm:** set rainfall (mm/h), storm length and how much the drains carry away. Rain falls on a 1.2 km grid of real bare-earth heights around the address and runs downhill into the low spots; the city is tinted blue wherever water stands 8 cm or deeper, and the card shows the depth at your door.
- **Damage estimate:** when water reaches the door, the card estimates repair cost for a home of the size you set.
- **Tornado (scenario):** set the EF rating, heading, how close it passes and the path width. A simulated funnel (about 1,300 smoke and debris particles turning counter-clockwise under a rotating storm deck, shown as a 20× time-lapse) crosses the photoreal city and paints its damage path onto land and buildings, never water; the card says whether your address takes a direct hit, the edge, or a miss.
- **Quake (real data):** the strongest ShakeMapped earthquakes within 600 km come live from the USGS catalog. Shaking at your address is read from that event's real USGS ShakeMap. Replaying it sweeps the P-wave and S-wave fronts through the city at typical crustal speeds (6.0 and 3.5 km/s), fast-forwarding far away and dropping to 1/6 slow motion while each wave crosses the city, so you can watch it. Banners, a live seismograph and a screen shake scaled to the shaking intensity mark each arrival; the shake is a visual cue, not a physical model.

## How it works

- **3D city:** Google Photorealistic 3D Tiles streamed through Cesium ion, rendered with CesiumJS.
- **Heights:** Cesium World Terrain (bare-earth elevation, same WGS84 ellipsoid as the tiles). Ground at your address = terrain under the pin; local water level = 5th percentile of terrain across ~2.6 km.
- **Water (rising):** a flat animated water sheet lifted to `local water + level`. This is a "bathtub" model: no flow, and not an official forecast.
- **Water (rainstorm):** a simplified rain-on-grid model. A 101 × 101 grid of 12 m cells (Cesium World Terrain) gets `rainfall − drain capacity` every simulated minute; water then moves to lower neighbouring cells (4 damped sweeps a minute) and leaves the grid at open water and at the grid's edge. Two hours of storm runs in about 75 ms. Depths are drawn as a classification layer on the photoreal tiles (ground and the foot of walls, not roofs).
- **Damage:** Huizinga, de Moel & Szewczyk (2017), *Global flood depth-damage functions*, EU Joint Research Centre JRC105688: Table 3-4 (North America residential depth-damage curve, based on FEMA HAZUS) and Table 3-22 (USA residential maximum damage, 788 €/m², 2010 prices, structure + contents), converted at the 2010 average rate of 1.3257 $/€. Damage = curve(depth at door) × maximum damage × floor area. The curve is above zero at zero depth because HAZUS includes homes with basements.

### Limits, stated plainly

- Flood: rising water has no flow; the rainstorm ignores rain falling outside the 1.2 km grid, soil soaking, and real sewer layouts (drains are one number for the whole area), and nothing models flood defences. Not a forecast.
- Damage: a continental average curve in 2010 prices, not an appraisal of any real building.
- Tornado: a what-if scenario, not a forecast or a historical track. EF gust ranges are the official NWS Enhanced Fujita scale; default path widths per rating are illustrative (Canada's Northern Tornadoes Project reports ~250 m average, ~400 m for EF2+), and the width slider lets you change them.
- Quake: if the address lies outside an event's ShakeMap, the app says so and reports only that shaking was weaker than the weakest mapped value. Wave speeds are typical values, not the event's own velocity model. When an address lies outside several ShakeMaps, the report gives the highest of their floors as the upper bound.

## Credits and tools

CesiumJS, Cesium ion, Google Photorealistic 3D Tiles, Cesium World Terrain, USGS Earthquake Catalog and ShakeMap (earthquake.usgs.gov), JRC global flood depth-damage functions (Huizinga et al., 2017), NWS Enhanced Fujita scale, GSAP, Vite, Big Shoulders Display and DM Mono (Google Fonts). Visual direction inspired by the San Rita studio site and the SHIFT LINK media-façade simulator. Built with help from Claude Code (AI coding assistant).

## Deploy

Static site on Cloudflare Workers: `npm run build`, then `npx wrangler deploy` (config in `wrangler.jsonc`). The Cesium ion token is read from `.env.local` at build time.
