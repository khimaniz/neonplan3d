// Calibre fork: from a tape measurement inside a room to the length between the room's corner points.
//
// NeonPlan draws a room's outline on the centre line of interior walls and on the inside face of exterior walls
// (exterior walls grow outwards). So a wall measured face to face inside the room is shorter than its corner points
// by the half interior walls standing into the room at each end. Rather than guess that rule, the faces come from
// upstream's own generateWalls: each wall knows how far its face on each side stands off the line.

import type { BuildingSettings, FreeWall, Room, Vec2 } from "../../model.ts";
import { signedArea } from "../../model.ts";
import { generateWalls } from "../../geometry/walls.ts";
import type { EdgeMeasure, Span } from "./store.ts";

interface Face {
  t0: number;
  t1: number;
  /** How far the wall's face on this room's side stands into the room from the edge line. */
  off: number;
}

/** For each room id and stored edge: the wall faces along it, in order from points[edge]. */
export type FaceMap = Map<string, Face[]>;

export function faceMap(rooms: readonly Room[], settings: Pick<BuildingSettings, "wall_exterior" | "wall_interior">, free: readonly FreeWall[] = []): FaceMap {
  const out: FaceMap = new Map();
  for (const w of generateWalls(rooms, { exterior: settings.wall_exterior, interior: settings.wall_interior }, free).walls) {
    if (w.free) continue;
    for (const s of w.sources) {
      const off = w.roomLeft === s.room_id ? w.left : w.roomRight === s.room_id ? w.right : 0;
      const key = `${s.room_id}:${s.edge}`;
      const list = out.get(key) ?? [];
      list.push({ t0: s.t0, t1: s.t1, off });
      out.set(key, list);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.t0 - b.t0);
  return out;
}

const startOff = (faces: FaceMap, room: Room, edge: number) => faces.get(`${room.id}:${edge}`)?.[0]?.off ?? 0;
const endOff = (faces: FaceMap, room: Room, edge: number) => faces.get(`${room.id}:${edge}`)?.at(-1)?.off ?? 0;

/** The inward normal of a stored edge (towards the room's inside). */
function inward(room: Room, edge: number): Vec2 {
  const p = room.points[edge];
  const q = room.points[(edge + 1) % room.points.length];
  const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
  const d: Vec2 = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
  // generateWalls calls signedArea > 0 counter-clockwise; the room then lies on the left of its edges
  return signedArea(room.points) > 0 ? [-d[1], d[0]] : [d[1], -d[0]];
}

/** The room's inside corner at point k: where the faces of the two walls meeting there cross. */
export function insideCorner(faces: FaceMap, room: Room, k: number): Vec2 {
  const n = room.points.length;
  const prev = (k - 1 + n) % n;
  const c = room.points[k];
  const n1 = inward(room, prev);
  const n2 = inward(room, k);
  const o1 = endOff(faces, room, prev);
  const o2 = startOff(faces, room, k);
  // face lines: n1·x = n1·c + o1 and n2·x = n2·c + o2
  const det = n1[0] * n2[1] - n1[1] * n2[0];
  if (Math.abs(det) < 1e-9) return [c[0] + n2[0] * o2, c[1] + n2[1] * o2];
  // the corner's offset from c, by Cramer's rule
  const x = (o1 * n2[1] - o2 * n1[1]) / det;
  const z = (n1[0] * o2 - n2[0] * o1) / det;
  return [c[0] + x, c[1] + z];
}

/** The span's length between its corner points. */
export function spanLength(room: Room, span: Span): number {
  const a = room.points[span.from];
  const b = room.points[span.to];
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** The span's length face to face inside the room, along the wall. */
export function insideLength(faces: FaceMap, room: Room, span: Span): number {
  const a = room.points[span.from];
  const b = room.points[span.to];
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 1e-9) return 0;
  const p = insideCorner(faces, room, span.from);
  const q = insideCorner(faces, room, span.to);
  return ((q[0] - p[0]) * (b[0] - a[0]) + (q[1] - p[1]) * (b[1] - a[1])) / L;
}

/** The corner-to-corner length a measurement asks for. */
export function targetLength(faces: FaceMap, room: Room, span: Span, m: Pick<EdgeMeasure, "length" | "ref">): number {
  if (m.ref !== "inside") return m.length;
  return m.length + (spanLength(room, span) - insideLength(faces, room, span));
}
