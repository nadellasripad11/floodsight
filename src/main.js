import { gsap } from 'gsap';
import { Cesium, viewer, scene, camera, tileset, $, sleep, place, cardNoPlace } from './core.js';
import { flood } from './flood.js';
import { tornado } from './tornado.js';
import { quake } from './quake.js';

const PRESETS = {
  toronto: { name: 'Toronto Waterfront', lat: 43.6406, lon: -79.3763 },
  miami: { name: 'Miami Beach', lat: 25.7907, lon: -80.13 },
  nyc: { name: 'Lower Manhattan', lat: 40.7033, lon: -74.017 },
};
const HAZARDS = { flood, tornado, quake };
let hazard = flood;
let busy = false;

viewer.clock.shouldAnimate = true; // particles and animated materials need a running clock
const ssc = scene.screenSpaceCameraController;
function setWheelZoom(on) {
  ssc.zoomEventTypes = on
    ? [Cesium.CameraEventType.WHEEL, Cesium.CameraEventType.RIGHT_DRAG, Cesium.CameraEventType.PINCH]
    : [Cesium.CameraEventType.RIGHT_DRAG, Cesium.CameraEventType.PINCH];
}
setWheelZoom(false);

const geocoder = new Cesium.IonGeocoderService({ scene, geocodeProviderType: Cesium.IonGeocodeProviderType.GOOGLE });

// Bare-earth heights from Cesium World Terrain (same WGS84 ellipsoid as the photoreal tiles)
const terrainReady = Cesium.createWorldTerrainAsync();
async function terrainHeights(lat, lon, radiusDeg, n) {
  const pts = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++)
      pts.push(Cesium.Cartographic.fromDegrees(lon + (j / (n - 1) - 0.5) * 2 * radiusDeg, lat + (i / (n - 1) - 0.5) * 2 * radiusDeg));
  const res = await Cesium.sampleTerrainMostDetailed(await terrainReady, pts);
  return res.map((c) => c.height).filter(Number.isFinite).sort((a, b) => a - b);
}
const quantile = (s, q) => (s.length ? s[Math.floor(q * (s.length - 1))] : null);

// ---------- hazard switching ----------
function setCta(text, show = true) {
  const cta = $('cta');
  cta.textContent = text;
  gsap.killTweensOf(cta);
  gsap.fromTo(cta, { opacity: 0, y: 16 }, { opacity: show ? 1 : 0, y: 0, duration: 0.9, ease: 'expo.out' });
}
function switchHazard(id) {
  if (HAZARDS[id] === hazard) return;
  hazard.deactivate();
  hazard = HAZARDS[id];
  document.querySelectorAll('.hz').forEach((b) => b.classList.toggle('active', b.dataset.hazard === id));
  document.querySelectorAll('.panel').forEach((p) => {
    const on = p.dataset.panel === id;
    p.hidden = !on;
    if (on) gsap.fromTo(p, { clipPath: 'inset(0 0 100% 0)', y: 10 }, { clipPath: 'inset(0 0 0% 0)', y: 0, duration: 0.7, ease: 'expo.out' });
  });
  setWheelZoom(hazard.zoomWithWheel);
  if (!place.ready) cardNoPlace();
  hazard.activate();
  if (place.ready) {
    hazard.view(1.6);
    setCta(hazard.cta);
  }
  gsap.fromTo('.card', { y: 12, opacity: 0.4 }, { y: 0, opacity: 1, duration: 0.6, ease: 'expo.out' });
}
document.querySelectorAll('.hz').forEach((b) => b.addEventListener('click', () => switchHazard(b.dataset.hazard)));

// scroll over the map: hazard-specific (flood raises the water)
let ctaGone = false;
$('globe').addEventListener(
  'wheel',
  (e) => {
    if (!hazard.wheel) return;
    e.preventDefault();
    if (hazard.wheel(e.deltaY) && !ctaGone) {
      ctaGone = true;
      gsap.to('#cta', { opacity: 0, y: -20, duration: 0.6, ease: 'expo.out' });
    }
  },
  { passive: false },
);

// the big action buttons (simulate / run / replay) clear the call-to-action
document.querySelectorAll('.tag.primary').forEach((b) =>
  b.addEventListener('click', () => {
    ctaGone = true;
    gsap.to('#cta', { opacity: 0, y: -20, duration: 0.6, ease: 'expo.out' });
  }),
);

// ---------- zoom, angle, capture ----------
function zoom(dir) {
  stopOrbit();
  const h = Cesium.Cartographic.fromCartesian(camera.position).height;
  const amount = Math.max(60, Math.abs(h) * 0.35);
  dir > 0 ? camera.zoomIn(amount) : camera.zoomOut(amount);
}
$('zin').addEventListener('click', () => zoom(1));
$('zout').addEventListener('click', () => zoom(-1));
document.querySelectorAll('.btn-angle').forEach((b) => b.addEventListener('click', () => hazard.view(2)));
document.querySelectorAll('.btn-capture').forEach((b) =>
  b.addEventListener('click', () => {
    scene.render();
    const a = document.createElement('a');
    a.href = viewer.canvas.toDataURL('image/png');
    a.download = `floodsight-${hazard.captureName()}.png`;
    a.click();
    gsap.fromTo('.flash', { opacity: 0.85 }, { opacity: 0, duration: 0.7, ease: 'expo.out' });
  }),
);

// ---------- orbit (opening state) ----------
let orbit = null;
function startOrbit(lat, lon) {
  const target = Cesium.Cartesian3.fromDegrees(lon, lat, 0);
  let heading = Cesium.Math.toRadians(20);
  orbit = () => {
    heading += 0.0007;
    camera.lookAt(target, new Cesium.HeadingPitchRange(heading, Cesium.Math.toRadians(-32), 3200));
  };
  scene.preRender.addEventListener(orbit);
}
function stopOrbit() {
  if (orbit) scene.preRender.removeEventListener(orbit);
  orbit = null;
  camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
}

// ---------- live margin notes ----------
const toWindow = (Cesium.SceneTransforms.worldToWindowCoordinates || Cesium.SceneTransforms.wgs84ToWindowCoordinates).bind(Cesium.SceneTransforms);
const fmtCoord = (lat, lon) => `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} | ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
setInterval(() => ($('clock').textContent = `${new Date().toISOString().slice(11, 19)} UTC`), 1000);

let lastScale = 0;
scene.postRender.addEventListener(() => {
  const m = $('marker');
  if (place.ready) {
    const p = toWindow(scene, Cesium.Cartesian3.fromDegrees(place.lon, place.lat, place.groundH + 2));
    m.hidden = !p;
    if (p) m.style.transform = `translate(${p.x}px, ${p.y}px)`;
  }
  const now = performance.now();
  if (now - lastScale < 250) return;
  lastScale = now;
  const target = place.center || Cesium.Cartesian3.fromDegrees(PRESETS.toronto.lon, PRESETS.toronto.lat, 0);
  const mpp = camera.getPixelSize(new Cesium.BoundingSphere(target, 1), scene.drawingBufferWidth, scene.drawingBufferHeight) * (scene.drawingBufferWidth / viewer.canvas.clientWidth);
  const nice = [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((n) => n >= mpp * 54) || 5000;
  $('scale-bar').style.width = `${Math.min(140, nice / mpp)}px`;
  $('scale-txt').textContent = nice >= 1000 ? `${nice / 1000} km | ${(nice / 1609).toFixed(1)} mi` : `${nice} m | ${Math.round(nice * 3.281)} ft`;
});

let tilesBusy = true;
tileset?.loadProgress.addEventListener((pending, processing) => (tilesBusy = pending + processing > 0));
async function waitTiles(maxMs) {
  const t0 = performance.now();
  await sleep(400);
  while (tilesBusy && performance.now() - t0 < maxMs) await sleep(150);
}

// ---------- loader ----------
const steps = [...document.querySelectorAll('#steps li')];
const pct = { v: 0 };
function loaderStep(i) {
  steps.forEach((li, k) => li.classList.toggle('done', k <= i));
  gsap.to(pct, { v: ((i + 1) / steps.length) * 100, duration: 0.6, ease: 'expo.out', onUpdate: () => ($('pct').textContent = Math.round(pct.v)) });
}
function showLoader() {
  pct.v = 0;
  $('pct').textContent = '0';
  steps.forEach((li) => li.classList.remove('done'));
  $('loader').hidden = false;
  gsap.fromTo('#loader', { clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0% 0)', duration: 0.7, ease: 'expo.inOut' });
}
function hideLoader() {
  gsap.to('#loader', { clipPath: 'inset(100% 0 0 0)', duration: 0.9, ease: 'expo.inOut', onComplete: () => ($('loader').hidden = true) });
}

// ---------- go to a place ----------
async function goTo(name, lat, lon, presetKey) {
  if (busy) return;
  busy = true;
  $('search-status').textContent = '';
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.preset === presetKey));
  stopOrbit();
  Object.assign(place, { ready: false, name, lat, lon, center: Cesium.Cartesian3.fromDegrees(lon, lat, 0), groundH: null, refH: null, enu: null });
  $('marker').hidden = true;
  $('card-place').textContent = name;
  $('coords').textContent = fmtCoord(lat, lon);
  cardNoPlace();
  $('threshold').textContent = 'Surveying…';
  $('verdict').textContent = '—';
  gsap.to('#cta', { opacity: 0, duration: 0.4 });

  showLoader();
  camera.flyToBoundingSphere(new Cesium.BoundingSphere(place.center, 60), {
    offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(28), Cesium.Math.toRadians(-30), 1250),
    duration: 3.2,
    maximumHeight: 6000,
    easingFunction: Cesium.EasingFunction.QUINTIC_IN_OUT,
  });
  try {
    const ground = terrainHeights(lat, lon, 0.00008, 3);
    const local = terrainHeights(lat, lon, 0.012, 13);
    await sleep(3300);
    await waitTiles(6000);
    loaderStep(0);
    place.groundH = quantile(await ground, 0.5); // bare earth under the pin
    loaderStep(1);
    place.refH = quantile(await local, 0.05); // local water: 5th percentile across ~2.6 km
    loaderStep(2);
    if (place.groundH == null || place.refH == null) throw new Error('no heights here');
    place.enu = Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartesian3.fromDegrees(lon, lat, place.groundH));
    place.ready = true;
    Object.values(HAZARDS).forEach((h) => h.onPlace());
    loaderStep(3);
    hazard.activate();
    await sleep(350);
    loaderStep(4);
    await sleep(500);
    hideLoader();
    ctaGone = false;
    if (hazard !== flood) hazard.view(1.8);
    setTimeout(() => setCta(hazard.cta), 500);
  } catch (e) {
    console.error(e);
    hideLoader();
    $('threshold').textContent = 'No 3D survey here yet';
    $('verdict').textContent = 'Try a city';
  } finally {
    busy = false;
  }
}

document.querySelectorAll('.nav-item').forEach((b) =>
  b.addEventListener('click', () => {
    const p = PRESETS[b.dataset.preset];
    goTo(p.name, p.lat, p.lon, b.dataset.preset);
  }),
);

$('search').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('q').value.trim();
  if (!q) return;
  $('search-status').textContent = 'Finding it…';
  try {
    const results = await geocoder.geocode(q);
    if (!results.length) throw new Error('no results');
    const d = results[0].destination;
    const carto = d instanceof Cesium.Rectangle ? Cesium.Rectangle.center(d) : Cesium.Cartographic.fromCartesian(d);
    goTo(results[0].displayName.split(',')[0], Cesium.Math.toDegrees(carto.latitude), Cesium.Math.toDegrees(carto.longitude));
  } catch (err) {
    console.error(err);
    $('search-status').textContent = "Couldn't find that — try a city or a preset.";
  }
});

// opening state
cardNoPlace();
flood.activate();
startOrbit(PRESETS.toronto.lat, PRESETS.toronto.lon);
gsap.from(['.kicker', '.search', '.nav-item', '.hz', '.panel:not([hidden])', '.side-foot'], { y: 18, opacity: 0, duration: 1.1, ease: 'expo.out', stagger: 0.05, delay: 0.2 });
gsap.from(['.wordmark', '.cta'], { opacity: 0, y: 24, duration: 1.4, ease: 'expo.out', stagger: 0.15, delay: 0.6 });
