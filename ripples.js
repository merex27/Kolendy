const canvas = document.querySelector("canvas");
const scene = document.querySelector(".scene");
const pen = canvas.getContext("2d");
const media = document.querySelector("audio");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
let analyser, frequencies, previous;
let signal = 0, averageFlux = 0, peakFlux = 0, lastBeat = -Infinity;
const spectrum = new Float32Array(32);
const levels = new Float32Array(32);
let bands;

function listenTo(source) {
  analyser = source.context.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = .28;
  frequencies = new Float32Array(analyser.frequencyBinCount);
  previous = new Float32Array(analyser.frequencyBinCount);
  bands = frequencies.map((_, i) => {
    const hz = i * analyser.context.sampleRate / analyser.fftSize;
    // Give the lowest bands at least one FFT bin each at 44.1 and 48 kHz.
    return Math.min(31, Math.floor(32 * Math.log1p(hz / 400) / Math.log1p(20000 / 400)));
  });
  source.connect(analyser);
}

// Smooth the overall level and individual bands independently of the beat clock.
function readSignal(now, dt) {
  analyser.getFloatFrequencyData(frequencies);
  levels.fill(0);
  for (let i = 0; i < frequencies.length; i++) {
    const band = bands[i];
    const level = Math.max(0, Math.min(1, (frequencies[i] + 84) / 65));
    levels[band] = Math.max(levels[band], level * level);
  }
  let sum = 0;
  for (let i = 0; i < spectrum.length; i++) {
    const smoothing = 1 - Math.exp(-dt / (levels[i] > spectrum[i] ? 65 : 240));
    spectrum[i] += (levels[i] - spectrum[i]) * smoothing;
    sum += spectrum[i];
  }
  signal = Math.min(1, sum * 3 / spectrum.length);

  // Only newly added tracks without beat timings need live onset detection.
  if (beatTimes[current.file]) return;
  const binHz = analyser.context.sampleRate / analyser.fftSize;
  let flux = 0;
  for (let i = 1; i * binHz < 8000 && i < frequencies.length; i++) {
    const hz = i * binHz;
    const energy = 10 ** (frequencies[i] / 20);
    const rise = Math.max(0, energy - previous[i]);
    previous[i] = energy;
    flux += rise * (hz < 200 ? 3 : hz < 1800 ? .65 : .25);
  }
  // After a strong hit, let its quieter tail fall away before retriggering.
  peakFlux *= Math.exp(-dt / (flux < averageFlux * .25 ? 150 : 510));
  const threshold = Math.max(.015, averageFlux * 2.8, peakFlux * .97);
  if (flux > threshold && now - lastBeat > 380) {
    lastBeat = now;
  }
  peakFlux = Math.max(peakFlux, flux);
  averageFlux += (flux - averageFlux) * (1 - Math.exp(-dt / 460));
}

media.addEventListener("seeking", () => {
  previous?.fill(0);
  spectrum.fill(0);
  signal = 0;
  averageFlux = peakFlux = 0;
  lastBeat = -Infinity;
});

// Cache the glyphs in solid shades so the animation only copies small tiles.
const shades = [
  "#403450", "#584570", "#755899", "#9270bb", "#aa88df", "#c3a0f3",
  "#d8baff", "#ebd7ff", "#f1a8d1", "#ffb7cb", "#ffc9b9", "#ffe0c1", "#fff3dc",
  "#284647", "#417477", "#60a39d", "#90d1bc", "#c4f2da", "#91a4da", "#d9e7ff",
  "#44404f", "#635f71", "#888599", "#adaabc", "#d0cddd", "#e7e6ef",
  "#735052", "#ab7660", "#dfa579", "#ffe095", "#ff878f", "#e7afff"
];
const glyphs = ".,-~:;=+*x%#@/\\^|_o'O";
const atlas = document.createElement("canvas");
const landscape = document.createElement("canvas");
const foreground = document.createElement("canvas");
const shore = .51;
let width, height, starX, unit, cell, pixels, size, leftEdge, topEdge, rightEdge, bottomEdge;
const surface = [];
const breakers = [];
const bulbs = [];

function resize() {
  // The scene defines the original scale. The canvas reveals more scenery around it.
  const box = scene.getBoundingClientRect();
  const screen = canvas.getBoundingClientRect();
  width = box.width * .86;
  height = box.height * .86;
  leftEdge = screen.left - box.left - (box.width - width) / 2;
  topEdge = screen.top - box.top - (box.height - height) / 2;
  rightEdge = leftEdge + screen.width;
  bottomEdge = topEdge + screen.height;
  canvas.style.setProperty("--shore", height * .85 - topEdge + "px");
  canvas.style.setProperty("--end", height - topEdge + "px");
  starX = width * .416;
  const ratio = Math.max(1, Math.min(devicePixelRatio, 2, 2560 / screen.width));
  canvas.width = screen.width * ratio;
  canvas.height = screen.height * ratio;
  pen.setTransform(ratio, 0, 0, ratio, -leftEdge * ratio, -topEdge * ratio);
  unit = Math.min(width / 840, height / 380);
  cell = Math.max(3.6, 6.2 * unit);
  pixels = Math.ceil(cell * 2.3 * ratio);
  size = pixels / ratio;
  atlas.width = pixels * glyphs.length;
  atlas.height = pixels * shades.length;
  const ink = atlas.getContext("2d");
  ink.textAlign = "center";
  ink.textBaseline = "middle";
  ink.font = "bold " + Math.round(cell * 1.85 * ratio) + "px Consolas, monospace";
  shades.forEach((color, row) => {
    ink.fillStyle = color;
    for (let col = 0; col < glyphs.length; col++) {
      ink.fillText(glyphs[col], (col + .5) * pixels, (row + .5) * pixels);
    }
  });
  const ledge = buildLandscape();
  buildTree();
  buildSurface(ledge);
  draw();
}

function stamp(x, y, glyph, shade, target = pen, scale = 1) {
  const tile = size * scale;
  target.drawImage(atlas, glyph * pixels, shade * pixels, pixels, pixels,
    Math.round(x - tile / 2), Math.round(y - tile / 2), tile, tile);
}

// White snow and gray shadows connect the land to the waterline.
function drawBankFace(ink, x, cap, waterline, column) {
  const rise = waterline - cap;
  const rows = Math.max(1, Math.round(rise / cell));
  const facet = Math.sin(column * .48) + .45 * Math.sin(column * .91);
  for (let j = 0; j < rows; j++) {
    const depth = j / rows;
    const grain = noise(column, j + 23);
    const symbol = j === 0 ? (grain > .7 ? "-" : "_")
      : grain > .79 ? (facet > 0 ? "/" : "\\") : grain > .47 ? ":" : ".";
    const shade = j === 0 ? (facet > .75 ? 25 : 24)
      : 20 + Math.max(0, Math.min(3, Math.floor(3.4 - depth * 3 + facet * .7)));
    stamp(x, cap + depth * rise, glyphs.indexOf(symbol), shade, ink);
  }
}

// Draw the snowy ridges and fir trees once per resize. Each cell contains
// a single printable character, with nearer trees hiding the slope behind.
function buildLandscape() {
  landscape.width = canvas.width;
  landscape.height = canvas.height;
  const ink = landscape.getContext("2d");
  ink.setTransform(pen.getTransform());
  const cols = Math.floor(width / cell);
  const rows = Math.floor(height * shore / (cell * 1.22));
  const grid = Array.from({ length: rows + 1 }, () => new Map());
  const first = Math.floor(leftEdge / width * cols);
  const last = Math.ceil(rightEdge / width * cols);
  const peaks = [
    [-2,.32],[-.72,.30],[-.59,.17],[-.45,.33],[-.34,.24],[-.27,.34],
    [-.12,.135],[-.055,.23],[0, .29], [.09, .38], [.17, .32], [.20, .34], [.30, .175],
    [.343, .26], [.368, .235], [.46, .395], [.50, .355], [.54, .39],
    [.63, .27], [.66, .30], [.737, .19], [.822, .32], [.845, .30],
    [.94, .405], [1,.31],[1.09,.19],[1.17,.29],[2,.38]
  ];
  let edge = 1;
  for (let i = first; i <= last; i++) {
    const x = i / cols;
    while (x > peaks[edge][0]) edge++;
    const [a, left] = peaks[edge - 1], [b, right] = peaks[edge];
    const ridge = left + (right - left) * (x - a) / (b - a);
    const lit = (left < right) === (x < .5);
    const top = Math.round((ridge + .016 * (noise(i, 9) - .5)) * rows / shore);
    const snow = (.395 - ridge) * rows * (.65 + noise(i, 4) * 1.15);
    for (let j = top; j < rows; j++) {
      const grain = noise(i, j);
      const slope = left < right ? "\\" : "/";
      const depth = j - top;
      const face = noise(Math.floor(i + (lit ? 1 : -1) * depth * .55), 0);
      const snowy = depth === 0 || depth < snow * (lit ? 1 : .45);
      const light = (lit ? 1 : 0) + Math.floor(2 * face + grain);
      if (snowy) {
        grid[j].set(i, [grain < .48 ? slope : grain < .78 ? "*" : "+", light >= 2 ? 19 : 18]);
      } else if (grain > .12) {
        grid[j].set(i, [grain > .78 ? slope : grain > .46 ? ":" : ".", light]);
      }
    }
    if (x < .54) grid[rows].set(i, [noise(i, 8) > .5 ? "-" : "_", Math.abs(x - .416) < .07 ? 9 : 3]);
  }

  // Each promontory has a separate height and reach into the lake.
  const coast = [
    [.54,0,0],[.61,.7,.9],[.69,2,3.5],[.75,1,1.7],[.84,3,5.7],
    [.88,2.6,5],[.93,2,3.2],[1.04,4,7],[1.2,3,4.2],[2,4,5]
  ];
  const ledge = new Map();
  const ground = new Map();
  let segment = 1;
  for (let i = Math.ceil(cols * .54); i <= last; i++) {
    const u = i / cols;
    while (u > coast[segment][0]) segment++;
    const [a, start, low] = coast[segment - 1], [b, end, high] = coast[segment];
    const fraction = (u - a) / (b - a);
    const offset = start + (end - start) * fraction;
    const elevation = low + (high - low) * fraction;
    const cap = height * shore - cell * elevation;
    const waterline = height * shore + cell * (1.35 + offset * .84);
    ledge.set(i, waterline);
    ground.set(i, Math.floor(cap * rows / (height * shore)));
    drawBankFace(ink, u * width, cap, waterline, i);
  }

  function fir(x, heightFraction) {
    const trunk = Math.round(cols * x);
    const base = ground.get(trunk) ?? rows;
    const h = Math.max(3, Math.round(rows * heightFraction / shore));
    for (let j = 0; j < h; j++) {
      const t = j / h;
      const span = Math.floor(h * (.09 + .21 * t) * (.44 + .7 * ((t * 3) % 1)));
      for (let dx = -span; dx <= span; dx++) {
        const grain = noise(trunk + dx, j);
        const rim = Math.abs(dx) === span;
        const symbol = !span ? "^" : rim ? (dx < 0 ? "/" : "\\") : grain < .45 ? "x" : "+";
        const color = rim ? (h < 6 ? 15 : dx < 0 ? 16 : 15) : (grain < .45 ? 13 : 14);
        grid[base - h + j].set(trunk + dx, [symbol, color]);
      }
    }
    if (h > 5) grid[base].set(trunk, ["|", 14]);
  }
  for (let i = first; i <= last; i += 2 + Math.floor(noise(i, 8) * 2)) {
    const side = Math.min(.55, Math.abs(i / cols - .5));
    if (side > .05) fir(i / cols, .035 + noise(i, 3) * (side - .05) * .35);
  }
  for (let i = first; i <= last; i += 6) {
    if (i < cols * .04 || i > cols * .96) fir(i / cols, .13 + .21 * noise(i, 3));
  }
  for (const [x, h] of [
    [.05,.18],[.22,.21],[.27,.16],[.31,.10],[.347,.14],[.385,.087],
    [.58,.08],[.62,.12],[.66,.15],[.7,.10],[.745,.19],[.79,.15],
    [.835,.25],[.885,.19],[.924,.275],[.956,.13]
  ]) {
    fir(x, h);
  }

  grid.forEach((row, j) => row.forEach(([symbol, color], i) => {
    if (j > (ground.get(i) ?? rows)) return;
    const x = i * width / cols;
    const y = j * height * shore / rows;
    stamp(x, y, glyphs.indexOf(symbol), color, ink);
    if (j < rows && noise(j, i) > (ledge.has(i) ? .9 : .83)) {
      const reflection = (ledge.get(i) ?? height * shore) + (height * shore - y) * .42;
      const reflected = ledge.has(i) ? 21 : color >= 18 ? 3 : color >= 13 ? 13 : Math.floor(color * .4);
      stamp(x, reflection, noise(i, j) > .5 ? 2 : 0, reflected, ink);
    }
  }));
  return ledge;
}

// A separate foreground layer lets the branches obscure both the shore and water.
function buildTree() {
  bulbs.length = 0;
  foreground.width = canvas.width;
  foreground.height = canvas.height;
  const ink = foreground.getContext("2d");
  ink.setTransform(pen.getTransform());
  const x = width * .148, top = height * .135;
  const rows = Math.max(14, Math.round(.53 * height / (cell * 1.26)));
  const step = .53 * height / rows;
  const radius = Math.min(width * .122, height * .215);
  // The near bank runs all the way from the left shore, beneath the trunk.
  ink.fillStyle = "#121116";
  for (let i = Math.floor(leftEdge / cell); i * cell < width * .34; i++) {
    const t = i * cell / (width * .34);
    const bank = bankHeight(t);
    ink.fillRect((i - .5) * cell, height * shore, cell + 1, bank - height * shore + step);
    const rise = Math.min(bank - height * shore, cell * (4.5 + 1.6 * Math.sin(t * 10) + .8 * Math.sin(t * 23)));
    const cap = bank - rise;
    drawBankFace(ink, i * cell, cap, bank, i);
    for (let j = 1; cap - j * step > height * shore; j++) {
      const grain = noise(i, j);
      if (grain > .77) stamp(i * cell, cap - j * step, 0, grain > .95 ? 23 : 21, ink);
    }
  }
  const tiers = 4;
  const branches = [];
  // Drape one strand across each tier. Ornaments hang from alternate lights.
  const ornaments = new Map();
  for (let tier = 0; tier < tiers; tier++) {
    const span = Math.max(2, Math.round(radius * (.16 * tier + .24) / cell));
    const colors = [30, 29, 31, 10];
    for (let i = -span; i <= span; i++) {
      const arc = .51 + .25 * (1 - (i / span) ** 2);
      const row = Math.floor((tier + arc) * rows / tiers);
      const light = (i + span) % 3 === 0;
      ornaments.set(row + "," + i, [light ? "*" : "~", light ? 29 : 28]);
      if (!light) continue;
      bulbs.push({ x: x + i * cell, y: top + row * step, phase: noise(i, tier) * 6.28 });
      const color = colors[((i + span) / 3 + tier) % colors.length];
      if (row + 1 < (tier + 1) * rows / tiers) {
        ornaments.set((row + 1) + "," + i, [i % 2 ? "o" : "O", color]);
      }
    }
  }
  for (let row = 0; row < rows; row++) {
    const t = row / rows;
    const tier = Math.floor(t * tiers);
    const spread = (tier * .16 + (t * tiers - tier) * .56);
    const span = Math.round(radius * spread / cell);
    const y = top + row * step;
    ink.fillStyle = "#121116";
    ink.fillRect(x - (span + 1) * cell, y - step * .55, (2 * span + 2) * cell, step * 1.15);
    for (let i = -span; i <= span; i++) {
      const grain = noise(i, row);
      const edge = span - Math.abs(i);
      const symbol = edge === 0 ? (i === 0 ? "^" : i < 0 ? "/" : "\\") :
        grain < .32 ? "x" : grain < .71 ? "+" : "*";
      const shade = edge === 0 ? 17 : edge === 1 ? 16 : grain < .32 ? 14 : 15;
      const decoration = ornaments.get(row + "," + i);
      const [mark, color] = decoration || [symbol, shade];
      branches.push([x + i * cell, y, glyphs.indexOf(mark), color]);
    }
  }
  for (const branch of branches) stamp(...branch, ink);
  // Tapered bark, a knot and roots sinking into the snow.
  const trunk = ["  |:|  ", "  |o|  ", " /|:|\\ ", "_/   \\_"];
  const base = top + rows * step;
  const barkStep = Math.min(step, height * .017);
  trunk.forEach((line, j) => {
    for (let i = 0; i < line.length; i++) {
      if (line[i] === " ") continue;
      const color = line[i] === "_" ? 23 : i > 3 ? 28 : i < 3 ? 26 : 27;
      stamp(x + (i - 3) * cell, base + j * barkStep, glyphs.indexOf(line[i]), color, ink);
    }
  });
  ["  *  ", "+*@*+", " * * "].forEach((line, j) => {
    for (let i = 0; i < line.length; i++) {
      if (line[i] !== " ") stamp(x + (i - 2) * cell, top + (j - 3) * step,
        glyphs.indexOf(line[i]), i === 2 ? 12 : 29, ink);
    }
  });
}

function noise(x, y) {
  const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

// Keep the perspective projection and the fine texture stable between frames.
function buildSurface(ledge) {
  surface.length = 0;
  breakers.length = 0;
  const spacing = cell * 1.42;
  const stride = cell * 1.28;
  const cols = Math.floor(width / cell);
  // Sample both shorelines in lake coordinates. The projected distance is
  // compressed in the horizontal direction when looking across the water.
  const coast = [];
  for (let i = Math.floor(leftEdge / cell); i * cell <= rightEdge + cell; i += 2) {
    const x = i * cell;
    const u = x / width;
    const far = ledge.get(Math.round(u * cols)) ?? height * shore;
    const y = u < .34 ? bankHeight(u / .34) : far;
    const near = u < .34;
    coast.push({ x, y, near });
    if (near && u > -.13) {
      const slope = (bankHeight((x + cell) / (width * .34))
        - bankHeight((x - cell) / (width * .34))) / (2 * cell);
      const length = Math.hypot(slope, 1);
      breakers.push({ x, y, u, nx: -slope / length, ny: 1 / length, seed: noise(i, 87) });
    }
  }
  for (let j = 0; j * spacing < bottomEdge - height * shore; j++) {
    const y = height * shore + j * spacing;
    for (let i = Math.floor(leftEdge / stride); i * stride <= rightEdge; i++) {
      const x = i * stride;
      if (x < width * .34 && y < bankHeight(x / (width * .34))) continue;
      const u = x / width;
      const waterline = ledge.get(Math.round(u * cols));
      if (waterline && y < waterline + cell * 2.5) continue;
      let leftSquared = Infinity, farSquared = Infinity;
      for (const point of coast) {
        const dx = (x - point.x) * .78;
        const dy = y - point.y;
        const squared = dx * dx + dy * dy;
        if (point.near) leftSquared = Math.min(leftSquared, squared);
        else farSquared = Math.min(farSquared, squared);
      }
      // Round the seam where the two wave fronts meet under the star.
      const left = Math.sqrt(leftSquared) / height, far = Math.sqrt(farSquared) / height;
      const nearest = Math.min(left, far);
      const radius = Math.min(.19, nearest * 1.35);
      const overlap = radius > 0 ? Math.max(0, 1 - Math.abs(left - far) / radius) : 0;
      const distance = nearest - radius * overlap * overlap * .25;
      const depth = (y / height - shore) / .45;
      // Shorter wave spacing in the shallows makes the crests slow as they land.
      const travel = Math.log1p(distance * 3.6);
      const band = Math.min(31, Math.max(0, (u - .18) * 35));
      surface.push({
        x, y, u, travel, grain: noise(i, j),
        band: Math.floor(band), blend: band % 1,
        fade: Math.min(1, distance * 35, Math.max(.46, 1.8 - depth)),
        depthScale: Math.min(1.15, distance * 8, .24 + depth),
        mirror: (x - starX) / (width * (.037 + depth * .077))
      });
    }
  }
}

const star = [
  "        +        ",
  "        #        ",
  "  *    +#+    *  ",
  "   #+  *#*  +#   ",
  "    ## *@* ##    ",
  "     #@@@@@#     ",
  "   +*#@@@@@#*+   ",
  "+*###@@@@@@@###*+",
  "   +*#@@@@@#*+   ",
  "     #@@@@@#     ",
  "    ## *@* ##    ",
  "   #+  *#*  +#   ",
  "  *    +#+    *  ",
  "        #        ",
  "        +        "
];
// Three curved streams of sparks thin out as they drift away from the star.
function drawTrail() {
  const center = height * .16;
  for (let strand = 0; strand < 3; strand++) {
    const count = strand === 0 ? 43 : 26;
    for (let i = 0; i < count; i++) {
      const t = ((i + sceneTime * (1.3 + strand * .2)) % count) / count;
      const grain = noise(i, strand + 50);
      if (grain < t * .53) continue;
      const x = starX + cell * 2 + t * width * .42;
      const arc = .083 * Math.sin(t * 2.35);
      const spread = (1 - Math.cos(t * 3.4)) * .02;
      const shimmer = Math.sin(t * 8 - sceneTime * .68 + strand);
      const y = center - height * (arc + spread * (strand - 1) + .009 * shimmer)
        + (grain - .5) * cell * (1.4 + 2 * t);
      const symbol = grain > .91 ? "*" : strand === 0 && t < .6 ? "-" : ".";
      const shade = t < .32 ? 11 - strand : t < .55 ? 9 - strand : Math.round((1 - t) * 12);
      stamp(x, y, glyphs.indexOf(symbol), shade);
    }
  }
}

function bankHeight(t) {
  return height * (.84 - .32 * Math.max(0, t) ** 3 + .016 * Math.sin(t * 12)
    + .005 * Math.sin(t * 27));
}

function starPulse() {
  if (media.paused) return 0;
  const marks = beatTimes[current.file];
  if (!marks) return Math.exp((lastBeat - performance.now()) / 150);
  const tick = media.currentTime * 100;
  let lo = 0, hi = marks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (marks[mid] <= tick) lo = mid + 1;
    else hi = mid;
  }
  if (!lo) return 0;
  const age = (tick - marks[lo - 1]) / 100;
  return Math.exp(-age * 8) * (1 - Math.exp(-age * 65)) * 1.45;
}

// A crest is a fixed phase. As time increases, it moves to a smaller
// distance from the bank. The crosswind bends it without reversing it.
function lakePhase(travel, u, time) {
  return travel * 21 + time * 1.26 + .54 * Math.sin(u * 11 + travel * 2)
    + .16 * Math.sin(u * 24 - travel * 3 + time * .22);
}

// Each crest breaks at the same phase as the incoming water, then drains
// back along the local shore normal. Only the nearer bank gets spray.
function drawBreakers() {
  if (signal < .06) return;
  for (const { x, y, u, nx, ny, seed } of breakers) {
    const angle = lakePhase(0, u, lakeTime);
    const arrival = (angle - Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI);
    const age = (arrival > 5.1 ? arrival - 2 * Math.PI : arrival) * 1.6;
    const strength = Math.min(1.12, signal * 1.7) * (.74 + seed * .4);
    const foam = Math.exp(-Math.abs(age) * (age < 0 ? 2.8 : .86)) * strength;
    if (foam < .055) continue;
    const retreat = Math.max(0, age) * .9;
    for (let i = 0; i < 4; i++) {
      const grain = noise(i, seed);
      if (i > 0 && grain > foam) continue;
      const d = (1.45 + retreat + i * .52 + grain * .6 - foam * 1.65) * cell;
      const along = (i % 2 - .5) * cell;
      const shade = Math.min(7, Math.floor(foam * 8 + grain * 2));
      stamp(x + nx * d + ny * along, y + ny * d - nx * along, i === 0 ? 3 : 0, shade >= 6 ? 19 : shade);
    }
    const t = (age + .1 - seed * .2) / 1.13;
    if (t > 0 && t < 1 && seed > .36) {
      const arc = 4 * t * (1 - t);
      const spray = arc * cell * (1.2 + 3.1 * strength * seed);
      stamp(x + (nx - .55 + t * 1.6) * cell, y + ny * cell - spray,
        seed > .84 ? 19 : 0, Math.min(7, Math.floor(arc * 7 * strength)));
    }
  }
}

function draw() {
  const w = rightEdge - leftEdge, h = bottomEdge - topEdge;
  pen.clearRect(leftEdge, topEdge, w, h);
  pen.drawImage(landscape, leftEdge, topEdge, w, h);
  // Leave a faint shimmer in silence. Bring out the crests as the music rises.
  const activity = Math.min(1, signal * 1.9);
  for (const { u, travel, grain, fade, x, y, depthScale, mirror, band, blend } of surface) {
    const energy = spectrum[band] * (1 - blend) + spectrum[Math.min(31, band + 1)] * blend;
    const angle = lakePhase(travel, u, lakeTime);
    const swell = Math.sin(angle * .52 + .55 * Math.sin(u * 11));
    const crest = Math.sin(angle);
    const amplitude = .025 + 1.16 * signal + .65 * energy;
    const wave = .36 * swell + .64 * crest;
    const slope = .73 * crest + .22 * swell;
    const reflection = Math.exp(-((mirror + (.05 + .14 * activity) * wave) ** 2))
      * Math.max(0, Math.min(1, (1.15 - y / height) * 5));
    const glint = reflection * (.23 + (.025 + .055 * activity) * slope + .18 * grain);
    const contrast = (.035 + .14 * activity + .32 * amplitude) * (1 - .72 * reflection);
    const light = (.15 + .12 * activity + contrast * slope + glint + .14 * (grain - .5)) * fade;
    if (light < .22) continue;
    const lift = wave * amplitude * depthScale * fade * cell * (1.65 - .8 * reflection);
    const shade = Math.min(7, Math.floor(light * 9 + 1 + activity));
    const glyph = light < .29 ? 0 : light < .49 ? 2 : 3;
    stamp(x, y - lift, glyph, glint > .14 + .12 * grain && shade >= 5 ? shade + 4 : shade, pen, 1.36);
  }

  pen.drawImage(foreground, leftEdge, topEdge, w, h);
  for (const bulb of bulbs) {
    const sparkle = Math.sin(sceneTime * 1.8 + bulb.phase);
    if (sparkle > .55) stamp(bulb.x, bulb.y, 8, 12, pen, 1 + (sparkle - .55) * .55);
  }
  drawBreakers();
  const pulse = starPulse();
  const scale = Math.min(height * .014, cell * .94) * (1 + .20 * pulse);
  const center = height * (.16 - .016 * pulse);
  drawTrail();
  star.forEach((line, j) => {
    for (let i = 0; i < line.length; i++) {
      if (line[i] === " ") continue;
      const dx = i - 8, dy = j - 7;
      const color = 12 - Math.floor((Math.abs(dx) + Math.abs(dy)) / 2);
      stamp(starX + dx * scale, center + dy * scale * 1.16, glyphs.indexOf(line[i]), color);
    }
  });
  for (let i = 0; i < 70; i++) {
    const x = noise(i, 2) - .5, y = noise(i, 3);
    if (Math.abs(x + .084) < .075 || Math.abs(x) + Math.abs(y - .6) * .4 > .51) continue;
    const twinkle = Math.sin(sceneTime * .8 + i * 5);
    const shade = Math.floor(2.8 + 2.6 * twinkle);
    stamp(width * (.5 + .96 * x), (y * .22 + .025) * height + twinkle * 3,
      i % 13 === 0 ? 7 : 0, Math.min(7, shade));
  }
  drawSnow();
}

// Closer flakes drift farther and fall faster. Keep snow independent of tempo.
let sceneTime = 0, lakeTime = 0;
const flakes = Array.from({ length: 86 }, (_, i) => {
  const depth = noise(i, 40);
  return {
    depth, x: noise(i, 41), y: noise(i, 42), angle: noise(i, 43) * 6.28,
    glyph: glyphs.indexOf(depth > .83 ? "*" : depth > .65 ? "+" : ".")
  };
});
function drawSnow() {
  const wind = .014 * Math.sin(sceneTime * .45);
  for (const { x, y, depth, angle, glyph } of flakes) {
    const fall = (y + sceneTime * (.039 + depth * .068)) % 1;
    const drift = wind + .012 * Math.sin(sceneTime * 1.1 + angle);
    const px = leftEdge + (rightEdge - leftEdge) * (x + drift * depth);
    const py = topEdge + fall * (bottomEdge - topEdge) * (.56 + depth * .46);
    const fade = Math.min(1, fall * 10, (1 - fall) * 8);
    const shade = Math.floor((3 + 5 * depth) * fade);
    if (shade > 0) stamp(px, py, glyph, shade);
  }
}

let lastFrame = 0;
function animate(now) {
  if (reducedMotion.matches) return;
  requestAnimationFrame(animate);
  const playing = analyser && !media.paused;
  const dt = now - lastFrame;
  if (dt < (playing ? 16 : 65)) return;
  lastFrame = now;
  if (playing) {
    readSignal(now, dt);
  } else {
    const decay = Math.exp(-dt / 270);
    for (let i = 0; i < spectrum.length; i++) spectrum[i] *= decay;
    signal *= decay;
  }
  const elapsed = Math.min(dt, 100) / 1000;
  sceneTime += elapsed;
  lakeTime += elapsed * (.18 + .82 * Math.min(1, signal * 3));
  draw();
}

const observer = new ResizeObserver(resize);
observer.observe(canvas);
observer.observe(scene);
reducedMotion.onchange = () => {
  if (!reducedMotion.matches) requestAnimationFrame(animate);
};
requestAnimationFrame(animate);
