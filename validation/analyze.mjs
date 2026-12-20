// compares floodsight's terrain survey with what usgs measured after hurricane sandy.
// inputs: sandy-hwms.json (fetch-sandy.mjs) and measured.json (run-in-browser.js).
// floodsight puts the local water level (refH) at 0, so a mark's water height above that
// level is taken as its navd88 water elevation (mean sea level here is within ~0.1 m of navd88).
//   predicted depth = water_navd88_m - ground_rel_m
// run: node validation/analyze.mjs        (survey() as it is now)
//      node validation/analyze.mjs old    (survey() before this test)
//      node validation/analyze.mjs sea    (mean sea level, to test the terrain on its own)
import { readFileSync, writeFileSync } from 'node:fs';

const here = (f) => new URL(f, import.meta.url);
const marks = JSON.parse(readFileSync(here('./sandy-hwms.json')));
const marksById = new Map(marks.map((h) => [h.id, h]));
const raw = new Map(JSON.parse(readFileSync(here('./measured.json'))).map(([id, ground, ref]) => [id, { ground, ref }]));
// egm2008 geoid (mean sea level) heights on a 0.5 deg grid, from geographiclib's GeoidEval
const geoid = JSON.parse(readFileSync(here('./egm2008_grid.json')));
const seaLevel = (lat, lon) => {
  const la = Math.floor(lat * 2) / 2, lo = Math.floor(lon * 2) / 2, fy = (lat - la) / 0.5, fx = (lon - lo) / 0.5;
  const v = (a, b) => geoid[`${a.toFixed(1)},${b.toFixed(1)}`];
  return v(la, lo) * (1 - fx) * (1 - fy) + v(la, lo + 0.5) * fx * (1 - fy) + v(la + 0.5, lo) * (1 - fx) * fy + v(la + 0.5, lo + 0.5) * fx * fy;
};
// reference: 'old' = local water level as survey() did before this test (lowest nearby ground),
//            'sea' = mean sea level alone (tests the terrain on its own),
//            'app' = survey() now: lowest nearby ground, but never below mean sea level
const REF = ['old', 'sea'].includes(process.argv[2]) ? process.argv[2] : 'app';
const meas = new Map([...raw].map(([id, { ground, ref }]) => {
  const h = marksById.get(id);
  if (ground == null || ref == null || !h) return [id, null];
  const sea = seaLevel(h.lat, h.lon);
  return [id, ground - (REF === 'sea' ? sea : REF === 'old' ? ref : Math.max(ref, sea))];
}));
const nyc = (h) => h.lat > 40.49 && h.lat < 40.92 && h.lon > -74.27 && h.lon < -73.7;
const rows = marks
  .filter((h) => meas.has(h.id) && meas.get(h.id) != null)
  .map((h) => ({ ...h, ground_rel_m: meas.get(h.id), pred_m: h.water_navd88_m - meas.get(h.id) }));

const med = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };
const pct = (a, f) => `${Math.round((100 * a.filter(f).length) / a.length)}%`;
const r2 = (x) => Math.round(x * 100) / 100;

// 1. depth: marks where usgs measured the water depth above the ground
const d = rows.filter((h) => h.depth_m != null);
const err = d.map((h) => h.pred_m - h.depth_m);
const good = d.filter((h) => h.quality === 'excellent' || h.quality === 'good');
const errGood = good.map((h) => h.pred_m - h.depth_m);
const depth = {
  marks: d.length,
  median_abs_error_m: r2(med(err.map(Math.abs))),
  median_bias_m: r2(med(err)),
  within_0_5_m: pct(err, (e) => Math.abs(e) <= 0.5),
  within_1_m: pct(err, (e) => Math.abs(e) <= 1),
  predicted_wet: pct(d, (h) => h.pred_m > 0),
  // one constant offset (datum: local water level vs navd88) removed, to show the terrain's own spread
  median_abs_error_after_offset_m: r2(med(err.map((e) => Math.abs(e - med(err))))),
  good_quality_marks: good.length,
  good_quality_median_abs_error_m: r2(med(errGood.map(Math.abs))),
};

// 2. wet or dry: new york city marks (no depth recorded, but every mark was underwater)
const n = rows.filter(nyc);
const wet = {
  marks: n.length,
  predicted_wet: pct(n, (h) => h.pred_m > 0),
  predicted_wet_or_within_0_5_m: pct(n, (h) => h.pred_m > -0.5),
  median_predicted_depth_m: r2(med(n.map((h) => h.pred_m))),
};

const out = { event: '2012 Sandy (usgs stn event 24)', reference: REF, depth, wet_nyc: wet };
writeFileSync(here(`./results-${REF}.json`), JSON.stringify({ ...out, rows }, null, 1));
console.log(JSON.stringify(out, null, 2));
