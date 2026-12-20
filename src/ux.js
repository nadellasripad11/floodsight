// Simulator polish: smooth camera moves around the address, a compass, an address pin
// that stays findable off screen, per-mode legends, and a "what changed" strip.
import { gsap } from 'gsap';
import { Cesium, scene, camera, viewer, $, place, enuPoint, flyAround } from './core.js';

// ---------- camera feel ----------
const ssc = scene.screenSpaceCameraController;
Object.assign(ssc, {
  minimumZoomDistance: 35,
  maximumZoomDistance: 15000,
  inertiaSpin: 0.93,
  inertiaTranslate: 0.93,
  inertiaZoom: 0.86,
});

const camTween = { v: 0 };
const heightAbove = () => Cesium.Cartographic.fromCartesian(camera.position).height - (place.groundH ?? 0);
const rangeToAddress = () => (place.enu ? Cesium.Cartesian3.distance(camera.position, enuPoint(0, 0, 0)) : heightAbove());

/** Eased zoom toward (dir > 0) or away from the view centre. */
export function smoothZoom(dir) {
  const h = Math.max(40, heightAbove());
  const total = dir > 0 ? Math.max(0, Math.min(h * 0.42, h - 45)) : h * 0.6;
  let done = 0;
  gsap.killTweensOf(camTween);
  camTween.v = 0;
  gsap.to(camTween, {
    v: 1,
    duration: 0.55,
    ease: 'power3.out',
    onUpdate: () => {
      const d = camTween.v * total - done;
      done += d;
      dir > 0 ? camera.zoomIn(d) : camera.zoomOut(d);
    },
  });
}

/** Orbit (right, degrees) and tilt (up, degrees) around the address, eased. */
export function orbitBy(right, up = 0, duration = 0.6) {
  if (!place.enu) return;
  const p = { v: 0 };
  let done = 0;
  gsap.to(p, {
    v: 1,
    duration,
    ease: 'power2.inOut',
    onUpdate: () => {
      const d = p.v - done;
      done = p.v;
      camera.lookAtTransform(place.enu);
      camera.rotateRight(Cesium.Math.toRadians(right * d));
      if (up) {
        camera.rotateUp(Cesium.Math.toRadians(up * d));
        const pitch = Cesium.Math.toDegrees(camera.pitch);
        if (pitch > -6 || pitch < -88) camera.rotateUp(-Cesium.Math.toRadians(up * d)); // keep it between level and straight down
      }
      camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    },
  });
}

/** Face north, keeping the current tilt and distance. */
export function faceNorth() {
  if (!place.enu) return;
  flyAround(0, Math.min(-8, Cesium.Math.toDegrees(camera.pitch)), Math.min(6000, rangeToAddress()), 1.1);
}

// compass needle follows the camera heading
const needle = $('compass-needle');
scene.postRender.addEventListener(() => {
  needle.style.transform = `rotate(${(-Cesium.Math.toDegrees(camera.heading)).toFixed(1)}deg)`;
});

// ---------- the address: a ring on the ground plus a pin with a live readout ----------
// created on first use: an ellipse needs a real centre before Cesium builds it
let ring = null;
export function showRing(on) {
  if (!place.ready) return ring && (ring.show = false);
  const pos = Cesium.Cartesian3.fromDegrees(place.lon, place.lat, place.groundH);
  if (!ring)
    ring = viewer.entities.add({
      position: pos,
      ellipse: {
        semiMajorAxis: 22,
        semiMinorAxis: 22,
        classificationType: Cesium.ClassificationType.CESIUM_3D_TILE,
        material: Cesium.Color.fromCssColorString('#e2ffcc').withAlpha(0.55),
      },
    });
  ring.position = pos;
  ring.show = on;
}

const toWindow = (Cesium.SceneTransforms.worldToWindowCoordinates || Cesium.SceneTransforms.wgs84ToWindowCoordinates).bind(Cesium.SceneTransforms);
const marker = $('marker');
const off = $('offpin');
const tmp = new Cesium.Cartesian3();
/** Called every frame while the simulator is on screen. */
export function updatePin(visible) {
  if (!visible || !place.ready) {
    marker.hidden = true;
    off.hidden = true;
    return;
  }
  const target = Cesium.Cartesian3.fromDegrees(place.lon, place.lat, place.groundH + 2);
  const p = toWindow(scene, target);
  const w = viewer.canvas.clientWidth;
  const h = viewer.canvas.clientHeight;
  const v = Cesium.Cartesian3.subtract(target, camera.position, tmp);
  const ahead = Cesium.Cartesian3.dot(v, camera.direction) > 0;
  const inside = p && ahead && p.x > 30 && p.x < w - 30 && p.y > 70 && p.y < h - 20;
  marker.hidden = !inside;
  off.hidden = inside;
  if (inside) {
    marker.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
    return;
  }
  // off screen: an arrow on the frame edge pointing at the address
  const x = Cesium.Cartesian3.dot(v, camera.right);
  const y = Cesium.Cartesian3.dot(v, camera.up);
  const a = Math.atan2(-y, x);
  const cx = w / 2, cy = h / 2;
  const k = Math.min((cx - 70) / Math.max(1e-6, Math.abs(Math.cos(a))), (cy - 40) / Math.max(1e-6, Math.abs(Math.sin(a))));
  off.style.transform = `translate(${(cx + Math.cos(a) * k).toFixed(1)}px, ${(cy + Math.sin(a) * k).toFixed(1)}px)`;
  off.querySelector('i').style.transform = `rotate(${((a * 180) / Math.PI).toFixed(1)}deg)`;
  const km = Cesium.Cartesian3.magnitude(v) / 1000;
  $('offpin-dist').textContent = km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

// ---------- legends ----------
const LEGENDS = {
  rise: {
    badge: 'Real terrain · bathtub model',
    rows: [
      ['swatch', 'linear-gradient(135deg, #3f6a70, #86b6a6)', 'Floodwater at the set level'],
      ['pin', '', 'Your address · door'],
      ['swatch hot', '#ff8a5c', 'Card turns orange when water reaches the door'],
    ],
  },
  rain: {
    badge: 'Real terrain · rain-on-grid model',
    ramp: { from: 'rgb(41,133,219)', to: 'rgb(5,41,128)', labels: ['8 cm', '1 m', '3 m+'] },
    rows: [
      ['pin', '', 'Your address · depth at the door'],
      ['note', '', 'Shown where water stands 8 cm or deeper'],
    ],
  },
  tornado: {
    badge: 'What-if scenario',
    rows: [
      ['dash', '#e2ffcc', 'Track · funnel moves this way'],
      ['swatch', 'rgba(255,176,112,0.75)', 'Damage path (width you set)'],
      ['swatch', 'rgba(255,107,74,0.9)', 'Violent core'],
      ['pin', '', 'Your address'],
    ],
  },
  quake: {
    badge: 'Real USGS data',
    rows: [
      ['line', 'rgb(226,255,204)', 'P-wave · fast, weaker'],
      ['line', 'rgb(255,120,70)', 'S-wave · slower, strong shaking'],
      ['arrow', '', 'Direction to the epicentre'],
      ['pin', '', 'Your address'],
    ],
  },
};
const legendEl = $('legend');
let legendKey = null;
export function setLegend(key) {
  if (key === legendKey) return;
  legendKey = key;
  const L = LEGENDS[key];
  if (!L) return (legendEl.hidden = true);
  const ramp = L.ramp
    ? `<div class="lg-ramp" style="background:linear-gradient(90deg, ${L.ramp.from}, ${L.ramp.to})"></div><div class="lg-ramp-scale">${L.ramp.labels.map((l) => `<span>${l}</span>`).join('')}</div>`
    : '';
  const rows = L.rows
    .map(([kind, color, text]) => {
      const key = kind.split(' ')[0];
      const style = color ? ` style="--c:${color}"` : '';
      return `<li><i class="lg-${key}${kind.includes('hot') ? ' hot' : ''}"${style}></i><span>${text}</span></li>`;
    })
    .join('');
  legendEl.innerHTML = `<p class="lg-badge">${L.badge}</p>${ramp}<ul>${rows}</ul>`;
  legendEl.hidden = false;
  gsap.fromTo(legendEl, { opacity: 0, y: -8 }, { opacity: 1, y: 0, duration: 0.6, ease: 'expo.out' });
}

// ---------- "what changed" strip: control → new value, and the result before → after ----------
const strip = $('change');
let hideStrip = null;
export function announceChange(label, value, before, after, hot) {
  const result = before && before !== after ? `${before} <em>→</em> <b class="${hot ? 'hot' : ''}">${after}</b>` : `<b class="${hot ? 'hot' : ''}">${after}</b>`;
  strip.innerHTML = `<span>${label} <b>${value}</b></span><span>${result}</span>`;
  strip.hidden = false;
  gsap.killTweensOf(strip);
  gsap.fromTo(strip, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.45, ease: 'expo.out' });
  clearTimeout(hideStrip);
  hideStrip = setTimeout(() => gsap.to(strip, { opacity: 0, y: 6, duration: 0.5, ease: 'power2.in', onComplete: () => (strip.hidden = true) }), 2800);
  gsap.fromTo('#verdict', { scale: 1.12, color: '#e2ffcc' }, { scale: 1, clearProps: 'color', duration: 0.6, ease: 'back.out(2)' });
}
