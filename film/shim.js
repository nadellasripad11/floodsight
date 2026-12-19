// Virtual time for frame-by-frame filming (only loaded with ?film).
// Must run before Cesium, GSAP and the app: performance.now, Date, timers and
// requestAnimationFrame all read a clock that only moves when the renderer steps it,
// so every animation lands on exact frames no matter how long a frame takes to load.
(() => {
  const real = {
    now: performance.now.bind(performance),
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    Date: window.Date,
  };
  const RealDate = window.Date;
  const epoch = RealDate.now();
  let vt = 0; // virtual ms since load

  performance.now = () => vt;
  function VDate(...a) {
    if (!new.target) return new RealDate(epoch + vt).toString();
    return a.length ? new RealDate(...a) : new RealDate(epoch + vt);
  }
  VDate.prototype = RealDate.prototype;
  VDate.now = () => epoch + vt;
  VDate.UTC = RealDate.UTC;
  VDate.parse = RealDate.parse;
  window.Date = VDate;

  // timers on the virtual clock
  let seq = 1;
  const timers = new Map(); // id -> { due, fn, args, every }
  window.setTimeout = (fn, ms = 0, ...args) => {
    const id = seq++;
    timers.set(id, { due: vt + Math.max(0, +ms || 0), fn, args, every: 0 });
    return id;
  };
  window.setInterval = (fn, ms = 0, ...args) => {
    const id = seq++;
    const every = Math.max(1, +ms || 0);
    timers.set(id, { due: vt + every, fn, args, every });
    return id;
  };
  window.clearTimeout = window.clearInterval = (id) => timers.delete(id);

  // animation frames run only when stepped
  let rafs = new Map();
  let rseq = 1;
  window.requestAnimationFrame = (fn) => {
    const id = rseq++;
    rafs.set(id, fn);
    return id;
  };
  window.cancelAnimationFrame = (id) => rafs.delete(id);

  // yield to the event loop without timers (offscreen pages throttle timers hard)
  const chan = new MessageChannel();
  const waiting = [];
  chan.port1.onmessage = () => waiting.shift()?.();
  const yieldReal = (ms = 0) =>
    ms > 0 ? new Promise((r) => real.setTimeout(r, ms)) : new Promise((r) => { waiting.push(r); chan.port2.postMessage(0); });
  async function fireTimers() {
    for (let guard = 0; guard < 5000; guard++) {
      let best = null;
      for (const [id, t] of timers) if (t.due <= vt && (!best || t.due < best[1].due)) best = [id, t];
      if (!best) {
        await yieldReal(); // let promise chains schedule what comes next
        let due = false;
        for (const t of timers.values()) if (t.due <= vt) { due = true; break; }
        if (!due) return;
        continue;
      }
      const [id, t] = best;
      if (t.every) t.due += t.every;
      else timers.delete(id);
      try {
        typeof t.fn === 'function' ? t.fn(...t.args) : (0, eval)(t.fn);
      } catch (e) {
        console.error(e);
      }
    }
  }
  function runFrames() {
    const list = rafs;
    rafs = new Map();
    for (const fn of list.values()) {
      try {
        fn(vt);
      } catch (e) {
        console.error(e);
      }
    }
  }

  // CSS transitions/animations run on real time; pin each one to the virtual clock
  function syncCss() {
    if (!document.getAnimations) return;
    for (const a of document.getAnimations()) {
      if (a.__vt0 == null) {
        a.__vt0 = vt;
        a.pause();
      }
      const end = a.effect?.getComputedTiming?.().endTime ?? Infinity;
      const ct = vt - a.__vt0;
      if (ct >= end) a.finish();
      else a.currentTime = ct;
    }
  }

  // until the renderer takes the clock, it follows real time so the page loads normally
  let free = true;
  let last = real.now();
  (async function pump() {
    if (!free) return;
    const now = real.now();
    vt += now - last;
    last = now;
    await fireTimers();
    runFrames();
    real.setTimeout(pump, 16);
  })();

  window.__vt = {
    /** stop following real time: from now on only advance() moves the clock */
    take() {
      free = false;
    },
    real,
    yieldReal,
    get t() {
      return vt;
    },
    /** Move the clock forward one frame: due timers, then every animation frame. */
    async advance(ms) {
      vt += ms;
      await fireTimers();
      runFrames();
      syncCss();
      await yieldReal();
    },
    /** Run what is due now without moving the clock (network replies, promise chains). */
    async settle() {
      await fireTimers();
    },
  };
})();
