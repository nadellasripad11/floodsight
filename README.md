# FloodSight

See the water before it comes. Type an address, fly into a photoreal 3D twin of your street, and raise the water to see exactly when your door floods.

Built for GenHacks 2026 (started Dec 18, 2026).

## Run it

```bash
npm install
echo "VITE_CESIUM_ION_TOKEN=<your Cesium ion token>" > .env.local
npm run dev
```

## How it works

- **3D city:** Google Photorealistic 3D Tiles streamed through Cesium ion, rendered with CesiumJS.
- **Heights:** Cesium World Terrain (bare-earth elevation, same WGS84 ellipsoid as the tiles). Ground at your address = terrain under the pin; local water level = 5th percentile of terrain across ~2.6 km.
- **Water:** a flat animated water sheet lifted to `local water + level`. This is a "bathtub" model: it does not simulate flow, drainage or defences, and it is not an official forecast.

## Credits and tools

CesiumJS, Cesium ion, Google Photorealistic 3D Tiles, Cesium World Terrain, GSAP, Vite, Big Shoulders Display and DM Mono (Google Fonts). Visual direction inspired by the San Rita studio site and the SHIFT LINK media-façade simulator. Built with help from Claude Code (AI coding assistant).
