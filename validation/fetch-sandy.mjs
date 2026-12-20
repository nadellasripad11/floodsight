// pull hurricane sandy (2012) high-water marks from the usgs short-term network (stn).
// event 24 = "2012 Sandy". keeps the fields the validation needs.
// run: node validation/fetch-sandy.mjs
import { writeFileSync } from 'node:fs';

const API = 'https://api.waterdata.usgs.gov/stnservices/hwms.json?event=24';
const FT = 0.3048;
const QUALITY = { 1: 'excellent', 2: 'good', 3: 'fair', 4: 'poor', 5: 'very poor', 6: 'unknown' };

const all = await (await fetch(API)).json();
const keep = all
  .filter((h) => h.event === 24 && h.vdatum === 2 && h.elev_ft != null) // navd88 only
  .map((h) => ({
    id: h.id,
    label: h.label,
    lat: h.latitude_dd,
    lon: h.longitude_dd,
    water_navd88_m: +h.elev_ft * FT,
    depth_m: h.height_above_ground == null || h.height_above_ground === '' ? null : +h.height_above_ground * FT,
    quality: QUALITY[h.hwm_quality] ?? 'unknown',
    env: h.environment,
    where: h.location_description,
  }));
writeFileSync(new URL('./sandy-hwms.json', import.meta.url), JSON.stringify(keep, null, 1));
console.log(`${all.length} marks for event 24, kept ${keep.length} (navd88), ${keep.filter((h) => h.depth_m != null).length} with measured depth`);
