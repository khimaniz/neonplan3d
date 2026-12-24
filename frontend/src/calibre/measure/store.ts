// Calibre fork: measured wall lengths, stored in room.mods["calibre.measure"].
//
// A measurement is keyed by the two corners it runs between (their plan coordinates), not by an edge index, so
// inserting or removing points elsewhere in the room needs no fix-up. A measurement may span several stored edges
// when a corner was later put on a measured straight wall: it then holds from corner `a` along the room's outline to
// corner `b`. After every refit the corners are written back (see apply.ts).

import type { Room, Vec2 } from "../../model.ts";

export const MOD_ID = "calibre.measure";
/** Corners closer than this are the same corner (as in generateWalls). */
export const EPS = 0.005;
/** Half an inch: how far measurements may disagree before they're reported as a conflict. */
export const DEFAULT_TOLERANCE = 0.0127;

export type MeasureRef = "inside" | "centre";
export type MeasureSource = "manual" | "ble" | "scan" | "design";

export interface EdgeMeasure {
  /** The corner the measurement starts at, in the room's stored point order. */
  a: Vec2;
  /** The corner it ends at (the next corner, or further along a straight wall). */
  b: Vec2;
  /** The length in metres. */
  length: number;
  /** "inside": face to face inside the room, as with a tape; "centre": corner point to corner point in the plan. */
  ref: MeasureRef;
  source: MeasureSource;
  /** When it was measured (ISO time). */
  at: string;
}

export interface MeasureData {
  v: 1;
  edges: EdgeMeasure[];
}

const near = (p: Vec2, q: Vec2, eps = EPS) => Math.abs(p[0] - q[0]) <= eps && Math.abs(p[1] - q[1]) <= eps;

const isVec = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "number" && Number.isFinite(x));

/** The room's measurements (invalid entries are left out). */
export function readMeasures(room: Pick<Room, "mods">): EdgeMeasure[] {
  const data = room.mods?.[MOD_ID] as Partial<MeasureData> | undefined;
  if (!data || !Array.isArray(data.edges)) return [];
  return data.edges.filter((m): m is EdgeMeasure => !!m && isVec(m.a) && isVec(m.b) && typeof m.length === "number" && m.length > 0);
}

/** Stores the room's measurements; an empty list removes the module's entry (and an empty mods object). */
export function writeMeasures(room: Room, list: EdgeMeasure[]): void {
  if (list.length) {
    room.mods = { ...(room.mods ?? {}), [MOD_ID]: { v: 1, edges: list } satisfies MeasureData };
    return;
  }
  if (!room.mods?.[MOD_ID]) return;
  const rest = { ...room.mods };
  delete rest[MOD_ID];
  room.mods = Object.keys(rest).length ? rest : undefined;
}

export interface Span {
  /** Index of the start corner in room.points. */
  from: number;
  /** Index of the end corner; the span runs forward from `from` to `to` (wrapping), over to - from edges. */
  to: number;
}

/** The stored edges a span covers, in order. */
export function spanEdges(room: Pick<Room, "points">, span: Span): number[] {
  const n = room.points.length;
  const out: number[] = [];
  for (let i = span.from; i !== span.to && out.length < n; i = (i + 1) % n) out.push(i);
  return out;
}

/**
 * Where a measurement sits in the room now: the corners matching `a` and `b`, with the outline between them
 * straight (within about a degree). Null when a corner is gone or the wall between them is no longer straight.
 */
export function findSpan(room: Pick<Room, "points">, m: Pick<EdgeMeasure, "a" | "b">, eps = EPS): Span | null {
  const pts = room.points;
  const n = pts.length;
  const from = pts.findIndex((p) => near(p, m.a, eps));
  const to = pts.findIndex((p) => near(p, m.b, eps));
  if (from < 0 || to < 0 || from === to) return null;
  const span = { from, to };
  const edges = spanEdges(room, span);
  // a span over more than one edge must be one straight wall
  const a = pts[from];
  const b = pts[to];
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 1e-6) return null;
  for (const e of edges.slice(1)) {
    const p = pts[e];
    const off = Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / L;
    const along = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / L;
    if (off > Math.max(eps, L * 0.02) || along <= 0 || along >= L) return null;
  }
  return edges.length < n ? span : null;
}

/** The measurement covering a stored edge, with its span (null: the edge is estimated). */
export function measureOfEdge(room: Room, edge: number): { m: EdgeMeasure; span: Span; index: number } | null {
  const list = readMeasures(room);
  for (let index = 0; index < list.length; index++) {
    const span = findSpan(room, list[index]);
    if (span && spanEdges(room, span).includes(edge)) return { m: list[index], span, index };
  }
  return null;
}

/** Records a measurement for a stored edge (replacing the one that covered it). */
export function setEdgeMeasure(room: Room, edge: number, length: number, ref: MeasureRef = "inside", source: MeasureSource = "manual", at = new Date().toISOString()): EdgeMeasure {
  const n = room.points.length;
  const old = measureOfEdge(room, edge);
  // a measurement of a whole straight wall stays one when one of its pieces is typed again
  const span = old?.span ?? { from: edge, to: (edge + 1) % n };
  const m: EdgeMeasure = { a: [...room.points[span.from]], b: [...room.points[span.to]], length, ref, source, at };
  const list = readMeasures(room).filter((_, i) => i !== old?.index);
  writeMeasures(room, [...list, m]);
  return m;
}

/** Makes a stored edge estimated again. */
export function clearEdgeMeasure(room: Room, edge: number): boolean {
  const old = measureOfEdge(room, edge);
  if (!old) return false;
  writeMeasures(
    room,
    readMeasures(room).filter((_, i) => i !== old.index),
  );
  return true;
}
