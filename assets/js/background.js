/* ---------- glyph field ----------

   A full-viewport grid of monospace glyphs that keep re-rolling, breathing
   under a slow noise field, waking up near the pointer, and rippling blue
   outward from wherever you click. Everything is drawn from a pre-baked
   sprite atlas so a frame is just a few thousand drawImage calls. */

(() => {
  const canvas = document.getElementById("bg-field");

  if (!canvas || !canvas.getContext) {
    return;
  }

  const ctx = canvas.getContext("2d");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!<>-_/\\[]{}=+*^?#$%&:;.~";
  const FONT_SIZE = 12;
  const CELL_W = 14;
  const CELL_H = 20;
  const PAD = 8; /* room around each sprite for the ripple glow */

  /* base field */
  const BASE_ALPHA = 0.035;
  const NOISE_ALPHA = 0.11;
  const BLANK_BELOW = 0.3; /* noise under this leaves the cell empty, which gives the field texture */
  const COLUMN_DIM = 0.45; /* how much of the field survives behind the text column */

  /* pointer */
  const HOVER_RADIUS = 150;
  const HOVER_ALPHA = 0.2;

  /* ripples */
  const RIPPLE_SPEED = 0.42; /* px per ms */
  const RIPPLE_LIFE = 2400;
  const RIPPLE_WIDTH = 18;
  const RIPPLE_RINGS = 3;
  const RIPPLE_GAP = 52;
  const RIPPLE_PUSH = 4;
  const MAX_RIPPLES = 10;

  const root = document.documentElement;
  const atlas = document.createElement("canvas");
  const atlasCtx = atlas.getContext("2d");

  let dpr = 1;
  let width = 0;
  let height = 0;
  let cols = 0;
  let rows = 0;
  let glyphOf = new Uint8Array(0);
  let nextChange = new Float32Array(0);
  let columnLeft = 0;
  let columnRight = 0;

  const pointer = { x: -9999, y: -9999 };
  const ripples = [];

  const randomGlyph = () => Math.floor(Math.random() * GLYPHS.length);
  const cssVar = (name, fallback) => getComputedStyle(root).getPropertyValue(name).trim() || fallback;
  const smoothstep = (edge0, edge1, x) => {
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  /* Two overlapping sine lattices drifting at different rates. Cheap, smooth,
     and never visibly repeats at this scale. Returns 0..1. */
  const field = (x, y, t) =>
    0.5 +
    0.26 * Math.sin(x * 0.043 + t * 0.00021) * Math.cos(y * 0.058 - t * 0.00017) +
    0.24 * Math.sin((x * 0.7 - y) * 0.027 + t * 0.00029 + Math.sin(y * 0.019 + t * 0.0001) * 1.6);

  /* Row 0 holds the plain ink glyphs, row 1 the blue ones with a baked glow. */
  const bakeAtlas = () => {
    const spriteW = (CELL_W + PAD * 2) * dpr;
    const spriteH = (CELL_H + PAD * 2) * dpr;

    atlas.width = spriteW * GLYPHS.length;
    atlas.height = spriteH * 2;

    atlasCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    atlasCtx.clearRect(0, 0, atlas.width, atlas.height);
    atlasCtx.font = `${FONT_SIZE}px "JetBrains Mono", ui-monospace, Menlo, monospace`;
    atlasCtx.textAlign = "center";
    atlasCtx.textBaseline = "middle";

    const ink = cssVar("--field-ink", "#c4c4cc");
    const ripple = cssVar("--field-ripple", "#5b9dff");
    const unitW = CELL_W + PAD * 2;
    const unitH = CELL_H + PAD * 2;

    for (let i = 0; i < GLYPHS.length; i += 1) {
      const cx = i * unitW + unitW / 2;

      atlasCtx.shadowBlur = 0;
      atlasCtx.fillStyle = ink;
      atlasCtx.fillText(GLYPHS[i], cx, unitH / 2);

      atlasCtx.shadowColor = ripple;
      atlasCtx.shadowBlur = 7;
      atlasCtx.fillStyle = ripple;
      atlasCtx.fillText(GLYPHS[i], cx, unitH + unitH / 2);
    }
  };

  const resize = () => {
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    const dprChanged = nextDpr !== dpr;

    dpr = nextDpr;
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    cols = Math.ceil(width / CELL_W) + 1;
    rows = Math.ceil(height / CELL_H) + 1;
    glyphOf = new Uint8Array(cols * rows);
    nextChange = new Float32Array(cols * rows);

    const now = performance.now();
    for (let i = 0; i < glyphOf.length; i += 1) {
      glyphOf[i] = randomGlyph();
      nextChange[i] = now + Math.random() * 1800;
    }

    const max = parseFloat(cssVar("--max", "720px")) || 720;
    columnLeft = (width - max) / 2;
    columnRight = columnLeft + max;

    if (dprChanged || atlas.width === 0) {
      bakeAtlas();
    }
  };

  const draw = (now) => {
    ctx.clearRect(0, 0, width, height);

    while (ripples.length && now - ripples[0].start > RIPPLE_LIFE) {
      ripples.shift();
    }

    const unitW = CELL_W + PAD * 2;
    const unitH = CELL_H + PAD * 2;
    const spriteW = unitW * dpr;
    const spriteH = unitH * dpr;
    const columnEdge = 80;

    /* Per-ripple state that is constant across the frame. */
    const live = ripples.map((ripple) => {
      const age = now - ripple.start;
      const fade = 1 - age / RIPPLE_LIFE;
      return { x: ripple.x, y: ripple.y, radius: age * RIPPLE_SPEED, strength: fade * fade };
    });

    for (let row = 0; row < rows; row += 1) {
      const y = row * CELL_H + CELL_H / 2;

      for (let col = 0; col < cols; col += 1) {
        const index = row * cols + col;
        const x = col * CELL_W + CELL_W / 2;

        /* ripple contribution */
        let wave = 0;
        let pushX = 0;
        let pushY = 0;

        for (let r = 0; r < live.length; r += 1) {
          const ripple = live[r];
          const dx = x - ripple.x;
          const dy = y - ripple.y;
          const dist = Math.sqrt(dx * dx + dy * dy);

          if (dist > ripple.radius + RIPPLE_WIDTH * 3) {
            continue;
          }

          let amp = 0;
          for (let ring = 0; ring < RIPPLE_RINGS; ring += 1) {
            const ringRadius = ripple.radius - ring * RIPPLE_GAP;
            if (ringRadius < 0) {
              break;
            }
            const offset = (dist - ringRadius) / RIPPLE_WIDTH;
            amp += Math.exp(-offset * offset) * Math.pow(0.55, ring);
          }

          amp *= ripple.strength;
          wave += amp;

          if (dist > 0.001) {
            pushX += (dx / dist) * amp * RIPPLE_PUSH;
            pushY += (dy / dist) * amp * RIPPLE_PUSH;
          }
        }

        wave = Math.min(1, wave);

        /* pointer proximity */
        const px = x - pointer.x;
        const py = y - pointer.y;
        const near = Math.max(0, 1 - Math.sqrt(px * px + py * py) / HOVER_RADIUS);
        const hover = near * near;

        /* glyph churn: faster near the pointer, instant on a wavefront */
        if (now >= nextChange[index] || (wave > 0.4 && Math.random() < 0.3)) {
          glyphOf[index] = randomGlyph();
          nextChange[index] = now + (120 + Math.random() * 1700) * (1 - hover * 0.85);
        }

        const n = field(x, y, now);
        let alpha = 0;

        if (n > BLANK_BELOW) {
          alpha = BASE_ALPHA + NOISE_ALPHA * ((n - BLANK_BELOW) / (1 - BLANK_BELOW)) ** 2;
        }

        alpha += hover * HOVER_ALPHA;

        const inColumn = smoothstep(columnLeft - columnEdge, columnLeft, x) * (1 - smoothstep(columnRight, columnRight + columnEdge, x));
        alpha *= 1 - inColumn * (1 - COLUMN_DIM);

        if (alpha < 0.012 && wave < 0.03) {
          continue;
        }

        const sx = glyphOf[index] * spriteW;
        const drawX = x - unitW / 2 + pushX;
        const drawY = y - unitH / 2 + pushY;

        if (wave < 0.03) {
          ctx.globalAlpha = alpha;
          ctx.drawImage(atlas, sx, 0, spriteW, spriteH, drawX, drawY, unitW, unitH);
          continue;
        }

        if (alpha > 0) {
          ctx.globalAlpha = alpha * (1 - wave);
          ctx.drawImage(atlas, sx, 0, spriteW, spriteH, drawX, drawY, unitW, unitH);
        }

        ctx.globalAlpha = Math.min(1, wave + alpha);
        ctx.drawImage(atlas, sx, spriteH, spriteW, spriteH, drawX, drawY, unitW, unitH);
      }
    }

    ctx.globalAlpha = 1;
  };

  /* ---------- loop ---------- */

  let lastFrame = 0;

  const frame = (now) => {
    /* Idle field runs at ~30fps; ripples and pointer movement get the full rate. */
    if (ripples.length || now - lastFrame >= 32) {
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
      (event) => {
        pointer.x = event.clientX;
        pointer.y = event.clientY;
      },
      { passive: true }
    );

    document.addEventListener("pointerleave", () => {
      pointer.x = -9999;
      pointer.y = -9999;
    });

    window.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0 || (event.target.closest && event.target.closest(INTERACTIVE))) {
          return;
        }

        ripples.push({ x: event.clientX, y: event.clientY, start: performance.now() });

        if (ripples.length > MAX_RIPPLES) {
          ripples.shift();
        }
      },
      { passive: true }
    );
  }

  /* ---------- boot ---------- */

  let resizeTimer = 0;

  resize();

  window.addEventListener("resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resize();
      if (reduceMotion) {
        draw(performance.now());
      }
    }, 120);
  });

  /* The atlas is first baked with whatever font is ready; rebake once the
     webfont lands so the glyphs match the rest of the site. */
  if (document.fonts && document.fonts.load) {
    document.fonts.load(`${FONT_SIZE}px "JetBrains Mono"`).then(() => {
      bakeAtlas();
      if (reduceMotion) {
        draw(performance.now());
      }
    });
  }

  if (reduceMotion) {
    draw(performance.now());
  } else {
    requestAnimationFrame(frame);
  }
})();
