/**
 * 一刻花火 · Painterly Oil-Impasto Firework Painter.
 *
 * Plans a composed sequence of Japanese fireworks (菊 kiku / 芯入り菊, 牡丹 botan, 柳 yanagi / 冠菊)
 * for one focus session and lays them down stroke by stroke using multi-bristle impasto ribbons,
 * 3D spherical projection, parabolic gravity arcs, dry-brush flying-white (飞白) tails, soft
 * atmospheric night-sky bloom glazes, and shimmering horizontal river reflections.
 *
 * Every stroke carries a deterministic timestamp in [0, 1] so resizes and background tabs always
 * reproduce the exact same painting up to the elapsed session fraction.
 */

type Rgb = readonly [number, number, number];
type BurstKind = "kiku" | "botan" | "yanagi";

interface HanabiScheme {
  readonly core: Rgb;
  readonly main: Rgb;
  readonly tip: Rgb;
  readonly shin: Rgb;
  readonly smoke: Rgb;
}

interface HanabiStroke {
  /** Session fraction at which this stroke is laid down. */
  t: number;
  kind: "halo" | "core" | "trail" | "petal" | "spark" | "ripple-glow" | "ripple";
  burst: number;
  /** Polyline in burst-radius units relative to burst centre (or [dx, dy, r] for halo/ripple). */
  pts: number[];
  width: number;
  color: Rgb;
  /** Optional tip pigment for wet-on-wet color transition along a brushstroke. */
  tipColor?: Rgb;
  alpha: number;
  seed: number;
}

interface HanabiBurst {
  /** Centre: x as fraction of width, y as fraction of the usable sky band. */
  cx: number;
  cy: number;
  /** Radius as fraction of min(width, height). */
  r: number;
  kind: BurstKind;
  finale: boolean;
}

export interface HanabiGeometry {
  width: number;
  height: number;
  /** Canvas y of the top of the usable sky, the lowest a burst may reach, the river horizon and the near bank. */
  skyTop: number;
  skyBottom: number;
  horizon: number;
  bank: number;
}

const SCHEMES: readonly HanabiScheme[] = [
  // 朱金 · Vermilion & molten gold with ivory core
  {
    core: [255, 246, 220],
    main: [238, 92, 54],
    tip: [252, 206, 108],
    shin: [252, 214, 126],
    smoke: [178, 76, 62],
  },
  // 冠金 · Burnished brocade gold & warm copper-amber
  {
    core: [255, 248, 224],
    main: [246, 194, 88],
    tip: [228, 134, 58],
    shin: [255, 232, 166],
    smoke: [168, 118, 62],
  },
  // 桜金 · Luminous sakura rose & champagne ivory
  {
    core: [255, 246, 238],
    main: [240, 142, 164],
    tip: [255, 224, 178],
    shin: [252, 194, 132],
    smoke: [162, 86, 118],
  },
  // 浅葱 · Edo turquoise-asagi & warm ivory tips
  {
    core: [246, 252, 255],
    main: [112, 192, 226],
    tip: [252, 226, 158],
    shin: [246, 162, 176],
    smoke: [68, 122, 162],
  },
  // 藤桜 · Wisteria lavender & coral-sakura tips
  {
    core: [252, 244, 255],
    main: [182, 138, 228],
    tip: [246, 156, 168],
    shin: [252, 212, 138],
    smoke: [124, 86, 162],
  },
  // 若竹 · Luminous summer jade-mint & golden tips
  {
    core: [250, 252, 234],
    main: [134, 208, 152],
    tip: [252, 212, 118],
    shin: [244, 138, 118],
    smoke: [76, 134, 98],
  },
];

// Grand finale scheme: radiant vermilion-sakura heart + blazing gold-amber outer chrysanthemum
const FINALE_SCHEMES: readonly HanabiScheme[] = [
  {
    core: [255, 250, 232],
    main: [248, 196, 86],
    tip: [242, 102, 62],
    shin: [244, 126, 148],
    smoke: [188, 112, 64],
  },
  {
    core: [255, 250, 234],
    main: [242, 104, 62],
    tip: [254, 216, 124],
    shin: [122, 198, 228],
    smoke: [182, 82, 68],
  },
];

const WILLOW_GOLD: Rgb = [248, 206, 108];
const WILLOW_AMBER: Rgb = [216, 138, 56];
const WILLOW_IVORY: Rgb = [255, 244, 208];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerpRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const c = clamp(t, 0, 1);
  return [
    Math.round(a[0] + (b[0] - a[0]) * c),
    Math.round(a[1] + (b[1] - a[1]) * c),
    Math.round(a[2] + (b[2] - a[2]) * c),
  ];
}

/** Generate organically jittered 3D unit vectors on a sphere (Fibonacci spiral + perturbation). */
function sphereDirections(count: number, rng: () => number, upwardBias = 0): Array<[number, number, number]> {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const dirs: Array<[number, number, number]> = [];
  for (let i = 0; i < count; i++) {
    // y in [-1, 1]; negative y is UP in canvas coordinates
    const u = (i + 0.5) / count;
    let y = 1 - 2 * u;
    if (upwardBias !== 0) {
      y = clamp(y - upwardBias * (1 - y * y * 0.4), -0.98, 0.92);
    }
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i + (rng() - 0.5) * 0.42;
    const x = Math.cos(theta) * r;
    const z = Math.sin(theta) * r;
    // Slight organic perturbation so it feels hand-painted, never mathematical
    const jx = x + (rng() - 0.5) * 0.14;
    const jy = y + (rng() - 0.5) * 0.14;
    const jz = z + (rng() - 0.5) * 0.14;
    const len = Math.hypot(jx, jy, jz) || 1;
    dirs.push([jx / len, jy / len, jz / len]);
  }
  return dirs;
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Number of fireworks for a session length, per the agreed design (25 → 5, 45 → 8, 60 → 10). */
export function burstCountFor(minutes: number): number {
  return Math.max(3, Math.round(minutes / 5.5));
}

export function planHanabi(minutes: number, seed: number, backgroundShare = 0.1) {
  const rng = mulberry32(seed);
  const count = burstCountFor(minutes);
  const bursts: HanabiBurst[] = [];
  const strokes: HanabiStroke[] = [];
  const window = (1 - backgroundShare) / count;

  // Reserve a commanding, slightly off-center-high crown for the finale so earlier bursts frame it
  const finaleCx = 0.48 + (rng() - 0.5) * 0.08;
  const finaleCy = 0.30 + rng() * 0.08;
  const finaleR = 0.245;

  // Compose earlier burst anchors around the sky with real breathing room (never piled in the middle!)
  const earlyCount = count - 1;
  const baseBands: Array<[number, number]> = [];
  for (let i = 0; i < earlyCount; i++) {
    const frac = (i + 0.5) / earlyCount;
    const cx = 0.16 + frac * 0.68;
    const cy = i % 2 === 0 ? 0.18 + rng() * 0.24 : 0.46 + rng() * 0.28;
    baseBands.push([cx, cy]);
  }
  shuffle(baseBands, rng);

  // Pick burst kinds with guaranteed variety (at least one botan and one yanagi in >=4 bursts)
  const earlyKinds: BurstKind[] = [];
  for (let i = 0; i < earlyCount; i++) {
    if (i === 0) earlyKinds.push("kiku");
    else if (i === 1) earlyKinds.push("botan");
    else if (i === 2) earlyKinds.push("yanagi");
    else {
      const roll = rng();
      earlyKinds.push(roll < 0.44 ? "kiku" : roll < 0.74 ? "botan" : "yanagi");
    }
  }
  shuffle(earlyKinds, rng);

  // Place early bursts with multi-candidate spacing optimization against each other & finale
  const placed: HanabiBurst[] = [];
  for (let b = 0; b < earlyCount; b++) {
    const kind = earlyKinds[b];
    const [targetCx, targetCy] = baseBands[b];
    const r =
      kind === "yanagi"
        ? 0.145 + rng() * 0.035
        : kind === "botan"
          ? 0.125 + rng() * 0.042
          : 0.13 + rng() * 0.048;

    let bestCx = targetCx;
    let bestCy = kind === "yanagi" ? Math.min(0.32, targetCy) : targetCy;
    let bestScore = -Infinity;

    for (let attempt = 0; attempt < 32; attempt++) {
      const candCx = clamp(targetCx + (rng() - 0.5) * (attempt < 10 ? 0.14 : 0.28), 0.15, 0.87);
      const candCy =
        kind === "yanagi"
          ? clamp(0.10 + rng() * 0.26, 0.08, 0.36)
          : clamp(0.14 + rng() * 0.64, 0.12, 0.78);

      const distFinale = Math.hypot((candCx - finaleCx) * 1.42, (candCy - finaleCy) * 0.88);
      const minFinale = (r + finaleR) * 0.96;
      let score = Math.min(distFinale - minFinale, 0.16) * 2.5;

      for (const prev of placed) {
        const d = Math.hypot((candCx - prev.cx) * 1.42, (candCy - prev.cy) * 0.88);
        const minD = (r + prev.r) * 1.18;
        score += Math.min(d - minD, 0.14) * 2.8;
      }
      // Keep top-left corner breathing room for the overhanging weeping willow
      if (candCx < 0.19 && candCy < 0.35) score -= 0.45;
      score -= Math.abs(candCx - targetCx) * 0.30;

      if (score > bestScore) {
        bestScore = score;
        bestCx = candCx;
        bestCy = candCy;
      }
    }

    placed.push({ cx: bestCx, cy: bestCy, r, kind, finale: false });
  }
  placed.push({ cx: finaleCx, cy: finaleCy, r: finaleR, kind: "kiku", finale: true });
  bursts.push(...placed);

  // Assign non-repeating color schemes across bursts
  const schemeOrder = shuffle(
    Array.from({ length: SCHEMES.length }, (_, i) => i),
    rng,
  );

  for (let b = 0; b < count; b++) {
    const burst = bursts[b];
    const finale = burst.finale;
    const kind = burst.kind;
    const scheme = finale
      ? FINALE_SCHEMES[Math.floor(rng() * FINALE_SCHEMES.length)]
      : SCHEMES[schemeOrder[b % schemeOrder.length]];

    const local: Omit<HanabiStroke, "t">[] = [];
    const push = (s: Omit<HanabiStroke, "t" | "burst" | "seed">) =>
      local.push({ ...s, burst: b, seed: Math.floor(rng() * 2 ** 31) });

    // =====================================================================
    // 1. ATMOSPHERIC NIGHT-SKY SMOKE BLOOM (soft underpainting glow)
    // =====================================================================
    const haloCount = finale ? 7 : 4;
    for (let i = 0; i < haloCount; i++) {
      const a = rng() * Math.PI * 2;
      const dist = rng() * (finale ? 0.32 : 0.24);
      const rad = (0.72 + rng() * 0.58) * (finale ? 1.18 : 1.0);
      push({
        kind: "halo",
        pts: [Math.cos(a) * dist, Math.sin(a) * dist + (kind === "yanagi" ? 0.28 : 0.04), rad],
        width: rad,
        color: i === 0 ? scheme.main : scheme.smoke,
        alpha: finale ? 0.055 : 0.046,
      });
    }

    // =====================================================================
    // 2. SOFT LUMINOUS PAINTERLY CORE (no dark empty hole, no stiff sticks!)
    // =====================================================================
    const coreDabs = finale ? 12 : 7;
    for (let i = 0; i < coreDabs; i++) {
      const a = (i / coreDabs) * Math.PI * 2 + (rng() - 0.5) * 0.55;
      const r0 = rng() * 0.05;
      const r1 = 0.08 + rng() * 0.11;
      const bend = (rng() - 0.5) * 0.06;
      const mx = Math.cos(a) * ((r0 + r1) * 0.5) - Math.sin(a) * bend;
      const my = Math.sin(a) * ((r0 + r1) * 0.5) + Math.cos(a) * bend;
      push({
        kind: "core",
        pts: [Math.cos(a) * r0, Math.sin(a) * r0, mx, my, Math.cos(a) * r1, Math.sin(a) * r1],
        width: finale ? 0.055 : 0.062,
        color: i < coreDabs * 0.5 ? scheme.core : lerpRgb(scheme.core, scheme.shin, 0.55),
        alpha: 0.52 + rng() * 0.24,
      });
    }

    // =====================================================================
    // 3. ARCHETYPE-SPECIFIC 3D VOLUMETRIC OIL BRUSHWORK
    // =====================================================================
    if (kind === "kiku") {
      // Optional jewel-toned inner pistil (芯 / shin-iri) for medium/large/finale chrysanthemums
      const hasShin = finale || burst.r > 0.145;
      if (hasShin) {
        const shinCount = finale ? 38 : 22;
        const shinDirs = shuffle(sphereDirections(shinCount, rng, 0.04), rng);
        for (const [dx, dy, dz] of shinDirs) {
          const proj = Math.hypot(dx, dy);
          if (proj < 0.12) continue;
          const speed = (0.36 + rng() * 0.14) * (0.86 + Math.abs(dz) * 0.14);
          const rStart = 0.05 + rng() * 0.06;
          const pts: number[] = [];
          const steps = 6;
          const wobblePhase = rng() * Math.PI * 2;
          const wobbleAmp = (rng() - 0.5) * 0.025;
          for (let k = 0; k <= steps; k++) {
            const u = k / steps;
            const d = rStart + (speed - rStart) * u;
            const perp = Math.sin(u * Math.PI + wobblePhase) * wobbleAmp * u;
            const x = dx * d - (dy / proj) * perp;
            const y = dy * d + (dx / proj) * perp + u * u * 0.06;
            pts.push(x, y);
          }
          push({
            kind: "trail",
            pts,
            width: finale ? 0.030 + rng() * 0.012 : 0.036 + rng() * 0.014,
            color: lerpRgb(scheme.core, scheme.shin, 0.45 + rng() * 0.35),
            tipColor: scheme.shin,
            alpha: 0.78 + rng() * 0.14,
          });
        }
      }

      // Main 3D-projected outer chrysanthemum trails with natural gravity droop & color shift
      const rayCount = finale ? 86 : 52;
      const dirs = shuffle(sphereDirections(rayCount, rng, 0.05), rng);
      for (const [dx, dy, dz] of dirs) {
        const proj = Math.hypot(dx, dy);
        if (proj < 0.08) continue;
        // Foreshortening: rays aimed toward/away from viewer appear naturally shorter near center!
        const speed = 0.84 + rng() * 0.24;
        const rStart = 0.08 + rng() * 0.12;
        const gravity = 0.15 + rng() * 0.10;
        const wobbleAmp = (rng() - 0.5) * 0.04;
        const wobblePhase = rng() * Math.PI * 2;
        const steps = 9;
        const pts: number[] = [];
        for (let k = 0; k <= steps; k++) {
          const u = k / steps;
          const d = rStart + (speed - rStart) * u;
          const perp = Math.sin(u * Math.PI * 1.3 + wobblePhase) * wobbleAmp * u;
          const x = dx * d - (dy / proj) * perp;
          const y = dy * d + (dx / proj) * perp + u * u * gravity;
          pts.push(x, y);
        }

        const frontBoost = dz > 0 ? 1.12 : 0.82;
        const depthFade = dz > -0.15 ? 1.0 : 0.72;
        const useAlt = rng() < 0.22;
        const baseColor = useAlt ? lerpRgb(scheme.main, scheme.tip, 0.5) : scheme.main;
        push({
          kind: "trail",
          pts,
          width: (finale ? 0.029 : 0.036) * (0.76 + rng() * 0.44) * frontBoost,
          color: lerpRgb(scheme.core, baseColor, 0.68),
          tipColor: scheme.tip,
          alpha: clamp((0.68 + rng() * 0.24) * depthFade, 0.46, 0.90),
        });

        // Glowing impasto spark head (先変化) detached slightly past the lifted brush tip
        if (proj > 0.52 && rng() < (finale ? 0.66 : 0.52)) {
          const n = pts.length;
          const ex = pts[n - 2];
          const ey = pts[n - 1];
          const px = pts[n - 4];
          const py = pts[n - 3];
          const vx = ex - px;
          const vy = ey - py;
          const vl = Math.hypot(vx, vy) || 1;
          const gap = 0.015 + rng() * 0.025;
          const dabLen = 0.048 + rng() * 0.042;
          push({
            kind: "spark",
            pts: [
              ex + (vx / vl) * gap,
              ey + (vy / vl) * gap,
              ex + (vx / vl) * (gap + dabLen),
              ey + (vy / vl) * (gap + dabLen) + 0.012,
            ],
            width: (finale ? 0.034 : 0.042) * (0.80 + rng() * 0.36),
            color: rng() < 0.68 ? scheme.tip : scheme.core,
            alpha: 0.86,
          });
        }
      }
    } else if (kind === "botan") {
      // 牡丹 (Peony): sculptural Impressionist sphere of thick, curved oil-impasto petal dabs!
      const petalCount = 62;
      const dirs = shuffle(sphereDirections(petalCount, rng, 0.03), rng);
      for (const [dx, dy, dz] of dirs) {
        const proj = Math.hypot(dx, dy);
        if (proj < 0.06) continue;
        // Shell radius varies organically from inner core petals to lush outer bloom
        const shellR = 0.22 + Math.pow(rng(), 0.55) * 0.72;
        const gravity = 0.12 * shellR;
        const dabLen = (0.15 + rng() * 0.14) * (0.65 + proj * 0.45);
        const r0 = Math.max(0.06, shellR - dabLen * 0.65);
        const r1 = shellR + dabLen * 0.45;
        const bend = (rng() - 0.5) * 0.055;
        const pts: number[] = [];
        const steps = 5;
        for (let k = 0; k <= steps; k++) {
          const u = k / steps;
          const d = r0 + (r1 - r0) * u;
          const curve = Math.sin(u * Math.PI) * bend;
          const x = dx * d - (dy / proj) * curve;
          const y = dy * d + (dx / proj) * curve + (u * u * 0.05 + gravity);
          pts.push(x, y);
        }

        const outer = shellR > 0.68;
        const baseCol = outer
          ? rng() < 0.55
            ? scheme.main
            : scheme.tip
          : lerpRgb(scheme.core, scheme.main, 0.55 + rng() * 0.35);
        push({
          kind: "petal",
          pts,
          width: (0.058 + rng() * 0.028) * (dz > 0 ? 1.08 : 0.90),
          color: baseCol,
          tipColor: outer ? lerpRgb(scheme.tip, scheme.core, 0.42) : scheme.tip,
          alpha: 0.78 + rng() * 0.16,
        });
      }

      // Delicate twinkling outer pollen/ember dots around the peony sphere
      for (let i = 0; i < 20; i++) {
        const a = rng() * Math.PI * 2;
        const rr = 0.84 + rng() * 0.24;
        const x = Math.cos(a) * rr;
        const y = Math.sin(a) * rr + 0.14;
        push({
          kind: "spark",
          pts: [x, y, x + Math.cos(a) * 0.045, y + Math.sin(a) * 0.045 + 0.02],
          width: 0.036 + rng() * 0.016,
          color: rng() < 0.65 ? scheme.tip : scheme.core,
          alpha: 0.84,
        });
      }
    } else {
      // 柳 / 冠菊 (Weeping Willow / Golden Kamuro):
      // True parabolic fountain launched upward & outward in 3D, cascading softly in broken gold brushwork!
      const strandCount = 44;
      const dirs = shuffle(sphereDirections(strandCount, rng, 0.36), rng);
      for (const [dx, dy, dz] of dirs) {
        // Ensure upward/outward dome launch so strands arch gracefully instead of forming an umbrella kink
        const vx = dx * (0.82 + rng() * 0.38);
        const vy = (dy * 0.82 - 0.38) * (0.84 + rng() * 0.34);
        const grav = 1.42 + rng() * 0.48;
        const sway = (rng() - 0.5) * 0.11;
        const life = 0.96 + rng() * 0.32;

        // Split each weeping strand into upper luminous arc + lower cascading dry-brush tail!
        const splitU = 0.44 + rng() * 0.10;
        const upperPts: number[] = [];
        const lowerPts: number[] = [];
        const totalSteps = 13;
        for (let k = 0; k <= totalSteps; k++) {
          const u = (k / totalSteps) * life;
          // Gentle aerodynamic drag slows horizontal travel so the tail drapes nearly vertically!
          const dragX = 1 - Math.exp(-u * 1.85);
          const x = vx * dragX * 0.86 + Math.sin(u * 4.2) * sway * u;
          const y = vy * u + 0.5 * grav * u * u;
          if (k / totalSteps <= splitU) upperPts.push(x, y);
          if (k / totalSteps >= splitU - 0.07) lowerPts.push(x, y);
        }

        const front = dz > 0 ? 1.06 : 0.84;
        push({
          kind: "trail",
          pts: upperPts,
          width: (0.031 + rng() * 0.012) * front,
          color: lerpRgb(WILLOW_IVORY, WILLOW_GOLD, 0.48 + rng() * 0.3),
          tipColor: WILLOW_GOLD,
          alpha: 0.80,
        });

        push({
          kind: "trail",
          pts: lowerPts,
          width: (0.024 + rng() * 0.010) * front,
          color: WILLOW_GOLD,
          tipColor: WILLOW_AMBER,
          alpha: 0.56 + rng() * 0.18,
        });

        // Sparkling falling gold ember flecks along the lower weeping curtain
        if (lowerPts.length >= 6 && rng() < 0.78) {
          const pick = 2 + Math.floor(rng() * (lowerPts.length / 2 - 2));
          const sx = lowerPts[pick * 2] + (rng() - 0.5) * 0.04;
          const sy = lowerPts[pick * 2 + 1] + (rng() - 0.5) * 0.04;
          push({
            kind: "spark",
            pts: [sx, sy, sx + (rng() - 0.5) * 0.018, sy + 0.07 + rng() * 0.045],
            width: 0.028 + rng() * 0.012,
            color: rng() < 0.52 ? WILLOW_IVORY : WILLOW_GOLD,
            alpha: 0.80,
          });
        }
      }
    }

    // =====================================================================
    // 4. SHIMMERING HORIZONTAL RIVER REFLECTIONS CONNECTED TO THIS BURST
    // =====================================================================
    const reflectMain = kind === "yanagi" ? WILLOW_GOLD : scheme.main;
    const reflectTip = kind === "yanagi" ? WILLOW_AMBER : scheme.tip;

    // Soft reflected color wash on the dark river surface
    for (let i = 0; i < (finale ? 3 : 2); i++) {
      push({
        kind: "ripple-glow",
        // [xOffset in R, depth 0..1, width in R]
        pts: [(rng() - 0.5) * 0.35, 0.14 + i * 0.26, finale ? 0.95 : 0.75],
        width: 0.18,
        color: i === 0 ? reflectMain : reflectTip,
        alpha: finale ? 0.062 : 0.045,
      });
    }

    // Layered horizontal oil-brush shimmer ripples forming a cohesive column on the water
    const rippleCount = finale ? 24 : 14;
    for (let i = 0; i < rippleCount; i++) {
      const depth = Math.pow((i + 0.35 + rng() * 0.55) / rippleCount, 0.90);
      const spreadX = (0.76 - depth * 0.36) * (rng() - 0.5);
      const len = (0.18 + rng() * 0.32) * (1.12 - depth * 0.48);
      push({
        kind: "ripple",
        pts: [spreadX, depth, len],
        width: 0.032 + rng() * 0.020,
        color: rng() < 0.55 ? reflectMain : rng() < 0.88 ? reflectTip : scheme.core,
        alpha: clamp((0.38 - depth * 0.18) * (finale ? 1.15 : 0.92), 0.14, 0.42),
      });
    }

    const start = backgroundShare + b * window;
    // The final stroke of the grand finale lands just before the temple bell rings.
    const span = window * (finale ? 0.992 : 0.92);
    local.forEach((s, i) => strokes.push({ ...s, t: start + span * ((i + 1) / local.length) }));
  }

  return { bursts, strokes };
}

export type HanabiPlan = ReturnType<typeof planHanabi>;

export class HanabiPainter {
  private readonly ctx: CanvasRenderingContext2D;
  private geometry: HanabiGeometry | null = null;
  private painted = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly plan: HanabiPlan,
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    this.ctx = ctx;
  }

  /** Resize the canvas and repaint everything laid down so far. */
  resize(geometry: HanabiGeometry): void {
    this.geometry = geometry;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(geometry.width * dpr);
    this.canvas.height = Math.round(geometry.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const done = this.painted;
    this.painted = 0;
    for (let i = 0; i < done; i++) this.paintStroke(this.plan.strokes[i]);
    this.painted = done;
  }

  /** Lay down strokes due by session fraction `t`, at most `budget` per call. Returns strokes painted. */
  paintUntil(t: number, budget = 24): number {
    if (!this.geometry) return 0;
    let n = 0;
    while (this.painted < this.plan.strokes.length && this.plan.strokes[this.painted].t <= t && n < budget) {
      this.paintStroke(this.plan.strokes[this.painted]);
      this.painted++;
      n++;
    }
    return n;
  }

  /** Burst index currently being painted (or -1 before the first). */
  currentBurst(): number {
    return this.painted > 0 ? this.plan.strokes[this.painted - 1].burst : -1;
  }

  private resolveBurstFrame(burst: HanabiBurst, g: HanabiGeometry): { cx: number; cy: number; R: number } {
    const portrait = g.width < g.height * 0.85;
    const unit = Math.min(g.width, g.height);
    const R = burst.r * unit * (portrait ? 1.06 : 1.0);
    const marginX = R * (portrait ? 0.56 : 0.84);
    const cx = clamp(burst.cx * g.width, marginX, Math.max(marginX, g.width - marginX));

    // Keep the entire burst comfortably above the horizon & bridge, utilizing full vertical sky on portrait
    const topPad = R * (burst.kind === "yanagi" ? 0.62 : portrait ? 0.78 : 0.90);
    const botPad = R * (burst.kind === "yanagi" ? 1.44 : portrait ? 0.86 : 1.00);
    const minY = g.skyTop + topPad;
    const maxY = g.skyBottom - botPad;
    const cy = maxY > minY ? minY + (maxY - minY) * burst.cy : (g.skyTop + g.skyBottom) * 0.46;
    return { cx, cy, R };
  }

  private paintStroke(s: HanabiStroke): void {
    const g = this.geometry!;
    const burst = this.plan.bursts[s.burst];
    const { cx, cy, R } = this.resolveBurstFrame(burst, g);
    const rng = mulberry32(s.seed);
    const ctx = this.ctx;

    // 1. Atmospheric night-sky smoke bloom glaze
    if (s.kind === "halo") {
      const [dx, dy, radNorm] = s.pts;
      const hx = cx + dx * R;
      const hy = cy + dy * R;
      const rad = Math.max(20, radNorm * R);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const grad = ctx.createRadialGradient(hx, hy, rad * 0.04, hx, hy, rad);
      grad.addColorStop(0, `rgba(${s.color[0]}, ${s.color[1]}, ${s.color[2]}, ${s.alpha.toFixed(3)})`);
      grad.addColorStop(0.48, `rgba(${s.color[0]}, ${s.color[1]}, ${s.color[2]}, ${(s.alpha * 0.42).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${s.color[0]}, ${s.color[1]}, ${s.color[2]}, 0)`);
      ctx.beginPath();
      ctx.arc(hx, hy, rad, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
      return;
    }

    // 2. Soft reflected color wash on the dark river surface
    if (s.kind === "ripple-glow") {
      const [dx, depth, wNorm] = s.pts;
      const waterSpan = Math.max(16, g.bank - g.horizon - 18);
      const y = g.horizon + 10 + depth * waterSpan;
      const rx = Math.max(24, wNorm * R);
      const ry = Math.max(10, waterSpan * 0.22);
      const x = cx + dx * R * 0.7;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.translate(x, y);
      ctx.scale(1, ry / rx);
      const grad = ctx.createRadialGradient(0, 0, rx * 0.05, 0, 0, rx);
      grad.addColorStop(0, `rgba(${s.color[0]}, ${s.color[1]}, ${s.color[2]}, ${s.alpha.toFixed(3)})`);
      grad.addColorStop(0.6, `rgba(${s.color[0]}, ${s.color[1]}, ${s.color[2]}, ${(s.alpha * 0.35).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${s.color[0]}, ${s.color[1]}, ${s.color[2]}, 0)`);
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
      return;
    }

    // 3. Horizontal painterly oil ripples on the river
    if (s.kind === "ripple") {
      const [dx, depth, len] = s.pts;
      const waterSpan = Math.max(16, g.bank - g.horizon - 22);
      const y = g.horizon + 8 + depth * waterSpan;
      if (y >= g.bank - 6) return;
      const x = cx + dx * R;
      const L = Math.max(12, len * R * (0.78 + depth * 0.45));
      const wave = (rng() - 0.5) * 1.1;
      const pts = [
        x - L * 0.5,
        y + wave * 0.3,
        x - L * 0.18,
        y - wave,
        x + L * 0.18,
        y + wave,
        x + L * 0.5,
        y - wave * 0.3,
      ];
      const w = Math.max(2.2, s.width * R * (0.85 + depth * 0.35));
      this.impastoRibbon(pts, w, s.color, s.color, s.alpha, rng, "belly");
      return;
    }

    // Convert normalized polyline to canvas coordinates
    const pts: number[] = [];
    for (let i = 0; i < s.pts.length; i += 2) {
      pts.push(cx + s.pts[i] * R, cy + s.pts[i + 1] * R);
    }
    const width = Math.max(1.5, s.width * R);

    // Whisper-soft localized luminous aura ONLY on the loaded outer half of trails/petals
    // (avoids uniform vector neon tubes while making the oil paint radiate warmth!)
    if (s.kind === "trail" || s.kind === "petal" || s.kind === "spark") {
      const n = pts.length / 2;
      const glowFrom = s.kind === "trail" ? Math.floor(n * 0.38) : 0;
      const glowCol = s.tipColor ?? s.color;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = `rgba(${glowCol[0]}, ${glowCol[1]}, ${glowCol[2]}, ${s.kind === "spark" ? "0.09" : "0.042"})`;
      ctx.lineWidth = width * (s.kind === "spark" ? 2.4 : 2.1);
      ctx.beginPath();
      ctx.moveTo(pts[glowFrom * 2], pts[glowFrom * 2 + 1]);
      for (let i = glowFrom + 1; i < n; i++) ctx.lineTo(pts[i * 2], pts[i * 2 + 1]);
      ctx.stroke();
      ctx.restore();
    }

    if (s.kind === "core") {
      // Soft luminous glow + subtle warm dab at burst center
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const gx = pts[2] ?? pts[0];
      const gy = pts[3] ?? pts[1];
      const gr = width * 2.2;
      const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      grad.addColorStop(0, `rgba(${s.color[0]}, ${s.color[1]}, ${s.color[2]}, 0.14)`);
      grad.addColorStop(1, `rgba(${s.color[0]}, ${s.color[1]}, ${s.color[2]}, 0)`);
      ctx.beginPath();
      ctx.arc(gx, gy, gr, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
      this.impastoRibbon(pts, width, s.color, s.color, s.alpha, rng, "belly");
      return;
    }

    const profile = s.kind === "trail" ? "taperIn" : s.kind === "petal" ? "petal" : "dab";
    this.impastoRibbon(pts, width, s.color, s.tipColor ?? s.color, s.alpha, rng, profile);
  }

  /**
   * Painterly multi-bristle oil ribbon with:
   * - True wet-on-wet pigment shift from startColor -> tipColor along the stroke
   * - Dry-brush frayed outer bristles & flying-white (飞白) gaps
   * - Sculptural pressure profile (delicate dry start -> loaded impasto tip on trails;
   *   plump painterly teardrop belly on peony petals & spark dabs)
   * - Warm titanium-ivory impasto ridge catchlight on the loaded paint crest
   */
  private impastoRibbon(
    pts: number[],
    width: number,
    startColor: Rgb,
    tipColor: Rgb,
    alpha: number,
    rng: () => number,
    profile: "taperIn" | "petal" | "dab" | "belly",
  ): void {
    const ctx = this.ctx;
    const n = pts.length / 2;
    if (n < 2) return;

    const nx: number[] = [];
    const ny: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = Math.max(0, i - 1);
      const q = Math.min(n - 1, i + 1);
      const dx = pts[q * 2] - pts[p * 2];
      const dy = pts[q * 2 + 1] - pts[p * 2 + 1];
      const d = Math.hypot(dx, dy) || 1;
      nx.push(-dy / d);
      ny.push(dx / d);
    }

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const bristles = profile === "dab" ? 3 + Math.floor(rng() * 3) : 5 + Math.floor(rng() * 4);
    const bw = Math.max(0.75, (width / bristles) * 1.58);
    const split = n >= 5 ? Math.floor(n * (0.46 + rng() * 0.16)) : n;
    const hasShift =
      startColor[0] !== tipColor[0] || startColor[1] !== tipColor[1] || startColor[2] !== tipColor[2];

    for (let b = 0; b < bristles; b++) {
      const frac = bristles === 1 ? 0 : b / (bristles - 1) - 0.5;
      const outer = Math.abs(frac) > 0.30;
      const shade = Math.round((rng() - 0.5) * 24);
      const jitter = (rng() - 0.5) * Math.min(1.8, width * 0.16);
      const offset = frac * width * 0.82 + jitter;

      // Flying-white (飞白) dry-brush start/end offsets on outer bristles
      let start = 0;
      let end = n;
      if (outer && n >= 5) {
        if (rng() < 0.62) start = 1 + (rng() < 0.38 && n >= 7 ? 1 : 0);
        if (rng() < 0.58) end = Math.max(start + 2, n - 1);
      } else if (profile === "taperIn" && n >= 6 && rng() < 0.25) {
        start = 1;
      }

      const drawSpan = (from: number, to: number, col: Rgb, segAlpha: number, segWidthScale: number) => {
        if (to - from < 2) return;
        const r = clamp(col[0] + shade, 0, 255);
        const g = clamp(col[1] + shade, 0, 255);
        const bl = clamp(col[2] + shade, 0, 255);
        ctx.beginPath();
        for (let i = from; i < to; i++) {
          const t = i / (n - 1);
          let pressure: number;
          if (profile === "taperIn") {
            // Delicate dry start -> rich loaded belly around t=0.78 -> lifted-brush flick at tip!
            pressure = t < 0.78 ? 0.16 + Math.pow(t / 0.78, 0.85) * 0.92 : 1.08 - ((t - 0.78) / 0.22) * 0.56;
          } else if (profile === "petal") {
            // Plump Impressionist peony brushstroke tapering cleanly at both ends
            pressure = 0.20 + Math.sin(Math.pow(t, 0.78) * Math.PI) * 0.92;
          } else if (profile === "dab") {
            pressure = 0.45 + Math.sin(t * Math.PI) * 0.62;
          } else {
            pressure = 0.44 + Math.sin(t * Math.PI) * 0.60;
          }
          const x = pts[i * 2] + nx[i] * offset * pressure;
          const y = pts[i * 2 + 1] + ny[i] * offset * pressure;
          if (i === from) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = `rgba(${r}, ${g}, ${bl}, ${clamp(segAlpha, 0.08, 0.95).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.65, bw * segWidthScale);
        ctx.stroke();
      };

      const baseA = alpha * (outer ? 0.42 + rng() * 0.34 : 0.72 + rng() * 0.28);
      const wScale = 0.84 + rng() * 0.32;

      if (hasShift && split > start + 1 && split < end - 1) {
        // Two-pass wet-on-wet pigment blend along the curve (inner dry trail -> loaded outer tip!)
        const innerAlpha = profile === "taperIn" ? baseA * 0.72 : baseA * 0.92;
        drawSpan(start, split + 1, startColor, innerAlpha, wScale * (profile === "taperIn" ? 0.76 : 0.94));
        drawSpan(split, end, tipColor, baseA, wScale * (profile === "taperIn" ? 1.12 : 1.0));
      } else {
        drawSpan(start, end, tipColor, baseA, wScale);
      }
    }

    // Soft warm-tinted impasto catchlight ridge (blended with pigment so strokes never look chalky/white-striped)
    if (width >= 2.4 && n >= 3 && profile !== "belly") {
      const from = profile === "taperIn" ? Math.max(0, Math.floor(n * 0.46)) : 1;
      const to = profile === "taperIn" ? Math.max(from + 2, n - 1) : Math.max(from + 2, n - 1);
      if (to - from >= 2) {
        const ridgeCol = lerpRgb(tipColor, [255, 249, 234], 0.55);
        const ridgeAlpha = Math.min(profile === "petal" ? 0.28 : 0.36, alpha * (profile === "petal" ? 0.30 : 0.38));
        ctx.beginPath();
        for (let i = from; i < to; i++) {
          const x = pts[i * 2] - 0.5 + nx[i] * width * 0.18;
          const y = pts[i * 2 + 1] - 0.6 + ny[i] * width * 0.18;
          if (i === from) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = `rgba(${ridgeCol[0]}, ${ridgeCol[1]}, ${ridgeCol[2]}, ${ridgeAlpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(0.7, width * 0.16);
        ctx.stroke();
      }
    }

    ctx.restore();
  }
}
