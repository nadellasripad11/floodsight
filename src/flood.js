// FLOOD: a flat "bathtub" water sheet lifted above the local water level.
import { gsap } from 'gsap';
import { Cesium, scene, $, place, setFill, setCard, flyAround } from './core.js';

const levelEl = $('level');
const speedEl = $('speed');
const clarityEl = $('clarity');
const HALF_SIZE_DEG = 0.03; // water sheet ~3 km each way

const S = { level: 0, playing: null, active: true, max: 12 };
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
  water.show = S.active && S.level > 0.02;
  render();
}

function render() {
  if (!S.active || !place.ready) return;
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
    setCard({ kicker: `Floods at +${floodsAt.toFixed(1)} m · water at door`, big: `${depth.toFixed(1)} m deep`, hot: true, gauge });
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
  $('play').textContent = 'Simulate rise';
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

$('play').addEventListener('click', () => {
  if (S.playing) return cancelPlay();
  if (!place.ready) return;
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
  cta: matchMedia('(pointer: coarse)').matches ? 'Slide to raise the water' : 'Scroll to raise the water',
  zoomWithWheel: false,
  view: (d) => flyAround(28, -30, 1250, d),
  captureName: () => `flood-${S.level.toFixed(1)}m`,
  onPlace() {
    cancelPlay();
    // the slider always reaches past the door: 12 m, or more for high ground
    S.max = Math.max(12, Math.ceil((place.groundH - place.refH + 3) / 6) * 6);
    levelEl.max = S.max;
    build();
    setLevel(0);
  },
  activate() {
    S.active = true;
    placeWater();
    render();
  },
  deactivate() {
    S.active = false;
    cancelPlay();
    if (water) water.show = false;
  },
  wheel(deltaY) {
    if (!place.ready) return false;
    cancelPlay();
    setLevel(S.level - deltaY * 0.006);
    return true;
  },
};
