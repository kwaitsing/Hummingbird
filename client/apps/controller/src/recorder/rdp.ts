// Ramer–Douglas–Peucker simplification for {t, v} points.
// Time is normalised to 0..1 across the recording's span, so epsilon is measured on the same 0..1 scale as the value axis.

export interface Point {
  t: number;
  v: number;
}

export const RDP_EPSILON = 0.02;

const copyPoint = (point: Point): Point => ({ t: point.t, v: point.v });

// Distance from `p` to the segment `a`–`b`. Falls back to the distance to `a` when the segment has no length.
export const perpendicularDistance = (p: Point, a: Point, b: Point): number => {
  const dt = b.t - a.t;
  const dv = b.v - a.v;
  const lengthSquared = dt * dt + dv * dv;
  if (lengthSquared === 0) return Math.hypot(p.t - a.t, p.v - a.v);
  return Math.abs(dv * (p.t - a.t) - dt * (p.v - a.v)) / Math.sqrt(lengthSquared);
};

// Returns a new array of the points that survive simplification, in their original order and with original t values.
// The first and last points are always kept. Iterative, so long recordings (9000+ points) cannot overflow the stack.
export const simplifyPoints = (points: readonly Point[], epsilon: number = RDP_EPSILON): Point[] => {
  if (points.length <= 2) return points.map(copyPoint);

  const first = points[0]!;
  const last = points[points.length - 1]!;
  const span = last.t - first.t;
  if (span <= 0) return [copyPoint(first), copyPoint(last)];

  const normalised = points.map((point) => ({ t: (point.t - first.t) / span, v: point.v }));
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;

  const ranges: Array<[number, number]> = [[0, points.length - 1]];
  while (ranges.length > 0) {
    const [start, end] = ranges.pop()!;
    const startPoint = normalised[start]!;
    const endPoint = normalised[end]!;

    let furthest = -1;
    let furthestDistance = 0;
    for (let i = start + 1; i < end; i++) {
      const distance = perpendicularDistance(normalised[i]!, startPoint, endPoint);
      if (distance > furthestDistance) {
        furthest = i;
        furthestDistance = distance;
      }
    }

    if (furthest !== -1 && furthestDistance > epsilon) {
      keep[furthest] = true;
      ranges.push([start, furthest], [furthest, end]);
    }
  }

  return points.filter((_, index) => keep[index]).map(copyPoint);
};
