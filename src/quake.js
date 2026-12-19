// QUAKE: replay real earthquakes near the address from the USGS catalog.
// Shaking at the address comes from the event's real USGS ShakeMap (MMI grid);
// P and S wavefronts sweep through the 3D city at real crustal speeds.
import { gsap } from 'gsap';
import { Cesium, viewer, $, place, setFill, setCard, enuPoint, dirOf, haversineKm, bearingDeg, flyAround, shake, screenShake, shakeSignal, stopShake, camera } from './core.js';

const VP = 6.0; // km/s, typical crustal P-wave speed
const VS = 3.5; // km/s, typical crustal S-wave speed
export const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
// USGS "perceived shaking" words for MMI I–X
export const FELT = ['Not felt', 'Weak', 'Weak', 'Light', 'Moderate', 'Strong', 'Very strong', 'Severe', 'Violent', 'Extreme'];

const rateEl = $('rate');
const S = { active: false, events: [], sel: null, playing: false, t: 0, last: 0, pDone: false, sDone: false, loadedFor: null };

// ---------- USGS data ----------
let loadP = null;
function fetchEvents() {
  const key = `${place.lat},${place.lon}`;
  if (S.loadedFor === key && loadP) return loadP;
  S.loadedFor = key;
  S.events = [];
  S.sel = null;
  renderList('Searching the USGS catalog…');
  loadP = loadEvents();
  return loadP;
}
async function loadEvents() {
  try {
    const u = new URL('https://earthquake.usgs.gov/fdsnws/event/1/query');
    Object.entries({ format: 'geojson', starttime: '1900-01-01', latitude: place.lat, longitude: place.lon, maxradiuskm: 600, minmagnitude: 4, orderby: 'magnitude', limit: 40, eventtype: 'earthquake' }).forEach(([k, v]) =>
      u.searchParams.set(k, v),
    );
    const j = await fetch(u).then((r) => r.json());
    S.events = j.features
      .filter((f) => /shakemap/.test(f.properties.types || ''))
      .slice(0, 5)
      .map((f) => {
        const [lon, lat, depth] = f.geometry.coordinates;
        return {
          id: f.id,
          mag: f.properties.mag,
          title: (f.properties.title || f.properties.place).replace(/^M [\d.]+ - /, '').replace(/^The /, ''),
          year: new Date(f.properties.time).getFullYear(),
          lat,
          lon,
          depth: Math.max(1, depth || 10),
          km: haversineKm(place.lat, place.lon, lat, lon),
          bearing: bearingDeg(place.lat, place.lon, lat, lon), // address -> epicentre
          detail: f.properties.detail,
          mmi: undefined,
        };
      });
    renderList(S.events.length ? null : 'No ShakeMapped quakes within 600 km.');
    if (S.events.length) select(0);
  } catch (e) {
    console.error(e);
    S.loadedFor = null;
    loadP = null;
    renderList("Couldn't reach USGS — try again.");
    throw e;
  }
}

/**
 * For the survey report: the region's biggest ShakeMapped quakes, the strongest real
 * shaking any of them produced at this address, and a count of M3+ quakes nearby.
 */
export async function quakeSummary(onCatalog) {
  const cu = new URL('https://earthquake.usgs.gov/fdsnws/event/1/count');
  Object.entries({ format: 'geojson', starttime: '1900-01-01', latitude: place.lat, longitude: place.lon, maxradiuskm: 300, minmagnitude: 3, eventtype: 'earthquake' }).forEach(([k, v]) =>
    cu.searchParams.set(k, v),
  );
  const countP = fetch(cu)
    .then((r) => r.json())
    .then((j) => j.count)
    .catch(() => null);
  await fetchEvents();
  onCatalog?.();
  await Promise.all(
    S.events.map(async (e) => {
      if (e.mmi == null) {
        try {
          e.mmi = await shakeMapMMI(e);
        } catch {
          e.mmi = null;
        }
      }
    }),
  );
  const inside = S.events.filter((e) => e.mmi && !e.mmi.outside).sort((a, b) => b.mmi.value - a.mmi.value);
  const best = inside[0] || null;
  const floors = S.events.filter((e) => e.mmi?.outside).map((e) => e.mmi.floor);
  if (best) select(S.events.indexOf(best)); // the sim opens on the quake that shook here hardest
  render();
  // each quake stayed below its own map's floor, so the strongest it could have been is the highest floor
  return { count: await countP, events: S.events, best, bound: floors.length ? Math.max(...floors) : null };
}

/** MMI at the address from the event's USGS ShakeMap low-res coverage grid. */
async function shakeMapMMI(ev) {
  const d = await fetch(ev.detail).then((r) => r.json());
  const sm = d.properties.products.shakemap?.[0];
  const file = sm?.contents['download/coverage_mmi_low_res.covjson'] || sm?.contents['download/coverage_mmi_medium_res.covjson'];
  if (!file) return null;
  const cov = await fetch(file.url).then((r) => r.json());
  const ax = cov.domain.axes;
  const range = cov.ranges.MMI;
  const idx = (a, v) => {
    const i = Math.round(((v - a.start) / (a.stop - a.start)) * (a.num - 1));
    return i >= 0 && i < a.num ? i : null;
  };
  const xi = idx(ax.x, place.lon);
  const yi = idx(ax.y, place.lat);
  const mapped = range.values.filter((v) => v != null);
  const floor = Math.max(1, Math.floor(Math.min(...mapped)));
  // outside the mapped area: shaking here was weaker than the weakest value USGS mapped
  if (xi == null || yi == null) return { outside: true, floor };
  const names = range.axisNames || ['y', 'x'];
  const flat = names[0] === 'y' ? yi * ax.x.num + xi : xi * ax.y.num + yi;
  const v = range.values[flat];
  return v == null ? { outside: true, floor } : { value: v };
}

async function select(i) {
  S.sel = S.events[i];
  stop();
  document.querySelectorAll('.qrow').forEach((r, k) => r.classList.toggle('active', k === i));
  render();
  if (S.sel.mmi === undefined) {
    S.sel.mmi = null;
    try {
      S.sel.mmi = await shakeMapMMI(S.sel);
    } catch (e) {
      console.error(e);
    }
    render();
  }
}

// ---------- UI ----------
function renderList(msg) {
  const list = $('quake-list');
  if (msg) return (list.innerHTML = `<p class="micro">${msg}</p>`);
  list.innerHTML = S.events
    .map(
      (e, i) => `<button class="qrow" data-i="${i}">
        <b>M${e.mag.toFixed(1)}</b><span class="qt">${e.title}</span><span class="qm">${e.year} · ${Math.round(e.km)} km</span>
      </button>`,
    )
    .join('');
  list.querySelectorAll('.qrow').forEach((b) => b.addEventListener('click', () => select(Number(b.dataset.i))));
}

function mmiInt(v) {
  return Math.max(1, Math.min(10, Math.round(v)));
}
function render() {
  if (!S.active || !place.ready) return;
  const e = S.sel;
  if (!e) return setCard({ kicker: 'USGS catalog', big: 'Pick a quake' });
  if (e.mmi === undefined || e.mmi === null) {
    return setCard({ kicker: `M${e.mag.toFixed(1)} · ${e.year} · reading ShakeMap…`, big: '—' });
  }
  if (e.mmi.outside) {
    const f = e.mmi.floor;
    return setCard({
      kicker: `M${e.mag.toFixed(1)} · ${e.year} · beyond its USGS ShakeMap`,
      big: `Under ${ROMAN[f - 1]}\u00a0·\u00a0${FELT[Math.max(0, f - 2)]}`,
      gauge: { labels: ROMAN, on: f - 2, hot: false, mark: f - 1 },
    });
  }
  const m = mmiInt(e.mmi.value);
  setCard({
    kicker: `USGS ShakeMap · M${e.mag.toFixed(1)} · ${e.year}`,
    big: `${ROMAN[m - 1]}\u00a0·\u00a0${FELT[m - 1]}`,
    hot: m >= 6,
    gauge: { labels: ROMAN, on: m - 1, hot: m >= 6, mark: -1 },
  });
}
/** Shaking intensity to drive the camera shake (weak if beyond the ShakeMap). */
function shakeMMI(e) {
  if (!e.mmi) return 2;
  return e.mmi.outside ? Math.max(1, e.mmi.floor - 1) : mmiInt(e.mmi.value);
}

rateEl.addEventListener('input', () => {
  setFill(rateEl);
  $('rate-out').textContent = `${rateEl.value}×`;
});
setFill(rateEl);

// ---------- wavefront curtains ----------
const ARC = 6000; // half-length of the visible wavefront arc (m)
const WIN = 2.5; // km either side of the address where time slows down
const SLOW = 1 / 6; // slow motion while a wave crosses the city (it would take ~0.4 s at real speed)
const HUD = $('quake-hud');
const EPI = $('epi');

function frontPositions(radiusKm) {
  const e = S.sel;
  const u = dirOf((e.bearing + 180) % 360); // propagation direction at the address
  const w = dirOf((e.bearing + 270) % 360);
  const D = e.km * 1000;
  const r = radiusKm * 1000;
  const out = [];
  for (let s = -ARC; s <= ARC; s += 400) {
    const along = r - D - (s * s) / (2 * Math.max(r, 1));
    out.push(enuPoint(u.e * along + w.e * s, u.n * along + w.n * s, 0));
  }
  return out;
}
function horizRadius(v, t) {
  const R = v * t;
  return Math.sqrt(Math.max(0, R * R - S.sel.depth * S.sel.depth));
}
/** Bright leading edge at the ground, glowing and fading upward. */
function curtainCanvas([r, g, b]) {
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 256;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 256, 0, 0);
  grad.addColorStop(0, `rgba(${r},${g},${b},1)`);
  grad.addColorStop(0.08, `rgba(${r},${g},${b},0.95)`);
  grad.addColorStop(0.1, `rgba(${r},${g},${b},0.6)`);
  grad.addColorStop(0.5, `rgba(${r},${g},${b},0.22)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 8, 256);
  return c;
}

// One static curtain per wave, built through the address for the selected quake,
// then slid along the propagation direction each frame (no per-frame geometry rebuild).
class Curtain {
  constructor(color) {
    this.material = Cesium.Material.fromType('Image', { image: curtainCanvas(color) });
    this.prim = null;
  }
  build() {
    if (this.prim) viewer.scene.primitives.remove(this.prim);
    const pos = frontPositions(S.sel.km);
    const g = place.groundH;
    this.prim = viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: Cesium.WallGeometry.fromConstantHeights({ positions: pos, minimumHeight: g - 20, maximumHeight: g + 650, vertexFormat: Cesium.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat }),
        }),
        appearance: new Cesium.MaterialAppearance({ material: this.material, translucent: true, faceForward: true, closed: false }),
        asynchronous: false,
        show: false,
      }),
    );
  }
  place(radiusKm, show) {
    if (!this.prim) return;
    this.prim.show = show;
    if (!show) return;
    const u = dirOf((S.sel.bearing + 180) % 360);
    const off = (radiusKm - S.sel.km) * 1000;
    const v = Cesium.Matrix4.multiplyByPointAsVector(place.enu, new Cesium.Cartesian3(u.e * off, u.n * off, 0), new Cesium.Cartesian3());
    this.prim.modelMatrix = Cesium.Matrix4.fromTranslation(v);
  }
  hide() {
    if (this.prim) this.prim.show = false;
  }
}
const pWall = new Curtain([226, 255, 204]);
const sWall = new Curtain([255, 120, 70]);
if (import.meta.env.DEV) window.__quake = { S, pWall, sWall, frontPositions, horizRadius };

function near(v) {
  return Math.abs(horizRadius(v, S.t) - S.sel.km) < WIN;
}

// ---------- alert banner + live seismograph ----------
const ALERT = $('alert');
function alertMsg(html, hot = false) {
  ALERT.innerHTML = html;
  ALERT.classList.toggle('hot', hot);
  gsap.killTweensOf(ALERT);
  gsap.fromTo(ALERT, { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.35, ease: 'expo.out' });
  gsap.to(ALERT, { opacity: 0, duration: 0.8, delay: 2.6 });
}
const seis = { buf: new Float32Array(240), i: 0 };
function drawSeis() {
  const c = $('seis');
  if (!c) return;
  const n = seis.buf.length;
  seis.buf[seis.i++ % n] = shakeSignal() * 1.4 + (Math.random() - 0.5) * 1.2;
  const g = c.getContext('2d');
  const W = c.width;
  const Hh = c.height;
  g.clearRect(0, 0, W, Hh);
  g.strokeStyle = 'rgba(226,255,204,0.18)';
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(0, Hh / 2);
  g.lineTo(W, Hh / 2);
  g.stroke();
  g.strokeStyle = '#e2ffcc';
  g.lineWidth = 1.6;
  g.beginPath();
  for (let k = 0; k < n; k++) {
    const v = Math.max(-Hh / 2 + 2, Math.min(Hh / 2 - 2, seis.buf[(seis.i + k) % n]));
    const x = (k / (n - 1)) * W;
    k ? g.lineTo(x, Hh / 2 - v) : g.moveTo(x, Hh / 2 - v);
  }
  g.stroke();
}

function tick(now) {
  if (!S.playing) return;
  const dt = Math.min(0.1, (now - S.last) / 1000);
  S.last = now;
  const e = S.sel;
  const slow = near(VP) || near(VS);
  S.t += dt * (slow ? SLOW : Number(rateEl.value));
  const R = Math.hypot(e.km, e.depth);
  const tp = R / VP;
  const ts = R / VS;
  pWall.place(horizRadius(VP, S.t), near(VP));
  sWall.place(horizRadius(VS, S.t), near(VS));
  const m = shakeMMI(e);
  if (!S.pDone && S.t >= tp) {
    S.pDone = true;
    screenShake(3 + 1.2 * m, 1.6 + 0.15 * m, { freq: 9, jitter: 0.75 });
    shake(0.5 + 0.4 * m, 1.4);
    alertMsg(`P-wave<small>The first, weaker jolt · ${(ts - tp).toFixed(1)} s until strong shaking</small>`);
  }
  if (!S.sDone && S.t >= ts) {
    S.sDone = true;
    S.sAt = now;
    S.sDur = 3 + 0.6 * m + Math.max(0, e.mag - 5) * 1.2;
    screenShake(Math.min(34, 5 + 3.2 * (m - 1)), S.sDur, { freq: 2.6, jitter: 0.35 });
    gsap.fromTo('.flash', { opacity: m >= 6 ? 0.35 : 0.18 }, { opacity: 0, duration: 0.9, ease: 'expo.out' });
    shake(m * 2.5, S.sDur * 0.8);
    const words = m <= 1 ? 'Too weak to feel' : `${FELT[m - 1]} shaking`;
    alertMsg(`S-wave · ${ROMAN[m - 1]}<small>${words} at your address</small>`, m >= 6);
  }
  const fmt = (x) => (x > 0 ? `${x.toFixed(1)} s` : 'here');
  $('hud-p').textContent = fmt(tp - S.t);
  $('hud-s').textContent = fmt(ts - S.t);
  const mode = $('hud-mode');
  mode.textContent = slow ? 'Slow motion 1/6×' : `${rateEl.value}× fast-forward`;
  mode.classList.toggle('live', slow);
  drawSeis();
  if (S.sDone && now - S.sAt > S.sDur * 1000 + 800 && !near(VS)) return stop(true);
  requestAnimationFrame(tick);
}

function stop(finished = false) {
  if (S.playing && !finished) stopShake();
  S.playing = false;
  pWall.hide();
  sWall.hide();
  $('run-quake').textContent = finished ? 'Replay again' : 'Replay quake';
  if (!finished) HUD.hidden = true;
}

$('run-quake').addEventListener('click', () => {
  if (S.playing) return stop();
  if (!place.ready || !S.sel) return;
  const e = S.sel;
  const R = Math.hypot(e.km, e.depth);
  S.t = 0;
  S.pDone = S.sDone = false;
  pWall.build();
  sWall.build();
  S.playing = true;
  HUD.innerHTML = '<span>P-wave <b id="hud-p">—</b></span><span>S-wave <b id="hud-s">—</b></span><span id="hud-mode"></span><canvas id="seis" width="480" height="88"></canvas>';
  seis.buf.fill(0);
  HUD.hidden = false;
  $('run-quake').textContent = 'Stop';
  // look toward the epicentre so the waves roll toward the camera
  flyAround(e.bearing, -22, 1900, 1.4);
  S.last = performance.now();
  // warning time = gap between the P-wave (felt first, weak) and the S-wave (strong shaking)
  $('quake-note').textContent = `${(R / VS - R / VP).toFixed(1)} s between the first jolt and the strong shaking`;
  requestAnimationFrame(tick);
});

// edge-of-frame arrow pointing to the epicentre
viewer.scene.postRender.addEventListener(() => {
  if (!S.active || !S.sel || !place.ready) return (EPI.hidden = true);
  EPI.hidden = false;
  const rel = Cesium.Math.toRadians(S.sel.bearing) - camera.heading;
  const frame = $('globe').getBoundingClientRect();
  const rx = frame.width / 2 - 46;
  const ry = frame.height / 2 - 46;
  const x = Math.sin(rel);
  const y = -Math.cos(rel);
  const k = Math.min(rx / Math.abs(x || 1e-6), ry / Math.abs(y || 1e-6));
  EPI.style.transform = `translate(${frame.width / 2 + x * k}px, ${frame.height / 2 + y * k}px)`;
  EPI.querySelector('i').style.transform = `rotate(${Cesium.Math.toDegrees(rel)}deg)`;
  EPI.querySelector('span').textContent = `Epicentre · ${Math.round(S.sel.km)} km`;
});

export const quake = {
  id: 'quake',
  cta: 'Pick a real quake · replay it',
  zoomWithWheel: true,
  view: (d) => flyAround(S.sel ? S.sel.bearing : 28, -24, 1700, d),
  captureName: () => `quake-${S.sel ? S.sel.id : 'none'}`,
  onPlace() {
    stop();
    if (S.active) fetchEvents().catch(() => {});
  },
  activate() {
    S.active = true;
    if (place.ready) fetchEvents().catch(() => {});
    render();
  },
  deactivate() {
    S.active = false;
    stop();
    EPI.hidden = true;
    HUD.hidden = true;
    gsap.killTweensOf(ALERT);
    gsap.set(ALERT, { opacity: 0 });
  },
};
