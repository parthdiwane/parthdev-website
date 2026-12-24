/* ---------- koi pond ----------

   A full-viewport grid of monospace cells with a few koi swimming through it.
   Each koi is a chain of joints that gets shaded into characters every frame;
   clicking open water drops food they turn to chase. The koi keep to the
   gutters where there is room and fade while they pass behind the text.
   A cherry bonsai grows in the bottom left corner and sheds its petals into a
   small pond of its own. Where there is no gutter for it, it waits at the end
   of the page instead.
   Everything is drawn from a pre-baked sprite atlas, so a frame is just a few
   thousand drawImage calls. */

(() => {
  const canvas = document.getElementById("bg-field");

  if (!canvas || !canvas.getContext) {
    return;
  }

  const ctx = canvas.getContext("2d");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const FONT_SIZE = 9;
  const CELL_W = 5.5;
  const CELL_H = 9.5;
  const PAD = 2; /* room around each sprite so no glyph gets clipped */
  const FRAME_MS = 32; /* the koi move in whole cells, so ~30fps already looks smooth */

  /* glyphs */
  const GLYPHS = ".:;!|-/\\~o*tzsSX%8#@&,'()_=";
  const CODE = Object.fromEntries([...GLYPHS].map((glyph, i) => [glyph, i + 1]));
  const BLANK = 255; /* claimed by a koi but left empty, which keeps the outline clear of the water */
  const SKIN = "tzsSX%8#@"; /* shade to light */
  const PATCH = "%X8#@";
  const FIN = ":;!|";

  /* inks: one atlas row each */
  const INKS = [
    "--koi-white",
    "--koi-orange",
    "--koi-red",
    "--koi-black",
    "--water",
    "--water-hi",
    "--petal-hi",
    "--petal",
    "--petal-lo",
    "--bark",
    "--moss",
  ];
  const [WHITE, ORANGE, RED, BLACK, WATER, WATER_HI, PETAL_HI, PETAL, PETAL_LO, BARK, MOSS] = INKS.keys();

  /* koi */
  const JOINTS = 24;
  const VARIETIES = ["kohaku", "yamabuki", "tancho", "showa"];
  const TAIL_START = 0.77;
  const SWAY = 0.034; /* how far the tail swings, as a share of body length */
  const CRUISE = 32; /* px per second */
  const DASH = 68; /* px per second, when there is food about */
  const PERSONAL_SPACE = 190;
  const EDGE = 80; /* how close to the edge of the screen they get before turning back */
  const COLUMN_DIM = 0.23; /* how much of the pond survives behind the text column */
  const NARROW_DIM = 0.32; /* the same, on screens that are all text column */
  const MIN_GUTTER = 190; /* narrower than this and the koi just use the whole width */

  /* water */
  const DOT_DENSITY = 0.045;
  const WAKE_FADE = 1.7;
  const FOOD_LIFE = 20; /* seconds */
  const MAX_FOOD = 18;
  const RIPPLE_SPEED = 30;
  const MAX_RIPPLES = 24;

  /* Half-width of the koi from nose (0) to tail tip (1), as a share of its length. */
  const PROFILE = [
    [0, 0.032],
    [0.04, 0.066],
    [0.11, 0.092],
    [0.24, 0.112],
    [0.38, 0.11],
    [0.52, 0.086],
    [0.65, 0.052],
    [TAIL_START, 0.026],
    [0.86, 0.084],
    [0.95, 0.142],
    [1, 0.13],
  ];

  /* Pectoral and pelvic fins, as ellipses hinged on the flank and swept back:
     where the hinge sits, then half the length and half the width. */
  const FINS = [
    [0.2, 0.088, 0.05],
    [0.5, 0.05, 0.03],
  ];

  /* garden: laid out in its own units, then scaled to fit the corner */
  const GARDEN_W = 330;
  const GARDEN_H = 384;
  const GARDEN_MARGIN = 10;
  const GARDEN_MIN = 200; /* px wide: with less gutter than this it moves to the end of the page */
  const GARDEN_MAX = 440;
  const POND = { x: 188, y: 332, rx: 138, ry: 46 };
  const BANK = [62, 330, 62, 30]; /* the mossy hump the tree grows out of, listed like the stones below */
  const BLOOM = "*o&%8@"; /* shade to light */
  const GRAIN = ":;!|t%#"; /* bark, the same way */
  const STONE = ":oS8@"; /* and the stones round the pond */
  const TURF = ".:;o%8"; /* and the moss */
  const PETAL_EVERY = 0.75; /* seconds between falling petals */
  const PETAL_FALL = 30; /* units per second */
  const PETAL_FLOAT = 14; /* seconds afloat before one sinks */

  /* Limbs as [x, y, half-width] from base to tip: the trunk, then its branches. */
  const LIMBS = [
    [[64, 318, 40], [67, 298, 21], [62, 270, 15], [72, 240, 13], [102, 216, 12], [122, 190, 10], [114, 160, 8], [122, 130, 6.5], [142, 100, 4]],
    [[80, 238, 6], [116, 234, 5], [152, 221, 4], [186, 211, 3], [212, 206, 2]],
    [[70, 252, 7], [54, 240, 5], [40, 222, 3]],
    [[116, 200, 7], [146, 188, 5], [172, 168, 4], [204, 152, 2]],
    [[116, 168, 6], [98, 158, 4.5], [78, 138, 3]],
  ];

  /* Stones on the shore as [x, y, half-width, half-height], back to front. */
  const STONES = [
    [250, 292, 15, 9],
    [276, 298, 20, 13],
    [312, 346, 17, 12],
    [292, 358, 24, 15],
    [106, 364, 15, 10],
    [84, 356, 24, 16],
  ];

  /* Clouds of blossom as [x, y, half-width, half-height], back to front. */
  const CLOUDS = [
    [148, 62, 66, 42],
    [66, 124, 50, 31],
    [214, 142, 56, 31],
    [38, 210, 36, 24],
    [242, 204, 62, 30],
  ];

  /* Each cloud is heaped up from these puffs: where one sits in the cloud, and
     how big it is, both as a share of the cloud's size. */
  const PUFFS = [
    [-0.3, -0.45, 0.44],
    [0.28, -0.5, 0.46],
    [-0.68, 0.02, 0.34],
    [0.7, 0.04, 0.34],
    [0, -0.12, 0.5],
    [-0.36, 0.22, 0.4],
    [0.36, 0.24, 0.42],
  ];

  const root = document.documentElement;
  const atlas = document.createElement("canvas");
  const atlasCtx = atlas.getContext("2d");

  let dpr = 1;
  let width = 0;
  let height = 0;
  let cols = 0;
  let rows = 0;
  let spriteW = 0;
  let spriteH = 0;
  let columnLeft = 0;
  let columnRight = 0;
  let surface = 0; /* bottom of the nav: the koi stay below it */

  let glyphOf = new Uint8Array(0);
  let inkOf = new Uint8Array(0);
  let alphaOf = new Float32Array(0);
  let wake = new Float32Array(0);
  let dotOf = new Float32Array(0);
  let columnFade = new Float32Array(0);

  let koi = [];
  let food = [];
  let ripples = [];
  let petals = [];
  let rings = []; /* where petals touched down, in garden units */
  let nextPetal = 0;
  let garden = null;
  let bloom = 1; /* how much of the garden is showing */
  let lastStir = { x: -9999, y: -9999 };

  /* ---------- helpers ---------- */

  const cssVar = (name, fallback) => getComputedStyle(root).getPropertyValue(name).trim() || fallback;
  const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
  const between = (low, high) => low + Math.random() * (high - low);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const smoothstep = (edge0, edge1, x) => {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  const hash = (x, y) => {
    const h = Math.sin(x * 157.31 + y * 271.93) * 41597.137;
    return h - Math.floor(h);
  };

  const noise = (x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const u = smoothstep(0, 1, x - x0);
    const v = smoothstep(0, 1, y - y0);
    const top = hash(x0, y0) * (1 - u) + hash(x0 + 1, y0) * u;
    const bottom = hash(x0, y0 + 1) * (1 - u) + hash(x0 + 1, y0 + 1) * u;
    return top * (1 - v) + bottom * v;
  };

  const halfWidth = (s) => {
    let i = 1;
    while (i < PROFILE.length - 1 && PROFILE[i][0] < s) {
      i += 1;
    }
    const [s0, w0] = PROFILE[i - 1];
    const [s1, w1] = PROFILE[i];
    return w0 + (w1 - w0) * smoothstep(s0, s1, s);
  };

  /* The line glyph that best follows an edge whose normal is (nx, ny). */
  const edgeGlyph = (nx, ny) => {
    const slope = Math.abs(ny) / (Math.abs(nx) + 0.0001);
    if (slope > 2.2) {
      return "-";
    }
    if (slope < 0.45) {
      return "|";
    }
    return nx * ny > 0 ? "/" : "\\";
  };

  const put = (index, glyph, ink, alpha) => {
    glyphOf[index] = CODE[glyph];
    inkOf[index] = ink;
    alphaOf[index] = alpha;
  };

  const cellAt = (x, y) => {
    const col = Math.floor(x / CELL_W);
    const row = Math.floor(y / CELL_H);
    return col < 0 || col >= cols || row < 0 || row >= rows ? -1 : row * cols + col;
  };

  /* ---------- sprites + grid ---------- */

  const bakeAtlas = () => {
    spriteW = Math.ceil((CELL_W + PAD * 2) * dpr);
    spriteH = Math.ceil((CELL_H + PAD * 2) * dpr);
    atlas.width = spriteW * GLYPHS.length;
    atlas.height = spriteH * INKS.length;

    atlasCtx.font = `${FONT_SIZE * dpr}px "JetBrains Mono", ui-monospace, Menlo, monospace`;
    atlasCtx.textAlign = "center";
    atlasCtx.textBaseline = "middle";

    INKS.forEach((ink, row) => {
      atlasCtx.fillStyle = cssVar(ink, "#c9c5ba");
      [...GLYPHS].forEach((glyph, col) => {
        atlasCtx.fillText(glyph, (col + 0.5) * spriteW, (row + 0.5) * spriteH);
      });
    });
  };

  const resize = () => {
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    const dprChanged = nextDpr !== dpr;
    const oldWidth = width;
    const oldHeight = height;

    dpr = nextDpr;
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    cols = Math.ceil(width / CELL_W);
    rows = Math.ceil(height / CELL_H);
    glyphOf = new Uint8Array(cols * rows);
    inkOf = new Uint8Array(cols * rows);
    alphaOf = new Float32Array(cols * rows);
    wake = new Float32Array(cols * rows);

    /* 0 is open water, anything else is a speck and the phase it twinkles at */
    dotOf = Float32Array.from({ length: cols * rows }, (_, i) => {
      const h = hash(i % cols, Math.floor(i / cols));
      return h < DOT_DENSITY ? 0.01 + (h / DOT_DENSITY) * 6.28 : 0;
    });

    const max = parseFloat(cssVar("--max", "720px")) || 720;
    columnLeft = Math.max(0, (width - max) / 2);
    columnRight = Math.min(width, columnLeft + max);

    const edge = 70;
    const dim = columnLeft >= MIN_GUTTER ? COLUMN_DIM : NARROW_DIM;
    columnFade = Float32Array.from({ length: cols }, (_, col) => {
      const x = (col + 0.5) * CELL_W;
      const inColumn =
        smoothstep(columnLeft - edge, columnLeft, x) * (1 - smoothstep(columnRight, columnRight + edge, x));
      return 1 - inColumn * (1 - dim);
    });

    const nav = document.querySelector(".nav");
    surface = nav ? nav.offsetHeight : 0;

    if (dprChanged || spriteW === 0) {
      bakeAtlas();
    }

    growGarden();

    /* carry the koi over to the same relative spot in the new viewport */
    if (koi.length && oldWidth && oldHeight) {
      const shift = (x, y) => [x * (width / oldWidth - 1), y * (height / oldHeight - 1)];
      koi.forEach((fish) => {
        const [dx, dy] = shift(fish.joints[0].x, fish.joints[0].y);
        fish.joints.forEach((joint) => {
          joint.x += dx;
          joint.y += dy;
        });
        fish.goal = openWater(fish.joints[0], fish);
      });
    }
  };

  /* ---------- swimming ---------- */

  /* how far down the koi may go: the garden has the bottom left corner to itself */
  const bedAt = (x) => (bloom > 0.2 && x < garden.reach ? garden.top : height);

  const onLeft = (spot) => spot.x < width / 2;
  const behindText = ({ x }) => x > columnLeft && x < columnRight;

  /* Somewhere worth swimming to, a decent way off. Where there are gutters the
     koi stay in them and cross behind the text one at a time, and never the
     last one on a side, so the pond does not empty out. */
  const openWater = (from, fish) => {
    const hasGutters = columnLeft >= MIN_GUTTER;
    const others = koi.filter((other) => other !== fish);
    const busy = others.some(({ joints, goal }) => behindText(joints[0]) || onLeft(joints[0]) !== onLeft(goal));
    const company = others.some(({ goal }) => onLeft(goal) === onLeft(from));
    const cross = !busy && company && Math.random() < 0.4;
    const goLeft = cross ? !onLeft(from) : onLeft(from);
    let spot = from;

    for (let attempt = 0; attempt < 10; attempt += 1) {
      let x = between(width * 0.06, width * 0.94);

      if (hasGutters) {
        x = goLeft ? between(60, columnLeft - 60) : between(columnRight + 60, width - 60);
      }

      spot = { x, y: between(surface + 60, bedAt(x) - 50) };

      if (Math.hypot(spot.x - from.x, spot.y - from.y) > height * 0.3) {
        break;
      }
    }

    return spot;
  };

  const spawnKoi = () => {
    const count = width < 640 ? 2 : width < 1100 ? 3 : width < 1800 ? 4 : 5;
    const hasGutters = columnLeft >= MIN_GUTTER;

    koi = Array.from({ length: count }, (_, i) => {
      const length = clamp(width * 0.165, 170, 250) * between(0.9, 1.05);
      const startLeft = i % 2 === 0;
      const lane = hasGutters ? columnLeft : width / 2;
      const x = startLeft ? lane * between(0.35, 0.65) : width - lane * between(0.35, 0.65);
      const depth = (Math.floor(i / 2) + (startLeft ? 0.3 : 0.65)) / Math.ceil(count / 2);
      const y = surface + (bedAt(x) - surface) * clamp(depth, 0.12, 0.88);
      const heading = between(-0.9, 0.9) + (Math.random() < 0.5 ? 0 : Math.PI);
      const gap = length / JOINTS;

      return {
        length,
        gap,
        heading,
        kind: VARIETIES[i % VARIETIES.length],
        seed: Math.random() * 100,
        phase: Math.random() * 6.28,
        pace: between(0.85, 1.15),
        speed: CRUISE,
        goal: openWater({ x, y }, null),
        joints: Array.from({ length: JOINTS + 1 }, (__, j) => ({
          x: x - Math.cos(heading) * gap * (j - JOINTS / 2),
          y: y - Math.sin(heading) * gap * (j - JOINTS / 2),
        })),
      };
    });
  };

  const nearestFood = (head) =>
    food.reduce((best, pellet) => {
      const dist = Math.hypot(pellet.x - head.x, pellet.y - head.y);
      return !best || dist < best.dist ? { pellet, dist } : best;
    }, null);

  const swim = (fish, dt) => {
    const head = fish.joints[0];
    const meal = nearestFood(head);

    if (meal && meal.dist < 11) {
      meal.pellet.eaten = true;
      ripples.push({ x: meal.pellet.x, y: meal.pellet.y, radius: 2, life: 0.8 });
    }

    if (Math.hypot(fish.goal.x - head.x, fish.goal.y - head.y) < 55) {
      fish.goal = openWater(head, fish);
    }

    const goal = meal ? meal.pellet : fish.goal;
    const dist = Math.hypot(goal.x - head.x, goal.y - head.y) || 1;
    let steerX = (goal.x - head.x) / dist;
    let steerY = (goal.y - head.y) / dist;

    /* give the others room, though less of it when there is food to fight over */
    koi.forEach((other) => {
      if (other === fish) {
        return;
      }

      [other.joints[0], other.joints[JOINTS >> 1]].forEach((joint) => {
        const dx = head.x - joint.x;
        const dy = head.y - joint.y;
        const gap = Math.hypot(dx, dy) || 1;
        const push = Math.max(0, 1 - gap / PERSONAL_SPACE) * (meal ? 0.5 : 1.3);
        steerX += (dx / gap) * push;
        steerY += (dy / gap) * push;
      });
    });

    /* and drift back in from the edges of the pond */
    steerX += 1.6 * (Math.max(0, 1 - head.x / EDGE) - Math.max(0, 1 - (width - head.x) / EDGE));
    steerY += 1.6 * (Math.max(0, 1 - (head.y - surface) / EDGE) - Math.max(0, 1 - (bedAt(head.x) - head.y) / EDGE));

    /* A koi can only bend so far. Anything inside its turning circle it could
       orbit forever, so it swims on past and comes back around instead. */
    const radius = fish.length * (meal ? 0.24 : 0.42);
    const bearing = wrapAngle(Math.atan2(goal.y - head.y, goal.x - head.x) - fish.heading);
    const tooTight = meal && dist < 2 * radius * Math.abs(Math.sin(bearing));
    const off = tooTight ? 0 : wrapAngle(Math.atan2(steerY, steerX) - fish.heading);
    const turn = (fish.speed / radius) * dt;

    fish.speed += ((meal ? DASH : CRUISE) * fish.pace - fish.speed) * Math.min(1, dt * 2.2);
    fish.heading += clamp(off, -turn, turn);
    fish.phase += dt * (1.6 + fish.speed * 0.075);

    head.x += Math.cos(fish.heading) * fish.speed * dt;
    head.y += Math.sin(fish.heading) * fish.speed * dt;

    /* every other joint is towed along by the one ahead of it */
    for (let j = 1; j <= JOINTS; j += 1) {
      const lead = fish.joints[j - 1];
      const joint = fish.joints[j];
      const dx = joint.x - lead.x;
      const dy = joint.y - lead.y;
      const gap = Math.hypot(dx, dy) || 1;
      joint.x = lead.x + (dx / gap) * fish.gap;
      joint.y = lead.y + (dy / gap) * fish.gap;
    }
  };

  /* The towed chain plus a wave that travels down the body and grows toward the tail. */
  const spineOf = (fish) =>
    fish.joints.map((joint, j) => {
      const ahead = fish.joints[Math.max(0, j - 1)];
      const behind = fish.joints[Math.min(JOINTS, j + 1)];
      const dx = behind.x - ahead.x;
      const dy = behind.y - ahead.y;
      const len = Math.hypot(dx, dy) || 1;
      const s = j / JOINTS;
      const sway = Math.sin(fish.phase - s * 4.6) * fish.length * SWAY * (0.18 + 1.1 * s * s);
      return { x: joint.x - (dy / len) * sway, y: joint.y + (dx / len) * sway };
    });

  /* ---------- shading ---------- */

  const skinInk = (fish, s, across) => {
    const blotch = noise(s * 5.5 + fish.seed, across * 1.3 + fish.seed);

    switch (fish.kind) {
      case "yamabuki":
        return blotch > 0.74 ? RED : ORANGE;
      case "tancho":
        return s > 0.02 && s < 0.15 && Math.abs(across) < 0.7 ? RED : WHITE;
      case "showa":
        if (noise(s * 9 + fish.seed * 3, across * 1.8) > 0.66) {
          return BLACK;
        }
        return blotch > 0.52 ? RED : WHITE;
      default:
        return blotch > 0.47 && s < 0.72 ? RED : WHITE;
    }
  };

  const drawKoi = (fish) => {
    const spine = spineOf(fish);
    const { length } = fish;
    const finInk = fish.kind === "yamabuki" ? ORANGE : WHITE;
    const reach = length * 0.24;
    const xs = spine.map((node) => node.x);
    const ys = spine.map((node) => node.y);
    const col0 = Math.max(0, Math.floor((Math.min(...xs) - reach) / CELL_W));
    const col1 = Math.min(cols - 1, Math.ceil((Math.max(...xs) + reach) / CELL_W));
    const row0 = Math.max(0, Math.floor((Math.min(...ys) - reach) / CELL_H));
    const row1 = Math.min(rows - 1, Math.ceil((Math.max(...ys) + reach) / CELL_H));

    /* the pectorals scull in time with the tail */
    const flap = 0.92 + 0.18 * Math.sin(fish.phase * 0.5);
    const finCos = Math.cos(flap);
    const finSin = Math.sin(flap);

    for (let row = row0; row <= row1; row += 1) {
      for (let col = col0; col <= col1; col += 1) {
        const index = row * cols + col;

        if (glyphOf[index] && glyphOf[index] !== BLANK) {
          continue; /* another koi is swimming over this one */
        }

        const x = (col + 0.5) * CELL_W;
        const y = (row + 0.5) * CELL_H;

        /* where on the body is this cell? s runs nose to tail, nx/ny points away from the spine */
        let best = Infinity;
        let s = 0;
        let past = 0;
        let nx = 0;
        let ny = 0;
        let side = 1;

        for (let j = 0; j < JOINTS; j += 1) {
          const a = spine[j];
          const b = spine[j + 1];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const along = ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1);
          const t = clamp(along, 0, 1);
          const offX = x - (a.x + dx * t);
          const offY = y - (a.y + dy * t);
          const dist = offX * offX + offY * offY;

          if (dist < best) {
            best = dist;
            s = (j + t) / JOINTS;
            past = j === JOINTS - 1 ? Math.max(0, along - 1) / JOINTS : 0;
            nx = offX;
            ny = offY;
            side = dx * offY - dy * offX > 0 ? 1 : -1;
          }
        }

        const dist = Math.sqrt(best);
        nx /= dist || 1;
        ny /= dist || 1;

        const v = dist / length;
        const w = halfWidth(s);
        const across = v / w;
        /* one cell of outline, measured in whichever direction the edge faces */
        const rim = (Math.max(Math.abs(nx) * CELL_W, Math.abs(ny) * CELL_H) * 0.95) / length;

        if (v < w && s > TAIL_START) {
          /* tail: rays of thin glyphs with a notch cut out of the trailing edge */
          const trailing = 0.91 + 0.09 * Math.pow(across, 1.4);

          if (past > 0 || s > trailing) {
            continue;
          }

          const onEdge = w - v < rim;
          put(
            index,
            onEdge ? edgeGlyph(nx, ny) : FIN[Math.floor(hash(col, row) * FIN.length)],
            finInk,
            onEdge ? 0.8 : 0.5
          );
          continue;
        }

        if (v < w) {
          if (Math.abs(s - 0.065) < 0.02 && Math.abs(across - 0.7) < 0.24) {
            put(index, "o", WHITE, 1);
            continue;
          }

          const ink = skinInk(fish, s, across * side);

          if (w - v < rim) {
            put(index, edgeGlyph(nx, ny), finInk, 0.95);
            continue;
          }

          /* a rounded back, lit from the upper left */
          const lift = Math.sqrt(1 - across * across);
          const light = clamp(0.62 * lift - (nx * 0.5 + ny * 0.62) * across - 0.02, 0, 0.999);
          const ramp = ink === WHITE ? SKIN : PATCH;
          put(index, ramp[Math.floor(light * ramp.length)], ink, 0.7 + 0.3 * light);
          continue;
        }

        /* how deep into a fin this cell is: 0 at its centre, 1 on its edge */
        const depth = Math.min(
          ...FINS.map(([hinge, long, wide]) => {
            const back = s - hinge;
            const out = v - halfWidth(hinge) * 0.86;
            const u = back * finCos + out * finSin - long;
            const t = out * finCos - back * finSin;
            return (u / long) ** 2 + (t / wide) ** 2;
          })
        );

        if (depth < 1) {
          put(
            index,
            depth > 0.55 ? edgeGlyph(nx, ny) : FIN[Math.floor(hash(col, row) * FIN.length)],
            finInk,
            depth > 0.55 ? 0.68 : 0.48
          );
        } else if ((v - w) * length < CELL_H && past === 0) {
          glyphOf[index] = BLANK;
        }
      }
    }

    /* leave a wake behind the shoulders */
    for (let j = 5; j <= JOINTS; j += 3) {
      const index = cellAt(spine[j].x, spine[j].y);
      if (index >= 0) {
        wake[index] = Math.min(1, wake[index] + 0.07);
      }
    }
  };

  const drawRipple = (ripple) => {
    const steps = Math.max(10, Math.floor((ripple.radius * 6.28) / CELL_W));

    for (let i = 0; i < steps; i += 1) {
      const angle = (i / steps) * 6.28;
      const index = cellAt(
        ripple.x + Math.cos(angle) * ripple.radius,
        ripple.y + Math.sin(angle) * ripple.radius * 0.85
      );

      if (index >= 0 && !glyphOf[index]) {
        put(index, ripple.life > 0.55 ? "o" : ".", WATER_HI, Math.min(0.75, ripple.life));
      }
    }
  };

  /* ---------- garden ---------- */

  /* Rounds a limb's few control points off into a smooth run of short segments. */
  const bend = (points) => {
    const at = (i) => points[clamp(i, 0, points.length - 1)];
    const steps = 6;

    return points.slice(1).flatMap((_, i) =>
      Array.from({ length: steps + (i === points.length - 2 ? 1 : 0) }, (__, k) => {
        const t = k / steps;
        return at(i).map((b, axis) => {
          const [a, c, d] = [at(i - 1)[axis], at(i + 1)[axis], at(i + 2)[axis]];
          return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
        });
      })
    );
  };

  /* What each part of the garden looks like at (x, y), or null where it isn't. */
  const limbCell = (limb, x, y, cellW, cellH) => {
    let best = null;

    for (let j = 0; j < limb.length - 1; j += 1) {
      const [ax, ay, aw] = limb[j];
      const [bx, by, bw] = limb[j + 1];
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy) || 1;
      const t = clamp(((x - ax) * dx + (y - ay) * dy) / (len * len), 0, 1);
      const offX = x - (ax + dx * t);
      const offY = y - (ay + dy * t);
      const dist = Math.hypot(offX, offY);

      if (!best || dist < best.dist) {
        best = { dist, offX, offY, w: aw + (bw - aw) * t, tx: dx / len, ty: dy / len };
      }
    }

    const { dist, offX, offY, w, tx, ty } = best;
    const cell = Math.max(Math.abs(ty) * cellW, Math.abs(tx) * cellH);
    const line = (glyph) => ({ glyph, ink: BARK, alpha: 0.9 });

    /* too thin to shade, so it is a single line */
    if (w < cell * 0.7) {
      const glyph = edgeGlyph(-ty, tx);

      if (glyph !== "-") {
        return dist < cell * 0.52 ? line(glyph) : null;
      }

      /* and where that runs level, it sits high or low in the cell to follow the slope */
      const drop = (offX * ty - offY * tx) / (tx * cellH);
      return Math.abs(drop) <= 0.5 && dist < cell ? line(drop > 0.2 ? "_" : drop < -0.25 ? "'" : "-") : null;
    }

    if (dist > w) {
      return null;
    }

    if (w - dist < cell * 0.9) {
      return line(edgeGlyph(offX, offY));
    }

    const light = clamp(0.6 - (0.6 * offX + 0.3 * offY) / w + 0.3 * (noise(x * 0.12, y * 0.05) - 0.5), 0, 0.999);
    return { glyph: GRAIN[Math.floor(light * GRAIN.length)], ink: BARK, alpha: 0.5 + 0.4 * light };
  };

  const cloudCell = ([cx, cy, rx, ry], x, y) => {
    let best = null;

    PUFFS.forEach(([px, py, size], i) => {
      const jitter = hash(i, cx) - 0.5;
      const u = (x - cx - (px + jitter * 0.12) * rx) / (rx * size);
      const v = (y - cy - (py + jitter * 0.1) * ry) / (ry * size * (y > cy ? 1.05 : 1.25));
      const depth = u * u + v * v;
      const z = depth < 1 ? Math.sqrt(1 - depth) + i * 0.09 : 0;

      if (z > (best ? best.z : 0)) {
        best = { z, u, v };
      }
    });

    if (!best) {
      return null;
    }

    /* lit from the upper left like the koi, puff by puff and then as a whole */
    const whole = -0.5 * ((x - cx) / rx) - 0.75 * ((y - cy) / ry);
    const light = clamp(
      0.56 - 0.2 * best.u - 0.3 * best.v + 0.3 * whole + 0.22 * (hash(Math.round(x), Math.round(y)) - 0.5),
      0,
      0.999
    );
    return {
      glyph: BLOOM[Math.floor(light * BLOOM.length)],
      ink: light > 0.76 ? PETAL_HI : light > 0.38 ? PETAL : PETAL_LO,
      alpha: 0.7 + 0.3 * light,
      bloom: true,
    };
  };

  /* A rounded stone, or the bank, which is only a bigger one with moss on it. */
  const rockCell = ([cx, cy, rx, ry], ramp, ink, x, y) => {
    const u = (x - cx) / rx;
    const v = (y - cy) / ry;
    const depth = u * u + v * v;

    if (depth > 1) {
      return null;
    }

    const light = clamp(0.3 + 0.4 * Math.sqrt(1 - depth) - 0.3 * u - 0.45 * v + 0.14 * (hash(x, y) - 0.5), 0, 0.999);
    return { glyph: ramp[Math.floor(light * ramp.length)], ink, alpha: 0.45 + 0.5 * light };
  };

  const inPond = (x, y) => ((x - POND.x) / POND.rx) ** 2 + ((y - POND.y) / POND.ry) ** 2 < 1;

  const growGarden = () => {
    const gutter = columnLeft - 34;
    const beside = gutter >= GARDEN_MIN;
    const room = clamp(beside ? gutter : width * 0.62, GARDEN_MIN, GARDEN_MAX);
    const scale = Math.min(room / GARDEN_W, ((height - surface) * (beside ? 0.48 : 0.6)) / GARDEN_H);
    const left = GARDEN_MARGIN;
    const top = height - GARDEN_H * scale - GARDEN_MARGIN;
    const right = left + GARDEN_W * scale;
    const cellW = CELL_W / scale;
    const cellH = CELL_H / scale;
    const limbs = LIMBS.map(bend);
    const cells = [];
    const water = [];
    const blooms = [];

    const stone = (rock) => (x, y) => rockCell(rock, STONE, WATER, x, y);
    const bank = (x, y) => rockCell(BANK, TURF, MOSS, x, y);

    /* nearest the viewer first: whatever is found first at a cell is what shows */
    const layers = [
      ...CLOUDS.map((cloud) => (x, y) => cloudCell(cloud, x, y)).reverse(),
      ...STONES.map(stone).reverse(),
      (x, y) => (y > BANK[1] - 12 ? bank(x, y) : null), /* the roots go down into the moss */
      ...limbs.map((limb) => (x, y) => limbCell(limb, x, y, cellW, cellH)),
      bank,
    ];

    for (let row = Math.max(0, Math.floor(top / CELL_H)); row < rows; row += 1) {
      for (let col = 0; col < Math.min(cols, right / CELL_W + 2); col += 1) {
        const index = row * cols + col;
        const x = ((col + 0.5) * CELL_W - left) / scale;
        const y = ((row + 0.5) * CELL_H - top) / scale;
        const cell = layers.reduce((found, layer) => found || layer(x, y), null);

        if (cell) {
          cells.push({ index, ...cell });
          if (cell.bloom) {
            blooms.push({ x, y });
          }
        } else if (inPond(x, y)) {
          /* an outline one cell thick, like the koi have */
          if (!inPond(x - cellW, y) || !inPond(x + cellW, y) || !inPond(x, y - cellH) || !inPond(x, y + cellH)) {
            const glyph = edgeGlyph((x - POND.x) / POND.rx ** 2, (y - POND.y) / POND.ry ** 2);
            cells.push({ index, glyph, ink: WATER, alpha: 0.85 });
            continue;
          }

          /* the canopy hangs upside down in the water, squashed as the pond is */
          const mirrored = POND.y - POND.ry - (y - POND.y + POND.ry) * 3.2 + 40;
          water.push({ index, x, y, pink: CLOUDS.some((cloud) => cloudCell(cloud, x, mirrored)) });
        }
      }
    }

    /* petals drift a little once they land, so they need open water to the right */
    const landings = water.filter(({ index }, i) => water[i + 1] && water[i + 1].index === index + 1);

    /* how far across the koi have to stay above it: any strip of water left over
       beside it has to be wide enough to turn round in */
    const reach = beside ? Math.max(right + 30, columnLeft) : width - right < 300 ? width : right + 30;

    garden = { scale, left, top, right, reach, cellW, cellH, cells, water, landings, blooms, beside };

    /* at the end of the page it gets a clearing of its own, below the text */
    root.style.setProperty("--clearing", beside ? "0px" : `${Math.ceil(height - top)}px`);
  };

  /* A petal lets go of a random blossom, already knowing which bit of open
     water it will land on: of a handful, the one most nearly underneath. */
  const shedPetal = () => {
    const { blooms, landings } = garden;

    if (!blooms.length || !landings.length) {
      return;
    }

    const from = pick(blooms);
    const [to] = Array.from({ length: 4 }, () => pick(landings)).sort(
      (a, b) => Math.abs(a.x - from.x) - Math.abs(b.x - from.x)
    );
    const fall = (to.y - from.y) / (PETAL_FALL * between(0.85, 1.2));
    petals.push({ from, to, fall, age: 0, phase: between(0, 6.28) });
  };

  const petalAt = ({ from, to, age, fall, phase }) => {
    const t = Math.min(1, age / fall);
    const flutter = Math.sin(age * 1.9 + phase) * 11 * Math.sin(Math.PI * t);
    const drift = Math.max(0, age - fall) * 0.28;
    return {
      x: from.x + (to.x - from.x) * smoothstep(0, 1, t) + flutter + drift,
      y: from.y + (to.y - from.y) * t,
    };
  };

  const updateGarden = (dt) => {
    nextPetal -= dt;
    if (nextPetal <= 0) {
      shedPetal();
      nextPetal = PETAL_EVERY * between(0.5, 1.5);
    }

    petals.forEach((petal) => {
      const falling = petal.age < petal.fall;
      petal.age += dt;
      if (falling && petal.age >= petal.fall) {
        rings.push({ x: petal.to.x, y: petal.to.y, radius: 3, life: 1 });
      }
    });
    petals = petals.filter(({ age, fall }) => age < fall + PETAL_FLOAT);

    rings.forEach((ring) => {
      ring.radius += 15 * dt;
      ring.life -= 0.42 * dt;
    });
    rings = rings.filter((ring) => ring.life > 0.05);
  };

  const drawGarden = (now) => {
    const { scale, left, top, cellW, cellH, cells, water, beside } = garden;
    const below = root.scrollHeight - height - window.scrollY; /* how much page is left */
    bloom = beside ? 1 : 1 - smoothstep(30, 170, below);

    if (bloom < 0.02) {
      return;
    }

    /* never behind the text, so it is let off the fade the koi get there */
    const plant = (index, glyph, ink, alpha) => {
      if (!glyphOf[index]) {
        put(index, glyph, ink, (alpha * bloom) / columnFade[index % cols]);
      }
    };

    petals.forEach((petal) => {
      const { x, y } = petalAt(petal);
      const index = cellAt(left + x * scale, top + y * scale);
      const afloat = petal.age - petal.fall;

      if (index < 0) {
        return;
      }

      if (afloat > 0) {
        plant(index, "*", PETAL, 0.9 * Math.min(1, (PETAL_FLOAT - afloat) / 3));
      } else {
        plant(index, "*,*'"[Math.floor(petal.age * 2.4 + petal.phase) % 4], PETAL, 0.95);
      }
    });

    cells.forEach(({ index, glyph, ink, alpha }) => plant(index, glyph, ink, alpha));

    const flat = POND.ry / POND.rx; /* rings on the pond are as foreshortened as it is */
    const time = now * 0.001;

    water.forEach(({ index, x, y, pink }) => {
      const ring = rings.find((spot) => {
        const dx = x - spot.x;
        const dy = (y - spot.y) / flat;
        const dist = Math.hypot(dx, dy) || 1;
        const cell = Math.max((Math.abs(dx) / dist) * cellW, ((Math.abs(dy) / dist) * cellH) / flat);
        return Math.abs(dist - spot.radius) < cell * 0.5;
      });
      const swell = Math.sin(x * 0.055 + y * 0.31 + time * 0.8) + Math.sin(x * 0.023 - y * 0.47 - time * 0.5);

      if (ring) {
        plant(index, "~", WATER_HI, 0.25 + 0.65 * ring.life);
      } else if (swell > -0.1) {
        plant(index, swell > 0.9 ? "~" : "-", pink ? PETAL_LO : WATER_HI, 0.3 + 0.2 * swell);
      } else if (!glyphOf[index]) {
        glyphOf[index] = BLANK;
      }
    });
  };

  /* ---------- frame ---------- */

  const update = (dt) => {
    koi.forEach((fish) => swim(fish, dt));
    updateGarden(dt);

    food.forEach((pellet) => {
      pellet.age += dt;
    });
    food = food.filter((pellet) => !pellet.eaten && pellet.age < FOOD_LIFE);

    ripples.forEach((ripple) => {
      ripple.radius += RIPPLE_SPEED * dt;
      ripple.life -= 0.45 * dt;
    });
    ripples = ripples.filter((ripple) => ripple.life > 0.05).slice(-MAX_RIPPLES);

    const fade = Math.exp(-WAKE_FADE * dt);
    for (let i = 0; i < wake.length; i += 1) {
      wake[i] *= fade;
    }
  };

  const draw = (now) => {
    glyphOf.fill(0);

    /* food first so nothing hides it, then koi, then the water around them */
    food.forEach((pellet) => {
      const index = cellAt(pellet.x, pellet.y);
      if (index >= 0) {
        put(index, "*", ORANGE, Math.min(1, (FOOD_LIFE - pellet.age) / 2));
      }
    });
    drawGarden(now);
    koi.forEach(drawKoi);
    ripples.forEach(drawRipple);

    ctx.clearRect(0, 0, width, height);

    const destW = spriteW / dpr;
    const destH = spriteH / dpr;

    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const index = row * cols + col;

        if (!glyphOf[index]) {
          if (wake[index] > 0.07) {
            put(index, wake[index] > 0.3 ? "~" : ".", WATER_HI, Math.min(0.6, wake[index] * 1.2));
          } else if (dotOf[index]) {
            put(index, ".", WATER, 0.42 + 0.22 * Math.sin(now * 0.0006 + dotOf[index]));
          }
        }

        if (!glyphOf[index] || glyphOf[index] === BLANK) {
          continue;
        }

        ctx.globalAlpha = alphaOf[index] * columnFade[col];
        ctx.drawImage(
          atlas,
          (glyphOf[index] - 1) * spriteW,
          inkOf[index] * spriteH,
          spriteW,
          spriteH,
          (col + 0.5) * CELL_W - destW / 2,
          (row + 0.5) * CELL_H - destH / 2,
          destW,
          destH
        );
      }
    }

    ctx.globalAlpha = 1;
  };

  let lastFrame = 0;

  const frame = (now) => {
    if (now - lastFrame >= FRAME_MS) {
      update(Math.min(0.05, (now - lastFrame) / 1000));
      lastFrame = now;
      draw(now);
    }

    requestAnimationFrame(frame);
  };

  /* ---------- input ---------- */

  const INTERACTIVE = "a, button, input, textarea, select, label, [role='button']";

  if (!reduceMotion) {
    window.addEventListener(
      "pointermove",
      ({ clientX: x, clientY: y, pointerType }) => {
        if (pointerType === "touch" || Math.hypot(x - lastStir.x, y - lastStir.y) < 60) {
          return;
        }

        lastStir = { x, y };
        ripples.push({ x, y, radius: 2, life: 0.5 });
      },
      { passive: true }
    );

    /* click rather than pointerdown, so scrolling on a phone does not feed the koi */
    window.addEventListener("click", (event) => {
      const selecting = String(window.getSelection() || "") !== "";

      if (selecting || (event.target.closest && event.target.closest(INTERACTIVE))) {
        return;
      }

      /* a click on the garden shakes some petals loose */
      if (bloom > 0.5 && event.clientX < garden.right && event.clientY > garden.top) {
        for (let i = 0; i < 6; i += 1) {
          shedPetal();
        }
        return;
      }

      for (let i = 0; i < 3; i += 1) {
        food.push({ x: event.clientX + between(-14, 14), y: event.clientY + between(-10, 10), age: 0 });
      }

      food = food.slice(-MAX_FOOD);
      ripples.push({ x: event.clientX, y: event.clientY, radius: 3, life: 1 });
    });
  }

  /* ---------- boot ---------- */

  let resizeTimer = 0;

  resize();
  spawnKoi();

  /* let the pond run unseen for a moment so the koi are already mid-swim, and
     the garden for a little longer so there are petals on the water */
  for (let i = 0; i < 90; i += 1) {
    update(1 / 30);
  }
  for (let i = 0; i < 400; i += 1) {
    updateGarden(1 / 30);
  }

  window.addEventListener("resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resize();
      draw(performance.now());
    }, 120);
  });

  /* The atlas is first baked with whatever font is ready; rebake once the
     webfont lands so the glyphs match the rest of the site. */
  if (document.fonts && document.fonts.load) {
    document.fonts.load(`${FONT_SIZE}px "JetBrains Mono"`).then(() => {
      bakeAtlas();
      draw(performance.now());
    });
  }

  draw(performance.now());

  if (!reduceMotion) {
    requestAnimationFrame(frame);
  } else {
    /* nothing moves, but the garden still has to turn up at the end of the page */
    window.addEventListener("scroll", () => draw(performance.now()), { passive: true });
  }
})();
