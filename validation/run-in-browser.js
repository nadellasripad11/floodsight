// runs inside the floodsight dev page (npx vite, then paste into the console, or eval it).
// for every sandy high-water mark it repeats exactly what survey() in src/main.js does:
//   ground = median bare-earth height of a 3x3 grid, radius 0.00008 deg, under the mark
//   refH   = 5th percentile of a 13x13 grid, radius 0.012 deg (~2.6 km): the local water level
// and saves [id, ground_m, ref_m] (wgs84 ellipsoid heights) to measured.json so analyze.mjs can compare with usgs.
(async () => {
  const marks = await (await fetch('/validation/sandy-hwms.json')).json();
  const nyc = (h) => h.lat > 40.49 && h.lat < 40.92 && h.lon > -74.27 && h.lon < -73.7;
  const use = marks.filter((h) => h.depth_m != null || nyc(h));
  const terrain = await Cesium.createWorldTerrainAsync();
  const grid = (lat, lon, r, n) => {
    const pts = [];
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        pts.push(Cesium.Cartographic.fromDegrees(lon + (j / (n - 1) - 0.5) * 2 * r, lat + (i / (n - 1) - 0.5) * 2 * r));
    return pts;
  };
  const q = (s, p) => (s.length ? s[Math.floor(p * (s.length - 1))] : null);
  const heights = async (pts) =>
    (await Cesium.sampleTerrainMostDetailed(terrain, pts)).map((c) => c.height).filter(Number.isFinite).sort((a, b) => a - b);
  const out = [];
  for (const h of use) {
    const [g, l] = await Promise.all([heights(grid(h.lat, h.lon, 0.00008, 3)), heights(grid(h.lat, h.lon, 0.012, 13))]);
    const ground = q(g, 0.5), ref = q(l, 0.05);
    out.push({ id: h.id, ground_m: ground, ref_m: ref });
    window.__valProgress = out.length + '/' + use.length;
  }
  window.__valResult = out;
  window.__valDone = true;
  return out.length;
})();
