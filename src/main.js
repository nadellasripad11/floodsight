import { gsap } from 'gsap';

const Cesium = window.Cesium;
const $ = (id) => document.getElementById(id);

const PRESETS = {
  toronto: { name: 'Toronto Waterfront', lat: 43.6406, lon: -79.3763 },
  miami: { name: 'Miami Beach', lat: 25.7907, lon: -80.13 },
  nyc: { name: 'Lower Manhattan', lat: 40.7033, lon: -74.017 },
};

const state = {
  center: null, // Cartesian3 of the chosen address
  groundH: null, // ellipsoid height of the ground at the address
  refH: null, // ellipsoid height of the local water / lowest ground nearby
  level: 0, // metres of rise above refH
  playing: null,
  busy: false,
};
if (import.meta.env.DEV) window.__fs = state; // debug handle in dev only

const token = import.meta.env.VITE_CESIUM_ION_TOKEN;
if (!token) {
  $('search-status').textContent = 'Missing VITE_CESIUM_ION_TOKEN in .env.local';
  throw new Error('Missing Cesium ion token');
}
Cesium.Ion.defaultAccessToken = token;

// ---------- viewer ----------
const viewer = new Cesium.Viewer('globe', {
  animation: false,
  timeline: false,
  baseLayer: false,
  baseLayerPicker: false,
  geocoder: false,
  homeButton: false,
  sceneModePicker: false,
  navigationHelpButton: false,
  fullscreenButton: false,
  infoBox: false,
  selectionIndicator: false,
  contextOptions: { webgl: { preserveDrawingBuffer: true } }, // needed for "Capture"
});
const scene = viewer.scene;
const camera = viewer.camera;
if (import.meta.env.DEV) window.__scene = scene;
scene.globe.show = false;
scene.backgroundColor = Cesium.Color.fromCssColorString('#c9cfc9');
scene.skyAtmosphere.show = true;
scene.fog.enabled = true;
scene.fog.density = 0.00022;
viewer.resolutionScale = Math.min(window.devicePixelRatio, 1.5);

// scroll raises the water, so camera zoom moves to right-drag / pinch / the +/- buttons
const ssc = scene.screenSpaceCameraController;
ssc.zoomEventTypes = [Cesium.CameraEventType.RIGHT_DRAG, Cesium.CameraEventType.PINCH];

let tileset;
try {
  // we geocode with the Google provider (below), as the tiles' terms require
  tileset = await Cesium.createGooglePhotorealistic3DTileset({ onlyUsingWithGoogleGeocoder: true });
  scene.primitives.add(tileset);
} catch (err) {
  console.error(err);
  $('search-status').textContent = 'Could not load photoreal 3D tiles — check the token.';
}

const geocoder = new Cesium.IonGeocoderService({
  scene,
  geocodeProviderType: Cesium.IonGeocodeProviderType.GOOGLE,
});

// ---------- water ----------
const WATER_HALF_SIZE_DEG = 0.03; // ~3 km each way
let water = null;
let waterBase = null;
const waterMaterial = new Cesium.Material({
  fabric: {
    type: 'Water',
    uniforms: {
      baseWaterColor: new Cesium.Color(0.16, 0.33, 0.38, 0.7),
      blendColor: new Cesium.Color(0.52, 0.72, 0.66, 0.7),
      normalMap: Cesium.buildModuleUrl('Assets/Textures/waterNormals.jpg'),
      frequency: 1800.0,
      animationSpeed: 0.015,
      amplitude: 6.0,
      specularIntensity: 0.55,
    },
  },
});

function buildWater(lat, lon) {
  if (water) scene.primitives.remove(water);
  const rect = Cesium.Rectangle.fromDegrees(
    lon - WATER_HALF_SIZE_DEG,
    lat - WATER_HALF_SIZE_DEG,
    lon + WATER_HALF_SIZE_DEG,
    lat + WATER_HALF_SIZE_DEG,
  );
  waterBase = Cesium.Cartesian3.fromDegrees(lon, lat, 0);
  water = new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({
      geometry: new Cesium.RectangleGeometry({
        rectangle: rect,
        height: 0,
        vertexFormat: Cesium.EllipsoidSurfaceAppearance.VERTEX_FORMAT,
      }),
    }),
    appearance: new Cesium.EllipsoidSurfaceAppearance({ material: waterMaterial, aboveGround: true }),
    asynchronous: false,
    show: false,
  });
  scene.primitives.add(water);
}

// lift the flat water sheet along the local surface normal instead of rebuilding it
function placeWater() {
  if (!water || state.refH == null) return;
  const h = state.refH + state.level;
  const normal = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(waterBase, new Cesium.Cartesian3());
  water.modelMatrix = Cesium.Matrix4.fromTranslation(Cesium.Cartesian3.multiplyByScalar(normal, h, new Cesium.Cartesian3()));
  water.show = state.level > 0.02;
  updateVerdict();
}

// ---------- height sampling ----------
function grid(lat, lon, radiusDeg, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const dLat = (i / (n - 1) - 0.5) * 2 * radiusDeg;
      const dLon = (j / (n - 1) - 0.5) * 2 * radiusDeg;
      pts.push(Cesium.Cartographic.fromDegrees(lon + dLon, lat + dLat));
    }
  }
  return pts;
}
// Heights come from Cesium World Terrain: a bare-earth elevation model (no buildings,
// flat water surfaces) on the same WGS84 ellipsoid as the photoreal tiles.
const terrainReady = Cesium.createWorldTerrainAsync();
async function sampleHeights(lat, lon, radiusDeg, n) {
  const terrain = await terrainReady;
  const res = await Cesium.sampleTerrainMostDetailed(terrain, grid(lat, lon, radiusDeg, n));
  return res.map((c) => c.height).filter((h) => Number.isFinite(h)).sort((a, b) => a - b);
}
const quantile = (sorted, q) => (sorted.length ? sorted[Math.floor(q * (sorted.length - 1))] : null);

// ---------- camera ----------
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
function defaultAngle(duration = 2.4) {
  if (!state.center) return;
  camera.flyToBoundingSphere(new Cesium.BoundingSphere(state.center, 60), {
    offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(28), Cesium.Math.toRadians(-30), 1250),
    duration,
    maximumHeight: 6000,
    easingFunction: Cesium.EasingFunction.QUINTIC_IN_OUT,
  });
}
function zoom(dir) {
  stopOrbit();
  const h = Cesium.Cartographic.fromCartesian(camera.position).height;
  const amount = Math.max(60, Math.abs(h) * 0.35);
  dir > 0 ? camera.zoomIn(amount) : camera.zoomOut(amount);
}
$('zin').addEventListener('click', () => zoom(1));
$('zout').addEventListener('click', () => zoom(-1));

// ---------- controls ----------
const levelEl = $('level');
const speedEl = $('speed');
const clarityEl = $('clarity');
function setFill(input) {
  input.style.setProperty('--fill', `${((input.value - input.min) / (input.max - input.min)) * 100}%`);
}

function setLevel(v) {
  state.level = Math.min(12, Math.max(0, Number(v)));
  levelEl.value = state.level;
  setFill(levelEl);
  $('level-out').textContent = `+${state.level.toFixed(1)} m`;
  placeWater();
}

function updateVerdict() {
  const big = $('verdict');
  const kicker = $('threshold');
  const marker = $('marker');
  if (state.groundH == null || state.refH == null) return;
  const floodsAt = Math.max(0, state.groundH - state.refH);
  const depth = state.refH + state.level - state.groundH;
  if (depth > 0.02) {
    kicker.textContent = `Floods at +${floodsAt.toFixed(1)} m · water at door`;
    big.textContent = `${depth.toFixed(1)} m deep`;
    big.className = 'card-big wet';
    marker.classList.add('wet');
  } else {
    kicker.textContent = `Floods at +${floodsAt.toFixed(1)} m · dry for now`;
    big.textContent = `${(-depth).toFixed(1)} m to spare`;
    big.className = 'card-big';
    marker.classList.remove('wet');
  }
}

levelEl.addEventListener('input', () => {
  cancelPlay();
  setLevel(levelEl.value);
});
speedEl.addEventListener('input', () => {
  setFill(speedEl);
  $('speed-out').textContent = `${Number(speedEl.value)}×`;
});
clarityEl.addEventListener('input', () => {
  setFill(clarityEl);
  $('clarity-out').textContent = `${clarityEl.value}%`;
  const a = 1 - clarityEl.value / 100;
  waterMaterial.uniforms.baseWaterColor.alpha = a;
  waterMaterial.uniforms.blendColor.alpha = a;
});
[levelEl, speedEl, clarityEl].forEach(setFill);
clarityEl.dispatchEvent(new Event('input'));

function cancelPlay() {
  if (state.playing) state.playing.kill();
  state.playing = null;
  $('play').textContent = 'Simulate rise';
}
$('play').addEventListener('click', () => {
  if (state.playing) return cancelPlay();
  if (state.refH == null) return;
  const from = state.level >= 11.9 ? 0 : state.level;
  const proxy = { v: from };
  $('play').textContent = 'Pause';
  state.playing = gsap.to(proxy, {
    v: 12,
    duration: (((12 - from) / 12) * 14) / Number(speedEl.value),
    ease: 'sine.inOut',
    onUpdate: () => setLevel(proxy.v),
    onComplete: cancelPlay,
  });
});

// scroll over the map = raise / lower the water
let ctaGone = false;
$('globe').addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (state.refH == null) return;
    cancelPlay();
    setLevel(state.level - e.deltaY * 0.006);
    if (!ctaGone) {
      ctaGone = true;
      gsap.to('#cta', { opacity: 0, y: -20, duration: 0.6, ease: 'expo.out' });
    }
  },
  { passive: false },
);

$('angle').addEventListener('click', () => defaultAngle());
$('capture').addEventListener('click', () => {
  scene.render();
  const a = document.createElement('a');
  a.href = viewer.canvas.toDataURL('image/png');
  a.download = `floodsight-${state.level.toFixed(1)}m.png`;
  a.click();
  gsap.fromTo('.frame', { outline: '6px solid #e2ffcc' }, { outline: '0px solid #e2ffcc', duration: 0.5 });
});

// ---------- live margin notes ----------
const toWindow = (Cesium.SceneTransforms.worldToWindowCoordinates || Cesium.SceneTransforms.wgs84ToWindowCoordinates).bind(Cesium.SceneTransforms);
const fmtCoord = (lat, lon) =>
  `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} | ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;

setInterval(() => {
  $('clock').textContent = `${new Date().toISOString().slice(11, 19)} UTC`;
}, 1000);

let lastScale = 0;
scene.postRender.addEventListener(() => {
  // marker
  const m = $('marker');
  if (state.center && state.groundH != null) {
    const c = Cesium.Cartographic.fromCartesian(state.center);
    const p = toWindow(scene, Cesium.Cartesian3.fromRadians(c.longitude, c.latitude, state.groundH + 2));
    if (p) {
      m.hidden = false;
      m.style.transform = `translate(${p.x}px, ${p.y}px)`;
    } else m.hidden = true;
  }
  // scale bar (throttled)
  const now = performance.now();
  if (now - lastScale < 250) return;
  lastScale = now;
  const target = state.center || Cesium.Cartesian3.fromDegrees(PRESETS.toronto.lon, PRESETS.toronto.lat, 0);
  const mppBuffer = camera.getPixelSize(new Cesium.BoundingSphere(target, 1), scene.drawingBufferWidth, scene.drawingBufferHeight);
  const mppCss = mppBuffer * (scene.drawingBufferWidth / viewer.canvas.clientWidth);
  const raw = mppCss * 90;
  const nice = [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((n) => n >= raw * 0.6) || 5000;
  $('scale-bar').style.width = `${Math.min(140, nice / mppCss)}px`;
  $('scale-txt').textContent = nice >= 1000 ? `${nice / 1000} km | ${(nice / 1609).toFixed(1)} mi` : `${nice} m | ${Math.round(nice * 3.281)} ft`;
});

let tilesBusy = true;
tileset?.loadProgress.addEventListener((pending, processing) => {
  tilesBusy = pending + processing > 0;
});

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitTiles(maxMs) {
  const t0 = performance.now();
  await sleep(400);
  while (tilesBusy && performance.now() - t0 < maxMs) await sleep(150);
}

// ---------- go to a place ----------
async function goTo(name, lat, lon, presetKey) {
  if (state.busy) return;
  state.busy = true;
  $('search-status').textContent = '';
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.preset === presetKey));
  stopOrbit();
  cancelPlay();
  state.center = Cesium.Cartesian3.fromDegrees(lon, lat, 0);
  state.groundH = state.refH = null;
  $('marker').hidden = true;
  $('card-place').textContent = name;
  $('threshold').textContent = 'Surveying…';
  $('verdict').textContent = '—';
  $('verdict').className = 'card-big';
  $('coords').textContent = fmtCoord(lat, lon);
  buildWater(lat, lon);
  setLevel(0);
  gsap.to('#cta', { opacity: 0, duration: 0.4 });

  showLoader();
  defaultAngle(3.2);
  try {
    await sleep(3300);
    await waitTiles(6000);
    loaderStep(0);
    // bare-earth ground at the address (median of a tiny 3x3 patch)
    state.groundH = quantile(await sampleHeights(lat, lon, 0.00008, 3), 0.5);
    loaderStep(1);
    // local water = 5th percentile across ~2.6 km (river / lake / sea surface)
    state.refH = quantile(await sampleHeights(lat, lon, 0.012, 13), 0.05);
    loaderStep(2);
    if (state.groundH == null || state.refH == null) throw new Error('no heights here');
    placeWater();
    loaderStep(3);
    await sleep(350);
    loaderStep(4);
    await sleep(500);
    hideLoader();
    ctaGone = false;
    $('cta').textContent = 'Scroll to raise the water';
    gsap.fromTo('#cta', { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 1, delay: 0.5, ease: 'expo.out' });
  } catch (e) {
    console.error(e);
    hideLoader();
    $('threshold').textContent = 'No 3D survey here yet';
    $('verdict').textContent = 'Try a city';
  } finally {
    state.busy = false;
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

// opening state: slow orbit over Toronto
startOrbit(PRESETS.toronto.lat, PRESETS.toronto.lon);
gsap.from(['.kicker', '.search', '.nav-item', '.legend li', '.controls', '.side-foot'], { y: 18, opacity: 0, duration: 1.1, ease: 'expo.out', stagger: 0.05, delay: 0.2 });
gsap.from(['.wordmark', '.cta'], { opacity: 0, y: 24, duration: 1.4, ease: 'expo.out', stagger: 0.15, delay: 0.6 });
