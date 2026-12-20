// FLOOD: a flat "bathtub" water sheet lifted above the local water level.
import { gsap } from 'gsap';
import { Cesium, scene, $, place, setFill, setCard, flyAround, compass } from './core.js';
import { setLegend } from './ux.js';
import { loadGrid, simulate, readout, buildLayer, dropLayer, setLayerVisible, paint, damageUSD, fmtUSD, N } from './rain.js';

const levelEl = $('level');
const speedEl = $('speed');
const clarityEl = $('clarity');
const HALF_SIZE_DEG = 0.03; // water sheet ~3 km each way

const S = { level: 0, playing: null, active: true, max: 12, mode: 'rise' };
const R = { grid: null, loading: null, run: null, key: '', t: 1, w: new Float32Array(N * N), dirty: true };
const homeEl = $('home');
const sqft = () => Number(homeEl.value);
const damageNote = (depth) => (depth > 0.02 ? `≈ ${fmtUSD(damageUSD(depth, sqft()))} damage · ${sqft().toLocaleString()} ft² home` : '');
const wheelLevel = { v: 0, to: 0 };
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

function build() {
  if (water) scene.primitives.remove(water);
  const { lat, lon } = place;
  waterBase = Cesium.Cartesian3.fromDegrees(lon, lat, 0);
  water = new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({
      geometry: new Cesium.RectangleGeometry({
        rectangle: Cesium.Rectangle.fromDegrees(lon - HALF_SIZE_DEG, lat - HALF_SIZE_DEG, lon + HALF_SIZE_DEG, lat + HALF_SIZE_DEG),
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

// lift the sheet along the local surface normal instead of rebuilding it
function placeWater() {
  if (!water || place.refH == null) return;
  const normal = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(waterBase, new Cesium.Cartesian3());
  water.modelMatrix = Cesium.Matrix4.fromTranslation(Cesium.Cartesian3.multiplyByScalar(normal, place.refH + S.level, new Cesium.Cartesian3()));
  water.show = S.active && S.mode === 'rise' && S.level > 0.02;
  render();
}

function render() {
  if (!S.active || !place.ready) return;
  if (S.mode === 'rain') return renderRain();
  const floodsAt = Math.max(0, place.groundH - place.refH);
  const depth = place.refH + S.level - place.groundH;
  const step = S.max / 12;
  const gauge = {
    labels: Array.from({ length: 13 }, (_, i) => (i % 2 ? '' : `${Math.round(i * step)}${i === 12 ? ' m' : ''}`)),
    on: S.level > 0.02 ? Math.floor(S.level / step) : -1,
    mark: Math.min(12, Math.round(floodsAt / step)),
    hot: depth > 0.02,
  };
  if (depth > 0.02) {
    setCard({ kicker: `Floods at +${floodsAt.toFixed(1)} m · water at door`, big: `${depth.toFixed(1)} m deep`, hot: true, gauge, note: damageNote(depth) });
  } else {
    setCard({ kicker: `Floods at +${floodsAt.toFixed(1)} m · dry for now`, big: `${Math.max(0, -depth).toFixed(1)} m to spare`, gauge });
  }
}

function setLevel(v) {
  S.level = Math.min(S.max, Math.max(0, Number(v)));
  levelEl.value = S.level;
  setFill(levelEl);
  $('level-out').textContent = `+${S.level.toFixed(1)} m`;
  placeWater();
}

function cancelPlay() {
  if (S.playing) S.playing.kill();
  S.playing = null;
  $('play').textContent = playLabel();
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

// ---------- rainstorm ----------
const rainEls = ['rain', 'hours', 'drains'].map($);
const params = () => ({ rate: Number(rainEls[0].value), hours: Number(rainEls[1].value), drains: Number(rainEls[2].value) });
function syncRainLabels() {
  const p = params();
  $('rain-out').textContent = `${p.rate} mm/h`;
  $('hours-out').textContent = `${p.hours} h`;
  $('drains-out').textContent = `${p.drains} mm/h`;
  $('home-out').textContent = `${sqft().toLocaleString()} ft²`;
  [...rainEls, homeEl].forEach(setFill);
}
async function ensureGrid() {
  if (R.grid) return R.grid;
  if (!R.loading) {
    const forPlace = place.name;
    setCard({ kicker: 'Rainstorm · bare-earth survey', big: 'Mapping low spots…' });
    R.loading = loadGrid(place.lat, place.lon).then((g) => {
      if (place.name !== forPlace) return null;
      R.grid = g;
      buildLayer(g);
      return g;
    });
  }
  return R.loading;
}
/** (Re)run the model if the storm settings changed. */
function ensureRun() {
  const key = JSON.stringify(params());
  if (!R.run || R.key !== key) {
    R.run = simulate(R.grid, params());
    R.key = key;
  }
  return R.run;
}
/** Show the storm at fraction t (0..1) of the simulated time. */
function showAt(t) {
  R.t = t;
  const run = R.run;
  const x = t * (run.snaps.length - 1);
  const a = Math.floor(x), b = Math.min(run.snaps.length - 1, a + 1), f = x - a;
  const A = run.snaps[a], B = run.snaps[b];
  for (let k = 0; k < R.w.length; k++) R.w[k] = A[k] + (B[k] - A[k]) * f;
  R.dirty = !paint(R.w);
  render();
}
function renderRain() {
  const p = params();
  const kicker = `${p.rate} mm/h · ${p.hours} h · drains ${p.drains}`;
  if (!R.grid || !R.run) return setCard({ kicker, big: R.grid ? 'Ready · run the storm' : 'Mapping low spots…' });
  const r = readout(R.grid, R.w);
  const minute = R.t * R.run.total;
  const clock = minute <= R.run.rainMinutes ? `raining · ${(minute / 60).toFixed(1)} h` : `rain stopped · +${Math.round(minute - R.run.rainMinutes)} min`;
  const gauge = {
    labels: Array.from({ length: 13 }, (_, i) => (i % 4 ? '' : `${i / 4}${i === 12 ? ' m' : ''}`)),
    on: r.door >= 0.05 ? Math.min(12, Math.floor(r.door / 0.25)) : -1,
    mark: -1,
    hot: r.door >= 0.05,
  };
  const note = r.door >= 0.05
    ? damageNote(r.door)
    : r.deep >= 0.15 ? `Deepest pool ${r.deep.toFixed(1)} m · ${Math.round(r.deepDist / 10) * 10} m ${compass(r.deepBearing)}` : 'No standing water yet';
  setCard({ kicker: `${kicker} · ${clock}`, big: r.door >= 0.05 ? `${r.door.toFixed(1)} m at door` : 'Dry at door', hot: r.door >= 0.05, gauge, note });
}
async function rainSettingsChanged() {
  syncRainLabels();
  if (S.mode !== 'rain' || !place.ready) return render();
  cancelPlay();
  if (!(await ensureGrid())) return;
  ensureRun();
  showAt(R.run.rainMinutes / R.run.total); // peak: the moment the rain stops
}
rainEls.forEach((el) => el.addEventListener('input', rainSettingsChanged));
// let go of a storm slider: replay the storm quickly up to its peak so you see the water spread
rainEls.forEach((el) =>
  el.addEventListener('change', async () => {
    if (S.mode !== 'rain' || !place.ready || !(await ensureGrid())) return;
    cancelPlay();
    ensureRun();
    const peak = R.run.rainMinutes / R.run.total;
    const proxy = { t: 0 };
    S.playing = gsap.to(proxy, { t: peak, duration: 1.6, ease: 'power2.out', onUpdate: () => showAt(proxy.t), onComplete: () => (S.playing = null) });
  }),
);
// the water layer becomes drawable a frame after it is built: paint whatever was waiting
scene.postRender.addEventListener(() => {
  if (R.dirty && R.run && S.mode === 'rain') R.dirty = !paint(R.w);
});
homeEl.addEventListener('input', () => (syncRainLabels(), render()));
syncRainLabels();

function setMode(mode) {
  if (S.mode === mode) return;
  cancelPlay();
  S.mode = mode;
  document.querySelectorAll('[data-fmode]').forEach((b) => b.classList.toggle('active', b.dataset.fmode === mode));
  document.querySelectorAll('.fm-rise').forEach((el) => (el.hidden = mode !== 'rise'));
  document.querySelectorAll('.fm-rain').forEach((el) => (el.hidden = mode !== 'rain'));
  $('play').textContent = playLabel();
  const cta = $('cta');
  if (cta) cta.textContent = flood.cta;
  applyVisibility();
  if (S.active) setLegend(mode);
  if (mode === 'rain' && place.ready) {
    render();
    ensureGrid().then((g) => {
      if (!g || S.mode !== 'rain') return;
      if (R.run) showAt(R.t);
      else render();
    });
  } else render();
}
document.querySelectorAll('[data-fmode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.fmode)));
const playLabel = () => (S.mode === 'rain' ? 'Run the storm' : 'Simulate rise');

function applyVisibility() {
  if (water) water.show = S.active && S.mode === 'rise' && S.level > 0.02;
  setLayerVisible(S.active && S.mode === 'rain');
}

$('play').addEventListener('click', async () => {
  if (S.playing) return cancelPlay();
  if (!place.ready) return;
  if (S.mode === 'rain') {
    if (!(await ensureGrid())) return;
    ensureRun();
    const proxy = { t: 0 };
    $('play').textContent = 'Pause';
    S.playing = gsap.to(proxy, {
      t: 1,
      duration: 16 / Number(speedEl.value),
      ease: 'none',
      onUpdate: () => showAt(proxy.t),
      onComplete: cancelPlay,
    });
    return;
  }
  const from = S.level >= S.max - 0.1 ? 0 : S.level;
  const proxy = { v: from };
  $('play').textContent = 'Pause';
  S.playing = gsap.to(proxy, {
    v: S.max,
    duration: (((S.max - from) / S.max) * 14) / Number(speedEl.value),
    ease: 'sine.inOut',
    onUpdate: () => setLevel(proxy.v),
    onComplete: cancelPlay,
  });
});

export const flood = {
  id: 'flood',
  get cta() {
    if (S.mode === 'rain') return 'Set the storm · run it';
    return matchMedia('(pointer: coarse)').matches ? 'Slide to raise the water' : 'Scroll to raise the water';
  },
  setMode,
  get mode() { return S.mode; },
  zoomWithWheel: false,
  view: (d) => flyAround(28, -30, 1250, d),
  captureName: () => (S.mode === 'rain' ? `rain-${params().rate}mmh-${params().hours}h` : `flood-${S.level.toFixed(1)}m`),
  onPlace() {
    cancelPlay();
    // the slider always reaches past the door: 12 m, or more for high ground
    S.max = Math.max(12, Math.ceil((place.groundH - place.refH + 3) / 6) * 6);
    levelEl.max = S.max;
    build();
    setLevel(0);
    dropLayer();
    Object.assign(R, { grid: null, loading: null, run: null, key: '', t: 1 });
    R.w.fill(0);
    if (S.mode === 'rain' && S.active) ensureGrid().then(() => render());
  },
  activate() {
    S.active = true;
    placeWater();
    applyVisibility();
    if (S.mode === 'rain') ensureGrid().then(() => (R.run ? showAt(R.t) : render()));
    render();
  },
  deactivate() {
    S.active = false;
    cancelPlay();
    if (water) water.show = false;
    setLayerVisible(false);
  },
  wheel(deltaY) {
    if (!place.ready || S.mode === 'rain') return false;
    cancelPlay();
    // ease toward the wheel's target instead of jumping, so the water glides
    if (!gsap.isTweening(wheelLevel)) wheelLevel.v = wheelLevel.to = S.level;
    wheelLevel.to = Math.min(S.max, Math.max(0, wheelLevel.to - deltaY * 0.006));
    gsap.to(wheelLevel, { v: wheelLevel.to, duration: 0.45, ease: 'power2.out', overwrite: true, onUpdate: () => setLevel(wheelLevel.v) });
    return true;
  },
};
