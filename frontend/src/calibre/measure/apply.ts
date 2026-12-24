// Calibre fork: record a measured wall length and refit the floor around it.
//
// The floor's rooms become one corner graph (graph.ts), the measurements become length goals (targets.ts), and the
// solved corners are written back to every room point and free-wall end on them. Things standing in the rooms follow
// the corners near them; doors and windows keep their place along their wall in proportion. Finally each measurement
// is keyed to its corners' new positions.

import type { Building, BuildingSettings, Floor, Room, Vec2 } from "../../model.ts";
import { buildGraph } from "./graph.ts";
import { interpolateDelta, solveGraph } from "./solve.ts";
import type { LengthGoal } from "./solve.ts";
import { clearEdgeMeasure, DEFAULT_TOLERANCE, findSpan, readMeasures, setEdgeMeasure, spanEdges, writeMeasures } from "./store.ts";
import type { MeasureRef, MeasureSource, Span } from "./store.ts";
import { faceMap, spanLength, targetLength } from "./targets.ts";

export interface Conflict {
  roomId: string;
  /** The stored edges of the measured wall. */
  edges: number[];
  wanted: number;
  got: number;
}

type Settings = Pick<BuildingSettings, "wall_exterior" | "wall_interior">;

interface Goal {
  room: Room;
  span: Span;
  /** Index in the room's measurement list. */
  index: number;
  length: number;
  ref: MeasureRef;
}

function goalsOf(floor: Floor): Goal[] {
  const out: Goal[] = [];
  for (const room of floor.rooms) {
    readMeasures(room).forEach((m, index) => {
      const span = findSpan(room, m);
      if (span) out.push({ room, span, index, length: m.length, ref: m.ref });
    });
  }
  return out;
}

/** Measured walls of the floor whose length is off by more than the tolerance. */
export function floorConflicts(floor: Floor, settings: Settings, tolerance = DEFAULT_TOLERANCE): Conflict[] {
  const faces = faceMap(floor.rooms, settings, floor.walls ?? []);
  return goalsOf(floor)
    .map((g) => ({ roomId: g.room.id, edges: spanEdges(g.room, g.span), wanted: targetLength(faces, g.room, g.span, g), got: spanLength(g.room, g.span) }))
    .filter((c) => Math.abs(c.wanted - c.got) > tolerance);
}

/**
 * Refits a floor (in place) so its measured walls have their lengths. `pin` is a room point held still during the
 * solve (the measured wall's start). Returns the measurements that could not all be met.
 */
export function refitFloor(floor: Floor, settings: Settings, pin?: { roomId: string; point: number }, tolerance = DEFAULT_TOLERANCE): Conflict[] {
  const free = floor.walls ?? [];
  const g = buildGraph(floor.rooms, free);
  const faces = faceMap(floor.rooms, settings, free);
  const goals = goalsOf(floor);
  const roomIndex = new Map(floor.rooms.map((r, i) => [r.id, i]));
  const vertOf = (room: Room, point: number) => g.roomVert[roomIndex.get(room.id)!][point];
  const lengthGoals: LengthGoal[] = goals.map((x) => ({ u: vertOf(x.room, x.span.from), v: vertOf(x.room, x.span.to), target: targetLength(faces, x.room, x.span, x) }));
  const pinRoom = pin ? floor.rooms.find((r) => r.id === pin.roomId) : undefined;
  const before = g.verts;
  const after = solveGraph(g, lengthGoals, pinRoom ? vertOf(pinRoom, pin!.point) : undefined);

  // old edge lengths, for the doors and windows
  const oldLen = new Map<string, number>();
  floor.rooms.forEach((r) => r.points.forEach((p, i) => {
    const q = r.points[(i + 1) % r.points.length];
    oldLen.set(`${r.id}:${i}`, Math.hypot(q[0] - p[0], q[1] - p[1]));
  }));
  const oldFree = new Map(free.map((w) => [w.id, Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])]));

  // things in the rooms move with the corners near them (from their old positions)
  const move = (p: Vec2): Vec2 => {
    const d = interpolateDelta(before, after, p);
    return [p[0] + d[0], p[1] + d[1]];
  };
  for (const f of floor.furniture) [f.x, f.z] = move([f.x, f.z]);
  for (const p of floor.placements) [p.x, p.z] = move([p.x, p.z]);
  for (const a of floor.outdoor) a.points = a.points.map(move);

  // corners
  g.refs.forEach((list, v) => {
    for (const ref of list) {
      const p: Vec2 = [after[v][0], after[v][1]];
      if (ref.kind === "room") floor.rooms[ref.room].points[ref.point] = p;
      else free[ref.wall][ref.end] = p;
    }
  });

  // doors and windows keep their place along the wall in proportion; split marks the same
  const ratio = (old: number | undefined, now: number) => (old && old > 1e-9 ? now / old : 1);
  const edgeLen = (r: Room, i: number) => {
    const p = r.points[i];
    const q = r.points[(i + 1) % r.points.length];
    return Math.hypot(q[0] - p[0], q[1] - p[1]);
  };
  for (const o of floor.openings) {
    if (o.wall) {
      const w = free.find((x) => x.id === o.wall);
      if (w) o.offset *= ratio(oldFree.get(w.id), Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]));
      continue;
    }
    const r = floor.rooms.find((x) => x.id === o.room_id);
    if (r && o.edge < r.points.length) o.offset *= ratio(oldLen.get(`${r.id}:${o.edge}`), edgeLen(r, o.edge));
  }
  for (const r of floor.rooms) {
    if (!r.wall_splits) continue;
    r.wall_splits = r.wall_splits.map((list, i) => (list && i < r.points.length ? list.map((t) => t * ratio(oldLen.get(`${r.id}:${i}`), edgeLen(r, i))) : list));
  }

  // the measurements follow their corners; ones whose corners are gone are dropped
  const kept = new Map<Room, Set<number>>();
  for (const x of goals) {
    const s = kept.get(x.room) ?? new Set<number>();
    s.add(x.index);
    kept.set(x.room, s);
  }
  for (const room of floor.rooms) {
    const list = readMeasures(room);
    if (!list.length) continue;
    const spans = new Map(goals.filter((x) => x.room === room).map((x) => [x.index, x.span]));
    writeMeasures(
      room,
      list.flatMap((m, i) => {
        const span = spans.get(i);
        return span ? [{ ...m, a: [...room.points[span.from]] as Vec2, b: [...room.points[span.to]] as Vec2 }] : [];
      }),
    );
  }
  return floorConflicts(floor, settings, tolerance);
}

export interface MeasureResult {
  building: Building;
  conflicts: Conflict[];
}

function onFloor(building: Building, floorId: string, roomId: string): { next: Building; floor: Floor; room: Room } | null {
  const next = structuredClone(building);
  const floor = next.floors.find((f) => f.id === floorId);
  const room = floor?.rooms.find((r) => r.id === roomId);
  return floor && room ? { next, floor, room } : null;
}

/** Records a measured length for a room's stored edge and refits its floor. Returns a new building. */
export function measureEdge(
  building: Building,
  floorId: string,
  roomId: string,
  edge: number,
  length: number,
  ref: MeasureRef = "inside",
  source: MeasureSource = "manual",
): MeasureResult {
  if (!(length > 0)) throw new Error("Length must be positive");
  const at = onFloor(building, floorId, roomId);
  if (!at || edge < 0 || edge >= at.room.points.length) return { building, conflicts: [] };
  setEdgeMeasure(at.room, edge, length, ref, source);
  const conflicts = refitFloor(at.floor, building.settings, { roomId, point: edge });
  return { building: at.next, conflicts };
}

/** Makes a room's stored edge estimated again (the plan stays as it is). Returns a new building. */
export function clearEdge(building: Building, floorId: string, roomId: string, edge: number): Building {
  const at = onFloor(building, floorId, roomId);
  if (!at || !clearEdgeMeasure(at.room, edge)) return building;
  return at.next;
}
