// Material 3 Expressive loading indicator, ported from Jetpack Compose (androidx.compose.material3 LoadingIndicator +
// MaterialShapes, androidx.graphics.shapes RoundedPolygon/Morph). The seven official shapes (soft burst → 9-sided
// cookie → pentagon → pill → sunny → 4-sided cookie → oval) are built from the same rounded-polygon definitions and
// corner math, normalised, matched cubic-for-cubic with the library's feature-mapping Morph, and drawn with the
// official timing: a new morph every 650 ms driven by spring(dampingRatio 0.6, stiffness 200, visibilityThreshold 0.1),
// a 90° clockwise kick per morph that follows the same spring, and a linear 360° spin every 4666 ms. The shape fills
// 38/48 of the box (scaled down so no shape clips while rotating) and is re-centred on its bounds each frame, as in
// Compose. Frames are drawn with requestAnimationFrame (works on Safari/iOS and Android WebView); reduced motion shows
// the first frame, still. Colour is currentColor (set text-* on it or a parent); 24px by default (icon size, for
// buttons and headers), size-12 for the standalone 48dp M3 indicator. `contained` adds the primary-container circle
// with an on-primary-container shape (ContainedLoadingIndicator).
// Decorative; announce busy state in the owner. Kept identical to client/packages/ui/src/components/Wavy.tsx.
import { useEffect, useRef } from "react";
import { cx } from "../lib/cx";

// ---- androidx.graphics.shapes (subset), ported 1:1 ----

type Pt = [number, number];
type Cubic = [number, number, number, number, number, number, number, number]; // anchor0, control0, control1, anchor1
type Rounding = [radius: number, smoothing: number];
type Feature = { cubics: Cubic[]; corner: boolean; convex: boolean };
type Polygon = { features: Feature[]; cx: number; cy: number; cubics: Cubic[] };

const EPS = 1e-4; // DistanceEpsilon
const ANGLE_EPS = 1e-6; // AngleEpsilon
const NO_ROUND: Rounding = [0, 0];

const lerp = (a: number, b: number, t: number) => (1 - t) * a + t * b;
const pmod = (n: number, m: number) => ((n % m) + m) % m;
const dir = (x: number, y: number): Pt => {
  const d = Math.hypot(x, y);
  return [x / d, y / d];
};
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
const progressDistance = (a: number, b: number) => {
  const d = Math.abs(a - b);
  return Math.min(d, 1 - d);
};
const progressInRange = (p: number, from: number, to: number) => (to >= from ? p >= from && p <= to : p >= from || p <= to);

const pointOn = (c: Cubic, t: number): Pt => {
  const u = 1 - t;
  const [a, b, d, e] = [u * u * u, 3 * t * u * u, 3 * t * t * u, t * t * t];
  return [c[0] * a + c[2] * b + c[4] * d + c[6] * e, c[1] * a + c[3] * b + c[5] * d + c[7] * e];
};
const line = (x0: number, y0: number, x1: number, y1: number): Cubic => [
  x0, y0, lerp(x0, x1, 1 / 3), lerp(y0, y1, 1 / 3), lerp(x0, x1, 2 / 3), lerp(y0, y1, 2 / 3), x1, y1,
];
const zeroLength = (c: Cubic) => Math.abs(c[0] - c[6]) < EPS && Math.abs(c[1] - c[7]) < EPS;
const reverse = (c: Cubic): Cubic => [c[6], c[7], c[4], c[5], c[2], c[3], c[0], c[1]];
const split = (c: Cubic, t: number): [Cubic, Cubic] => {
  const u = 1 - t;
  const p = pointOn(c, t);
  return [
    [c[0], c[1], c[0] * u + c[2] * t, c[1] * u + c[3] * t,
      c[0] * u * u + c[2] * 2 * u * t + c[4] * t * t, c[1] * u * u + c[3] * 2 * u * t + c[5] * t * t, p[0], p[1]],
    [p[0], p[1], c[2] * u * u + c[4] * 2 * u * t + c[6] * t * t, c[3] * u * u + c[5] * 2 * u * t + c[7] * t * t,
      c[4] * u + c[6] * t, c[5] * u + c[7] * t, c[6], c[7]],
  ];
};
const circularArc = (cx: number, cy: number, x0: number, y0: number, x1: number, y1: number): Cubic => {
  const p0d = dir(x0 - cx, y0 - cy);
  const p1d = dir(x1 - cx, y1 - cy);
  const r0: Pt = [-p0d[1], p0d[0]];
  const r1: Pt = [-p1d[1], p1d[0]];
  const clockwise = dot(r0, [x1 - cx, y1 - cy]) >= 0;
  const cosa = dot(p0d, p1d);
  if (cosa > 0.999) return line(x0, y0, x1, y1);
  const k =
    ((((Math.hypot(x0 - cx, y0 - cy) * 4) / 3) * (Math.sqrt(2 * (1 - cosa)) - Math.sqrt(1 - cosa * cosa))) / (1 - cosa)) *
    (clockwise ? 1 : -1);
  return [x0, y0, x0 + r0[0] * k, y0 + r0[1] * k, x1 - r1[0] * k, y1 - r1[1] * k, x1, y1];
};

// RoundedCorner: a circular arc of the requested radius, flanked by two smoothing cubics.
const roundedCorner = (p0: Pt, p1: Pt, p2: Pt, [radius, smoothing]: Rounding) => {
  const v01: Pt = [p0[0] - p1[0], p0[1] - p1[1]];
  const v21: Pt = [p2[0] - p1[0], p2[1] - p1[1]];
  const d01 = Math.hypot(...v01);
  const d21 = Math.hypot(...v21);
  let d1: Pt = [0, 0];
  let d2: Pt = [0, 0];
  let r = 0;
  let sm = 0;
  let roundCut = 0;
  if (d01 > 0 && d21 > 0) {
    d1 = [v01[0] / d01, v01[1] / d01];
    d2 = [v21[0] / d21, v21[1] / d21];
    r = radius;
    sm = smoothing;
    const cos = dot(d1, d2);
    const sin = Math.sqrt(1 - cos * cos);
    roundCut = sin > 1e-3 ? (r * (cos + 1)) / sin : 0;
  }
  const cut = (1 + sm) * roundCut;
  const actualSmoothing = (allowed: number) =>
    allowed > cut ? sm : allowed > roundCut ? (sm * (allowed - roundCut)) / (cut - roundCut) : 0;
  const intersect = (q0: Pt, e0: Pt, q1: Pt, e1: Pt): Pt | null => {
    const re1: Pt = [-e1[1], e1[0]];
    const den = dot(e0, re1);
    if (Math.abs(den) < EPS) return null;
    const num = dot([q1[0] - q0[0], q1[1] - q0[1]], re1);
    if (Math.abs(den) < EPS * Math.abs(num)) return null;
    return [q0[0] + e0[0] * (num / den), q0[1] + e0[1] * (num / den)];
  };
  const flank = (cutLen: number, s: number, side: Pt, ci: Pt, other: Pt, center: Pt, R: number): Cubic => {
    const sd = dir(side[0] - p1[0], side[1] - p1[1]);
    const start: Pt = [p1[0] + sd[0] * cutLen * (1 + s), p1[1] + sd[1] * cutLen * (1 + s)];
    const p: Pt = [lerp(ci[0], (ci[0] + other[0]) / 2, s), lerp(ci[1], (ci[1] + other[1]) / 2, s)];
    const pd = dir(p[0] - center[0], p[1] - center[1]);
    const end: Pt = [center[0] + pd[0] * R, center[1] + pd[1] * R];
    const tangent: Pt = [-(end[1] - center[1]), end[0] - center[0]];
    const anchorEnd = intersect(side, sd, end, tangent) ?? ci;
    return [
      start[0], start[1], (start[0] + anchorEnd[0] * 2) / 3, (start[1] + anchorEnd[1] * 2) / 3,
      anchorEnd[0], anchorEnd[1], end[0], end[1],
    ];
  };
  const cubics = (allowed0: number, allowed1: number): Cubic[] => {
    const allowed = Math.min(allowed0, allowed1);
    if (roundCut < EPS || allowed < EPS || r < EPS) return [line(p1[0], p1[1], p1[0], p1[1])];
    const cutLen = Math.min(allowed, roundCut);
    const R = (r * cutLen) / roundCut;
    const centerDistance = Math.sqrt(R * R + cutLen * cutLen);
    const bisector = dir((d1[0] + d2[0]) / 2, (d1[1] + d2[1]) / 2);
    const center: Pt = [p1[0] + bisector[0] * centerDistance, p1[1] + bisector[1] * centerDistance];
    const ci0: Pt = [p1[0] + d1[0] * cutLen, p1[1] + d1[1] * cutLen];
    const ci2: Pt = [p1[0] + d2[0] * cutLen, p1[1] + d2[1] * cutLen];
    const f0 = flank(cutLen, actualSmoothing(allowed0), p0, ci0, ci2, center, R);
    const f2 = reverse(flank(cutLen, actualSmoothing(allowed1), p2, ci2, ci0, center, R));
    return [f0, circularArc(center[0], center[1], f0[6], f0[7], f2[0], f2[1]), f2];
  };
  return { roundCut, cut, cubics };
};

// RoundedPolygon(features, center): the flat cubic outline, starting halfway through the first feature.
const polygon = (features: Feature[], cx: number, cy: number): Polygon => {
  const cubics: Cubic[] = [];
  let first: Cubic | null = null;
  let last: Cubic | null = null;
  let splitStart: Cubic[] | null = null;
  let splitEnd: Cubic[] | null = null;
  const f0 = features[0]!.cubics;
  if (f0.length === 3) {
    const [a, b] = split(f0[1]!, 0.5);
    splitStart = [f0[0]!, a];
    splitEnd = [b, f0[2]!];
  }
  for (let i = 0; i <= features.length; i++) {
    let fc: Cubic[];
    if (i === 0 && splitEnd) fc = splitEnd;
    else if (i === features.length) {
      if (splitStart) fc = splitStart;
      else break;
    } else fc = features[i]!.cubics;
    for (const c of fc) {
      if (!zeroLength(c)) {
        if (last) cubics.push(last);
        last = c;
        first ??= c;
      } else if (last) {
        last = [...last];
        last[6] = c[0];
        last[7] = c[1];
      }
    }
  }
  if (last && first) cubics.push([last[0], last[1], last[2], last[3], last[4], last[5], first[0], first[1]]);
  else cubics.push([cx, cy, cx, cy, cx, cy, cx, cy]);
  return { features, cx, cy, cubics };
};

// RoundedPolygon(vertices, perVertexRounding, centerX, centerY)
const roundedPolygon = (vertices: Pt[], rounding: Rounding[], cx: number, cy: number): Polygon => {
  const n = vertices.length;
  const V = (i: number) => vertices[pmod(i, n)]!;
  const rc = vertices.map((_, i) => roundedCorner(V(i - 1), V(i), V(i + 1), rounding[i]!));
  const cutAdjusts = vertices.map((v, i): Pt => {
    const roundCut = rc[i]!.roundCut + rc[(i + 1) % n]!.roundCut;
    const cut = rc[i]!.cut + rc[(i + 1) % n]!.cut;
    const side = Math.hypot(v[0] - V(i + 1)[0], v[1] - V(i + 1)[1]);
    if (roundCut > side) return [side / roundCut, 0];
    if (cut > side) return [1, (side - roundCut) / (cut - roundCut)];
    return [1, 1];
  });
  const corners = rc.map((c, i) => {
    const [a0, a1] = [0, 1].map((d) => {
      const [roundRatio, cutRatio] = cutAdjusts[(i + n - 1 + d) % n]!;
      return c.roundCut * roundRatio + (c.cut - c.roundCut) * cutRatio;
    });
    return c.cubics(a0!, a1!);
  });
  const features: Feature[] = [];
  for (let i = 0; i < n; i++) {
    const [prev, cur, next] = [V(i - 1), V(i), V(i + 1)];
    const a: Pt = [cur[0] - prev[0], cur[1] - prev[1]];
    const b: Pt = [next[0] - cur[0], next[1] - cur[1]];
    features.push({ cubics: corners[i]!, corner: true, convex: a[0] * b[1] - a[1] * b[0] > 0 });
    const end = corners[i]!.at(-1)!;
    const start = corners[(i + 1) % n]![0]!;
    features.push({ cubics: [line(end[6], end[7], start[0], start[1])], corner: false, convex: false });
  }
  return polygon(features, cx, cy);
};

const transformed = (p: Polygon, f: (x: number, y: number) => Pt): Polygon => {
  const map = (c: Cubic): Cubic => [...f(c[0], c[1]), ...f(c[2], c[3]), ...f(c[4], c[5]), ...f(c[6], c[7])];
  const [cx, cy] = f(p.cx, p.cy);
  return polygon(p.features.map((ft) => ({ ...ft, cubics: ft.cubics.map(map) })), cx, cy);
};
const rotated = (p: Polygon, degrees: number) => {
  const a = (degrees * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return transformed(p, (x, y) => [c * x - s * y, s * x + c * y]);
};

// calculateBounds(approximate = true): bounds of anchors and control points.
const bounds = (cubics: Cubic[]) => {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of cubics) {
    const pts = zeroLength(c) ? [c[0], c[1]] : c;
    for (let i = 0; i < pts.length; i += 2) {
      minX = Math.min(minX, pts[i]!);
      maxX = Math.max(maxX, pts[i]!);
      minY = Math.min(minY, pts[i + 1]!);
      maxY = Math.max(maxY, pts[i + 1]!);
    }
  }
  return [minX, minY, maxX, maxY] as const;
};
const maxBoundsSize = (p: Polygon) => {
  let max = 0;
  for (const c of p.cubics) {
    const m = pointOn(c, 0.5);
    max = Math.max(max, (c[0] - p.cx) ** 2 + (c[1] - p.cy) ** 2, (m[0] - p.cx) ** 2 + (m[1] - p.cy) ** 2);
  }
  return 2 * Math.sqrt(max);
};
const normalized = (p: Polygon) => {
  const [l, t, r, b] = bounds(p.cubics);
  const [w, h] = [r - l, b - t];
  const side = Math.max(w, h);
  const [ox, oy] = [(side - w) / 2 - l, (side - h) / 2 - t];
  return transformed(p, (x, y) => [(x + ox) / side, (y + oy) / side]);
};

// Shapes.kt: circle and star.
const radial = (r: number, a: number): Pt => [r * Math.cos(a), r * Math.sin(a)];
const circle = (n = 8) => {
  const r = 1 / Math.cos(Math.PI / n);
  const v = Array.from({ length: n }, (_, i) => radial(r, ((Math.PI / n) * 2) * i));
  return roundedPolygon(v, v.map((): Rounding => [1, 0]), 0, 0);
};
const star = (n: number, inner: number, rounding: Rounding) => {
  const v = Array.from({ length: n }, (_, i) => [
    radial(1, ((Math.PI / n) * 2) * i),
    radial(inner, (Math.PI / n) * (2 * i + 1)),
  ]).flat();
  return roundedPolygon(v, v.map(() => rounding), 0, 0);
};

// MaterialShapes.customPolygon / doRepeat, centre (0.5, 0.5).
type PointNRound = [x: number, y: number, rounding?: Rounding];
const customPolygon = (pnr: PointNRound[], reps: number, mirroring = false) => {
  const out: [Pt, Rounding][] = [];
  const C = 0.5;
  if (mirroring) {
    const angles = pnr.map(([x, y]) => (Math.atan2(y - C, x - C) * 180) / Math.PI);
    const dists = pnr.map(([x, y]) => Math.hypot(x - C, y - C));
    const section = 360 / (reps * 2);
    for (let it = 0; it < reps * 2; it++) {
      for (let index = 0; index < pnr.length; index++) {
        const i = it % 2 === 0 ? index : pnr.length - 1 - index;
        if (i > 0 || it % 2 === 0) {
          const deg = section * it + (it % 2 === 0 ? angles[i]! : section - angles[i]! + 2 * angles[0]!);
          const [x, y] = radial(dists[i]!, (deg * Math.PI) / 180);
          out.push([[x + C, y + C], pnr[i]![2] ?? NO_ROUND]);
        }
      }
    }
  } else {
    for (let it = 0; it < pnr.length * reps; it++) {
      const [px, py, r] = pnr[it % pnr.length]!;
      const a = ((Math.floor(it / pnr.length) * 360) / reps / 180) * Math.PI;
      const [dx, dy] = [px - C, py - C];
      out.push([[dx * Math.cos(a) - dy * Math.sin(a) + C, dx * Math.sin(a) + dy * Math.cos(a) + C], r ?? NO_ROUND]);
    }
  }
  return roundedPolygon(out.map((o) => o[0]), out.map((o) => o[1]), C, C);
};

// LoadingIndicatorDefaults.IndeterminateIndicatorPolygons (MaterialShapes, each normalized).
const indicatorPolygons = () =>
  [
    customPolygon([[0.193, 0.277, [0.053, 0]], [0.176, 0.055, [0.053, 0]]], 10), // SoftBurst
    rotated(star(9, 0.8, [0.5, 0]), -90), // Cookie9Sided
    customPolygon([[0.5, -0.009, [0.172, 0]], [1.03, 0.365, [0.164, 0]], [0.828, 0.97, [0.169, 0]]], 1, true), // Pentagon
    customPolygon([[0.961, 0.039, [0.426, 0]], [1.001, 0.428], [1.0, 0.609, [1, 0]]], 2, true), // Pill
    star(8, 0.8, [0.15, 0]), // Sunny
    customPolygon([[1.237, 1.236, [0.258, 0]], [0.5, 0.918, [0.233, 0]]], 4), // Cookie4Sided
    rotated(transformed(circle(), (x, y) => [x, y * 0.64]), -45), // Oval
  ].map(normalized);

// Morph: measure both outlines by arc length, map corner features between them, then cut cubics so both sides have
// the same count. Interpolating each pair (unclamped, so the spring's overshoot carries into the shape) is the morph.
type Measured = { cubic: Cubic; start: number; end: number; size: number };
type Progressable = { progress: number; feature: Feature };

const measureCubic = (c: Cubic) => closestProgressTo(c, Infinity)[1];
const closestProgressTo = (c: Cubic, threshold: number): Pt => {
  let total = 0;
  let remainder = threshold;
  let prev: Pt = [c[0], c[1]];
  for (let i = 1; i <= 3; i++) {
    const progress = i / 3;
    const p = pointOn(c, progress);
    const segment = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    if (segment >= remainder) return [progress - (1 - remainder / segment) / 3, threshold];
    remainder -= segment;
    total += segment;
    prev = p;
  }
  return [1, total];
};
const measured = (cubic: Cubic, start: number, end: number): Measured => ({ cubic, start, end, size: measureCubic(cubic) });
const cutAtProgress = (m: Measured, at: number): [Measured, Measured] => {
  const bounded = Math.min(Math.max(at, m.start), m.end);
  const relative = (bounded - m.start) / (m.end - m.start);
  const t = closestProgressTo(m.cubic, relative * m.size)[0];
  const [a, b] = split(m.cubic, t);
  return [measured(a, m.start, bounded), measured(b, bounded, m.end)];
};

class MeasuredPolygon {
  features: Progressable[];
  cubics: Measured[] = [];
  constructor(features: Progressable[], cubics: Cubic[], outline: number[]) {
    this.features = features;
    let start = 0;
    cubics.forEach((c, i) => {
      if (outline[i + 1]! - outline[i]! > EPS) {
        this.cubics.push(measured(c, start, outline[i + 1]!));
        start = outline[i + 1]!;
      }
    });
    this.cubics.at(-1)!.end = 1;
  }
  static of(p: Polygon) {
    const cubics: Cubic[] = [];
    const featureToCubic: [Feature, number][] = [];
    for (const f of p.features) {
      f.cubics.forEach((c, ci) => {
        if (f.corner && ci === Math.floor(f.cubics.length / 2)) featureToCubic.push([f, cubics.length]);
        cubics.push(c);
      });
    }
    const measures = [0];
    for (const c of cubics) measures.push(measures.at(-1)! + measureCubic(c));
    const total = measures.at(-1)!;
    const outline = measures.map((m) => m / total);
    const features = featureToCubic.map(([feature, ix]) => ({
      progress: pmod((outline[ix]! + outline[ix + 1]!) / 2, 1),
      feature,
    }));
    return new MeasuredPolygon(features, cubics, outline);
  }
  cutAndShift(cut: number): MeasuredPolygon {
    if (cut < EPS) return this;
    const cs = this.cubics;
    const n = cs.length;
    const ti = cs.findIndex((c) => cut >= c.start && cut <= c.end);
    const [b1, b2] = cutAtProgress(cs[ti]!, cut);
    const cubics = [b2.cubic];
    for (let i = 1; i < n; i++) cubics.push(cs[(i + ti) % n]!.cubic);
    cubics.push(b1.cubic);
    const outline = Array.from({ length: n + 2 }, (_, i) =>
      i === 0 ? 0 : i === n + 1 ? 1 : pmod(cs[(ti + i - 1) % n]!.end - cut, 1),
    );
    const features = this.features.map((f) => ({ progress: pmod(f.progress - cut, 1), feature: f.feature }));
    return new MeasuredPolygon(features, cubics, outline);
  }
}

const linearMap = (xs: number[], ys: number[], x: number) => {
  const n = xs.length;
  const s = xs.findIndex((_, i) => progressInRange(x, xs[i]!, xs[(i + 1) % n]!));
  const e = (s + 1) % n;
  const sizeX = pmod(xs[e]! - xs[s]!, 1);
  const sizeY = pmod(ys[e]! - ys[s]!, 1);
  const pos = sizeX < 0.001 ? 0.5 : pmod(x - xs[s]!, 1) / sizeX;
  return pmod(ys[s]! + sizeY * pos, 1);
};

const featureMapper = (features1: Progressable[], features2: Progressable[]) => {
  const corners1 = features1.filter((f) => f.feature.corner);
  const corners2 = features2.filter((f) => f.feature.corner);
  const rep = (f: Feature): Pt => {
    const [a, b] = [f.cubics[0]!, f.cubics.at(-1)!];
    return [(a[0] + b[6]) / 2, (a[1] + b[7]) / 2];
  };
  const candidates: [number, Progressable, Progressable][] = [];
  for (const f1 of corners1)
    for (const f2 of corners2) {
      if (f1.feature.convex !== f2.feature.convex) continue;
      const [p, q] = [rep(f1.feature), rep(f2.feature)];
      candidates.push([(p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2, f1, f2]);
    }
  candidates.sort((a, b) => a[0] - b[0]);
  let mapping: Pt[];
  if (candidates.length === 0) mapping = [[0, 0], [0.5, 0.5]];
  else if (candidates.length === 1) {
    const [, f1, f2] = candidates[0]!;
    mapping = [[f1.progress, f2.progress], [(f1.progress + 0.5) % 1, (f2.progress + 0.5) % 1]];
  } else {
    mapping = [];
    const used1 = new Set<Progressable>();
    const used2 = new Set<Progressable>();
    for (const [, f1, f2] of candidates) {
      if (used1.has(f1) || used2.has(f2)) continue;
      let ins = mapping.findIndex((m) => m[0] > f1.progress);
      if (ins < 0) ins = mapping.length;
      const n = mapping.length;
      if (n >= 1) {
        const [before1, before2] = mapping[(ins + n - 1) % n]!;
        const [after1, after2] = mapping[ins % n]!;
        if (
          progressDistance(f1.progress, before1) < EPS ||
          progressDistance(f1.progress, after1) < EPS ||
          progressDistance(f2.progress, before2) < EPS ||
          progressDistance(f2.progress, after2) < EPS
        )
          continue;
        if (n > 1 && !progressInRange(f2.progress, before2, after2)) continue;
      }
      mapping.splice(ins, 0, [f1.progress, f2.progress]);
      used1.add(f1);
      used2.add(f2);
    }
  }
  const xs = mapping.map((m) => m[0]);
  const ys = mapping.map((m) => m[1]);
  return { map: (x: number) => linearMap(xs, ys, x), mapBack: (x: number) => linearMap(ys, xs, x) };
};

const match = (p1: Polygon, p2: Polygon): [Cubic, Cubic][] => {
  const m1 = MeasuredPolygon.of(p1);
  const m2 = MeasuredPolygon.of(p2);
  const mapper = featureMapper(m1.features, m2.features);
  const cut2 = mapper.map(0);
  const bs1 = m1.cubics;
  const bs2 = m2.cutAndShift(cut2).cubics;
  const out: [Cubic, Cubic][] = [];
  let i1 = 0;
  let i2 = 0;
  let b1 = bs1[i1++];
  let b2 = bs2[i2++];
  while (b1 && b2) {
    const b1a = i1 === bs1.length ? 1 : b1.end;
    const b2a = i2 === bs2.length ? 1 : mapper.mapBack(pmod(b2.end + cut2, 1));
    const minb = Math.min(b1a, b2a);
    let seg1: Measured;
    let seg2: Measured;
    if (b1a > minb + ANGLE_EPS) [seg1, b1] = cutAtProgress(b1, minb);
    else [seg1, b1] = [b1, bs1[i1++]];
    if (b2a > minb + ANGLE_EPS) [seg2, b2] = cutAtProgress(b2, pmod(mapper.map(minb) - cut2, 1));
    else [seg2, b2] = [b2, bs2[i2++]];
    out.push([seg1.cubic, seg2.cubic]);
  }
  return out;
};

// ---- LoadingIndicator ----

const SIZE = 48; // LoadingIndicatorTokens.ContainerWidth/Height (dp); the viewBox
const ACTIVE_SCALE = 38 / 48; // ActiveSize / container
const MORPH_INTERVAL_MS = 650;
const GLOBAL_ROTATION_MS = 4666;
// spring(dampingRatio = 0.6, stiffness = 200, visibilityThreshold = 0.1), from 0 to 1 with no initial velocity.
const ZETA = 0.6;
const OMEGA = Math.sqrt(200);
const DECAY = ZETA * OMEGA;
const OMEGA_D = OMEGA * Math.sqrt(1 - ZETA * ZETA);
// Compose's estimateUnderDamped: when the envelope falls under the threshold the animation ends and snaps to 1 (~298 ms).
const SPRING_END_MS = (Math.log(0.1 / Math.hypot(1, DECAY / OMEGA_D)) / -DECAY) * 1000;
const spring = (ms: number) => {
  if (ms >= SPRING_END_MS) return 1;
  const t = ms / 1000;
  return 1 - Math.exp(-DECAY * t) * (Math.cos(OMEGA_D * t) + (DECAY / OMEGA_D) * Math.sin(OMEGA_D * t));
};

let built: { morphs: [Cubic, Cubic][][]; scale: number } | null = null;
const build = () => {
  if (built) return built;
  const polys = indicatorPolygons();
  // calculateScaleFactor: shrink so the shapes never clip as they rotate.
  let scale = 1;
  for (const p of polys) {
    const [l, t, r, b] = bounds(p.cubics);
    const max = maxBoundsSize(p);
    scale = Math.min(scale, Math.max((r - l) / max, (b - t) / max));
  }
  const morphs = polys.map((p, i) => match(p, polys[(i + 1) % polys.length]!));
  return (built = { morphs, scale: scale * ACTIVE_SCALE * SIZE });
};

const f = (v: number) => (Math.round(v * 100) / 100).toString();

// One frame at `ms` since start: [path d, rotation in degrees].
const frame = (ms: number): [string, number] => {
  const { morphs, scale } = build();
  const k = Math.floor(ms / MORPH_INTERVAL_MS);
  const progress = spring(ms - k * MORPH_INTERVAL_MS);
  const pairs = morphs[k % morphs.length]!;
  // Morph.asCubics(progress), scaled to the box (processPath).
  const cubics = pairs.map(([a, b]) => a.map((v, i) => lerp(v, b[i]!, progress) * scale) as Cubic);
  const lastCubic = cubics.at(-1)!;
  lastCubic[6] = cubics[0]![0];
  lastCubic[7] = cubics[0]![1];
  // ... then re-centred on the path's bounds.
  const [l, t, r, b] = bounds(cubics);
  const dx = SIZE / 2 - (l + r) / 2;
  const dy = SIZE / 2 - (t + b) / 2;
  let d = `M${f(cubics[0]![0] + dx)} ${f(cubics[0]![1] + dy)}`;
  for (const c of cubics) d += `C${f(c[2] + dx)} ${f(c[3] + dy)} ${f(c[4] + dx)} ${f(c[5] + dy)} ${f(c[6] + dx)} ${f(c[7] + dy)}`;
  // Clockwise: the per-morph 90° kick (which starts at 90° and rides the spring) plus the linear global spin.
  const rotation = progress * 90 + ((k + 1) % 4) * 90 + ((ms % GLOBAL_ROTATION_MS) / GLOBAL_ROTATION_MS) * 360;
  return [`${d}Z`, rotation % 360];
};

const transform = (deg: number) => `rotate(${f(deg)} ${SIZE / 2} ${SIZE / 2})`;

export const WavyIndicator = ({ className, contained = false }: { className?: string; contained?: boolean } = {}) => {
  const ref = useRef<SVGPathElement>(null);
  useEffect(() => {
    const path = ref.current;
    if (!path) return;
    const reduce = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    let raf = 0;
    let start = -1;
    const draw = (ms: number) => {
      const [d, deg] = frame(ms);
      path.setAttribute("d", d);
      path.setAttribute("transform", transform(deg));
    };
    const tick = (now: number) => {
      if (start < 0) start = now;
      draw(now - start);
      raf = requestAnimationFrame(tick);
    };
    const sync = () => {
      cancelAnimationFrame(raf);
      start = -1;
      if (reduce?.matches) draw(0);
      else raf = requestAnimationFrame(tick);
    };
    sync();
    reduce?.addEventListener?.("change", sync);
    return () => {
      cancelAnimationFrame(raf);
      reduce?.removeEventListener?.("change", sync);
    };
  }, []);
  const [d, deg] = frame(0);
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      shapeRendering="geometricPrecision"
      className={cx("block shrink-0", !/(^|\s)size-/.test(className ?? "") && "size-6", className)}
      fill="currentColor"
    >
      {contained && <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2} className="fill-primary-container" />}
      <path ref={ref} d={d} transform={transform(deg)} className={contained ? "fill-on-primary-container" : undefined} />
    </svg>
  );
};
