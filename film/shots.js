// Takes of the FloodSight demo film. Each one sets the real app up (not filmed), then
// builds what happens on camera: build(T, ctx). Times are seconds from the take's first frame.
// vo: [clip, start] places ElevenLabs narration (film/vo/vo.json); captions follow it.

const ADDRESS = 'Harbourfront Centre, Toronto'; // geocodes to 235 Queens Quay W: +0.4 m to the door
const LIVE_URL = 'floodsight.nadellasripad11.workers.dev';

// ---------- helpers ----------
const W = () => innerWidth;
function fly(app, heading, pitch, range, duration) {
  const { Cesium, camera, place } = app;
  camera.flyToBoundingSphere(new Cesium.BoundingSphere(Cesium.Cartesian3.fromDegrees(place.lon, place.lat, place.groundH), 40), {
    offset: new Cesium.HeadingPitchRange(Cesium.Math.toRadians(heading), Cesium.Math.toRadians(pitch), range),
    duration,
    easingFunction: Cesium.EasingFunction.QUINTIC_IN_OUT,
  });
}
async function surveyAddress(ctx, q) {
  const { app, until } = ctx;
  const g = await app.geocode(q);
  app.runSurvey(g.name, g.lat, g.lon);
  await until(() => app.place.ready && !app.busy, 60);
}
async function surveyPreset(ctx, key) {
  const { app, until } = ctx;
  const p = app.PRESETS[key];
  app.runSurvey(p.name, p.lat, p.lon);
  await until(() => app.place.ready && !app.busy, 60);
}
// positions inside the 3D view
// (in the simulator chips stack under the app's own legend, on the landing page under the wordmark)
const topLeft = (dy = 0) => (g) => {
  const l = document.getElementById('legend')?.getBoundingClientRect();
  return l?.height ? { x: l.left, y: l.bottom + 12 + dy } : { x: g.left + 26, y: g.top + 104 + dy };
};
const topRight = (dy = 0) => (g, e) => ({ x: g.right - e.offsetWidth - 22, y: g.top + 22 + dy });
const bottomRight = (dy = 0) => (g, e) => ({ x: g.right - e.offsetWidth - 22, y: g.bottom - e.offsetHeight - 22 + dy });
const centre = () => (g, e) => ({ x: g.left + (g.width - e.offsetWidth) / 2, y: g.top + (g.height - e.offsetHeight) / 2 - 20 });

// quake replay timing (measured on the real replay: film/out/quake-timing.log)
const RC = 12.6; // click "Replay quake"
const P_AT = RC + 6.22; // P-wave reaches the address
const S_AT = RC + 14.37; // S-wave reaches the address
const TOR = S_AT + 7.0; // tornado section starts

export const TAKES = {
  // ---------------- R · rainstorm at Union Station (rain-on-grid + damage) ----------------
  R: {
    dur: 22.2,
    vo: [['S6r', 0.4]],
    async setup(ctx) {
      const { app, run, until } = ctx;
      await surveyAddress(ctx, 'Union Station, Toronto');
      app.enterSim('flood');
      await run(2.5);
      const r = document.getElementById('rain');
      r.value = 100;
      r.dispatchEvent(new Event('input', { bubbles: true }));
      const sp = document.getElementById('speed');
      sp.value = 1.5; // the storm plays in ~11 s, so the card has settled by the "30 cm" line
      sp.dispatchEvent(new Event('input', { bubbles: true }));
      app.flood.setMode('rain');
      await until(() => /Ready/.test(document.getElementById('verdict').textContent), 40);
      const p = app.place;
      document.getElementById('cta').style.visibility = 'hidden';
      app.startOrbit(p.lat, p.lon, p.groundH, 430, -38);
      await run(1.5, { tiles: true });
    },
    build(T) {
      T.chip(0.3, 22.2, 'Rainstorm · Union Station, Toronto', topLeft(0), { cls: 'paper' });
      T.showCursor(0.2, { x: 300, y: 600 });
      T.cursor(0.4, 1.0, '#play');
      T.click(1.6, '#play');
      T.hideCursor(2.6);
      T.chip(5.0, 22.2, 'Rain-on-grid · 101 × 101 cells of 12 m<small>Cesium World Terrain · rainfall − drains, routed downhill each minute</small>', topRight(0), { cls: 'paper' });
      T.box(12.2, 16.2, '#verdict', 8);
      T.box(16.3, 22.0, '#card-note', 6);
      T.chip(16.4, 22.2, 'Damage curve: JRC 2017, from FEMA HAZUS<small>North America residential · 2010 prices · an estimate, not an appraisal</small>', topRight(56), { cls: 'paper' });
    },
  },

  // ---------------- A · the hook: water reaches a real door ----------------
  A: {
    dur: 6.6,
    vo: [['S1', 0.35]],
    async setup(ctx) {
      const { app, run } = ctx;
      await surveyAddress(ctx, ADDRESS);
      app.enterSim('flood');
      document.body.classList.add('film-full');
      await run(2.5);
      const p = app.place;
      document.getElementById('cta').style.visibility = 'hidden';
      app.startOrbit(p.lat, p.lon, p.groundH, 520, -19);
      await run(1.5, { tiles: true });
    },
    build(T) {
      T.slide(0.4, 5.6, '#level', 0, 3.6, { cursor: false });
      T.chip(0.3, 6.6, 'Live web app · real terrain data', topRight(), { cls: 'paper' });
    },
  },

  // ---------------- B · landing → typed address → report → flood twin (one take) ----------------
  B: {
    dur: 68.4,
    vo: [['S2', 0.4], ['S3', 13.8], ['S4', 30.4], ['S5', 41.8], ['S6', 54.5]],
    async setup({ run }) {
      await run(2, { tiles: true });
    },
    build(T, { app }) {
      // S2 · the July 2024 Toronto flood
      T.chip(3.6, 13.4, '<b>98 mm</b>of rain in one morning · Toronto Pearson', topLeft(0), { cls: 'big' });
      T.chip(7.6, 13.4, '<b>Union Station</b>flooded', topLeft(86), { cls: 'big' });
      T.chip(10.0, 13.4, '<b>$940M+</b>insured damage', topLeft(172), { cls: 'big' });
      T.el(10.0, 13.4, 'Sources: The Weather Network · Insurance Bureau of Canada (CatIQ)', topLeft(262), { cls: 'f-src' });
      // S3 · why 3D
      T.chip(19.6, 29.4, '<b>92%</b>preferred a moving 3D flood view<small>NYU Tandon · Sunset Park, Brooklyn · 2025</small>', topLeft(0), { cls: 'big' });
      T.cursor(27.6, 1.9, '#hero-q');
      // S4 · the live site: type an address
      T.chip(30.2, 41.6, `<i></i>${LIVE_URL}<em>live</em>`, topRight(66), { cls: 'f-url', rise: 8 });
      T.click(30.5, '#hero-q', () => document.getElementById('hero-q').focus());
      T.type(30.7, '#hero-q', ADDRESS, 15);
      T.cursor(32.8, 0.6, '#hero-search button');
      T.click(33.6, '#hero-search button');
      T.hideCursor(35.2);
      // S5 · the report's real numbers
      T.cursor(41.6, 0.8, '.hz[data-hazard="quake"]'); // one hazard per screen: show the quake card, then back to flood
      T.click(42.6, '.hz[data-hazard="quake"]');
      T.box(43.4, 45.2, '#r-quake-num', 8);
      T.cursor(44.5, 0.7, '.hz[data-hazard="flood"]');
      T.click(45.5, '.hz[data-hazard="flood"]');
      T.box(46.4, 50.4, '#r-flood-num', 8);
      T.box(50.6, 54.0, '.rcard .rc-src', 5);
      T.chip(46.2, 54.0, 'Real data: flood + quake · Scenario: tornado', topRight(66), { cls: 'paper' });
      T.cursor(52.6, 1.3, '#enter-sim');
      T.click(54.4, '#enter-sim');
      // S6 · the 3D twin
      T.at(55.9, () => fly(app, 28, -19, 560, 2.6));
      T.chip(56.0, 62.4, '3D city: Google Photorealistic 3D Tiles<small>Water, door marker and gauge: FloodSight</small>', topRight(), { cls: 'paper' });
      T.at(61.9, () => { app.gsap.to('#cta', { opacity: 0, y: -20, duration: 0.6, ease: 'expo.out' }); });
      T.slide(61.6, 5.6, '#level', 0, 3.4);
      T.chip(64.6, 68.4, 'Bathtub model · not a forecast', topRight());
      T.hideCursor(67.6);
    },
  },

  // ---------------- C · Lower Manhattan: real quake replay, then a tornado what-if ----------------
  C: {
    dur: TOR + 15.9,
    vo: [['S7a', 0.4], ['S7p', P_AT + 0.25], ['S7s', S_AT + 0.1], ['S8', TOR + 0.4]],
    async setup(ctx) {
      const { app, run, until } = ctx;
      await surveyPreset(ctx, 'nyc');
      app.enterSim('quake');
      await until(() => document.querySelectorAll('.qrow').length > 0, 30);
      await run(3, { tiles: true });
    },
    build(T) {
      const row = () => [...document.querySelectorAll('.qrow')].find((b) => /Mineral|Virginia|2011/.test(b.textContent));
      T.chip(0.6, RC + 1.8, 'Real USGS catalog + ShakeMap · a replay, not a prediction', topLeft(0), { cls: 'paper' });
      T.cursor(1.0, 1.4, () => { const r = row().getBoundingClientRect(); return { x: r.left + r.width * 0.6, y: r.top + r.height / 2 }; });
      T.click(2.6, null, () => row().click());
      T.box(15.8, 18.6, '#verdict', 8);
      T.cursor(9.6, 1.2, '#run-quake');
      T.click(RC, '#run-quake');
      T.hideCursor(RC + 1.0);
      T.chip(RC + 2.0, P_AT - 0.2, 'P ≈ 6.0 km/s · S ≈ 3.5 km/s<small>Slowed to 1/6 as each wave crosses the address</small>', topLeft(0), { cls: 'paper' });
      // tornado what-if
      T.showCursor(TOR - 0.6, { x: 420, y: 400 });
      T.cursor(TOR - 0.5, 0.8, '.hz[data-hazard="tornado"]');
      T.click(TOR + 0.5, '.hz[data-hazard="tornado"]');
      T.slide(TOR + 2.6, 0.9, '#ef', 3, 4);
      T.cursor(TOR + 3.8, 0.9, '#run-tornado');
      T.click(TOR + 4.9, '#run-tornado');
      T.hideCursor(TOR + 5.8);
      T.chip(TOR + 1.0, TOR + 15.9, 'What-if scenario · not a forecast', topLeft(0), { cls: 'paper' });
      T.chip(TOR + 6.0, TOR + 15.9, 'EF4 · NWS Enhanced Fujita scale<small>20× time-lapse</small>', topLeft(40), { cls: 'paper' });
    },
  },

  // ---------------- D · Miami Beach: outside every ShakeMap ----------------
  D: {
    dur: 8.2,
    vo: [['S9', 0.3]],
    async setup(ctx) {
      await surveyPreset(ctx, 'miami');
      await ctx.run(2.5, { tiles: true });
    },
    build(T) {
      T.box(0.9, 8.2, '#r-quake-num', 8);
      T.box(3.6, 8.2, '#r-quake-line', 6);
    },
  },

  // ---------------- E · how it's built, then the end card ----------------
  E: {
    dur: 30.9,
    vo: [['S10', 0.5], ['S11', 19.2]],
    async setup(ctx) {
      const { app, run } = ctx;
      await surveyAddress(ctx, ADDRESS);
      app.enterSim('flood');
      document.body.classList.add('film-full');
      const lv = document.getElementById('level');
      lv.value = 3.2;
      lv.dispatchEvent(new Event('input', { bubbles: true }));
      await run(2.5);
      const p = app.place;
      document.getElementById('cta').style.visibility = 'hidden';
      app.startOrbit(p.lat, p.lon, p.groundH, 680, -21);
      ctx.meta = await fetch('/film/meta.json').then((r) => r.json()).catch(() => ({}));
      await run(1.5, { tiles: true });
    },
    build(T, ctx) {
      const m = ctx.meta || {};
      T.dim(0.0, 19.0, 0.93);
      T.el(0.3, 18.8, `<div class="f-card"><h3>How it's built</h3>
        <div class="cols">
          <div class="col"><h4>Borrowed</h4><p>Google Photorealistic 3D Tiles + geocoder<br>Cesium World Terrain (bare earth)<br>USGS earthquake catalog + ShakeMaps<br>CesiumJS · GSAP · Cloudflare Workers</p></div>
          <div class="col mine"><h4>Built during GenHacks</h4><p>Address → survey pipeline<br>Bathtub flood + rain-on-grid storm model<br>Depth-damage estimate (JRC / HAZUS)<br>Particle tornado on the EF scale<br>P/S wave replay from real ShakeMaps<br>Tested on 403 Hurricane Sandy flood marks</p></div>
        </div>
        <p class="flow">Address → geocode → bare earth at the door vs. lowest ground within ~1.3 km → USGS shaking at the address → survey report → 3D twin</p>
        <div class="meta"><span>Solo build</span><span>${m.commits ? `${m.commits} commits since ${m.since}` : 'Public commit history'}</span><span>AI coding assistant: Claude Code</span><span>Narration: ElevenLabs AI voice</span></div>
      </div>`, centre(), { rise: 16, fade: 0.6 });
      T.dim(26.6, 31.0, 0.93, 0.7);
      T.el(26.9, 31.0, `<div class="f-end"><b>FloodSight</b><p>${LIVE_URL}</p><p>github.com/nadellasripad11/floodsight</p>
        <p class="s">GenHacks Open 2026 · Healthcare &amp; Environmental</p><p class="s" style="margin-top:6px">Data: Google · Cesium · USGS · JRC</p></div>`, centre(), { rise: 14, fade: 0.7 });
    },
  },
};
