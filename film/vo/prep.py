#!/usr/bin/env python3
"""Prepare the ElevenLabs narration for the film: split the quake line at its pauses,
time caption chunks to each clip's real pauses, write 48 kHz WAVs and vo.json.
Run from anywhere: python3 film/vo/prep.py"""
import json, os, re, subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
FF = os.path.expanduser('~/Documents/Codex/2026-11-28/use-my-three-socle-clips-socle/work/video_deps/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v7.1')

# what the captions show (the TTS prompts spelled things out phonetically); '|' splits caption chunks
TEXT = {
    'S1': "Type any address, and FloodSight shows you how high the water has to rise to reach your door.",
    'S2': "On July 16, 2024, Toronto Pearson recorded 98 mm of rain in a single morning.|Union Station flooded, and insured damage topped $940 million.",
    'S3': "Flood maps are flat and technical, and hard to connect to your own front door.|In a 2025 NYU study, 92% of Brooklyn residents preferred a moving 3D flood view to the standard map.|So I built one, for renters and families.",
    'S4': "This is the live site.|I type a waterfront address, and FloodSight surveys the bare earth under the door,|finds the local water level, and searches the USGS earthquake catalog.",
    'S5': "The flood and quake numbers on this report are real data for this address.|Here, the water only has to rise 40 cm to reach the door.|That's computed from Cesium World Terrain, not guessed.",
    'S6': "Now the 3D twin.|The city is Google's photorealistic tiles; the water, door marker and gauge are mine.|As I raise the level, the card tracks the depth at the door, and what it would cost to repair.",
    'S6r': "Rising water is a bathtub model, so I also built a rainstorm.|Rain falls on a grid of real ground heights, the drains take what they can, and the rest runs downhill.|At Union Station, 100 mm an hour leaves 30 cm at the door:|about $50,000 of damage, on a curve built from FEMA's HAZUS model.",
    'S7a': "Quakes aren't just a West Coast problem.|USGS says nearly 75% of the U.S. could see damaging shaking, including New York.|For Lower Manhattan, FloodSight reads the real ShakeMap of the 2011 M5.8 Virginia quake,|458 km away: intensity IV, light.",
    'S7p': "The fast P-wave arrives first…",
    'S7s': "…then the S-wave, slowed to one sixth as it crosses the city.",
    'S8': 'The U.S. averages about 1,200 tornadoes a year, reported in all 50 states.|This one is a what-if: an EF4 heading northeast, straight over the address.|And the card says: direct hit.',
    'S9': "And when an address sits outside every mapped quake, like Miami Beach,|FloodSight says so, instead of inventing a number.",
    'S10': "Under the hood: Google's geocoder and 3D tiles, Cesium World Terrain and USGS data, served from Cloudflare Workers.|I built the survey pipeline, the flood and rain models, the tornado and the wave replay solo during GenHacks,|with Claude Code as my AI coding assistant.",
    'S11': "It doesn't model flood defences yet, and it isn't a forecast.|But you can already see what's coming for your street,|and check your flood cover before you need it. FloodSight. Link below.",
}
# the quake line is cut at its pauses so each wave's words land on that wave
SPLITS = {'S7': [('S7a', 0, 18.14), ('S7p', 18.40, 20.48), ('S7s', 20.80, None)]}


def run(*a):
    return subprocess.run([FF, '-hide_banner', *a], capture_output=True, text=True).stderr


def info(path):
    err = run('-i', path, '-af', 'silencedetect=n=-40dB:d=0.22', '-f', 'null', '-')
    h, m, s = re.search(r'Duration: (\d+):(\d+):([\d.]+)', err).groups()
    dur = int(h) * 3600 + int(m) * 60 + float(s)
    starts = [float(x) for x in re.findall(r'silence_start: ([\d.]+)', err)]
    ends = [float(x) for x in re.findall(r'silence_end: ([\d.]+)', err)]
    sil = list(zip(starts, ends))
    lead = sil[0][1] if sil and sil[0][0] < 0.05 else 0.0
    tail_end = sil[-1][0] if sil and (len(ends) < len(starts) or abs(sil[-1][1] - dur) < 0.05) else dur
    gaps = [(a + b) / 2 for a, b in sil if a > 0.05 and b < dur - 0.05]
    return dur, lead, tail_end, gaps


def captions(key, dur, lead, end, gaps):
    chunks = TEXT[key].split('|')
    total = sum(len(c) for c in chunks)
    bounds, acc = [lead], 0
    for c in chunks[:-1]:
        acc += len(c)
        b = lead + (end - lead) * acc / total
        near = [g for g in gaps if abs(g - b) < 1.0]
        bounds.append(min(near, key=lambda g: abs(g - b)) if near else b)
    bounds.append(min(dur, end + 0.25))
    return [[round(bounds[i], 3), round(bounds[i + 1], 3), c] for i, c in enumerate(chunks)]


out = {}
for key in [f'S{n}' for n in range(1, 12)] + ['S6r']:
    src = os.path.join(HERE, key + '.mp3')
    parts = SPLITS.get(key, [(key, 0, None)])
    for name, a, b in parts:
        wav = os.path.join(HERE, name + '.wav')
        args = ['-y', '-i', src, '-ss', str(a)] + (['-to', str(b)] if b else []) + ['-ar', '48000', '-ac', '1', wav]
        run(*args)
        dur, lead, end, gaps = info(wav)
        out[name] = {'dur': round(dur, 3), 'speech': [round(lead, 3), round(end, 3)], 'captions': captions(name, dur, lead, end, gaps)}
json.dump(out, open(os.path.join(HERE, 'vo.json'), 'w'), indent=1)
for k, v in out.items():
    print(f"{k:4} {v['dur']:6.2f}s  " + ' / '.join(f"{c[0]:.1f}-{c[1]:.1f}" for c in v['captions']))
