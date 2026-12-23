// The FloodSight demo film: every take drives the real app (clicks, typing, sliders)
// on the virtual clock from film/shim.js. film/render steps it frame by frame:
//   await __film.boot(); const dur = await __film.begin(take, fps); then await __film.next() per frame.
import { TAKES } from './shots.js';

const V = window.__vt;
const $ = (s) => (typeof s === 'string' ? document.querySelector(s) : s);
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2); // cubic in-out
const outExpo = (x) => (x >= 1 ? 1 : 1 - 2 ** (-10 * x));
const clamp01 = (x) => Math.max(0, Math.min(1, x));

// ---------- overlay layer ----------
const OV = document.createElement('div');
OV.id = 'film';
OV.innerHTML = `<div class="f-dim"></div><div class="f-layer"></div><div class="f-cap"><span></span></div>
  <div class="f-cursor"><svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2.5v17.2l4.6-4.4 2.9 6.6 3-1.3-2.9-6.5h6.3z" fill="#fff" stroke="#1d211b" stroke-width="1.6" stroke-linejoin="round"/></svg><i class="f-ring"></i></div>`;
const DIM = OV.querySelector('.f-dim');
const LAYER = OV.querySelector('.f-layer');
const CUR = OV.querySelector('.f-cursor');
const RING = OV.querySelector('.f-ring');
const CAP = OV.querySelector('.f-cap');
if (/[?&]clean\b/.test(location.search)) OV.style.display = 'none'; // ?film&clean: gallery stills without captions or labels
document.addEventListener('DOMContentLoaded', () => document.body.appendChild(OV));

/** the visible 3D view (landing sheet, report sheet or simulator frame) */
export function globeRect() {
  return document.getElementById('globe').getBoundingClientRect();
}

function resolve(target) {
  if (typeof target === 'function') return target();
  if (target && typeof target === 'object' && 'x' in target) return target;
  const el = $(target);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

// ---------- timeline built by each take ----------
function makeTimeline(vo) {
  const cues = []; // [t, fn]
  const eachFns = [];
  const cursorKeys = []; // { t0, t1, target, rides }
  const captions = []; // { t0, t1, text }
  const voList = []; // [key, t]
  const T = {
    at(t, fn) { cues.push([t, fn]); return T; },
    each(fn) { eachFns.push(fn); return T; },
    /** narration clip `key` starts at t; its caption chunks follow */
    vo(key, t) {
      const v = vo[key];
      if (!v) throw new Error('no vo ' + key);
      voList.push([key, t]);
      v.captions.forEach(([a, b, text]) => captions.push({ t0: t + a, t1: t + b, text }));
      return T;
    },
    cursor(t0, dur, target) { cursorKeys.push({ t0, t1: t0 + dur, target }); return T; },
    showCursor(t, at) { return T.at(t, () => { if (at) cur = { ...at }; CUR.style.opacity = 1; }); },
    hideCursor(t) { return T.at(t, () => (CUR.style.opacity = 0)); },
    click(t, sel, fn) {
      T.at(t - 0.12, () => CUR.classList.add('down'));
      events.push([t, 'click']);
      return T.at(t, () => {
        CUR.classList.remove('down');
        RING.classList.remove('go');
        void RING.offsetWidth;
        RING.classList.add('go');
        if (fn) fn();
        else $(sel)?.click();
      });
    },
    type(t, sel, text, cps = 15) {
      T.at(t, () => { const el = $(sel); el.focus(); el.value = ''; });
      [...text].forEach((ch, i) => events.push([t + (i + 1) / cps, 'key']));
      [...text].forEach((ch, i) => T.at(t + (i + 1) / cps, () => {
        const el = $(sel);
        el.value += ch;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }));
      return T;
    },
    /** drag a range input from -> to over dur; the cursor rides the thumb unless cursor:false */
    slide(t0, dur, sel, from, to, { cursor = true } = {}) {
      const thumb = () => {
        const el = $(sel);
        const r = el.getBoundingClientRect();
        const f = (el.value - el.min) / (el.max - el.min);
        return { x: r.left + 7 + f * (r.width - 14), y: r.top + r.height / 2 };
      };
      events.push([t0, 'slide', dur]);
      if (cursor) {
        T.cursor(t0 - 0.9, 0.75, thumb);
        T.at(t0 - 0.1, () => CUR.classList.add('down'));
        cursorKeys.push({ t0, t1: t0 + dur, target: thumb, rides: true });
        T.at(t0 + dur + 0.15, () => CUR.classList.remove('down'));
      }
      T.each((t) => {
        if (t < t0 || t > t0 + dur + 0.05) return;
        const el = $(sel);
        const v = from + (to - from) * ease(clamp01((t - t0) / dur));
        const step = Number(el.step) || 1;
        const q = Number((Math.round(v / step) * step).toFixed(4));
        if (Number(el.value) !== q) {
          el.value = q;
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
      return T;
    },
    /** an overlay element shown t0..t1, placed by pos(rect of the 3D view, el) each frame */
    el(t0, t1, html, pos, { cls = '', fade = 0.4, rise = 12 } = {}) {
      const e = document.createElement('div');
      e.className = 'f-el ' + cls;
      e.innerHTML = html;
      e.style.opacity = 0;
      LAYER.appendChild(e);
      T.each((t) => {
        const a = clamp01((t - t0) / fade) * clamp01((t1 - t) / (fade * 0.75));
        e.style.opacity = a;
        if (a <= 0) return;
        const p = pos(globeRect(), e);
        const y = (1 - outExpo(clamp01((t - t0) / (fade * 1.6)))) * rise;
        e.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y + y)}px)`;
      });
      return T;
    },
    chip(t0, t1, text, pos, opts = {}) {
      return T.el(t0, t1, text, pos, { ...opts, cls: 'f-chip ' + (opts.cls || '') });
    },
    /** highlight box around an element */
    box(t0, t1, sel, pad = 6) {
      return T.el(t0, t1, '', (_, e) => {
        const r = $(sel).getBoundingClientRect();
        e.style.width = r.width + pad * 2 + 'px';
        e.style.height = r.height + pad * 2 + 'px';
        return { x: r.left - pad, y: r.top - pad };
      }, { cls: 'f-box', rise: 0, fade: 0.3 });
    },
    dim(t0, t1, alpha = 0.7, fade = 0.6) {
      T.each((t) => {
        if (t < t0 - 0.01 || t > t1 + 0.01) return;
        DIM.style.opacity = alpha * clamp01((t - t0) / fade) * clamp01((t1 - t) / fade);
      });
      return T;
    },
  };
  return { T, cues, eachFns, cursorKeys, captions, voList };
}

// ---------- stepping protocol ----------
let fps = 60;
let take = null;
let tl = null;
let frame = 0;
let t0vt = 0;
let cueIdx = 0;
let cur = { x: 1500, y: 900 };
let move = null;
let lastAlert = '';
let events = []; // [t, kind, ...] sound cues for the mix

async function tilesSettled(maxMs = 9000) {
  const { viewer, tileset } = window.__app;
  const start = V.real.now();
  let n = 0;
  while (V.real.now() - start < maxMs) {
    await V.settle();
    viewer.render();
    if (tileset.tilesLoaded && n >= 1) return Math.round(V.real.now() - start);
    n++;
    await V.yieldReal(n < 3 ? 0 : 25);
  }
  return -1;
}
async function run(seconds, { tiles = false } = {}) {
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) {
    await V.advance(1000 / fps);
    if (tiles && i % 6 === 5) await tilesSettled(4000);
  }
}
async function until(pred, maxSeconds = 40) {
  for (let i = 0; i < maxSeconds * fps && !pred(); i++) {
    await V.advance(1000 / fps);
    await V.yieldReal(i % 6 === 0 ? 40 : 0); // real time for the network while the clock creeps
  }
  return pred();
}

function placeCaption() {
  const g = globeRect();
  let left = g.left + 36;
  let right = g.right - 36;
  const sim = !document.getElementById('sim').hidden && document.getElementById('intro').hidden;
  const card = document.querySelector('.card');
  if (sim && card) {
    const c = card.getBoundingClientRect();
    if (c.width && c.left > g.left) right = Math.min(right, c.left - 22);
  }
  const w = Math.min(820, right - left);
  CAP.style.width = w + 'px';
  CAP.style.left = (left + right) / 2 - w / 2 + 'px';
  CAP.style.bottom = Math.max(26, innerHeight - g.bottom + (sim ? 58 : 46)) + 'px';
}

window.__film = {
  async boot() {
    while (!window.__app) await V.yieldReal(50);
    await document.fonts.ready;
    V.take();
    // we render at 2x, so the default screen-space error already gives full detail; ?rec's 8 would load 4x the tiles
    const ts = window.__app.tileset;
    Object.assign(ts, { maximumScreenSpaceError: 16, cacheBytes: 640 * 1024 * 1024, maximumCacheOverflowBytes: 384 * 1024 * 1024 });
    await run(1.5);
    await tilesSettled(15000);
    return true;
  },
  async begin(name, f = 60) {
    fps = f;
    take = TAKES[name];
    take.name = name;
    if (!take) throw new Error('no take ' + name);
    const vo = await (await fetch('/film/vo/vo.json')).json();
    events = [];
    tl = makeTimeline(vo);
    const ctx = { app: window.__app, run, until, tilesSettled, $, globeRect };
    if (take.setup) await take.setup(ctx);
    (take.vo || []).forEach(([k, t]) => tl.T.vo(k, t));
    take.build(tl.T, ctx);
    tl.cues.sort((a, b) => a[0] - b[0]);
    tl.cursorKeys.sort((a, b) => a.t0 - b.t0);
    await tilesSettled(15000);
    frame = 0;
    cueIdx = 0;
    t0vt = V.t;
    cur = take.cursorStart ? { ...take.cursorStart } : { x: innerWidth + 40, y: innerHeight - 60 };
    CUR.style.opacity = take.cursorStart ? 1 : 0;
    CAP.classList.remove('on');
    return take.dur;
  },
  async next(waitTiles = true) {
    const t = frame / fps;
    while (cueIdx < tl.cues.length && tl.cues[cueIdx][0] <= t + 1e-6) {
      // only real promises are awaited: a GSAP tween is thenable too, and waiting on it here would freeze virtual time
      try { const r = tl.cues[cueIdx][1](t); if (r instanceof Promise) await r; } catch (e) { console.error(e); }
      cueIdx++;
    }
    // cursor: eased moves between targets, or riding a slider thumb
    const k = tl.cursorKeys.find((c) => t >= c.t0 && t <= c.t1 + 1e-6);
    if (k) {
      const to = resolve(k.target);
      if (to && k.rides) cur = to;
      else if (to) {
        if (!move || move.key !== k) move = { key: k, from: { ...cur } };
        const f = ease(clamp01((t - k.t0) / (k.t1 - k.t0)));
        cur = { x: move.from.x + (to.x - move.from.x) * f, y: move.from.y + (to.y - move.from.y) * f };
        CUR.style.opacity = 1;
      }
    }
    // the clock lands exactly on this frame's time; overlays follow the app's live layout
    const target = t0vt + t * 1000;
    await V.advance(Math.max(0, target - V.t));
    for (const fn of tl.eachFns) fn(t);
    CUR.style.transform = `translate(${cur.x}px, ${cur.y}px)`;
    const c = tl.captions.find((c) => t >= c.t0 && t < c.t1);
    const span = CAP.firstElementChild;
    if (c && span.textContent !== c.text) span.textContent = c.text;
    CAP.classList.toggle('on', !!c);
    if (c) placeCaption();
    const al = document.getElementById('alert')?.textContent || '';
    if (al !== lastAlert) {
      lastAlert = al;
      if (al) { console.warn(`alert t=${t.toFixed(2)} ${al}`); events.push([t, /^P-wave/.test(al) ? 'pwave' : /^S-wave/.test(al) ? 'swave' : 'alert']); }
    }
    const waited = waitTiles ? await tilesSettled() : 0;
    frame++;
    return { t: Math.round(t * 100) / 100, waited };
  },
  /** where narration clips sit in this take (for the audio mix) */
  voList: () => tl.voList,
  sheet: () => JSON.stringify({ take: take.name, dur: take.dur, fps, vo: tl.voList, events: events.sort((a, b) => a[0] - b[0]) }),
  log: [],
};
