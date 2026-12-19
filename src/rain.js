// RAINSTORM: rain falls on a grid of real bare-earth heights, the sewers take what they can,
// and the rest runs downhill into the low spots ("rain-on-grid", heavily simplified).
// Also: a depth-damage estimate for a home, from a published HAZUS-based curve.
import { Cesium, scene, place, terrainReady } from './core.js';

export const N = 101; // cells per side
export const CELL = 12; // metres -> a 1.2 km square centred on the address
const HALF = (N - 1) / 2;
const SINK_ABOVE_WATER = 0.3; // cells within 0.3 m of the local water level count as open water

/** Bare-earth heights on the grid around the address (Cesium World Terrain). */
export async function loadGrid(lat, lon) {
  const mPerDegLat = 111320;
  const mPerDegLon = 111320 * Math.cos((lat * Math.PI) / 180);
  const pts = [];
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++)
      pts.push(Cesium.Cartographic.fromDegrees(lon + ((j - HALF) * CELL) / mPerDegLon, lat + ((i - HALF) * CELL) / mPerDegLat));
  const res = await Cesium.sampleTerrainMostDetailed(await terrainReady, pts);
  const z = new Float32Array(N * N);
  res.forEach((c, k) => (z[k] = Number.isFinite(c.height) ? c.height : place.refH));
  const sink = new Uint8Array(N * N);
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const k = i * N + j;
      // open water and the edge of the grid take water away (it leaves the area we model)
      if (z[k] <= place.refH + SINK_ABOVE_WATER || i === 0 || j === 0 || i === N - 1 || j === N - 1) sink[k] = 1;
    }
  return { z, sink, lat, lon, mPerDegLat, mPerDegLon };
}

/**
 * Run a storm. rate and drains in mm/h, hours of rain, then an hour of runoff settling.
 * Returns snapshots of water depth (m) every `every` simulated minutes.
 */
export function simulate(grid, { rate, drains, hours, settle = 60, every = 5 }) {
  const { z, sink } = grid;
  const n = N * N;
  const w = new Float32Array(n);
  const d = new Float32Array(n);
  const excess = Math.max(0, rate - drains) / 1000 / 60; // metres of runoff per minute
  const total = Math.round(hours * 60) + settle;
  const ITER = 4; // flow sweeps per simulated minute (runoff moves roughly 10-50 m a minute)
  const snaps = [w.slice()];
  const nb = [-1, 1, -N, N];
  for (let m = 1; m <= total; m++) {
    if (m <= hours * 60) for (let k = 0; k < n; k++) if (!sink[k]) w[k] += excess;
    for (let it = 0; it < ITER; it++) {
      d.fill(0);
      for (let k = 0; k < n; k++) {
        if (sink[k] || w[k] < 1e-5) continue;
        const s = z[k] + w[k];
        let drop = 0, maxDrop = 0;
        for (const o of nb) {
          const dd = s - (z[k + o] + w[k + o]);
          if (dd > 0) { drop += dd; if (dd > maxDrop) maxDrop = dd; }
        }
        if (drop <= 0) continue;
        const move = Math.min(w[k], maxDrop * 0.5) * 0.5; // damped so neighbours don't slosh back and forth
        d[k] -= move;
        for (const o of nb) {
          const dd = s - (z[k + o] + w[k + o]);
          if (dd > 0) d[k + o] += (move * dd) / drop;
        }
      }
      for (let k = 0; k < n; k++) w[k] = sink[k] ? 0 : Math.max(0, w[k] + d[k]);
    }
    if (m % every === 0) snaps.push(w.slice());
  }
  return { snaps, every, rainMinutes: Math.round(hours * 60), total };
}

/** Deepest water within one cell of the address, and the deepest pool anywhere on the grid. */
export function readout(grid, w) {
  const c = HALF * N + HALF;
  let door = 0;
  for (const o of [0, -1, 1, -N, N, -N - 1, -N + 1, N - 1, N + 1]) door = Math.max(door, w[c + o]);
  let deep = 0, at = c;
  for (let k = 0; k < w.length; k++) if (!grid.sink[k] && w[k] > deep) ((deep = w[k]), (at = k));
  const east = ((at % N) - HALF) * CELL, north = (Math.floor(at / N) - HALF) * CELL;
  let wet = 0;
  for (let k = 0; k < w.length; k++) if (w[k] >= 0.15) wet++;
  return { door, deep, deepDist: Math.hypot(east, north), deepBearing: (Math.atan2(east, north) * 180 / Math.PI + 360) % 360, wetArea: wet * CELL * CELL };
}

// ---------- drawing: tint the real 3D city wherever water stands ----------
const SHOW_FROM = 0.08; // m: thinner sheet flow isn't drawn
let prim = null;
let shown = null;
export function buildLayer(grid) {
  dropLayer();
  const { z, lat, lon, mPerDegLat, mPerDegLon } = grid;
  const instances = [];
  const dLat = CELL / mPerDegLat / 2, dLon = CELL / mPerDegLon / 2;
  for (let i = 1; i < N - 1; i++)
    for (let j = 1; j < N - 1; j++) {
      const k = i * N + j;
      if (grid.sink[k]) continue;
      const cLat = lat + ((i - HALF) * CELL) / mPerDegLat, cLon = lon + ((j - HALF) * CELL) / mPerDegLon;
      instances.push(new Cesium.GeometryInstance({
        id: k,
        geometry: new Cesium.RectangleGeometry({
          rectangle: Cesium.Rectangle.fromDegrees(cLon - dLon, cLat - dLat, cLon + dLon, cLat + dLat),
          // a short column around street level: colours the ground and the foot of walls, not roofs
          height: z[k] - 4,
          extrudedHeight: z[k] + 2.2,
        }),
        attributes: {
          color: Cesium.ColorGeometryInstanceAttribute.fromColor(new Cesium.Color(0.2, 0.5, 0.8, 0.6)),
          show: new Cesium.ShowGeometryInstanceAttribute(false),
        },
      }));
    }
  prim = scene.primitives.add(new Cesium.ClassificationPrimitive({
    geometryInstances: instances,
    appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent: true }),
    classificationType: Cesium.ClassificationType.BOTH,
    asynchronous: false,
    releaseGeometryInstances: false,
  }));
  shown = new Map();
  return prim;
}
export function dropLayer() {
  if (prim) scene.primitives.remove(prim);
  prim = null;
  shown = null;
}
export function setLayerVisible(on) {
  if (prim) prim.show = on;
}
const SHALLOW = [0.16, 0.52, 0.86], DEEP = [0.02, 0.16, 0.5];
export function paint(w) {
  if (!prim || !prim.ready) return false;
  for (let i = 1; i < N - 1; i++)
    for (let j = 1; j < N - 1; j++) {
      const k = i * N + j;
      const depth = w[k];
      const q = depth < SHOW_FROM ? -1 : Math.min(8, Math.floor(depth / 0.12)); // 12 cm colour steps
      if (shown.get(k) === q) continue;
      const a = prim.getGeometryInstanceAttributes(k);
      if (!a) continue;
      shown.set(k, q);
      a.show = Cesium.ShowGeometryInstanceAttribute.toValue(q >= 0, a.show);
      if (q >= 0) {
        const f = q / 8;
        const col = new Cesium.Color(
          SHALLOW[0] + (DEEP[0] - SHALLOW[0]) * f, SHALLOW[1] + (DEEP[1] - SHALLOW[1]) * f, SHALLOW[2] + (DEEP[2] - SHALLOW[2]) * f, 0.62 + 0.3 * f);
        a.color = Cesium.ColorGeometryInstanceAttribute.toValue(col, a.color);
      }
    }
  return true;
}

// ---------- damage ----------
// Huizinga, de Moel & Szewczyk (2017), Global flood depth-damage functions, JRC105688:
// Table 3-4, average damage function for North America residential buildings (from FEMA HAZUS),
// and Table 3-22, USA maximum residential damage 788 EUR/m2 at 2010 prices (structure + contents).
const CURVE = [[0, 0.2], [0.5, 0.44], [1, 0.58], [1.5, 0.68], [2, 0.78], [3, 0.85], [4, 0.92], [5, 0.96], [6, 1]];
const MAX_EUR_M2 = 788;
const USD_PER_EUR_2010 = 1.3257; // ECB average reference rate for 2010
export function damageFactor(depth) {
  if (depth <= 0) return 0;
  for (let i = 1; i < CURVE.length; i++) {
    const [d1, f1] = CURVE[i], [d0, f0] = CURVE[i - 1];
    if (depth <= d1) return f0 + ((f1 - f0) * (depth - d0)) / (d1 - d0);
  }
  return 1;
}
/** Estimated repair cost in 2010 US dollars for a home of `sqft` with water `depth` m at the door. */
export function damageUSD(depth, sqft) {
  return damageFactor(depth) * MAX_EUR_M2 * USD_PER_EUR_2010 * sqft * 0.092903;
}
export const fmtUSD = (v) => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1000)}K`);
