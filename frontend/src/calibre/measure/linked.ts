// Calibre fork: corners shared by rooms move together, and measurements follow the corners they're keyed to.
//
// Upstream moves only the dragged room's point, which tears neighbouring rooms apart. Here every room point and free
// wall end on the same corner (within EPS, as generateWalls merges them) goes along. When the corner belongs to a
// measured wall, the floor is refitted after the drag (holding the wall's other end), so measured walls keep their length.

import type { Building, BuildingSettings, Floor, Room, Vec2 } from "../../model.ts";
import { refitFloor } from "./apply.ts";
import type { Conflict } from "./apply.ts";
import { EPS, findSpan, readMeasures, writeMeasures } from "./store.ts";

export type CornerRef = { kind: "room"; roomId: string; index: number } | { kind: "wall"; wallId: string; end: "a" | "b" };

const near = (p: Vec2, q: Vec2, eps: number) => Math.abs(p[0] - q[0]) <= eps && Math.abs(p[1] - q[1]) <= eps;

/** Room points and free-wall ends on the same corner as the room's point (the point itself not included). */
export function linkedCorners(floor: Floor, roomId: string, index: number, eps = EPS): CornerRef[] {
  const p = floor.rooms.find((r) => r.id === roomId)?.points[index];
  if (!p) return [];
  const out: CornerRef[] = [];
  for (const r of floor.rooms) {
    r.points.forEach((q, i) => {
      if ((r.id !== roomId || i !== index) && near(p, q, eps)) out.push({ kind: "room", roomId: r.id, index: i });
    });
  }
  for (const w of floor.walls ?? []) {
    if (near(p, w.a, eps)) out.push({ kind: "wall", wallId: w.id, end: "a" });
    if (near(p, w.b, eps)) out.push({ kind: "wall", wallId: w.id, end: "b" });
  }
  return out;
}

/** Measurements of these rooms keyed to corner `from` are keyed to `to`. */
export function rekeyCorner(rooms: readonly Room[], from: Vec2, to: Vec2, eps = EPS): void {
  for (const room of rooms) {
    const list = readMeasures(room);
    if (!list.some((m) => near(m.a, from, eps) || near(m.b, from, eps))) continue;
    writeMeasures(
      room,
      list.map((m) => ({ ...m, a: near(m.a, from, eps) ? ([...to] as Vec2) : m.a, b: near(m.b, from, eps) ? ([...to] as Vec2) : m.b })),
    );
  }
}

/**
 * Moves a room's point to `p` together with every corner linked to it (in place, on a floor not yet changed by this
 * drag). Measurements on the corner follow it.
 */
export function dragCorner(floor: Floor, roomId: string, index: number, p: Vec2): void {
  const room = floor.rooms.find((r) => r.id === roomId);
  const old = room?.points[index];
  if (!room || !old) return;
  const from: Vec2 = [old[0], old[1]];
  const links = linkedCorners(floor, roomId, index);
  room.points[index] = [p[0], p[1]];
  for (const l of links) {
    if (l.kind === "room") floor.rooms.find((r) => r.id === l.roomId)!.points[l.index] = [p[0], p[1]];
    else floor.walls!.find((w) => w.id === l.wallId)![l.end] = [p[0], p[1]];
  }
  rekeyCorner(floor.rooms, from, p);
}

/** A whole room moved by `delta` (its points already moved): its own measurements move with it. */
export function moveRoomMeasures(room: Room, delta: Vec2): void {
  const list = readMeasures(room);
  if (!list.length) return;
  const by = (q: Vec2): Vec2 => [Math.round((q[0] + delta[0]) * 1e4) / 1e4, Math.round((q[1] + delta[1]) * 1e4) / 1e4];
  writeMeasures(
    room,
    list.map((m) => ({ ...m, a: by(m.a), b: by(m.b) })),
  );
}

/** A measured wall of the floor (one that still fits its corners) that starts or ends at `p`, as the room point at its
 * other end. */
export function measuredFrom(floor: Floor, p: Vec2, eps = EPS): { roomId: string; point: number } | null {
  for (const room of floor.rooms) {
    for (const m of readMeasures(room)) {
      const span = findSpan(room, m);
      if (!span) continue;
      if (near(m.a, p, eps)) return { roomId: room.id, point: span.to };
      if (near(m.b, p, eps)) return { roomId: room.id, point: span.from };
    }
  }
  return null;
}

/**
 * After a corner drag: when the corner belongs to a measured wall, refits the floor so measured walls get their lengths
 * back. The wall's other end holds still, so the dragged corner settles at the measured length in the direction it was
 * dragged and the rest of the plan stays where it is. Returns the new building, or null when nothing needed to change.
 */
export function settleCorner(
  building: Building,
  floorId: string | null,
  roomId: string,
  index: number,
): { building: Building; conflicts: Conflict[] } | null {
  const floor0 = building.floors.find((f) => f.id === floorId);
  const at = floor0?.rooms.find((r) => r.id === roomId)?.points[index];
  const pin = floor0 && at ? measuredFrom(floor0, at) : null;
  if (!pin) return null;
  const next = structuredClone(building);
  const floor = next.floors.find((f) => f.id === floorId)!;
  const conflicts = refitFloor(floor, next.settings as Pick<BuildingSettings, "wall_exterior" | "wall_interior">, pin);
  return { building: next, conflicts };
}
