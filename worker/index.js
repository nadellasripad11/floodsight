// floodsight worker: serves the built site, plus one small api route for mean sea level.
import { handleSeaLevel } from './sea-level.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/sea-level') {
      // the geoid is smooth: round to ~1 km so nearby surveys share one cached answer
      const key = new URL(`${url.origin}/api/sea-level?lat=${(+url.searchParams.get('lat')).toFixed(2)}&lon=${(+url.searchParams.get('lon')).toFixed(2)}`);
      const cache = caches.default;
      const hit = await cache.match(key);
      if (hit) return hit;
      const res = await handleSeaLevel(key);
      if (res.ok) ctx.waitUntil(cache.put(key, res.clone()));
      return res;
    }
    return env.ASSETS.fetch(request);
  },
};
