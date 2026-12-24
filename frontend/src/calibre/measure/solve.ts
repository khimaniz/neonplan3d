// Calibre fork: the dimension solver, ported from our floorplan app (src/model/solve.ts).
//
// Weighted linear least squares over the corner positions. Each wall piece gives two equations: its offset across
// its current direction = 0 (keeps its direction, so right angles hold; firm), and its length along that direction =
// its current length (light). Each measurement adds its corner-to-corner length (firm). One vertex (the measured wall's start)
// is held still. Measurements
// that can't all be true show up as residuals (conflicts). Unlike our app, the first measurement never rescales the
// floor: there are no traced floors of unknown scale here.

import type { Vec2 } from "../../model.ts";
import type { CornerGraph } from "./graph.ts";

export interface LengthGoal {
  u: number;
  v: number;
  /** Wanted distance between the two vertices. */
  target: number;
}

const HARD = 100;
const SOFT = 1;

interface Row {
  w: number;
  t: number;
  c: [number, number][];
}

export function solveGraph(g: CornerGraph, goals: readonly LengthGoal[], pinned?: number, opts: { stiff?: boolean } = {}): Vec2[] {
  const DIR = opts.stiff ? HARD * 30 : HARD * 10;
  const V = g.verts;
  if (!V.length) return [];
  const pin = pinned !== undefined && pinned < V.length ? pinned : (goals[0]?.u ?? 0);
  // directions always from the plan as it was; estimated lengths from `soft` (the previous pass)
  const build = (soft: readonly number[]): Row[] => {
    const rows: Row[] = [];
    const along = (u: number, v: number, w: number, t: number) => {
      const a = V[u];
      const b = V[v];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-9) return null;
      const dx = (b[0] - a[0]) / len;
      const dz = (b[1] - a[1]) / len;
      const iu = 2 * u;
      const iv = 2 * v;
      rows.push({ w, t, c: [[iv, dx], [iv + 1, dz], [iu, -dx], [iu + 1, -dz]] });
      return { dx, dz, iu, iv };
    };
    for (const p of g.pieces) {
      const d = along(p.u, p.v, SOFT, Math.hypot(soft[2 * p.v] - soft[2 * p.u], soft[2 * p.v + 1] - soft[2 * p.u + 1]));
      if (d) rows.push({ w: DIR, t: 0, c: [[d.iv, -d.dz], [d.iv + 1, d.dx], [d.iu, d.dz], [d.iu + 1, -d.dx]] });
    }
    for (const goal of goals) along(goal.u, goal.v, HARD, goal.target);
    rows.push({ w: HARD, t: V[pin][0], c: [[2 * pin, 1]] }, { w: HARD, t: V[pin][1], c: [[2 * pin + 1, 1]] });
    return rows;
  };
  const x0 = V.flatMap((v) => [v[0], v[1]]);
  // the light rows pull measured walls a little short of their length; a second pass that asks the estimated walls
  // for the lengths they took in the first one leaves (almost) no pull, so a typed 6.5 m comes out as 6.5 m
  let x = cgls(build(x0), x0);
  x = cgls(build(x), x);
  // our app re-centred the floor here (traces of unknown placement); NeonPlan plans are drawn on a grid, so the pinned
  // corner stays where it is and the rest moves around it. Parts of the floor not joined to it don't move at all.
  // Rounded to a tenth of a millimetre, so stored corners stay readable.
  const r = (v: number) => Math.round(v * 1e4) / 1e4 + 0; // + 0: no -0 in the stored plan
  return V.map((_, i) => [r(x[2 * i]), r(x[2 * i + 1])]);
}

/** Conjugate gradient on the normal equations, starting from x0. Exact for small consistent systems. */
function cgls(rows: Row[], x0: number[]): number[] {
  const n = x0.length;
  const x = x0.slice();
  const Ax = (v: number[]) => rows.map((r) => r.w * r.c.reduce((s, [i, k]) => s + k * v[i], 0));
  const ATy = (y: number[]) => {
    const out = new Array<number>(n).fill(0);
    rows.forEach((r, j) => {
      for (const [i, k] of r.c) out[i] += r.w * k * y[j];
    });
    return out;
  };
  const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
  const ax = Ax(x);
  let r = rows.map((row, j) => row.w * row.t - ax[j]);
  let s = ATy(r);
  let p = s.slice();
  let gamma = dot(s, s);
  for (let it = 0; it < 4 * n + 20 && gamma > 1e-20; it++) {
    const q = Ax(p);
    const alpha = gamma / dot(q, q);
    for (let i = 0; i < n; i++) x[i] += alpha * p[i];
    r = r.map((v, j) => v - alpha * q[j]);
    s = ATy(r);
    const next = dot(s, s);
    p = s.map((v, i) => v + (next / gamma) * p[i]);
    gamma = next;
  }
  return x;
}

/** How a plan point should move: the inverse-distance-weighted movement of the corners near it. */
export function interpolateDelta(before: readonly Vec2[], after: readonly Vec2[], p: Vec2): Vec2 {
  let sw = 0;
  let dx = 0;
  let dz = 0;
  before.forEach((old, i) => {
    const d = Math.hypot(old[0] - p[0], old[1] - p[1]);
    const w = 1 / Math.max(d, 0.05) ** 2;
    sw += w;
    dx += (after[i][0] - old[0]) * w;
    dz += (after[i][1] - old[1]) * w;
  });
  return sw ? [dx / sw, dz / sw] : [0, 0];
}
