// TORNADO: a what-if scenario. You set the EF rating, track and how close it passes;
// a funnel crosses the photoreal city and paints its damage path onto the buildings.
import { gsap } from 'gsap';
import { Cesium, viewer, scene, $, place, setFill, setCard, enuPoint, dirOf, compass, flyAround, shake, screenShake, stopShake } from './core.js';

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
const TRACK = 6000; // metres of track drawn, centred on the address's nearest approach
const RUN = 20; // seconds to cross it: ~20x time-lapse of a typical 15 m/s forward speed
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

// path preview: the damage corridor and its core, on the ground, before the run
const corridor = (w, color) =>
  ents.add({
    show: false,
    corridor: { positions: [], width: w, classificationType: Cesium.ClassificationType.CESIUM_3D_TILE, material: Cesium.Color.fromCssColorString(color) },
  });
const band = corridor(500, 'rgba(255,176,112,0.22)');
const core = corridor(175, 'rgba(255,107,74,0.3)');

// ---------- the storm: ~1,500 soft billboards, simulated every frame ----------
// Condensation funnel (trumpet-shaped, rotating counter-clockwise like a northern-hemisphere
// tornado), a debris cloud at the base, flying debris specks, and a dark rotating wall cloud.
// soft smoke sprite: a smooth falloff with a little lumpy noise (no cartoon cauliflower edges)
function smokeCanvas(seed, lumps = 6, core = 0.95) {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  let r = seed * 7919 + 104729;
  const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  const base = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  base.addColorStop(0, `rgba(255,255,255,${core})`);
  base.addColorStop(0.45, `rgba(255,255,255,${core * 0.55})`);
  base.addColorStop(0.8, `rgba(255,255,255,${core * 0.12})`);
  base.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'destination-out'; // carve soft holes for texture
  for (let i = 0; i < lumps; i++) {
    const x = size * (0.2 + rnd() * 0.6);
    const y = size * (0.2 + rnd() * 0.6);
    const rad = size * (0.08 + rnd() * 0.14);
    const h = g.createRadialGradient(x, y, 0, x, y, rad);
    h.addColorStop(0, `rgba(0,0,0,${0.18 + rnd() * 0.2})`);
    h.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = h;
    g.fillRect(0, 0, size, size);
  }
  return c;
}
const PUFFS = [1, 2, 3, 4].map((k) => smokeCanvas(k));

// ---------- the storm's cloud deck: one wide disc with a rotating fbm cloud texture ----------
function deckCanvas() {
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d');
  const img = g.createImageData(N, N);
  const G = 32;
  const lat = Array.from({ length: (G + 1) * (G + 1) }, () => Math.random());
  const val = (x, y, f) => {
    // tileable value noise on a G-periodic lattice
    const X = (x * f) % G;
    const Y = (y * f) % G;
    const xi = Math.floor(X);
    const yi = Math.floor(Y);
    const tx = X - xi;
    const ty = Y - yi;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const L = (i, j) => lat[(j % G) * (G + 1) + (i % G)];
    const a = L(xi, yi) + (L(xi + 1, yi) - L(xi, yi)) * sx;
    const b = L(xi, yi + 1) + (L(xi + 1, yi + 1) - L(xi, yi + 1)) * sx;
    return a + (b - a) * sy;
  };
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = (x / N) * 4;
      const v = (y / N) * 4;
      const n = 0.5 * val(u, v, 1) + 0.27 * val(u, v, 2) + 0.15 * val(u, v, 4) + 0.08 * val(u, v, 8);
      const k = (y * N + x) * 4;
      const shade = 44 + n * 40;
      img.data[k] = shade;
      img.data[k + 1] = shade + 4;
      img.data[k + 2] = shade;
      img.data[k + 3] = 255 * Math.min(1, 0.55 + Math.max(0, n - 0.3) * 1.2);
    }
  g.putImageData(img, 0, 0);
  return c;
}
const deckMaterial = new Cesium.Material({
  fabric: {
    uniforms: { image: deckCanvas(), angle: 0, fade: 0, rim: 0.11 },
    source: `
      czm_material czm_getMaterial(czm_materialInput materialInput) {
        czm_material m = czm_getDefaultMaterial(materialInput);
        vec2 st = materialInput.st - 0.5;
        float c = cos(angle), s = sin(angle);
        vec2 r = vec2(c * st.x - s * st.y, s * st.x + c * st.y);
        vec4 t = texture(image, fract(r * 3.0 + 0.5));
        float d = length(st) * 2.0;
        m.diffuse = t.rgb;
        m.alpha = t.a * fade * smoothstep(1.0, 1.0 - rim * 4.0, d);
        return m;
      }`,
  },
  translucent: true,
});
// the wide storm deck, plus a smaller lowered wall cloud right above the funnel
let decks = [];
function disc(radius, up) {
  return new Cesium.Primitive({
    geometryInstances: new Cesium.GeometryInstance({
      geometry: new Cesium.EllipseGeometry({
        center: enuPoint(0, 0, 0),
        semiMajorAxis: radius,
        semiMinorAxis: radius,
        height: place.groundH + up,
        vertexFormat: Cesium.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat,
      }),
    }),
    appearance: new Cesium.MaterialAppearance({ material: deckMaterial, translucent: true, faceForward: true, closed: false }),
    asynchronous: false,
    show: false,
  });
}
function buildDeck() {
  decks.forEach((d) => scene.primitives.remove(d));
  decks = [disc(9000, H() + 140), disc(r1() + 700, H() * 0.86)].map((d) => scene.primitives.add(d));
}
const showDecks = (on) => decks.forEach((d) => (d.show = on));
const SPECK = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 8;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(1, 2, 6, 4);
  return c;
})();

// OPAQUE_AND_TRANSLUCENT: its translucent pass does not write depth (TRANSLUCENT does, which blanks the cloud deck behind the sprites)
const bb = scene.primitives.add(new Cesium.BillboardCollection({ blendOption: Cesium.BlendOption.OPAQUE_AND_TRANSLUCENT }));
bb.show = false;
const rand = (a, b) => a + Math.random() * (b - a);
const hex = (h) => Cesium.Color.fromCssColorString(h);
const P = []; // particles: { b, kind, u, th, j, w, size, base alpha }

function addParticles(kind, n, opts) {
  for (let i = 0; i < n; i++) {
    const tone = rand(0.82, 1.12);
    const col = opts.color.clone();
    col.red *= tone;
    col.green *= tone;
    col.blue *= tone;
    col.alpha = 0;
    const b = bb.add({
      image: kind === 'speck' ? SPECK : PUFFS[i % PUFFS.length],
      sizeInMeters: true,
      width: 1,
      height: 1,
      color: col,
      rotation: rand(0, Math.PI * 2),
      position: Cesium.Cartesian3.ZERO,
    });
    P.push({ b, col, tone, kind, u: Math.random(), th: rand(0, Math.PI * 2), j: kind === 'funnel' ? Math.sqrt(Math.random()) * 1.05 : rand(0.7, 1.08), w: rand(0.75, 1.25), size: rand(0.8, 1.25), a: opts.alpha * rand(0.7, 1.15), spin: rand(-0.3, 0.3) });
  }
}
addParticles('funnel', 900, { color: hex('#8a8d86'), alpha: 0.8 });
addParticles('debris', 420, { color: hex('#7d705d'), alpha: 0.55 });
addParticles('speck', 160, { color: hex('#2b2620'), alpha: 0.95 });
// funnel colour by height: dusty at the ground, pale condensation mid-way, merging into the cloud
const FUNNEL_COLS = [hex('#857a69'), hex('#8f928b'), hex('#6f736d'), hex('#41453f')];
function funnelColor(u, tone, out) {
  const t = Math.min(0.999, u) * (FUNNEL_COLS.length - 1);
  const i = Math.floor(t);
  Cesium.Color.lerp(FUNNEL_COLS[i], FUNNEL_COLS[i + 1], t - i, out);
  out.red *= tone;
  out.green *= tone;
  out.blue *= tone;
}

const H = () => 760 + 50 * ef(); // cloud base height (m)
const r0 = () => Math.min(170, Math.max(18, width() * 0.13)); // funnel radius at the ground
const r1 = () => r0() + 70 + width() * 0.12; // funnel radius where it meets the cloud base
const funnelR = (u) => r0() + (r1() - r0()) * u ** 2.4;

const FX = { form: 0, t: 0, last: 0 }; // form: 0 = rope in the sky, 1 = fully touched down
const scratch = new Cesium.Cartesian3();
const local = new Cesium.Cartesian3();
function stepStorm(now) {
  if (!bb.show || !place.enu || S.s == null) return;
  const dt = Math.min(0.05, (now - (FX.last || now)) / 1000);
  FX.last = now;
  FX.t += dt;
  const c = trackPoint(S.s);
  const h = H();
  const vt = 38 + 9 * ef(); // tangential speed at the base (m/s), slowed for the eye
  const reach = 1 - FX.form; // the funnel descends from the cloud as it forms
  for (const p of P) {
    let x;
    let y;
    let z;
    let size;
    let alpha = p.a;
    if (p.kind === 'funnel') {
      p.u += (dt * 30) / h;
      if (p.u > 1) p.u -= 1;
      const r = funnelR(p.u) * p.j;
      p.th += (dt * vt * p.w * (1 - 0.55 * p.u)) / Math.max(r, 8);
      // the funnel snakes: its axis drifts with height
      const sway = 70 * p.u * Math.sin(FX.t * 0.5 + p.u * 2.4);
      const lean = 120 * p.u;
      x = r * Math.cos(p.th) + sway + lean * 0.6;
      y = r * Math.sin(p.th) + sway * 0.4;
      z = p.u * h;
      size = (funnelR(p.u) * 0.8 + 18) * p.size;
      funnelColor(p.u, p.tone, p.col);
      if (p.u < reach) alpha = 0;
      else alpha *= Math.min(1, (p.u - reach) * 8) * (p.u > 0.78 ? Math.max(0, 1 - (p.u - 0.78) / 0.22) : 1); // melt into the cloud
    } else if (p.kind === 'debris') {
      p.u += dt * 0.35 * p.w;
      if (p.u > 1) {
        p.u = 0;
        p.th = rand(0, Math.PI * 2);
      }
      const r = r0() * (1.1 + 2.6 * p.u) + width() * 0.12 * p.u;
      p.th += (dt * vt * 0.8 * p.w) / r;
      x = r * Math.cos(p.th);
      y = r * Math.sin(p.th);
      z = 6 + 140 * p.u ** 1.6 * p.j;
      size = (40 + 110 * p.u) * p.size;
      alpha *= Math.sin(Math.PI * p.u) * FX.form;
    } else if (p.kind === 'speck') {
      p.u += dt * 0.22 * p.w;
      if (p.u > 1) p.u = 0;
      const r = r0() * (0.9 + 1.8 * p.j) + 30 * Math.sin(FX.t * 3 + p.th);
      p.th += (dt * vt * 1.3 * p.w) / r;
      x = r * Math.cos(p.th);
      y = r * Math.sin(p.th);
      z = 10 + 320 * Math.sin(Math.PI * p.u) * p.j;
      size = 5 * p.size;
      alpha *= FX.form;
    }
    p.b.rotation += p.spin * dt;
    local.x = c.e + x;
    local.y = c.n + y;
    local.z = z;
    p.b.position = Cesium.Matrix4.multiplyByPoint(place.enu, local, scratch);
    p.b.width = p.b.height = size;
    p.col.alpha = alpha;
    p.b.color = p.col;
  }
  const shift = Cesium.Matrix4.multiplyByPointAsVector(place.enu, new Cesium.Cartesian3(c.e + 90, c.n, 0), new Cesium.Cartesian3());
  decks.forEach((d) => {
    d.show = true;
    d.modelMatrix = Cesium.Matrix4.fromTranslation(shift, d.modelMatrix);
  });
  deckMaterial.uniforms.angle = FX.t * 0.06;
  deckMaterial.uniforms.fade = Math.min(1, 0.35 + FX.form);
  // the sky darkens as the storm closes on the address
  const d = Math.hypot(c.e, c.n);
  storm(Math.min(0.5, 0.18 + Math.max(0, 1 - d / 3500) * 0.32) * FX.form);
}
scene.preUpdate.addEventListener(() => stepStorm(performance.now()));
const globeEl = $('globe');
function storm(v) {
  globeEl.style.setProperty('--storm', v.toFixed(3));
}

// Damage path: a classification volume that starts just above the local water line, so it
// paints streets, roofs and trees in the path but leaves rivers and lakes alone.
function swathPrim(pos, w, color) {
  return scene.primitives.add(
    new Cesium.ClassificationPrimitive({
      geometryInstances: new Cesium.GeometryInstance({
        geometry: new Cesium.CorridorGeometry({
          positions: pos,
          width: w,
          height: place.refH + 3, // the photoreal water mesh sits up to ~2 m above the measured water line
          extrudedHeight: place.groundH + 700,
          cornerType: Cesium.CornerType.ROUNDED,
          vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
        }),
        attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color) },
      }),
      classificationType: Cesium.ClassificationType.CESIUM_3D_TILE,
      asynchronous: false,
    }),
  );
}
function addSwath(s0, s1) {
  const a = trackPoint(s0);
  const b = trackPoint(s1);
  const pos = [enuPoint(a.e, a.n), enuPoint(b.e, b.n)];
  S.segs.push(swathPrim(pos, width(), hex('#ffb070').withAlpha(0.36)), swathPrim(pos, width() * CORE, hex('#ff6b4a').withAlpha(0.5)));
}
function clearSwath() {
  S.segs.forEach((p) => scene.primitives.remove(p));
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
  const pos = [enuPoint(a.e, a.n), enuPoint(b.e, b.n)];
  preview.polyline.positions = pos;
  preview.show = S.active;
  band.corridor.positions = pos;
  core.corridor.positions = pos;
  band.corridor.width = width();
  core.corridor.width = width() * CORE;
  band.show = core.show = S.active && !S.running && !S.segs.length;
}
function onControl() {
  if (S.running) stop();
  clearSwath(); // a new scenario: show its corridor, not the last run's damage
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

const HUD = $('quake-hud');
function hud(dist) {
  HUD.innerHTML = `<span>EF${ef()} · <b>${EF[ef()].mph}</b> mph</span><span>Funnel <b>${dist < 1000 ? `${Math.round(dist)} m` : `${(dist / 1000).toFixed(1)} km`}</b> away</span><span>Time-lapse 20×</span>`;
}

function stop() {
  if (S.running) stopShake();
  if (S.running) S.running.kill();
  S.running = null;
  gsap.killTweensOf(FX);
  $('run-tornado').textContent = 'Run tornado';
  bb.show = false;
  showDecks(false);
  FX.form = 0;
  storm(0);
  HUD.hidden = true;
}

$('run-tornado').addEventListener('click', () => {
  if (S.running) return stop();
  if (!place.ready) return;
  clearSwath();
  band.show = core.show = false;
  gsap.killTweensOf(FX);
  const proxy = { s: -TRACK / 2 };
  S.s = proxy.s;
  S.lastSeg = proxy.s;
  let passed = false;
  FX.form = 0;
  FX.last = 0;
  buildDeck();
  bb.show = true;
  gsap.to(FX, { form: 1, duration: 2.6, ease: 'power2.out' }); // touch down
  HUD.hidden = false;
  hud(TRACK / 2);
  $('run-tornado').textContent = 'Stop';
  flyAround(heading() + 90, -10, 2600, 1.6);
  S.running = gsap.to(proxy, {
    s: TRACK / 2,
    duration: RUN,
    ease: 'none',
    onUpdate: () => {
      S.s = proxy.s;
      const p = trackPoint(S.s);
      hud(Math.hypot(p.e, p.n));
      if (S.s - S.lastSeg > 120 && FX.form > 0.6) {
        addSwath(S.lastSeg, S.s);
        S.lastSeg = S.s;
      } else if (FX.form <= 0.6) S.lastSeg = S.s;
      if (!passed && S.s >= 0) {
        passed = true;
        const o = outcome();
        if (o.kind === 'core') (screenShake(16, 3.2, { freq: 5, jitter: 0.7 }), shake(6, 2.6));
        else if (o.kind === 'edge') (screenShake(9, 2.6, { freq: 5, jitter: 0.7 }), shake(3, 2));
        else if (o.miss < 500) screenShake(3, 1.8, { freq: 5, jitter: 0.7 });
      }
    },
    onComplete: () => {
      addSwath(S.lastSeg, TRACK / 2);
      S.running = null;
      $('run-tornado').textContent = 'Run again';
      // rope out and lift back into the cloud
      gsap.to(FX, {
        form: 0,
        duration: 2.4,
        ease: 'power1.in',
        onComplete: () => {
          bb.show = false;
          showDecks(false);
          storm(0);
          HUD.hidden = true;
        },
      });
    },
  });
});

export const tornado = {
  id: 'tornado',
  cta: 'Set the storm · run it',
  zoomWithWheel: true,
  view: (d) => flyAround(heading() + 90, -20, 3000, d),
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
    band.show = core.show = false;
  },
};
if (import.meta.env.DEV) window.__tornado = { P, bb, FX, get decks() { return decks; } };
