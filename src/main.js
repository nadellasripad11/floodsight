import { gsap } from 'gsap';
import { Cesium, viewer, scene, camera, tileset, $, sleep, place, cardNoPlace, terrainReady } from './core.js';
import { flood } from './flood.js';
import { tornado } from './tornado.js';
import { quake, quakeSummary, ROMAN, FELT } from './quake.js';
import { smoothZoom, orbitBy, faceNorth, updatePin, setLegend, showRing, announceChange } from './ux.js';

const PRESETS = {
  toronto: { name: 'Toronto Waterfront', lat: 43.6406, lon: -79.3763 },
  miami: { name: 'Miami Beach', lat: 25.7907, lon: -80.13 },
  nyc: { name: 'Lower Manhattan', lat: 40.7033, lon: -74.017 },
};
const HAZARDS = { flood, tornado, quake };
let hazard = flood;
let busy = false;
let screen = 'intro'; // 'intro' (landing / report) or 'sim'

viewer.clock.shouldAnimate = true; // particles and animated materials need a running clock
const ssc = scene.screenSpaceCameraController;
function setWheelZoom(on) {
  ssc.zoomEventTypes = on
    ? [Cesium.CameraEventType.WHEEL, Cesium.CameraEventType.RIGHT_DRAG, Cesium.CameraEventType.PINCH]
    : [Cesium.CameraEventType.RIGHT_DRAG, Cesium.CameraEventType.PINCH];
}
setWheelZoom(false);

const geocoder = new Cesium.IonGeocoderService({ scene, geocodeProviderType: Cesium.IonGeocodeProviderType.GOOGLE });
async function geocode(q) {
  const results = await geocoder.geocode(q);
  if (!results.length) throw new Error('no results');
  const d = results[0].destination;
  const c = d instanceof Cesium.Rectangle ? Cesium.Rectangle.center(d) : Cesium.Cartographic.fromCartesian(d);
  return { name: results[0].displayName.split(',')[0], lat: Cesium.Math.toDegrees(c.latitude), lon: Cesium.Math.toDegrees(c.longitude) };
}

async function terrainHeights(lat, lon, radiusDeg, n) {
  const pts = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++)
      pts.push(Cesium.Cartographic.fromDegrees(lon + (j / (n - 1) - 0.5) * 2 * radiusDeg, lat + (i / (n - 1) - 0.5) * 2 * radiusDeg));
  const res = await Cesium.sampleTerrainMostDetailed(await terrainReady, pts);
  return res.map((c) => c.height).filter(Number.isFinite).sort((a, b) => a - b);
}
const quantile = (s, q) => (s.length ? s[Math.floor(q * (s.length - 1))] : null);
// mean sea level (egm2008 geoid, wgs84 ellipsoid height) from our worker; null if unavailable
async function seaLevel(lat, lon) {
  try {
    const r = await fetch(`/api/sea-level?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`);
    const j = r.ok ? await r.json() : null;
    return Number.isFinite(j?.sea_m) ? j.sea_m : null;
  } catch {
    return null;
  }
}
const fmtCoord = (lat, lon) => `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} | ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;

/**
 * Survey a place: bare-earth ground under the pin, local water level, and the real
 * USGS quake history. Leaves `place` ready for every hazard mode. step(i) reports progress.
 */
async function survey(name, lat, lon, step = () => {}) {
  Object.assign(place, { ready: false, name, lat, lon, center: Cesium.Cartesian3.fromDegrees(lon, lat, 0), groundH: null, refH: null, enu: null });
  document.querySelectorAll('.js-coords').forEach((el) => (el.textContent = fmtCoord(lat, lon)));
  $('card-place').textContent = name;
  $('card-place').title = name;
  $('pin-name').textContent = name;
  step(0);
  const ground = terrainHeights(lat, lon, 0.00008, 3);
  const local = terrainHeights(lat, lon, 0.012, 13);
  const sea = seaLevel(lat, lon);
  const quakeP = quakeSummary(() => step(3)).catch((e) => (console.error(e), null));
  place.groundH = quantile(await ground, 0.5); // bare earth under the pin
  step(1);
  // local water: 5th percentile of the ground across ~2.6 km, but never below mean sea level.
  // the terrain's sea surface can sit 1-2 m under true sea level (checked against hurricane
  // sandy's usgs high-water marks, see validation/), which made coastal doors look too safe.
  // inland water (lakes, rivers) sits above sea level, so the floor leaves it alone.
  const lowGround = quantile(await local, 0.05), seaH = await sea;
  place.refH = lowGround == null ? null : seaH == null ? lowGround : Math.max(lowGround, seaH);
  place.seaH = seaH;
  step(2);
  if (place.groundH == null || place.refH == null) throw new Error('no heights here');
  place.enu = Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartesian3.fromDegrees(lon, lat, place.groundH));
  place.ready = true;
  Object.values(HAZARDS).forEach((h) => h.onPlace());
  const q = await quakeP;
  step(4);
  return { floodsAt: Math.max(0, place.groundH - place.refH), atSea: place.seaH != null && place.refH === place.seaH, quake: q };
}

// ---------- camera: slow orbit (intro) and fly-in ----------
let orbit = null;
const orbitCam = { range: 3200, pitch: -32 };
function startOrbit(lat, lon, h = 0, range = 3200, pitch = -32) {
  stopOrbit();
  gsap.killTweensOf(orbitCam);
  Object.assign(orbitCam, { range, pitch });
  const target = Cesium.Cartesian3.fromDegrees(lon, lat, h);
  let heading = camera.heading;
  orbit = () => {
    heading += 0.0007;
    camera.lookAt(target, new Cesium.HeadingPitchRange(heading, Cesium.Math.toRadians(orbitCam.pitch), orbitCam.range));
  };
  scene.preRender.addEventListener(orbit);
}
function stopOrbit() {
  if (orbit) scene.preRender.removeEventListener(orbit);
  orbit = null;
  camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
}
function flyTo(lat, lon, range = 1250, duration = 3.2) {
  return new Promise((resolve) =>
    camera.flyToBoundingSphere(new Cesium.BoundingSphere(Cesium.Cartesian3.fromDegrees(lon, lat, 0), 60), {
      offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(28), Cesium.Math.toRadians(-30), range),
      duration,
      maximumHeight: 6000,
      easingFunction: Cesium.EasingFunction.QUINTIC_IN_OUT,
      complete: resolve,
      cancel: resolve,
    }),
  );
}

// ---------- screens ----------
function showScreen(name) {
  if (name === screen) return;
  screen = name;
  gsap.killTweensOf('#intro'); // a half-finished wipe must not hide the screen we're going to
  if (name === 'sim') {
    stopOrbit();
    $('slot-sim').appendChild($('globe'));
    $('sim').hidden = false;
    gsap.to('#intro', { clipPath: 'inset(0 0 100% 0)', duration: 1.1, ease: 'expo.inOut', onComplete: () => ($('intro').hidden = true) });
    const parts = ['.side > *', '.card', '.legend'];
    gsap.killTweensOf(parts.join(','));
    // fromTo, not from: re-entering mid-animation would otherwise lock in a half-faded state
    gsap.fromTo(parts, { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 1, ease: 'expo.out', stagger: 0.04, delay: 0.5, clearProps: 'transform,opacity' });
  } else {
    $('slot-intro').appendChild($('globe'));
    $('intro').hidden = false;
    gsap.fromTo('#intro', { clipPath: 'inset(100% 0 0 0)' }, { clipPath: 'inset(0% 0 0 0)', duration: 1.1, ease: 'expo.inOut', onComplete: () => ($('sim').hidden = true) });
    hazard.deactivate();
    showRing(false);
    if (place.ready) startOrbit(place.lat, place.lon, place.groundH, 1700, -30);
  }
}
function showIntroPanel(id) {
  const other = id === 'landing' ? 'report' : 'landing';
  $(other).hidden = true;
  $(id).hidden = false;
  gsap.fromTo(`#${id} > *`, { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 1, ease: 'expo.out', stagger: 0.06 });
}

// ---------- survey report ----------
const rSteps = [...document.querySelectorAll('#r-steps li')];
const rPct = { v: 0 };
function rStep(i) {
  rSteps[i]?.classList.add('done');
  const done = rSteps.filter((li) => li.classList.contains('done')).length;
  gsap.to(rPct, { v: (done / rSteps.length) * 100, duration: 0.6, ease: 'expo.out', onUpdate: () => ($('r-pct').textContent = Math.round(rPct.v)) });
}

function fillReport(res) {
  // flood: height of the door above the local water level (lowest ground nearby, or sea level on a coast)
  const f = res.floodsAt;
  const m = (x) => `${x >= 10 ? x.toFixed(0) : x.toFixed(1)}\u00a0m`;
  const ref = res.atSea ? 'sea level' : 'the lowest ground nearby';
  $('r-flood-num').innerHTML = `+${m(f)}<small>${f >= 8 ? (res.atSea ? 'above sea level' : 'above low ground nearby') : 'to reach your door'}</small>`;
  $('r-flood-num').classList.toggle('hot', f < 1.5);
  $('r-flood-line').textContent =
    f < 0.3
      ? `Your door sits at ${ref}. Water that pools here reaches it first.`
      : f < 1.5
        ? `Your door sits only ${m(f)} above ${ref}. Heavy rain, a river or a storm surge could reach it.`
        : f < 8
          ? res.atSea
            ? `A storm surge would have to reach ${m(f)} above sea level to get to your door.`
            : `Water pooling in the lowest ground nearby would have to rise ${m(f)} to reach your door.`
          : `Your door sits ${m(f)} above ${ref}. Rising water is unlikely to reach it; flash floods and blocked drains still can.`;
  // quake
  const q = res.quake;
  const num = $('r-quake-num');
  num.classList.remove('hot');
  if (!q) {
    num.innerHTML = `—<small>USGS offline</small>`;
    $('r-quake-line').textContent = "Couldn't reach the USGS catalog. Try again in the simulator.";
  } else if (q.best) {
    const m = Math.max(1, Math.min(10, Math.round(q.best.mmi.value)));
    num.innerHTML = `${ROMAN[m - 1]}<small>${FELT[m - 1]} shaking</small>`;
    num.classList.toggle('hot', m >= 6);
    const t = q.best.title;
    const named = /^\d+ km /.test(t) ? `${q.best.year} quake near ${t.replace(/^\d+ km [NSEW]+ of /, '')}` : t.replace(/ Earthquake$/i, ' quake');
    $('r-quake-line').textContent = `${FELT[m - 1]} shaking reached this address in the ${named} (M${q.best.mag.toFixed(1)}, ${Math.round(q.best.km)} km away): the strongest of the region's biggest mapped quakes.`;
  } else if (q.bound) {
    // outside every ShakeMap: shaking stayed below the grid's lowest mapped intensity
    const b = Math.max(2, q.bound);
    const most = FELT[b - 2];
    num.innerHTML = b <= 2 ? `I<small>Not felt</small>` : `&lt;${ROMAN[b - 1]}<small>${most} at most</small>`;
    $('r-quake-line').textContent =
      b <= 2
        ? "This address lies beyond the USGS ShakeMaps of the region's biggest quakes: shaking here was too weak to feel."
        : `This address lies beyond the USGS ShakeMaps of the region's biggest quakes, so shaking here stayed under ${ROMAN[b - 1]} (${most.toLowerCase()} at most).`;
  } else {
    num.innerHTML = `—<small>None mapped</small>`;
    $('r-quake-line').textContent = 'No ShakeMapped quakes within 600 km of this address.';
  }
  $('r-quake-src').textContent = q?.count != null ? `USGS · ${q.count.toLocaleString()} quakes of M3+ within 300 km since 1900` : 'USGS earthquake catalog + ShakeMap';
}

async function runSurvey(name, lat, lon) {
  if (busy) return;
  busy = true;
  $('hero-status').textContent = '';
  $('r-place').textContent = name;
  $('r-meta').textContent = `Survey report · ${new Date().toLocaleDateString('en-CA', { day: '2-digit', month: 'short', year: 'numeric' })} · ${fmtCoord(lat, lon)}`;
  rSteps.forEach((li) => li.classList.remove('done'));
  rPct.v = 0;
  $('r-pct').textContent = '0';
  $('r-loader').hidden = false;
  $('r-results').hidden = true;
  $('r-actions').hidden = true;
  showIntroPanel('report');
  stopOrbit();
  const flight = flyTo(lat, lon, 1700, 3.4);
  try {
    const res = await survey(name, lat, lon, rStep);
    await flight;
    startOrbit(lat, lon, place.groundH, 1700, -30);
    fillReport(res);
    await sleep(350);
    gsap.to('#r-loader', { opacity: 0, height: 0, paddingTop: 0, duration: 0.5, ease: 'expo.inOut', onComplete: () => ($('r-loader').hidden = true, gsap.set('#r-loader', { clearProps: 'all' })) });
    $('r-results').hidden = false;
    $('r-actions').hidden = false;
    gsap.fromTo('.rcard:not([hidden])', { x: -30, opacity: 0, clipPath: 'inset(0 100% 0 0)' }, { x: 0, opacity: 1, clipPath: 'inset(0 0% 0 0)', duration: 0.9, ease: 'expo.out', stagger: 0.12, delay: 0.2 });
    gsap.fromTo('#r-actions', { y: 16, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8, ease: 'expo.out', delay: 0.6 });
  } catch (e) {
    console.error(e);
    showIntroPanel('landing');
    $('hero-status').textContent = 'No elevation survey here yet. Try another address or a city.';
  } finally {
    busy = false;
  }
}

function enterSim(id = hazard.id) {
  if (!place.ready) return;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
  showScreen('sim');
  showRing(true);
  setLegend(legendKey());
  if (id !== hazard.id) switchHazard(id);
  else {
    hazard.activate();
    hazard.view(2.2);
    setCta(hazard.cta);
  }
}

$('hero-search').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('hero-q').value.trim();
  if (!q || busy) return;
  $('hero-status').textContent = 'Finding it…';
  try {
    const g = await geocode(q);
    runSurvey(g.name, g.lat, g.lon);
  } catch (err) {
    console.error(err);
    $('hero-status').textContent = "Couldn't find that. Try a fuller address or a city.";
  }
});
document.querySelectorAll('.chip').forEach((b) =>
  b.addEventListener('click', () => {
    const p = PRESETS[b.dataset.preset];
    runSurvey(p.name, p.lat, p.lon);
  }),
);
$('enter-sim').addEventListener('click', () => enterSim());
$('new-address').addEventListener('click', () => {
  showIntroPanel('landing');
  $('hero-q').focus();
});
$('to-landing').addEventListener('click', () => {
  if (busy) return;
  showScreen('intro');
  showIntroPanel('landing');
});
$('to-report').addEventListener('click', () => {
  showScreen('intro');
  showIntroPanel(place.ready ? 'report' : 'landing');
});

// ---------- hazard switching (simulator) ----------
function setCta(text) {
  const cta = $('cta');
  cta.textContent = text;
  gsap.killTweensOf(cta);
  gsap.fromTo(cta, { opacity: 0, y: 16 }, { opacity: 1, y: 0, duration: 0.9, ease: 'expo.out', delay: 0.4 });
}
const ENTER = { flood: 'Simulate the flood →', quake: 'Replay the quake →', tornado: 'Run the tornado →' };
/** Point the whole app (tabs, colour, landing copy, report card, controls) at one hazard. */
function setHazard(id) {
  hazard = HAZARDS[id];
  document.body.dataset.hazard = id;
  document.querySelectorAll('.hz').forEach((b) => {
    b.classList.toggle('active', b.dataset.hazard === id);
    b.setAttribute('aria-selected', b.dataset.hazard === id);
  });
  document.querySelectorAll('[data-for]').forEach((el) => (el.hidden = el.dataset.for !== id));
  $('enter-sim').textContent = ENTER[id];
  document.querySelectorAll('.panel').forEach((p) => {
    const on = p.dataset.panel === id;
    p.hidden = !on;
    if (on && screen === 'sim') gsap.fromTo(p, { clipPath: 'inset(0 0 100% 0)', y: 10 }, { clipPath: 'inset(0 0 0% 0)', y: 0, duration: 0.7, ease: 'expo.out' });
  });
  setWheelZoom(hazard.zoomWithWheel);
}
/** A top tab: swaps the live simulation, or just the copy when no simulation is on screen. */
function pickHazard(id) {
  if (HAZARDS[id] === hazard) return;
  if (screen === 'sim') return switchHazard(id);
  setHazard(id);
  gsap.fromTo('.intro-body:not([hidden]) [data-for]:not([hidden])', { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.7, ease: 'expo.out', stagger: 0.05 });
}
function switchHazard(id) {
  if (HAZARDS[id] === hazard) return;
  hazard.deactivate();
  setHazard(id);
  if (!place.ready) cardNoPlace();
  hazard.activate();
  setLegend(legendKey());
  if (place.ready) {
    hazard.view(1.6);
    setCta(hazard.cta);
  }
  gsap.fromTo('.card', { y: 12, opacity: 0.4 }, { y: 0, opacity: 1, duration: 0.6, ease: 'expo.out' });
}
document.querySelectorAll('.hz').forEach((b) => b.addEventListener('click', () => pickHazard(b.dataset.hazard)));

// scroll over the map: hazard-specific (flood raises the water); ignored on the intro
let ctaGone = false;
$('globe').addEventListener(
  'wheel',
  (e) => {
    if (screen !== 'sim' || !hazard.wheel) return;
    e.preventDefault();
    if (hazard.wheel(e.deltaY) && !ctaGone) {
      ctaGone = true;
      gsap.killTweensOf('#cta');
      gsap.to('#cta', { opacity: 0, y: -20, duration: 0.6, ease: 'expo.out' });
    }
  },
  { passive: false },
);
// the big action buttons (simulate / run / replay) clear the call-to-action
document.querySelectorAll('.panel .tag.primary').forEach((b) =>
  b.addEventListener('click', () => {
    ctaGone = true;
    gsap.killTweensOf('#cta');
    gsap.to('#cta', { opacity: 0, y: -20, duration: 0.6, ease: 'expo.out' });
  }),
);

// ---------- zoom, angle, capture ----------
function zoom(dir) {
  stopOrbit();
  smoothZoom(dir);
}
const legendKey = () => (hazard === flood ? flood.mode : hazard.id);
const recenter = () => place.ready && hazard.view(1.2);
$('zin').addEventListener('click', () => zoom(1));
$('zout').addEventListener('click', () => zoom(-1));
$('rotl').addEventListener('click', () => orbitBy(-30));
$('rotr').addEventListener('click', () => orbitBy(30));
$('recenter').addEventListener('click', recenter);
$('offpin').addEventListener('click', recenter);
$('compass').addEventListener('click', faceNorth);
// keyboard: arrows orbit / tilt around the address, +/- zoom, R recenter, N north
window.addEventListener('keydown', (e) => {
  if (screen !== 'sim' || !place.ready || e.metaKey || e.ctrlKey || e.altKey) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
  const k = e.key;
  const act = { ArrowLeft: () => orbitBy(-15, 0, 0.35), ArrowRight: () => orbitBy(15, 0, 0.35), ArrowUp: () => orbitBy(0, -8, 0.35), ArrowDown: () => orbitBy(0, 8, 0.35),
    '+': () => zoom(1), '=': () => zoom(1), '-': () => zoom(-1), _: () => zoom(-1), r: recenter, R: recenter, n: faceNorth, N: faceNorth }[k];
  if (!act) return;
  e.preventDefault();
  act();
});

// every scenario control: when you let go, say what changed and how the result moved
let before = null;
document.querySelectorAll('.panel input[type=range]').forEach((inp) => {
  const grab = () => (before ??= { text: $('verdict').textContent });
  inp.addEventListener('pointerdown', grab);
  inp.addEventListener('keydown', grab);
  inp.addEventListener('change', () => {
    if (!ctaGone) (ctaGone = true), gsap.killTweensOf('#cta'), gsap.to('#cta', { opacity: 0, y: -20, duration: 0.6, ease: 'expo.out' });
    const b = /…|run the|choose/i.test(before?.text || '') ? null : before?.text; // only compare real results
    before = null;
    setTimeout(() => {
      if (screen !== 'sim' || !place.ready) return;
      const label = inp.closest('.ctl')?.querySelector('label')?.textContent || '';
      const value = $(`${inp.id}-out`)?.textContent || inp.value;
      announceChange(label, value, b, $('verdict').textContent, $('verdict').classList.contains('wet'));
    }, 140);
  });
});
document.querySelectorAll('[data-fmode]').forEach((b) => b.addEventListener('click', () => setLegend(legendKey())));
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

// ---------- live margin notes ----------
const toWindow = (Cesium.SceneTransforms.worldToWindowCoordinates || Cesium.SceneTransforms.wgs84ToWindowCoordinates).bind(Cesium.SceneTransforms);
setInterval(() => {
  const t = `${new Date().toISOString().slice(11, 19)} UTC`;
  document.querySelectorAll('.js-clock').forEach((el) => (el.textContent = t));
}, 1000);

let lastScale = 0;
scene.postRender.addEventListener(() => {
  updatePin(place.ready && screen === 'sim' && $('loader').hidden);
  const now = performance.now();
  if (now - lastScale < 250 || screen !== 'sim') return;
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

// ---------- in-simulator place change (sidebar search / presets) ----------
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

async function goTo(name, lat, lon, presetKey) {
  if (busy) return;
  busy = true;
  $('search-status').textContent = '';
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.preset === presetKey));
  stopOrbit();
  hazard.deactivate();
  $('marker').hidden = true;
  cardNoPlace();
  $('threshold').textContent = 'Surveying…';
  $('verdict').textContent = '—';
  gsap.to('#cta', { opacity: 0, duration: 0.4 });
  showLoader();
  const flight = flyTo(lat, lon, 1250, 3.2);
  try {
    const stepMap = [0, 1, 2, 3, 4];
    const res = await survey(name, lat, lon, (i) => loaderStep(stepMap[i]));
    await flight;
    await waitTiles(4000);
    fillReport(res); // keep the survey report in sync for "← Survey report"
    $('r-place').textContent = name;
    hazard.activate();
    showRing(true);
    hideLoader();
    ctaGone = false;
    if (hazard !== flood) hazard.view(1.8);
    setCta(hazard.cta);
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
    const g = await geocode(q);
    goTo(g.name, g.lat, g.lon);
  } catch (err) {
    console.error(err);
    $('search-status').textContent = "Couldn't find that. Try a city or a preset.";
  }
});

// ---------- opening state: the landing page over a slow Toronto orbit ----------
cardNoPlace();
camera.setView({ destination: Cesium.Cartesian3.fromDegrees(PRESETS.toronto.lon, PRESETS.toronto.lat, 3000) });
startOrbit(PRESETS.toronto.lat, PRESETS.toronto.lon);
gsap.from(['.topbar > *', '#landing > *', '.intro-left > footer'], { y: 22, opacity: 0, duration: 1.2, ease: 'expo.out', stagger: 0.06, delay: 0.15 });
gsap.from('.intro .wordmark', { opacity: 0, y: 24, duration: 1.4, ease: 'expo.out', delay: 0.6 });

// ---------- ?film: hand the app to the demo-video director (film/director.js) ----------
if (/[?&]film\b/.test(location.search)) {
  window.__app = {
    Cesium, viewer, scene, camera, tileset, place, PRESETS, flood, tornado, quake, gsap,
    runSurvey, enterSim, switchHazard, goTo, showScreen, showIntroPanel, startOrbit, stopOrbit, flyTo, geocode,
    get screen() { return screen; },
    get hazard() { return hazard; },
    get busy() { return busy; },
  };
}
