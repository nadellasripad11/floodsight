// mean sea level (egm2008 geoid height above the wgs84 ellipsoid) for a point, in metres.
// asks geographiclib's GeoidEval service. shared by the worker and the vite dev server.
export async function seaLevel(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('bad point');
  const url = `https://geographiclib.sourceforge.io/cgi-bin/GeoidEval?input=${encodeURIComponent(`${lat.toFixed(3)} ${lon.toFixed(3)}`)}`;
  const res = await fetch(url, { headers: { 'user-agent': 'floodsight (hackathon project)' } });
  if (!res.ok) throw new Error(`geoid service ${res.status}`);
  const text = (await res.text()).replace(/<[^>]*>/g, '');
  const m = text.match(/EGM2008\s*=\s*(-?\d+(?:\.\d+)?)/);
  if (!m) throw new Error('no egm2008 value');
  return +m[1];
}

// GET /api/sea-level?lat=..&lon=..  ->  { "sea_m": -32.77, "model": "EGM2008" }
export async function handleSeaLevel(url) {
  const lat = +url.searchParams.get('lat'), lon = +url.searchParams.get('lon');
  try {
    const sea_m = await seaLevel(lat, lon);
    return new Response(JSON.stringify({ sea_m, model: 'EGM2008' }), {
      headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=2592000' },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e.message || e) }), { status: 502, headers: { 'content-type': 'application/json' } });
  }
}
