// Calibre fork: the rooms of a floor as one graph of shared corners.
//
// NeonPlan rooms each own their points; walls are worked out by merging points closer than eps and splitting edges
// where another corner lies on them (geometry/walls.ts). The solver needs the same picture as variables: one vertex
// per merged corner, the pieces of wall between them, and for every vertex the room points (and free-wall ends)
// that sit on it, so a solved vertex can be written back to all of them.

import type { FreeWall, Room, Vec2 } from "../../model.ts";
import { signedArea } from "../../model.ts";
import { EPS } from "./store.ts";

export type PointRef = { kind: "room"; room: number; point: number } | { kind: "free"; wall: number; end: "a" | "b" };

export interface Piece {
  u: number;
  v: number;
}

export interface CornerGraph {
  verts: Vec2[];
  /** The room points and free-wall ends on each vertex. */
  refs: PointRef[][];
  /** The vertex of each room point: roomVert[room][point]. */
  roomVert: number[][];
  /** Wall pieces between vertices, each once (room edges split at corners lying on them, and free walls). */
  pieces: Piece[];
}

export function buildGraph(rooms: readonly Room[], free: readonly FreeWall[] = [], eps = EPS): CornerGraph {
  const verts: Vec2[] = [];
  const refs: PointRef[][] = [];
  // the same greedy merge as generateWalls, so both see the same corners
  const vertexId = (p: Vec2): number => {
    for (let i = 0; i < verts.length; i++) {
      if (Math.abs(verts[i][0] - p[0]) <= eps && Math.abs(verts[i][1] - p[1]) <= eps) return i;
    }
    verts.push([p[0], p[1]]);
    refs.push([]);
    return verts.length - 1;
  };
  const roomVert = rooms.map((room, r) =>
    room.points.map((p, i) => {
      const id = vertexId(p);
      refs[id].push({ kind: "room", room: r, point: i });
      return id;
    }),
  );
  const freeEnds = free.map((w, k) => {
    const a = vertexId(w.a);
    const b = vertexId(w.b);
    refs[a].push({ kind: "free", wall: k, end: "a" });
    refs[b].push({ kind: "free", wall: k, end: "b" });
    return [a, b] as const;
  });

  const seen = new Set<string>();
  const pieces: Piece[] = [];
  const addPiece = (u: number, v: number) => {
    if (u === v) return;
    const key = u < v ? `${u}-${v}` : `${v}-${u}`;
    if (seen.has(key)) return;
    seen.add(key);
    pieces.push({ u, v });
  };
  const splitAdd = (u: number, v: number) => {
    const p = verts[u];
    const q = verts[v];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l < 1e-9) return;
    const dir: Vec2 = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
    const cuts: { t: number; id: number }[] = [];
    for (let i = 0; i < verts.length; i++) {
      if (i === u || i === v) continue;
      const w: Vec2 = [verts[i][0] - p[0], verts[i][1] - p[1]];
      const t = w[0] * dir[0] + w[1] * dir[1];
      if (t <= eps || t >= l - eps) continue;
      if (Math.abs(dir[0] * w[1] - dir[1] * w[0]) <= eps) cuts.push({ t, id: i });
    }
    cuts.sort((x, y) => x.t - y.t);
    const stops = [u, ...cuts.map((c) => c.id), v];
    for (let k = 0; k + 1 < stops.length; k++) addPiece(stops[k], stops[k + 1]);
  };
  rooms.forEach((room, r) => {
    const n = room.points.length;
    if (n < 3 || Math.abs(signedArea(room.points)) < 1e-6) return;
    for (let i = 0; i < n; i++) splitAdd(roomVert[r][i], roomVert[r][(i + 1) % n]);
  });
  for (const [a, b] of freeEnds) splitAdd(a, b);
  return { verts, refs, roomVert, pieces };
}

/** Connected parts of the graph: component[vertex] = a number shared by all vertices joined by pieces. */
export function components(g: CornerGraph): number[] {
  const parent = g.verts.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const p of g.pieces) parent[find(p.u)] = find(p.v);
  return g.verts.map((_, i) => find(i));
}
