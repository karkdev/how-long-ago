/* How Long Ago? - all game logic. Sections:
   1 Settings  2 Helpers  3 Saving  4 Picking puzzles  5 Sound
   6 The pixel world  7 Screens and rounds  8 Start-up */
(() => {
  'use strict';

  // ---------------------------------------------------------------- 1 Settings
  const LAUNCH = Date.UTC(2026, 11, 23);  // Day #1 (months count from 0, so 11 = December)
  const ROUNDS = 5;
  const MAX_YEARS = 15000;                // right end of the slider
  const LINEAR_YEARS = 100;               // the slider is evenly spaced up to here...
  const LINEAR_PART = 0.4;                // ...and that stretch takes up 40% of it
  const SAVE_KEY = 'how-long-ago';
  const DEEP = 3400;                      // how far down 15,000 years is, in screen pixels
  const DIG_SPEED = 40;                   // the mole never stops: pixels per second between big digs
  const DAY_MS = 86400000;

  // ---------------------------------------------------------------- 2 Helpers
  const $ = id => document.getElementById(id);
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const num = n => n.toLocaleString('en-US');
  const years = n => `${num(n)} ${n === 1 ? 'year' : 'years'}`;
  const shortYears = n => `${num(n)} ${n === 1 ? 'yr' : 'yrs'}`;
  const wait = ms => new Promise(done => setTimeout(done, ms));
  let reducedMotion = false;              // set by applySettings()

  // Slider position (0 to 1) <-> years. Even steps up to 100, then each step multiplies.
  function posToYears(pos) {
    if (pos <= LINEAR_PART) return pos / LINEAR_PART * LINEAR_YEARS;
    return LINEAR_YEARS * (MAX_YEARS / LINEAR_YEARS) ** ((pos - LINEAR_PART) / (1 - LINEAR_PART));
  }
  function yearsToPos(y) {
    if (y <= LINEAR_YEARS) return y / LINEAR_YEARS * LINEAR_PART;
    return LINEAR_PART + (1 - LINEAR_PART) * Math.log(y / LINEAR_YEARS) / Math.log(MAX_YEARS / LINEAR_YEARS);
  }
  const stepFor = y => y < 100 ? 1 : y < 1000 ? 5 : y < 5000 ? 25 : 100;

  // There was no year 0: 1 BC was followed directly by AD 1.
  function gapOf(p) {
    const gap = Math.abs(p.yearA - p.yearB);
    return (p.yearA < 0) !== (p.yearB < 0) ? gap - 1 : gap;
  }

  // Score by ratio, so being 10% off costs the same for a small or a huge gap.
  // Adding 10 to both sides keeps tiny gaps fair (guessing 3 when it was 0 is still good).
  function scoreFor(guess, real) {
    if (guess === real) return 100;
    const miss = Math.abs(Math.log((guess + 10) / (real + 10)));
    return clamp(Math.round(100 * (1 - miss / 1.2)), 0, 99);
  }
  const rating = score => score >= 80 ? 'good' : score >= 40 ? 'ok' : 'bad';
  const EMOJI = { good: '🟩', ok: '🟨', bad: '🟥' };

  function yearText(y, approx) {
    const text = y < 0 ? `${num(-y)} BC` : y < 1000 ? `AD ${y}` : String(y);
    return (approx ? 'c. ' : '') + text;
  }

  // ---------------------------------------------------------------- 3 Saving
  const store = load();

  function load() {
    const fresh = { daily: null, stats: { played: 0, streak: 0, total: 0, lastDay: 0 },
      sound: true, scanlines: true, calm: null };          // calm: null follows the device's setting
    try {
      const saved = JSON.parse(localStorage.getItem(SAVE_KEY));
      if (!saved || typeof saved !== 'object') return fresh;
      const count = n => Number.isFinite(n) && n >= 0 ? n : 0;
      for (const key in fresh.stats) fresh.stats[key] = count(saved.stats && saved.stats[key]);
      fresh.sound = saved.sound !== false;
      fresh.scanlines = saved.scanlines !== false;
      if (typeof saved.calm === 'boolean') fresh.calm = saved.calm;
      const d = saved.daily;
      if (d && Number.isInteger(d.day) && Array.isArray(d.results) && d.results.length <= ROUNDS &&
          d.results.every(r => r && Number.isFinite(r.guess) && Number.isFinite(r.score))) fresh.daily = d;
    } catch { /* blocked or damaged storage: start fresh */ }
    return fresh;
  }
  function save() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(store)); } catch { /* play on without saving */ }
  }

  // ---------------------------------------------------------------- 4 Picking puzzles
  let puzzles = [];

  // Whole days since launch, by the player's own calendar date.
  function today() {
    const d = new Date();
    return Math.max(1, Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - LAUNCH) / DAY_MS) + 1);
  }

  // Random numbers that come out the same for everyone who uses the same seed.
  function seededRandom(seed) {
    return () => {
      seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // First time through, days follow the file's order (pairs 1-5, 6-10, ...).
  // After that the whole list is reshuffled, the same way for everyone.
  function puzzlesForDay(day) {
    const days = Math.floor(puzzles.length / ROUNDS);
    const lap = Math.floor((day - 1) / days);
    const order = puzzles.slice(0, days * ROUNDS);
    if (lap > 0) {
      const random = seededRandom(lap * 7919);
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
    }
    const start = (day - 1) % days * ROUNDS;
    return order.slice(start, start + ROUNDS);
  }

  // Unlimited joins events from different pairs, so it never shows an upcoming daily question.
  let recent = [];
  function randomPuzzle() {
    // Until today's daily is finished, its events stay out so their years aren't given away.
    const events = puzzles.flatMap((p, pair) => !dailyDone() && set.includes(p) ? [] : [
      { pair, name: p.eventA, year: p.yearA, approx: p.approxA },
      { pair, name: p.eventB, year: p.yearB, approx: p.approxB },
    ]);
    const pick = ok => {
      const pool = events.filter(ok);
      return pool[Math.floor(Math.random() * pool.length)];
    };
    const a = pick(e => !recent.includes(e.name));
    const b = pick(e => !recent.includes(e.name) && e.pair !== a.pair);
    recent = [...recent, a.name, b.name].slice(-16);
    const p = { eventA: a.name, yearA: a.year, approxA: a.approx, eventB: b.name, yearB: b.year, approxB: b.approx };
    p.fact = perspective(p);
    return p;
  }

  // A true, calculated comparison for pairs that have no written fact.
  function perspective(p) {
    const newer = p.yearA > p.yearB ? p.eventA : p.eventB;
    const older = p.yearA > p.yearB ? p.eventB : p.eventA;
    const gap = gapOf(p);
    const since = gapOf({ yearA: Math.max(p.yearA, p.yearB), yearB: new Date().getFullYear() });
    if (gap === 0) return 'These two happened in the very same year.';
    if (gap > since) return `“${newer}” is closer in time to today than to “${older}”.`;
    return `More time has passed since “${newer}” (${years(since)}) than between these two events.`;
  }

  // ---------------------------------------------------------------- 5 Sound
  let audio;
  function beep(freq, length = 0.08, type = 'square', volume = 0.04, delay = 0, slideTo = freq) {
    if (!store.sound) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      const t = audio.currentTime + delay;
      const osc = audio.createOscillator(), gain = audio.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(slideTo, t + length);
      gain.gain.setValueAtTime(volume, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
      osc.connect(gain).connect(audio.destination);
      osc.start(t);
      osc.stop(t + length);
    } catch { /* no sound available */ }
  }
  const playScore = score => {
    const notes = { good: [523, 659, 784, 1047], ok: [440, 554], bad: [220, 165] }[rating(score)];
    notes.forEach((f, i) => beep(f, 0.16, 'square', 0.04, i * 0.09));
  };

  // ---------------------------------------------------------------- 6 The pixel world
  // Everything is drawn on a small canvas that CSS stretches, which makes the big pixels.
  const canvas = $('world');
  const ctx = canvas.getContext('2d');
  let px = 4, W = 0, H = 0, viewH = 0;
  let sky;
  let base = 0;                 // depth where this round's ruler starts (its "0 years")

  const mole = { y: 0, target: 0, digging: false };   // y = depth in screen pixels
  let cam = 0, shake = 0, particles = [], clouds = [];

  const SPRITES = {
    mole: ['....yyyyy......', '...yyyyyyyw....', '..yyyyyyyyww...', '..bbbbbbbbb....', '.bbbbbbbkbbb...',
           '.bbbbbbbbbbbpp.', 'bbbbbbbbbbllp..', 'bbbbblllllll...', 'bbbbllllllb....', '.bbbbllllbb....', '..pp.bbb.pp....'],
    tent: ['.........dd.........', '........dllm........', '.......ddllmm.......', '......dddllmmm......', '.....ddddllmmmm.....',
           '....dddddllmmmmm....', '...ddddddllmmmmmm...', '..dddddkkkkmmmmmmm..', '.ddddddkkkkkmmmmmmm.', 'dddddddkkkkkmmmmmmmm'],
    crate: ['cccccccc', 'cdccccdc', 'ccdccdcc', 'cccddccc', 'ccdccdcc', 'cdccccdc', 'cccccccc'],
  };
  const SPRITE_COLORS = { y: '#ffc13b', w: '#fff6d0', b: '#8d6f86', l: '#cdb2bf', p: '#f49a9a', k: '#1a1027', d: '#3a2b52', m: '#5a4274', c: '#7a4f45' };

  // Things buried in the walls: '#' is the light tone, '+' the dark one.
  const RELICS = [
    ['.##.', '.##.', '#++#', '####', '####', '#++#', '####'],                                                   // bottle
    ['.#.#.#.', '#######', '.##.##.', '###+###', '.##.##.', '#######', '.#.#.#.'],                             // gear
    ['..###..', '.#+++#.', '#+###+#', '#+#+#+#', '#+###+#', '.#+++#.', '..###..'],                             // coin
    ['.#####.', '..###..', '.#####.', '#++#++#', '#######', '#++#++#', '.#####.', '..###..'],                  // pot
    ['##......##', '####..####', '.########.', '####..####', '##......##'],                                   // bone
    ['..#####..', '.#+++++#.', '#+####++#', '#+#++#+#.', '#+#+##+#.', '#+#++++#.', '.#+####..', '..#......'], // ammonite
    ['..####..', '.######.', '##++++##', '.######.', '##++++##', '.######.', '##++++##', '..####..', '...##...'], // trilobite
  ];
  const STRATA = [
    [0, '#5a3b46'], [0.035, '#4d3444'], [0.12, '#432f45'], [0.22, '#392b45'], [0.33, '#312843'],
    [0.45, '#29253f'], [0.58, '#212139'], [0.72, '#1a1b31'], [0.86, '#131428'],
  ];
  // Below those, these layers repeat forever.
  const DEEP_STRATA = ['#14232f', '#183034', '#1c2a40', '#2a2245', '#3a2240', '#43262f', '#33212f', '#201c33'];
  const DEEP_LAYER = 0.13;
  const layerTop = i => (i < STRATA.length ? STRATA[i][0] : 1 + (i - STRATA.length) * DEEP_LAYER) * DEEP / px;
  const layerColor = i => rgb(i < STRATA.length ? STRATA[i][1] : DEEP_STRATA[(i - STRATA.length) % DEEP_STRATA.length]);

  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const hash = (x, y) => {   // steady "random" number for a pixel
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0;
    h = Math.imul(h ^ h >>> 13, 1274126177);
    return ((h ^ h >>> 16) >>> 0) / 4294967296;
  };

  function sprite(c, rows, x, y, colors) {
    rows.forEach((row, r) => {
      for (let i = 0; i < row.length; i++) {
        const color = colors[row[i]];
        if (color) { c.fillStyle = color; c.fillRect(Math.round(x) + i, Math.round(y) + r, 1, 1); }
      }
    });
  }
  function layer(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  function buildWorld() {
    viewH = innerHeight;
    px = innerWidth < 700 ? 3 : 4;
    W = Math.ceil(innerWidth / px);
    H = Math.ceil(viewH / px);
    canvas.width = W; canvas.height = H;

    // Sky: colour bands from night to a glowing horizon, then stars, moon and mesas.
    sky = layer(W, H);
    let c = sky.getContext('2d');
    const bands = ['#14122b', '#1b1636', '#261b43', '#35204f', '#4b2857', '#6b335a', '#93424f', '#c25f43', '#e88a45'];
    bands.forEach((color, i) => {
      const top = Math.round(H * (1 - (1 - i / bands.length) ** 1.5));
      c.fillStyle = color; c.fillRect(0, top, W, H - top);
      c.fillStyle = bands[i - 1] || color;          // dithered edge
      for (let x = i % 2; x < W; x += 2) c.fillRect(x, top, 1, 1);
    });
    for (let i = 0; i < W * H / 420; i++) {
      c.fillStyle = hash(i, 3) > .8 ? '#ffffff' : '#8b7fc0';
      c.fillRect(hash(i, 1) * W | 0, hash(i, 2) ** 1.6 * H * .62 | 0, 1, 1);
    }
    const mx = Math.round(W * .8), my = Math.round(H * .2), r = 11;
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      if (x * x + y * y > r * r) continue;
      c.fillStyle = (x - 4) ** 2 + (y + 3) ** 2 < 70 ? '#fff3cf' : '#d9bf9f';
      if (hash(x + 50, y >> 1) > .9) c.fillStyle = '#cbb08f';
      c.fillRect(mx + x, my + y, 1, 1);
    }
    [['#4a2850', 26, .021, 5], ['#2c1b3c', 13, .035, 9]].forEach(([color, tall, freq, seed]) => {
      c.fillStyle = color;
      for (let x = 0; x < W; x++) {                 // flat-topped desert mesas
        const wave = Math.sin(x * freq + seed) + .6 * Math.sin(x * freq * 2.3 + seed * 2);
        const h = Math.round(tall * clamp(wave * 1.6, .25, 1) + Math.sin(x * .3) * .8);
        c.fillRect(x, H - h, 1, h);
      }
    });

    chunks.clear();

    clouds = Array.from({ length: 5 }, (_, i) => ({ x: hash(i, 20) * W, y: H * (.12 + hash(i, 21) * .4), w: 26 + hash(i, 22) * 40, v: 1 + hash(i, 23) * 2 }));
    buildRuler();
    cam = cameraGoal();
  }

  // The ground has no bottom. It is drawn in slabs when they are first needed, and old slabs are dropped.
  // Slabs have strata with wavy edges, speckles and buried relics.
  const CHUNK = 128, RELIC_EVERY = 32;            // in canvas rows
  const chunks = new Map();
  function groundChunk(index) {
    if (chunks.has(index)) return chunks.get(index);
    const slab = layer(W, CHUNK), c = slab.getContext('2d');
    const image = c.createImageData(W, CHUNK), data = image.data, from = index * CHUNK;
    let first = 0;
    while (from > layerTop(first + 1) + 7) first++;
    const tops = [], colors = [];
    for (let i = first; i === first || layerTop(i - 1) < from + CHUNK + 7; i++) { tops.push(layerTop(i)); colors.push(layerColor(i)); }
    for (let x = 0; x < W; x++) {
      let i = 0;
      const wobble = Math.round(3 * Math.sin(x * .045) + 2 * Math.sin(x * .017 + 2) + 1.2 * Math.sin(x * .16));
      for (let row = 0; row < CHUNK; row++) {
        const y = from + row;
        while (i < tops.length - 1 && y > tops[i + 1] + wobble) i++;
        const n = hash(x, y), pebble = hash((x >> 1) + 900, y >> 1);
        let light = n < .04 ? 9 : n > .96 ? -8 : 0;
        if (pebble > .991) light = 20;
        if (first + i && y - tops[i] - wobble < 2) light = 12;     // bright seam between layers
        if (y < 3) light = y === 0 ? 70 : 34;                      // lit surface
        const at = (row * W + x) * 4;
        for (let k = 0; k < 3; k++) data[at + k] = colors[i][k] + light;
        data[at + 3] = 255;
      }
    }
    c.putImageData(image, 0, 0);
    for (let row = index ? 0 : RELIC_EVERY; row < CHUNK; row += RELIC_EVERY) {
      const i = (from + row) / RELIC_EVERY, y = row + Math.floor(hash(i, 8) * (RELIC_EVERY - 10));
      const age = (from + y) / (DEEP / px);       // older relics lie deeper, then any kind turns up
      const relic = RELICS[Math.min(RELICS.length - 1, Math.floor(age < 1 ? age * 5 + hash(i, 9) * 2.4 : hash(i, 9) * RELICS.length))];
      const side = i % 2 ? .5 + 14 / W : 0, room = .5 - 26 / W;
      const [r, g, b] = c.getImageData(2, y, 1, 1).data;
      const tone = add => `rgb(${r + add},${g + add},${b + add})`;
      sprite(c, relic, (side + hash(i, 10) * room) * W + 2, y, { '#': tone(38), '+': tone(12) });
    }
    chunks.set(index, slab);
    return slab;
  }
  function drawGround(top) {
    const from = Math.max(0, Math.floor(top / CHUNK)), to = Math.floor((top + H) / CHUNK);
    for (let i = from; i <= to; i++) ctx.drawImage(groundChunk(i), 0, i * CHUNK - top);
    if (chunks.size > 16) for (const i of chunks.keys()) if (i < from - 2 || i > to + 2) chunks.delete(i);
  }

  function buildRuler() {
    const marks = [0, 10, 25, 50, 75, 100, 200, 300, 500, 750, 1000, 2000, 3000, 5000, 7500, 10000, 15000];
    const notes = [[80, 'one long lifetime'], [250, 'about ten generations'], [2500, 'about 100 generations'], [12500, 'about 500 generations']];
    $('ruler').innerHTML = marks.map(y => `<span style="top:${yearsToPos(y) * DEEP}px">${num(y)}</span>`).join('') +
      notes.map(([y, text]) => `<span class="note" style="top:${yearsToPos(y) * DEEP}px">— ${text}</span>`).join('');
  }

  // Where the mole should appear on screen, as a distance from the top.
  let anchor = 0;
  function measureAnchor() {
    const screen = document.body.dataset.screen;
    if (screen === 'round') anchor = ($('prompt').getBoundingClientRect().bottom + $('dock').getBoundingClientRect().top) / 2 + 24;
    else if (screen === 'reveal') anchor = viewH * .5;
    else if (screen === 'result') anchor = Math.max(110, (72 + $('result').firstElementChild.getBoundingClientRect().top) / 2 + 20);
    else if (screen === 'end') anchor = viewH * .3;
    else anchor = Math.min(viewH * .62, $('menu').getBoundingClientRect().top - 14);
  }
  const cameraGoal = () => mole.y - anchor;

  function burst(count, colors) {
    for (let i = 0; i < count && particles.length < 160; i++) {
      particles.push({ x: W / 2 + (Math.random() - .5) * 10, y: mole.y / px, vx: (Math.random() - .5) * 70, vy: -20 - Math.random() * 55, life: .5 + Math.random() * .5, color: colors[i % colors.length] });
    }
  }

  // Between big digs the mole keeps going. Moving in whole canvas pixels keeps the scrolling steady.
  // While guessing, the ruler sinks along with the mole, so the guess itself doesn't change.
  let owed = 0, crumbs = 0;
  const isDrifting = () => !reducedMotion && !mole.digging && ['round', 'reveal', 'result', 'end'].includes(document.body.dataset.screen);
  function drift(dt) {
    if (!isDrifting()) return;
    owed += DIG_SPEED * dt;
    const step = Math.floor(owed / px) * px;
    owed -= step;
    mole.y += step; mole.target += step; cam += step;
    if (document.body.dataset.screen === 'round') base += step;
    if ((crumbs += dt) > .22) { crumbs = 0; burst(1, ['#8a6470', '#ab8492']); }
  }

  // Starts a fresh ruler at the mole's current depth.
  function rebase() {
    base = mole.target = mole.y;
  }

  let last = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(.05, (now - last) / 1000 || 0);
    last = now;
    const ease = reducedMotion ? 1 : 1 - Math.exp(-dt * 10);

    drift(dt);
    if (!mole.digging) mole.y += (mole.target - mole.y) * ease;
    cam += (cameraGoal() - cam) * (mole.digging ? 1 - Math.exp(-dt * 16) : ease);
    shake = Math.max(0, shake - dt * 3);
    const jolt = shake && !reducedMotion ? Math.round((Math.random() - .5) * shake * 6) : 0;
    const top = Math.round(cam / px) + jolt;       // world row at the top of the screen
    const surface = -top;                          // screen row of the ground line

    if (surface > 0) {
      ctx.drawImage(sky, 0, surface - H);
      drawClouds(dt, surface);
      drawCamp(surface, now);
    }
    drawGround(top);
    drawShaft(surface, now);
    drawParticles(dt, surface);

    $('marks').style.transform = `translateY(${(Math.round(base / px) - top) * px}px)`;
  }

  function drawClouds(dt, surface) {
    for (const cloud of clouds) {
      if (!reducedMotion) cloud.x += cloud.v * dt;
      if (cloud.x > W + 10) cloud.x = -cloud.w - 10;
      const x = Math.round(cloud.x), y = Math.round(cloud.y + surface - H), w = Math.round(cloud.w);
      ctx.fillStyle = 'rgba(150,100,150,.28)';
      ctx.fillRect(x, y, w, 3);
      ctx.fillRect(x + 6, y - 3, w * .55 | 0, 3);
      ctx.fillRect(x + (w * .3 | 0), y + 3, w * .5 | 0, 2);
    }
  }

  function drawCamp(surface, now) {
    const mid = Math.round(W / 2);
    // Winch over the shaft: two legs, a beam and a flag
    ctx.fillStyle = '#1d1430';
    for (let i = 0; i < 30; i++) {
      const lean = Math.round(i * .38);
      ctx.fillRect(mid - 14 + lean, surface - i, 2, 1);
      ctx.fillRect(mid + 13 - lean, surface - i, 2, 1);
    }
    ctx.fillRect(mid - 9, surface - 13, 19, 2);
    ctx.fillRect(mid, surface - 40, 1, 12);
    ctx.fillStyle = '#ffc13b';
    const flap = reducedMotion ? 0 : Math.floor(now / 260) % 2;
    ctx.fillRect(mid + 1, surface - 40, 5, 5);
    ctx.fillRect(mid + 6, surface - 39 + flap, 4, 4);
    // Tent, crates and lantern
    const left = Math.max(2, mid - 58);
    sprite(ctx, SPRITES.tent, left, surface - 10, SPRITE_COLORS);
    sprite(ctx, SPRITES.crate, mid + 26, surface - 7, SPRITE_COLORS);
    sprite(ctx, SPRITES.crate, mid + 36, surface - 7, SPRITE_COLORS);
    sprite(ctx, SPRITES.crate, mid + 30, surface - 14, SPRITE_COLORS);
    ctx.fillStyle = 'rgba(255,193,59,.16)';
    ctx.fillRect(mid + 44, surface - 9, 10, 9);
    ctx.fillStyle = '#ffc13b';
    ctx.fillRect(mid + 48, surface - 5, 3, 4);
  }

  function drawShaft(surface, now) {
    const mid = Math.round(W / 2), depth = Math.round(mole.y / px), feet = surface + depth;
    if (depth > 0) {
      ctx.fillStyle = 'rgba(8,5,18,.62)';
      ctx.fillRect(mid - 8, surface, 17, depth);
      ctx.fillStyle = 'rgba(8,5,18,.5)';           // ragged walls
      for (let y = Math.max(0, -surface); y < depth && y + surface < H; y++) {
        if (hash(1, y >> 1) > .5) ctx.fillRect(mid - 9, surface + y, 1, 1);
        if (hash(2, y >> 1) > .5) ctx.fillRect(mid + 9, surface + y, 1, 1);
      }
      ctx.fillStyle = '#8a6a4a';                   // rope
      for (let y = Math.ceil(Math.max(0, -surface) / 3) * 3; y < depth - 10 && y + surface < H; y += 3) ctx.fillRect(mid, surface + y, 1, 2);
    }
    // Lantern light in hard-edged rings
    const flicker = reducedMotion ? 0 : Math.sin(now / 140);
    [[34, .05], [24, .07], [14, .1]].forEach(([radius, alpha]) => {
      ctx.fillStyle = `rgba(255,190,80,${alpha})`;
      const r = Math.round(radius + flicker);
      for (let y = -r; y <= r; y++) {
        const half = Math.round(Math.sqrt(r * r - y * y));
        ctx.fillRect(mid - half, feet - 6 + y, half * 2, 1);
      }
    });
    const drifting = isDrifting();
    const bob = mole.digging ? Math.floor(now / 60) % 2 : drifting ? Math.floor(now / 150) % 2 : reducedMotion ? 0 : Math.floor(now / 520) % 2;
    sprite(ctx, SPRITES.mole, mid - 7, feet - 11 + (mole.digging ? bob * 2 - 1 : -bob), SPRITE_COLORS);
  }

  function drawParticles(dt, surface) {
    particles = particles.filter(p => (p.life -= dt) > 0);
    for (const p of particles) {
      p.vy += 160 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x), Math.round(p.y + surface), 2, 2);
    }
  }

  // Moves the mole to a depth over time. Clicking or tapping skips to the end.
  let skip = false;
  function travel(to, ms, onStep) {
    if (reducedMotion) ms = 0;
    return new Promise(done => {
      const from = mole.y, start = performance.now();
      mole.digging = true;
      const step = now => {
        const t = skip || !ms ? 1 : clamp((now - start) / ms, 0, 1);
        const eased = t < .5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
        mole.y = mole.target = from + (to - from) * eased;
        if (onStep) onStep(t);
        if (t < 1) return requestAnimationFrame(step);
        mole.digging = false;
        done();
      };
      requestAnimationFrame(step);
    });
  }

  // ---------------------------------------------------------------- 7 Screens and rounds
  let mode = 'daily';           // or 'unlimited'
  let day = 1, set = [], puzzle = null;
  let guess = 0, touched = false, busy = false;
  let run = [];                 // scores in this unlimited run

  const dailyResults = () => store.daily && store.daily.day === day ? store.daily.results : [];
  const dailyDone = () => dailyResults().length >= ROUNDS;
  const sum = list => list.reduce((a, b) => a + b, 0);

  function show(screen) {
    document.body.dataset.screen = screen;
    $('quit').hidden = !['round', 'result'].includes(screen);
    measureAnchor();
  }

  // Why Unlimited can't be played right now, or '' if it can. Open to everyone for now.
  // A paywall check would go here, returning the text to show on the locked button.
  const unlimitedLock = () => '';

  function goHome() {
    mode = 'daily';
    day = today();
    set = puzzlesForDay(day);
    const results = dailyResults(), done = dailyDone(), streak = liveStreak();
    $('startLabel').textContent = done ? "Today's result" : results.length ? 'Continue daily dig' : 'Daily dig';
    $('startNote').innerHTML = done ? `${sum(results.map(r => r.score))}/500 · next dig in <span class="countdown"></span>`
      : results.length ? `Round ${results.length + 1} of ${ROUNDS}`
      : `Dig #${day} · ${streak ? `Streak ${streak}` : `${ROUNDS} rounds`}`;
    $('start').disabled = false;
    $('unlimitedNote').textContent = unlimitedLock() || 'Random rounds, no end';
    $('homeUnlimited').disabled = Boolean(unlimitedLock());
    $('start').classList.toggle('primary', !done);       // gold marks what to play next
    $('homeUnlimited').classList.toggle('primary', done);
    $('guessLine').hidden = $('realLine').hidden = true;
    base = mole.target = 0;
    paintStats();
    tickCountdown();
    show('home');
  }

  function startUnlimited() {
    if (unlimitedLock()) return;
    beep(330, .08);
    mode = 'unlimited'; run = []; recent = [];
    startRound();
  }

  function paintStats() {
    const { played, total } = store.stats;
    const values = { played, streak: liveStreak(), average: played ? Math.round(total / played) : 0 };
    for (const el of document.querySelectorAll('[data-stat]')) el.textContent = values[el.dataset.stat];
  }

  // A streak only counts if you played today or yesterday.
  const liveStreak = () => store.stats.lastDay >= today() - 1 ? store.stats.streak : 0;

  function updateHud() {
    const scores = mode === 'daily' ? dailyResults().map(r => r.score) : run;
    const shown = mode === 'daily' ? scores : scores.slice(-ROUNDS);
    $('tiles').innerHTML = Array.from({ length: ROUNDS }, (_, i) =>
      `<i class="tile ${i < shown.length ? rating(shown[i]) : ''}"></i>`).join('');
    if (mode === 'daily') {
      $('hudScoreLabel').textContent = 'Score';
      $('hudScore').textContent = sum(scores);
    } else {
      $('hudScoreLabel').textContent = 'Avg';
      $('hudScore').textContent = scores.length ? Math.round(sum(scores) / scores.length) : '-';
    }
  }

  function startRound() {
    const number = (mode === 'daily' ? dailyResults().length : run.length) + 1;
    puzzle = mode === 'daily' ? set[number - 1] : randomPuzzle();
    guess = 0; touched = false; busy = false; skip = false;
    $('guessLine').hidden = $('realLine').hidden = true;
    rebase();                           // carry on down from wherever the last round ended
    updateHud();
    if (mode === 'daily') $('tiles').children[number - 1].classList.add('now');
    $('hudRound').textContent = mode === 'daily' ? `${number} of ${ROUNDS}` : `Round ${number}`;
    $('promptLabel').textContent = mode === 'daily' ? `Round ${number} of ${ROUNDS}` : `Unlimited, round ${number}`;
    $('eventA').textContent = puzzle.eventA;
    $('eventB').textContent = puzzle.eventB;
    $('lock').disabled = true;
    $('slider').value = 0;
    paintGuess();
    show('round');
    $('slider').focus({ preventScroll: true });
    $('live').textContent = `${$('promptLabel').textContent}. ${puzzle.eventA}, and ${puzzle.eventB}. How many years apart?`;
  }

  function setGuess(value, fromSlider) {
    if (busy) return;
    const next = clamp(value, 0, MAX_YEARS);
    if (next !== guess) beep(180 + yearsToPos(next) * 420, .025, 'square', .012);
    guess = next;
    touched = true;
    if (!fromSlider) $('slider').value = Math.round(yearsToPos(guess) * 1000);
    $('lock').disabled = false;
    mole.target = base + yearsToPos(guess) * DEEP;
    paintGuess();
  }

  function paintGuess() {
    const text = !touched ? 'Drag to dig' : guess === 0 ? 'Same year' : years(guess);
    $('guess').textContent = text;
    $('guess').classList.toggle('idle', !touched);
    $('slider').setAttribute('aria-valuetext', touched ? text : '0 years');
    const pos = yearsToPos(guess);
    $('slider').style.setProperty('--fill', `calc(${pos * 100}% + ${14 - pos * 28}px)`);
    $('hudDepth').textContent = shortYears(guess);
  }

  function nudge(direction) {
    const size = guess < 1000 ? 1 : guess < 5000 ? 10 : 100;
    setGuess(guess + direction * size);
  }

  async function lockIn() {
    if (busy || !touched || document.body.dataset.screen !== 'round') return;
    busy = true;
    const real = gapOf(puzzle), score = scoreFor(guess, real);
    record(score);                      // saved right away, so a refresh can't undo a guess
    beep(240, .1, 'square', .05, 0, 480);

    // Fade the ruler out, restart it at the mole, then dig down past fresh ground to the real gap
    show('reveal');
    $('marks').classList.add('moving');
    if (!reducedMotion) await wait(320);
    rebase();
    placeLine('guessLine', guess, `You: ${years(guess)}`);
    $('marks').classList.remove('moving');
    const goal = base + yearsToPos(real) * DEEP;
    let lastThud = 0;
    await travel(goal, 700 + 1700 * yearsToPos(real), () => {
      const depth = (mole.y - base) / DEEP;
      $('hudDepth').textContent = shortYears(Math.round(posToYears(depth)));
      if (performance.now() - lastThud > 90 && !skip) {
        lastThud = performance.now();
        beep(130 - depth * 60 + Math.random() * 20, .05, 'triangle', .07);
        burst(3, ['#8a6470', '#5a3b46', '#ab8492']);
      }
    });
    placeLine('realLine', real, `Real: ${years(real)}`);
    $('hudDepth').textContent = shortYears(real);
    shake = 1;
    beep(90, .22, 'sawtooth', .07, 0, 40);
    burst(score >= 80 ? 60 : 24, score >= 80 ? ['#ffc13b', '#fff6d0', '#58c46b'] : ['#ffc13b', '#8a6470']);
    if (!reducedMotion) await wait(skip ? 250 : 750);
    showResult(real, score);
  }

  function placeLine(id, value, text) {
    const line = $(id);
    line.style.top = `${yearsToPos(value) * DEEP}px`;
    line.firstElementChild.textContent = text;
    line.hidden = false;
  }

  function record(score) {
    if (mode === 'unlimited') { run.push(score); return; }
    if (!store.daily || store.daily.day !== day) store.daily = { day, results: [] };
    store.daily.results.push({ guess, score });
    const { stats } = store;
    if (dailyDone() && stats.lastDay !== day) {
      stats.streak = stats.lastDay === day - 1 ? stats.streak + 1 : 1;
      stats.played++;
      stats.total += sum(store.daily.results.map(r => r.score));
      stats.lastDay = day;
    }
    save();
  }

  function verdictFor(score) {
    if (score === 100) return 'Bullseye';
    if (score >= 80) return 'Struck gold';
    if (score >= 40) return 'Getting warm';
    return 'Way off';
  }

  function showResult(real, score) {
    const aIsOlder = puzzle.yearA <= puzzle.yearB;
    const [older, newer] = aIsOlder ? ['A', 'B'] : ['B', 'A'];
    $('realGap').textContent = real ? years(real) : 'Same year';
    $('verdict').textContent = verdictFor(score);
    $('points').className = $('verdict').className = `${rating(score)}-text`;
    $('verdict').classList.add('label');
    $('oldYear').textContent = yearText(puzzle[`year${older}`], puzzle[`approx${older}`]);
    $('newYear').textContent = yearText(puzzle[`year${newer}`], puzzle[`approx${newer}`]);
    $('oldName').textContent = puzzle[`event${older}`];
    $('newName').textContent = puzzle[`event${newer}`];

    // Both bars share one scale. If the guess is far too big, its bar ends in an arrow.
    const longest = Math.max(real, guess) || 1;
    const realShare = real ? Math.max(.6, real / longest) : 1;
    const guessShare = real ? guess / real * realShare : guess ? 1 : 0;
    $('realSpan').style.width = `${realShare * 100}%`;
    $('realSpan').classList.toggle('zero', !real);
    $('guessBar').style.width = `${Math.min(1, guessShare) * 100}%`;
    $('guessBar').classList.toggle('over', guessShare > 1.001 || (!real && guess > 0));
    const off = Math.abs(guess - real);
    $('guessNote').textContent = off ? `You said ${years(guess)}, ${num(off)} too ${guess > real ? 'many' : 'few'}` : `You said ${years(guess)}. Exactly right!`;

    $('factLabel').textContent = mode === 'daily' ? 'Fun fact' : 'Perspective';
    $('fact').textContent = puzzle.fact;
    $('next').textContent = mode === 'daily' && dailyDone() ? 'See results' : 'Next round';
    updateHud();
    show('result');
    $('result').firstElementChild.scrollTop = 0;
    $('next').focus({ preventScroll: true });
    $('live').textContent = `Real gap: ${years(real)}. ${score} points. ${puzzle.fact}`;
    playScore(score);
    countUp($('points'), score, '+');
  }

  function countUp(el, to, prefix = '') {
    const start = performance.now();
    const step = now => {
      const t = reducedMotion ? 1 : clamp((now - start) / 600, 0, 1);
      el.textContent = prefix + Math.round(to * t);
      if (t < 1) requestAnimationFrame(step);
    };
    step(start);
  }

  function showEnd() {
    mode = 'daily';
    const results = dailyResults(), scores = results.map(r => r.score), total = sum(scores);
    $('guessLine').hidden = $('realLine').hidden = true;
    $('endTitle').textContent = `How Long Ago? #${day}`;
    countUp($('endScore').firstElementChild, total);
    $('endTiles').innerHTML = scores.map((s, i) => `<i class="tile ${rating(s)}" style="animation-delay:${i * 90}ms"></i>`).join('');
    $('endTiles').setAttribute('aria-label', `Round scores: ${scores.join(', ')}`);
    paintStats();
    $('recap').replaceChildren(...results.map((r, i) => {
      const li = document.createElement('li');
      li.innerHTML = `<i class="tile ${rating(r.score)}"></i><div><span></span><small></small></div><b>${r.score}</b>`;
      li.querySelector('span').textContent = `${set[i].eventA} / ${set[i].eventB}`;
      li.querySelector('small').textContent = `${years(gapOf(set[i]))}, you said ${num(r.guess)}`;
      return li;
    }));
    $('shareText').hidden = true;
    $('share').textContent = 'Share';
    tickCountdown();
    show('end');
    $('end').firstElementChild.scrollTop = 0;
  }

  function shareMessage() {
    const scores = dailyResults().map(r => r.score);
    return `How Long Ago? #${day} — ${sum(scores)}/500 ${scores.map(s => EMOJI[rating(s)]).join('')}`;
  }

  async function share() {
    const text = shareMessage();
    let copied = false;
    try { await navigator.clipboard.writeText(text); copied = true; } catch { /* try the older way */ }
    const box = $('shareText');
    box.value = text;
    if (!copied) {
      box.hidden = false;
      box.focus();
      box.setSelectionRange(0, text.length);
      try { copied = document.execCommand('copy'); } catch { /* leave it selected to copy by hand */ }
      box.hidden = copied;
    }
    $('share').textContent = copied ? 'Copied!' : 'Copy the text below';
    $('live').textContent = copied ? 'Result copied' : 'Copy the text below';
    if (copied) {
      beep(880, .1);
      setTimeout(() => { $('share').textContent = 'Share'; }, 1800);
    }
  }

  function tickCountdown() {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const s = Math.max(0, Math.floor((midnight - now) / 1000));
    const text = [s / 3600, s / 60 % 60, s % 60].map(n => String(Math.floor(n)).padStart(2, '0')).join(':');
    for (const el of document.querySelectorAll('.countdown')) el.textContent = text;
  }

  function everySecond() {
    const screen = document.body.dataset.screen;
    if (screen === 'end' || screen === 'home') tickCountdown();
    if ((screen === 'end' || screen === 'home') && puzzles.length && today() !== day) goHome();   // a new day began
  }

  function next() {
    beep(330, .06);
    if (mode === 'daily' && dailyDone()) showEnd();
    else startRound();
  }

  // ---------------------------------------------------------------- 8 Start-up
  async function loadPuzzles() {
    if (location.protocol !== 'file:') {
      const response = await fetch('puzzles.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error(`puzzles.json: ${response.status}`);
      return response.json();
    }
    // Browsers won't fetch files when index.html is opened by double-click, so use the script copy.
    await new Promise((done, fail) => {
      const script = document.createElement('script');
      script.src = 'puzzles-offline.js';
      script.onload = done;
      script.onerror = () => fail(new Error('puzzles-offline.js is missing'));
      document.head.append(script);
    });
    return window.OFFLINE_PUZZLES;
  }

  function wireUp() {
    $('start').onclick = () => { beep(330, .08); if (dailyDone()) showEnd(); else startRound(); };
    $('homeUnlimited').onclick = $('unlimited').onclick = startUnlimited;
    $('quit').onclick = $('toMenu').onclick = () => { beep(330, .06); goHome(); };
    wireBoxes();
    $('slider').oninput = e => {
      const raw = posToYears(e.target.value / 1000), step = stepFor(raw);
      setGuess(Math.round(raw / step) * step, true);
    };
    $('slider').onkeydown = e => {
      const move = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      if (move) { e.preventDefault(); nudge(move * (e.shiftKey ? 10 : 1)); }
      if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); lockIn(); }
    };
    // + and - repeat while held down. A plain click (or keyboard press) moves one step.
    for (const [id, direction] of [['minus', -1], ['plus', 1]]) {
      let timer, held = false;
      const stop = () => clearTimeout(timer);
      const repeat = () => { held = true; nudge(direction); timer = setTimeout(repeat, 55); };
      $(id).onpointerdown = () => { held = false; stop(); timer = setTimeout(repeat, 380); };
      $(id).onpointerup = $(id).onpointerleave = $(id).onpointercancel = stop;
      $(id).onclick = () => { if (!held) nudge(direction); held = false; };
      $(id).oncontextmenu = e => e.preventDefault();
    }
    $('lock').onclick = lockIn;
    $('next').onclick = next;
    $('share').onclick = share;
    $('mute').onclick = () => changeSetting('sound', !store.sound);
    addEventListener('pointerdown', () => { if (document.body.dataset.screen === 'reveal') skip = true; });

    let timer;
    addEventListener('resize', () => {
      clearTimeout(timer);
      timer = setTimeout(() => { viewH = innerHeight; measureAnchor(); buildWorld(); }, 120);
    });
    setInterval(everySecond, 1000);
  }

  // Settings are saved next to the stats and take effect straight away.
  function applySettings() {
    reducedMotion = store.calm ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.body.classList.toggle('calm', reducedMotion);
    document.body.classList.toggle('no-scanlines', !store.scanlines);
    $('mute').setAttribute('aria-pressed', store.sound);
    $('setSound').checked = store.sound;
    $('setScanlines').checked = store.scanlines;
    $('setCalm').checked = reducedMotion;
  }
  function changeSetting(name, value) {
    store[name] = value;
    save();
    applySettings();
    beep(660, .06);
  }

  function wireBoxes() {
    for (const button of document.querySelectorAll('[data-opens]')) {
      button.onclick = () => { beep(330, .06); $(button.dataset.opens).showModal(); };
    }
    for (const box of document.querySelectorAll('dialog')) {
      box.onclick = e => {                       // a click outside the box closes it
        const r = box.getBoundingClientRect();
        if (e.target === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) box.close();
      };
    }
    $('setSound').onchange = e => changeSetting('sound', e.target.checked);
    $('setScanlines').onchange = e => changeSetting('scanlines', e.target.checked);
    $('setCalm').onchange = e => changeSetting('calm', e.target.checked);

    // Reset needs a second press, because it can't be undone.
    let sure = false;
    const relax = () => { sure = false; $('reset').textContent = 'Reset'; };
    $('settingsBox').addEventListener('close', relax);
    $('reset').onclick = () => {
      if (!sure) { sure = true; $('reset').textContent = 'Erase it all?'; return; }
      store.daily = null;
      store.stats = { played: 0, streak: 0, total: 0, lastDay: 0 };
      save();
      relax();
      $('reset').textContent = 'Erased';
      if (puzzles.length) goHome();
    };
  }

  async function init() {
    $('ticks').innerHTML = [0, 50, 100, 1000, 10000].map(y => {
      const pos = yearsToPos(y);
      return `<span style="left:calc(${pos * 100}% + ${14 - pos * 28}px)">${num(y)}</span>`;
    }).join('');
    applySettings();
    viewH = innerHeight;
    show('home');
    buildWorld();
    requestAnimationFrame(frame);
    wireUp();
    try {
      puzzles = await loadPuzzles();
      if (!Array.isArray(puzzles) || puzzles.length < ROUNDS) throw new Error('not enough puzzles');
      goHome();
    } catch (error) {
      console.error(error);
      puzzles = [];
      $('startNote').textContent = $('unlimitedNote').textContent = 'Not available';
      $('message').textContent = "Today's puzzle didn't load. Check your connection and refresh the page.";
      $('message').hidden = false;
    }
  }
  init();
})();
