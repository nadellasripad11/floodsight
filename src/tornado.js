// TORNADO: a what-if scenario. You set the EF rating, track and how close it passes;
// a funnel crosses the photoreal city and paints its damage path onto the buildings.
import { gsap } from 'gsap';
import { Cesium, viewer, scene, $, place, setFill, setCard, enuPoint, dirOf, compass, flyAround, shake, gradientCanvas } from './core.js';

// Enhanced Fujita scale: 3-second gust ranges are the official NWS EF scale.
// Path widths are illustrative defaults (Canada's Northern Tornadoes Project reports
// ~250 m average, ~400 m for EF2+); the width slider lets you set your own.
const EF = [
  { mph: '65–85', width: 100, desc: 'Light damage' },
  { mph: '86–110', width: 200, desc: 'Moderate damage' },
  { mph: '111–135', width: 350, desc: 'Considerable damage' },
  { mph: '136–165', width: 500, desc: 'Severe damage' },
  { mph: '166–200', width: 700, desc: 'Devastating damage' },
  { mph: '200+', width: 1000, desc: 'Incredible damage' },
];
const TRACK = 7000; // metres of track drawn, centred on the address's nearest approach
const CORE = 0.35; // fraction of the width that is the violent core

const efEl = $('ef');
const headEl = $('heading');
const offEl = $('offset');
const widthEl = $('width');
let widthTouched = false;

const S = { active: false, running: null, s: null, segs: [], lastSeg: null };

// ---------- geometry ----------
const ef = () => Number(efEl.value);
const heading = () => Number(headEl.value);
const offset = () => Number(offEl.value);
const width = () => Number(widthEl.value);
function trackPoint(s) {
  const d = dirOf(heading());
  const p = dirOf(heading() + 90); // right of travel
  return { e: p.e * offset() + d.e * s, n: p.n * offset() + d.n * s };
}
const funnelLen = () => 700 + 140 * ef();
const topR = () => 120 + width() * 0.45;
const botR = () => 12 + width() * 0.07;

// ---------- entities ----------
const ents = viewer.entities;
const preview = ents.add({
  show: false,
  polyline: {
    positions: [],
    clampToGround: true,
    classificationType: Cesium.ClassificationType.CESIUM_3D_TILE,
    width: 3,
    material: new Cesium.PolylineDashMaterialProperty({ color: Cesium.Color.fromCssColorString('#e2ffcc'), dashLength: 18 }),
  },
});

const t0 = performance.now();
const posProp = (fn) => (Cesium.CallbackPositionProperty ? new Cesium.CallbackPositionProperty(fn, false) : new Cesium.CallbackProperty(fn, false));
const funnel = ents.add({
  show: false,
  position: posProp(() => {
    if (!place.enu) return undefined;
    const p = trackPoint(S.s ?? -TRACK / 2);
    return enuPoint(p.e, p.n, funnelLen() / 2);
  }),
  cylinder: {
    length: new Cesium.CallbackProperty(funnelLen, false),
    topRadius: new Cesium.CallbackProperty(topR, false),
    bottomRadius: new Cesium.CallbackProperty(botR, false),
    slices: 96,
    material: new Cesium.StripeMaterialProperty({
      evenColor: Cesium.Color.fromCssColorString('#4f524b').withAlpha(0.5),
      oddColor: Cesium.Color.fromCssColorString('#9a9b92').withAlpha(0.2),
      repeat: 9,
      orientation: Cesium.StripeOrientation.VERTICAL,
      offset: new Cesium.CallbackProperty(() => ((performance.now() - t0) / 380) % 1, false),
    }),
  },
});
const wallCloud = ents.add({
  show: false,
  position: posProp(() => {
    if (!place.enu) return undefined;
    const p = trackPoint(S.s ?? -TRACK / 2);
    return enuPoint(p.e, p.n, funnelLen());
  }),
  ellipsoid: {
    radii: new Cesium.CallbackProperty(() => new Cesium.Cartesian3(topR() * 2.4, topR() * 2.4, 140), false),
    material: Cesium.Color.fromCssColorString('#3f433b').withAlpha(0.55),
  },
});

const dust = scene.primitives.add(
  new Cesium.ParticleSystem({
    show: false,
    image: gradientCanvas('rgba(110,100,84,0.9)'),
    startColor: Cesium.Color.fromCssColorString('#6e6454').withAlpha(0.75),
    endColor: Cesium.Color.fromCssColorString('#6e6454').withAlpha(0),
    startScale: 1,
    endScale: 4.5,
    minimumParticleLife: 1.2,
    maximumParticleLife: 2.8,
    minimumSpeed: 12,
    maximumSpeed: 48,
    imageSize: new Cesium.Cartesian2(36, 36),
    sizeInMeters: true,
    emissionRate: 140,
    emitter: new Cesium.CircleEmitter(60),
  }),
);
function updateDust() {
  if (!S.active || S.s == null || !place.enu) return;
  const p = trackPoint(S.s);
  dust.modelMatrix = Cesium.Transforms.eastNorthUpToFixedFrame(enuPoint(p.e, p.n, 0));
  dust.emitter = new Cesium.CircleEmitter(botR() * 2.2);
}
scene.preUpdate.addEventListener(updateDust);

function addSwath(s0, s1) {
  const a = trackPoint(s0);
  const b = trackPoint(s1);
  const pos = [enuPoint(a.e, a.n), enuPoint(b.e, b.n)];
  const common = { positions: pos, classificationType: Cesium.ClassificationType.CESIUM_3D_TILE, cornerType: Cesium.CornerType.ROUNDED };
  S.segs.push(
    ents.add({ corridor: { ...common, width: width(), material: Cesium.Color.fromCssColorString('#ffb070').withAlpha(0.36) } }),
    ents.add({ corridor: { ...common, width: width() * CORE, material: Cesium.Color.fromCssColorString('#ff6b4a').withAlpha(0.5) } }),
  );
}
function clearSwath() {
  S.segs.forEach((e) => ents.remove(e));
  S.segs = [];
}

// ---------- outcome at the address ----------
function outcome() {
  const d = Math.abs(offset());
  const half = width() / 2;
  if (d <= half * CORE) return { kind: 'core', level: ef() };
  if (d <= half) return { kind: 'edge', level: Math.max(0, ef() - 1) };
  return { kind: 'miss', miss: Math.round(d - half) };
}
function render() {
  if (!S.active || !place.ready) return;
  const o = outcome();
  const gauge = { labels: ['EF0', 'EF1', 'EF2', 'EF3', 'EF4', 'EF5'], on: o.kind === 'miss' ? -1 : o.level, hot: o.kind !== 'miss', mark: ef() };
  if (o.kind === 'core') setCard({ kicker: `Core of an EF${ef()} · ${EF[ef()].mph} mph gusts`, big: 'Direct hit', hot: true, gauge });
  else if (o.kind === 'edge') setCard({ kicker: `Edge of the path · ~EF${o.level} winds`, big: EF[o.level].desc, hot: true, gauge });
  else setCard({ kicker: `EF${ef()} path · outside the damage`, big: `Missed by ${o.miss} m`, gauge });
}

// ---------- controls ----------
function syncOutputs() {
  [efEl, headEl, offEl, widthEl].forEach(setFill);
  $('ef-out').textContent = `EF${ef()}`;
  $('heading-out').textContent = `${compass(heading())} ${heading()}°`;
  const o = offset();
  $('offset-out').textContent = o === 0 ? 'Over you' : `${Math.abs(o)} m ${compass(heading() + (o > 0 ? 90 : -90))}`;
  $('width-out').textContent = `${width()} m`;
}
function updatePreview() {
  if (!place.enu) return;
  const a = trackPoint(-TRACK / 2);
  const b = trackPoint(TRACK / 2);
  preview.polyline.positions = [enuPoint(a.e, a.n), enuPoint(b.e, b.n)];
  preview.show = S.active;
}
function onControl() {
  if (S.running) stop();
  syncOutputs();
  updatePreview();
  render();
}
efEl.addEventListener('input', () => {
  if (!widthTouched) widthEl.value = EF[ef()].width;
  onControl();
});
widthEl.addEventListener('input', () => {
  widthTouched = true;
  onControl();
});
headEl.addEventListener('input', onControl);
offEl.addEventListener('input', onControl);
syncOutputs();

function stop() {
  if (S.running) S.running.kill();
  S.running = null;
  $('run-tornado').textContent = 'Run tornado';
  funnel.show = wallCloud.show = dust.show = false;
}

$('run-tornado').addEventListener('click', () => {
  if (S.running) return stop();
  if (!place.ready) return;
  clearSwath();
  const proxy = { s: -TRACK / 2 };
  S.s = proxy.s;
  S.lastSeg = proxy.s;
  let passed = false;
  funnel.show = wallCloud.show = dust.show = true;
  $('run-tornado').textContent = 'Stop';
  flyAround(heading() + 90, -24, 3400, 1.6);
  S.running = gsap.to(proxy, {
    s: TRACK / 2,
    duration: 13,
    ease: 'none',
    onUpdate: () => {
      S.s = proxy.s;
      if (S.s - S.lastSeg > 140) {
        addSwath(S.lastSeg, S.s);
        S.lastSeg = S.s;
      }
      if (!passed && S.s >= 0) {
        passed = true;
        const o = outcome();
        if (o.kind !== 'miss') shake(o.kind === 'core' ? 9 : 4, 2.6);
        else if (o.miss < 400) shake(1.5, 1.5);
      }
    },
    onComplete: () => {
      addSwath(S.lastSeg, TRACK / 2);
      S.running = null;
      $('run-tornado').textContent = 'Run again';
      gsap.delayedCall(0.6, () => (funnel.show = wallCloud.show = dust.show = false));
    },
  });
});

export const tornado = {
  id: 'tornado',
  cta: 'Set the storm · run it',
  zoomWithWheel: true,
  view: (d) => flyAround(heading() + 90, -26, 3000, d),
  captureName: () => `tornado-EF${ef()}`,
  onPlace() {
    stop();
    clearSwath();
    S.s = null;
    updatePreview();
  },
  activate() {
    S.active = true;
    preview.show = !!place.enu;
    updatePreview();
    render();
  },
  deactivate() {
    S.active = false;
    stop();
    clearSwath();
    preview.show = false;
  },
};
