// FloodSight film soundtrack: narration + sound effects + a quiet synthesised score, all laid on
// the exact frames the takes were filmed with (film/out/takes/*.json). No downloaded music.
//   node film/audio/mix.js  ->  film/out/mix.wav (pre-master), film/out/captions.srt, film/out/edit.json
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const ORDER = ['A', 'B', 'R', 'C', 'E'];
const SR = 48000;
const SFX = path.join(process.env.HOME, 'socle-reels/launch-film/assets/sfx'); // Mixkit (free licence), from the launch film

// ---------- edit: takes back to back ----------
const sheets = ORDER.map((k) => JSON.parse(fs.readFileSync(`${ROOT}/out/takes/${k}.json`, 'utf8')));
const offs = {};
let total = 0;
sheets.forEach((s) => ((offs[s.take] = total), (total += s.dur)));
const NS = Math.ceil((total + 0.05) * SR);
const vo = JSON.parse(fs.readFileSync(`${ROOT}/vo/vo.json`, 'utf8'));

// ---------- buses ----------
const VOX = new Float32Array(NS);
const FL = new Float32Array(NS), FR = new Float32Array(NS); // effects
const ML = new Float32Array(NS), MR = new Float32Array(NS); // music
const SL = new Float32Array(NS), SR_ = new Float32Array(NS); // reverb send (music + some fx)
let seed = 7;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

function readWav(file) {
  const b = fs.readFileSync(file);
  let o = 12, fmt = null, data = null;
  while (o < b.length - 8) {
    const id = b.toString('ascii', o, o + 4), len = b.readUInt32LE(o + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(o + 10), bits: b.readUInt16LE(o + 22) };
    if (id === 'data') data = b.subarray(o + 8, o + 8 + len);
    o += 8 + len + (len & 1);
  }
  const n = data.length / (fmt.bits / 8) / fmt.ch;
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const at = (c) => data.readInt16LE((i * fmt.ch + c) * 2) / 32768;
    L[i] = at(0);
    R[i] = fmt.ch > 1 ? at(1) : L[i];
  }
  return { L, R, n };
}
const cache = {};
function sample(name, t, gain, send = 0.1) {
  const s = (cache[name] ||= readWav(path.join(SFX, name + '.wav')));
  const i0 = Math.round(t * SR);
  for (let k = 0; k < s.n; k++) {
    const i = i0 + k;
    if (i < 0 || i >= NS) continue;
    FL[i] += s.L[k] * gain; FR[i] += s.R[k] * gain;
    SL[i] += s.L[k] * gain * send; SR_[i] += s.R[k] * gain * send;
  }
}

// ---------- narration ----------
const voSpans = [];
for (const s of sheets) {
  for (const [key, t] of s.vo) {
    const w = readWav(`${ROOT}/vo/${key}.wav`);
    const i0 = Math.round((offs[s.take] + t) * SR);
    for (let k = 0; k < w.n; k++) if (i0 + k < NS) VOX[i0 + k] += w.L[k];
    voSpans.push([offs[s.take] + t + vo[key].speech[0], offs[s.take] + t + vo[key].speech[1]]);
  }
}

// ---------- effects ----------
function thump(t0, vel, f0 = 110, f1 = 40, dec = 0.2) {
  const i0 = Math.round(t0 * SR);
  let ph = 0;
  for (let k = 0; k < dec * 6 * SR; k++) {
    const t = k / SR, f = f1 + (f0 - f1) * Math.exp(-t * 18);
    ph += (2 * Math.PI * f) / SR;
    const s = Math.sin(ph) * Math.exp(-t / dec) * (1 - Math.exp(-t * 800)) * vel;
    if (i0 + k < NS) { FL[i0 + k] += s; FR[i0 + k] += s; }
  }
}
/** low rumble: brown noise + a wobbling sub, shaped like the on-screen shake */
function rumble(t0, dur, vel) {
  const i0 = Math.round(t0 * SR), n = Math.round(dur * SR);
  let br = 0, lp = 0, ph = 0;
  for (let k = 0; k < n; k++) {
    const t = k / SR, u = k / n;
    br = (br + (rnd() * 2 - 1) * 0.02) * 0.998;
    lp += (br - lp) * 0.02;
    ph += (2 * Math.PI * (34 + 6 * Math.sin(t * 9))) / SR;
    const env = Math.min(1, t / 0.12) * (1 - u) ** 1.4 * (0.75 + 0.25 * Math.sin(t * 23 + Math.sin(t * 7)));
    const s = (lp * 9 + Math.sin(ph) * 0.45) * env * vel;
    if (i0 + k < NS) { FL[i0 + k] += s; FR[i0 + k] += s * 0.94; }
  }
}
/** rising water: filtered noise that swells and brightens while the level climbs */
function water(t0, dur, vel) {
  const i0 = Math.round(t0 * SR), n = Math.round((dur + 1.2) * SR);
  let lp1 = 0, lp2 = 0, lpR = 0;
  for (let k = 0; k < n; k++) {
    const t = k / SR, u = Math.min(1, t / dur);
    const fc = 180 + 700 * u, a = (2 * Math.PI * fc) / SR;
    const x = rnd() * 2 - 1;
    lp1 += (x - lp1) * a; lp2 += (lp1 - lp2) * a; lpR += (lp1 - lpR) * a * 0.9;
    const env = Math.min(1, t / 0.6) * (0.35 + 0.65 * u) * (t > dur ? Math.max(0, 1 - (t - dur) / 1.2) : 1) * (0.8 + 0.2 * Math.sin(t * 2.1));
    if (i0 + k < NS) { FL[i0 + k] += lp2 * env * vel * 3; FR[i0 + k] += lpR * env * vel * 3; SL[i0 + k] += lp2 * env * vel * 0.6; }
  }
}
/** tornado wind: band-passed noise with gusts, peaking as the funnel crosses the address */
function wind(t0, dur, peakAt, vel) {
  const i0 = Math.round(t0 * SR), n = Math.round(dur * SR);
  let lp = 0, bp = 0, lp2 = 0, bp2 = 0;
  for (let k = 0; k < n; k++) {
    const t = k / SR;
    const near = Math.exp(-(((t - peakAt) / 4.2) ** 2));
    const env = Math.min(1, t / 2.2) * (0.25 + 0.75 * near) * Math.min(1, (n - k) / (1.5 * SR));
    const gust = 0.7 + 0.3 * Math.sin(t * 1.7 + Math.sin(t * 0.6) * 2) * Math.sin(t * 3.1);
    const f = 260 + 520 * near * gust, F = 2 * Math.sin((Math.PI * f) / SR), F2 = 2 * Math.sin((Math.PI * f * 1.6) / SR);
    const x = rnd() * 2 - 1, y = rnd() * 2 - 1;
    const hp = x - lp - 0.45 * bp; bp += F * hp; lp += F * bp;
    const hp2 = y - lp2 - 0.45 * bp2; bp2 += F2 * hp2; lp2 += F2 * bp2;
    const s = env * gust * vel;
    if (i0 + k < NS) { FL[i0 + k] += bp * s; FR[i0 + k] += bp2 * s; SL[i0 + k] += bp * s * 0.3; SR_[i0 + k] += bp2 * s * 0.3; }
  }
}

/** steady rain: bright filtered noise with scattered drops, swelling while it rains */
function rain(t0, dur, vel) {
  const i0 = Math.round(t0 * SR), n = Math.round((dur + 1.5) * SR);
  let hpL = 0, hpR = 0, pl = 0, pr = 0;
  for (let k = 0; k < n; k++) {
    const t = k / SR;
    const env = Math.min(1, t / 1.8) * (t > dur * 0.67 ? Math.max(0, 1 - (t - dur * 0.67) / 2.5) : 1);
    const xl = rnd() * 2 - 1, xr = rnd() * 2 - 1;
    hpL = 0.8 * (hpL + xl - pl); pl = xl; hpR = 0.8 * (hpR + xr - pr); pr = xr;
    const drop = rnd() < 0.0009 ? (rnd() * 2 - 1) * 2.5 : 0;
    const i = i0 + k;
    if (i < NS) { FL[i] += (hpL * 0.6 + drop) * env * vel; FR[i] += (hpR * 0.6 + drop * 0.7) * env * vel; SL[i] += hpL * env * vel * 0.3; SR_[i] += hpR * env * vel * 0.3; }
  }
}

for (const s of sheets) {
  const o = offs[s.take];
  const clicks = s.events.filter((e) => e[1] === 'click').map((e) => e[0]);
  let kn = 0;
  for (const [t, kind, dur] of s.events) {
    if (kind === 'click') sample('click', o + t, 0.42);
    if (kind === 'key') sample(kn++ % 3 === 2 ? 'keyhard' : 'key', o + t - 0.01, 0.26);
    if (kind === 'slide' && (s.take === 'A' || s.take === 'B')) water(o + t, dur, 0.16);
    if (kind === 'pwave') { thump(o + t, 0.35, 120, 44, 0.18); rumble(o + t, 1.9, 0.12); }
    if (kind === 'swave') { thump(o + t, 0.6, 130, 36, 0.42); rumble(o + t, 6.6, 0.26); }
  }
  if (s.take === 'R') rain(o + clicks[0], 16 / 1.5 + 0.3, 0.07);
  if (s.take === 'C') {
    const run = clicks[clicks.length - 1]; // "Run tornado"
    wind(o + run, s.dur - run + 0.3, 10.2, 0.42);
    thump(o + run + 10.0, 0.55, 90, 34, 0.5);
  }
}
// soft air between takes
for (const s of sheets.slice(1)) sample('air', offs[s.take] - 1.15, 0.16, 0.2);

// ---------- score (original, synthesised) ----------
const CH = {
  D: [50, 57, 61, 64, 66], // Dmaj9
  Bm: [47, 54, 57, 61, 62], // Bm9
  G: [43, 50, 54, 57, 59], // Gmaj9
  A: [45, 52, 57, 59, 62], // Asus
};
function pad(t0, t1, notes, vel, att = 1.4, rel = 1.6) {
  const i0 = Math.round(t0 * SR), n = Math.round((t1 - t0 + rel) * SR);
  const len = t1 - t0;
  for (let k = 0; k < n; k++) {
    const t = k / SR;
    const env = Math.min(1, t / att) * (t > len ? Math.max(0, 1 - (t - len) / rel) : 1);
    if (env <= 0) continue;
    let l = 0, r = 0;
    notes.forEach((m, j) => {
      const f = mtof(m);
      for (let h = 1; h <= 4; h++) {
        const a = 1 / (h * h * 1.1);
        l += a * Math.sin(2 * Math.PI * f * h * 0.9982 * t + j);
        r += a * Math.sin(2 * Math.PI * f * h * 1.0018 * t + j * 2.1);
      }
    });
    const i = i0 + k;
    if (i >= NS) break;
    ML[i] += l * env * vel; MR[i] += r * env * vel;
    SL[i] += l * env * vel * 0.5; SR_[i] += r * env * vel * 0.5;
  }
}
function pluck(t0, m, vel, p = 0) {
  const f = mtof(m), dec = 0.5 + 30 / f, i0 = Math.round(t0 * SR);
  const gl = Math.cos(((p + 1) * Math.PI) / 4), gr = Math.sin(((p + 1) * Math.PI) / 4);
  let ph = 0, mph = 0;
  for (let k = 0; k < dec * 5 * SR; k++) {
    const t = k / SR, env = (1 - Math.exp(-t * 600)) * Math.exp(-t / dec), idx = 1.1 * Math.exp(-t * 10);
    mph += (2 * Math.PI * f * 2) / SR; ph += (2 * Math.PI * f) / SR;
    const s = Math.sin(ph + idx * Math.sin(mph)) * env * vel, i = i0 + k;
    if (i >= NS) break;
    ML[i] += s * gl; MR[i] += s * gr; SL[i] += s * gl * 0.7; SR_[i] += s * gr * 0.7;
  }
}
function drone(t0, t1, vel) {
  const i0 = Math.round(t0 * SR), n = Math.round((t1 - t0) * SR);
  for (let k = 0; k < n; k++) {
    const t = k / SR, env = Math.min(1, t / 1.5) * Math.min(1, (n - k) / (1.5 * SR));
    const s = (Math.sin(2 * Math.PI * 36.7 * t) + 0.5 * Math.sin(2 * Math.PI * 55 * t + 0.4 * Math.sin(t * 0.9)) + 0.2 * Math.sin(2 * Math.PI * 73.4 * t)) * env * vel;
    ML[i0 + k] += s; MR[i0 + k] += s;
  }
}
const prog = ['D', 'Bm', 'G', 'A'];
const STEP = 6.4;
function chords(t0, t1, vel, startIdx = 0, arp = 0) {
  let i = startIdx;
  for (let t = t0; t < t1 - 0.5; t += STEP, i++) {
    const ch = CH[prog[i % 4]];
    pad(t, Math.min(t + STEP, t1), ch, vel);
    if (arp) for (let q = 0; q < STEP && t + q < t1 - 0.3; q += 0.8) pluck(t + q + 0.02, ch[[1, 3, 4, 2][Math.round(q / 0.8) % 4]] + 12, arp, ((Math.round(q / 0.8) % 2) * 2 - 1) * 0.4);
  }
}
const oB = offs.B, oC = offs.C, oE = offs.E;
chords(0, oB + 30.4, 0.022); // hook + landing
chords(oB + 30.4, oC, 0.02, 1, 0.05); // the live demo: a light pulse on top
drone(oC, oE + 0.6, 0.06); // quake + tornado: low and tense
pad(oC, oC + 6, CH.Bm.slice(0, 3), 0.012);
chords(oE, oE + 19.0, 0.02, 2, 0.04); // how it's built
chords(oE + 19.0, total - 0.2, 0.024, 0); // resolve
[62, 66, 69, 74, 78].forEach((m, j) => pluck(oE + 26.9 + j * 0.05, m, 0.1, (j - 2) * 0.3)); // end card

// ---------- reverb on the send bus ----------
function reverb(inp, spread) {
  const combs = [1557, 1617, 1491, 1422, 1277, 1356].map((d) => Math.floor(((d + spread) * SR) / 44100));
  const out = new Float32Array(inp.length);
  for (const d of combs) {
    const buf = new Float32Array(d);
    let idx = 0, filt = 0;
    for (let i = 0; i < inp.length; i++) {
      const y = buf[idx]; filt = y * 0.7 + filt * 0.3; buf[idx] = inp[i] + filt * 0.86; idx = (idx + 1) % d; out[i] += y / combs.length;
    }
  }
  for (const d0 of [556, 441, 341]) {
    const d = Math.floor(((d0 + spread) * SR) / 44100), buf = new Float32Array(d);
    let idx = 0;
    for (let i = 0; i < out.length; i++) { const b = buf[idx], x = out[i]; buf[idx] = x + b * 0.5; idx = (idx + 1) % d; out[i] = -x + b; }
  }
  return out;
}
const wl = reverb(SL, 0), wr = reverb(SR_, 23);

// ---------- duck the music under the voice, then sum ----------
const duck = new Float32Array(NS);
for (const [a, b] of voSpans) for (let i = Math.max(0, Math.round((a - 0.25) * SR)); i < Math.min(NS, Math.round((b + 0.35) * SR)); i++) duck[i] = 1;
let g = 0;
const outL = new Float32Array(NS), outR = new Float32Array(NS);
for (let i = 0; i < NS; i++) {
  g += (duck[i] - g) * (duck[i] > g ? 1 / (0.12 * SR) : 1 / (0.6 * SR));
  const mg = 1 - 0.55 * g;
  const fade = Math.min(1, (NS - i) / (1.0 * SR));
  outL[i] = (VOX[i] * 0.9 + FL[i] + (ML[i] + wl[i] * 0.6) * mg) * fade;
  outR[i] = (VOX[i] * 0.9 + FR[i] + (MR[i] + wr[i] * 0.6) * mg) * fade;
}
function writeWav(file, L, R) {
  const n = L.length, buf = Buffer.alloc(44 + n * 8);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 8, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(3, 20);
  buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 8, 28); buf.writeUInt16LE(8, 32); buf.writeUInt16LE(32, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 8, 40);
  for (let i = 0; i < n; i++) { buf.writeFloatLE(L[i], 44 + i * 8); buf.writeFloatLE(R[i], 48 + i * 8); }
  fs.writeFileSync(file, buf);
}
writeWav(`${ROOT}/out/mix.wav`, outL, outR);

// ---------- captions (SRT) for the YouTube caption track ----------
const caps = [];
for (const s of sheets) for (const [key, t] of s.vo) for (const [a, b, text] of vo[key].captions) caps.push([offs[s.take] + t + a, offs[s.take] + t + b, text]);
caps.sort((x, y) => x[0] - y[0]);
const ts = (x) => { const ms = Math.round(x * 1000), h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
fs.writeFileSync(`${ROOT}/out/captions.srt`, caps.map((c, i) => `${i + 1}\n${ts(c[0])} --> ${ts(c[1])}\n${c[2]}\n`).join('\n'));
fs.writeFileSync(`${ROOT}/out/edit.json`, JSON.stringify({ order: ORDER, offsets: offs, total }, null, 1));
console.log('mix', total.toFixed(2) + 's', 'takes at', JSON.stringify(offs), 'captions', caps.length);
