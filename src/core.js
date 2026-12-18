// Shared 3D scene, place state and small helpers used by every hazard mode.
export const Cesium = window.Cesium;
export const $ = (id) => document.getElementById(id);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const token = import.meta.env.VITE_CESIUM_ION_TOKEN;
if (!token) {
  $('search-status').textContent = 'Missing VITE_CESIUM_ION_TOKEN in .env.local';
  throw new Error('Missing Cesium ion token');
}
Cesium.Ion.defaultAccessToken = token;

export const viewer = new Cesium.Viewer('globe', {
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
export const scene = viewer.scene;
export const camera = viewer.camera;
scene.globe.show = false;
scene.backgroundColor = Cesium.Color.fromCssColorString('#c9cfc9');
scene.skyAtmosphere.show = true;
scene.fog.enabled = true;
scene.fog.density = 0.00022;
viewer.resolutionScale = Math.min(window.devicePixelRatio, 1.5);
if (import.meta.env.DEV) Object.assign(window, { __scene: scene, __viewer: viewer });

export let tileset = null;
try {
  // we geocode with the Google provider (main.js), as the tiles' terms require
  tileset = await Cesium.createGooglePhotorealistic3DTileset({ onlyUsingWithGoogleGeocoder: true });
  scene.primitives.add(tileset);
} catch (err) {
  console.error(err);
  $('search-status').textContent = 'Could not load photoreal 3D tiles — check the token.';
}

// ---------- the chosen place ----------
export const place = {
  ready: false,
  name: null,
  lat: null,
  lon: null,
  center: null, // Cartesian3 on the ellipsoid
  groundH: null, // bare-earth ellipsoid height at the address
  refH: null, // local water level (ellipsoid height)
  enu: null, // east-north-up frame at the ground under the address
};
if (import.meta.env.DEV) window.__place = place;

/** A point `east`/`north`/`up` metres from the ground under the address. */
export function enuPoint(east, north, up = 0) {
  return Cesium.Matrix4.multiplyByPoint(place.enu, new Cesium.Cartesian3(east, north, up), new Cesium.Cartesian3());
}
/** Unit vector (east, north) for a compass bearing in degrees. */
export function dirOf(deg) {
  const r = Cesium.Math.toRadians(deg);
  return { e: Math.sin(r), n: Math.cos(r) };
}
export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const t = Cesium.Math.toRadians;
  const a = Math.sin(t(lat2 - lat1) / 2) ** 2 + Math.cos(t(lat1)) * Math.cos(t(lat2)) * Math.sin(t(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
export function bearingDeg(lat1, lon1, lat2, lon2) {
  const t = Cesium.Math.toRadians;
  const y = Math.sin(t(lon2 - lon1)) * Math.cos(t(lat2));
  const x = Math.cos(t(lat1)) * Math.sin(t(lat2)) - Math.sin(t(lat1)) * Math.cos(t(lat2)) * Math.cos(t(lon2 - lon1));
  return (Cesium.Math.toDegrees(Math.atan2(y, x)) + 360) % 360;
}
export const compass = (deg) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];

// ---------- camera ----------
export function flyAround(heading, pitch = -30, range = 1250, duration = 2.4) {
  if (!place.center) return;
  camera.flyToBoundingSphere(new Cesium.BoundingSphere(enuPoint(0, 0, 0), 60), {
    offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(heading), Cesium.Math.toRadians(pitch), range),
    duration,
    maximumHeight: 6000,
    easingFunction: Cesium.EasingFunction.QUINTIC_IN_OUT,
  });
}

// camera shake (earthquakes, tornado passing): small random moves undone next frame
let shakeFx = null;
let lastShake = { x: 0, y: 0 };
export function shake(amp, seconds) {
  shakeFx = { amp, seconds, t0: performance.now() };
}
scene.preRender.addEventListener(() => {
  camera.move(camera.right, -lastShake.x);
  camera.move(camera.up, -lastShake.y);
  lastShake = { x: 0, y: 0 };
  if (!shakeFx) return;
  const t = (performance.now() - shakeFx.t0) / 1000;
  if (t > shakeFx.seconds) return (shakeFx = null);
  const a = shakeFx.amp * (1 - t / shakeFx.seconds) ** 1.5;
  lastShake = { x: (Math.random() * 2 - 1) * a, y: (Math.random() * 2 - 1) * a * 0.6 };
  camera.move(camera.right, lastShake.x);
  camera.move(camera.up, lastShake.y);
});

// ---------- UI helpers ----------
export function setFill(input) {
  input.style.setProperty('--fill', `${((input.value - input.min) / (input.max - input.min)) * 100}%`);
}

/**
 * The address card. gauge = { labels: [...], on: index | -1, hot: bool, mark: index | -1 }
 */
export function setCard({ kicker, big, hot = false, gauge = null }) {
  $('threshold').textContent = kicker;
  const b = $('verdict');
  b.textContent = big;
  b.className = `card-big${hot ? ' wet' : ''}`;
  $('marker').classList.toggle('wet', hot);
  const g = $('gauge');
  if (!gauge) return (g.innerHTML = '');
  const segs = gauge.labels
    .map((_, i) => {
      const cls = [i <= gauge.on ? 'on' : '', i === gauge.mark ? 'mark' : '', gauge.hot && i <= gauge.on ? 'hot' : ''].join(' ');
      return `<i class="${cls}"></i>`;
    })
    .join('');
  const labels = gauge.labels.map((l, i) => `<span class="${i === gauge.on ? 'cur' : ''}">${l}</span>`).join('');
  g.innerHTML = `<div class="gauge-bar">${segs}</div><div class="gauge-scale">${labels}</div>`;
}
export function cardNoPlace() {
  setCard({ kicker: 'No address yet', big: 'Choose a place' });
}

/** Little glowing dot texture for particles and wavefront curtains. */
export function gradientCanvas(color, { vertical = false, size = 64 } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = vertical ? g.createLinearGradient(0, size, 0, 0) : g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, color);
  grad.addColorStop(vertical ? 0.35 : 0.4, color.replace(/[\d.]+\)$/, '0.45)'));
  grad.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}
