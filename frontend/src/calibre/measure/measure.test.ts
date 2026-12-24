import assert from "node:assert/strict";
import { test } from "node:test";
import type { Building, Floor, Room, Vec2 } from "../../model.ts";
import { DEFAULT_SETTINGS } from "../../model.ts";
import { clearEdge, floorConflicts, measureEdge, refitFloor } from "./apply.ts";
import { buildGraph } from "./graph.ts";
import { dragCorner, linkedCorners, moveRoomMeasures, settleCorner } from "./linked.ts";
import { clearEdgeMeasure, findSpan, measureOfEdge, MOD_ID, readMeasures, setEdgeMeasure, writeMeasures } from "./store.ts";
import { faceMap, insideLength } from "./targets.ts";

const settings = { wall_exterior: 0.24, wall_interior: 0.12 };
const close = (a: number, b: number, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const edgeLen = (r: Room, i: number) => {
  const p = r.points[i];
  const q = r.points[(i + 1) % r.points.length];
  return Math.hypot(q[0] - p[0], q[1] - p[1]);
};

function rect(id: string, x0: number, z0: number, x1: number, z1: number): Room {
  return { id, name: id, area_id: null, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], floor_material: "wood" };
}

function floorOf(rooms: Room[]): Floor {
  return { id: "f", name: "F", elevation: 0, height: 2.5, cut_height: 1.2, rooms, openings: [], furniture: [], placements: [], background: null, outdoor: [], ha_floor: null };
}

function building(floor: Floor): Building {
  return { version: 1, name: "B", floors: [floor], settings: { ...DEFAULT_SETTINGS, ...settings } } as unknown as Building;
}

/** Two 4×3 rooms side by side sharing the wall at x = 4. */
const twoRooms = () => floorOf([rect("A", 0, 0, 4, 3), rect("B", 4, 0, 8, 3)]);

// ---------------------------------------------------------------- store

test("store: a measurement is kept by its corners and survives an inserted point elsewhere", () => {
  const r = rect("A", 0, 0, 4, 3);
  setEdgeMeasure(r, 1, 3.1, "inside", "manual", "t");
  assert.deepEqual(readMeasures(r), [{ a: [4, 0], b: [4, 3], length: 3.1, ref: "inside", source: "manual", at: "t" }]);
  // a corner put on the top wall shifts the indices
  r.points.splice(1, 0, [2, 0]);
  assert.equal(measureOfEdge(r, 1), null);
  assert.equal(measureOfEdge(r, 2)?.m.length, 3.1);
});

test("store: a corner put on a measured wall keeps the measurement over both pieces", () => {
  const r = rect("A", 0, 0, 4, 3);
  setEdgeMeasure(r, 0, 4.2);
  r.points.splice(1, 0, [1.5, 0]);
  assert.deepEqual(findSpan(r, readMeasures(r)[0]), { from: 0, to: 2 });
  assert.ok(measureOfEdge(r, 0) && measureOfEdge(r, 1));
  // typing the piece again replaces the whole-wall measurement, still over both pieces
  setEdgeMeasure(r, 1, 4.3);
  assert.equal(readMeasures(r).length, 1);
  assert.deepEqual(findSpan(r, readMeasures(r)[0]), { from: 0, to: 2 });
  // dragged off the line: no longer one straight wall
  r.points[1] = [1.5, 0.5];
  assert.equal(measureOfEdge(r, 0), null);
});

test("store: clearing the last measurement removes the module entry, other modules stay", () => {
  const r = rect("A", 0, 0, 4, 3);
  r.mods = { other: { x: 1 } };
  setEdgeMeasure(r, 2, 4);
  assert.ok(r.mods?.[MOD_ID]);
  assert.ok(clearEdgeMeasure(r, 2));
  assert.deepEqual(r.mods, { other: { x: 1 } });
  const s = rect("S", 0, 0, 4, 3);
  setEdgeMeasure(s, 0, 4);
  writeMeasures(s, []);
  assert.equal(s.mods, undefined);
});

test("store: invalid entries are ignored", () => {
  const r = rect("A", 0, 0, 4, 3);
  r.mods = { [MOD_ID]: { v: 1, edges: [{ a: [0, 0], b: [4, 0], length: -1 }, { a: [0], b: [4, 0], length: 2 }, null] } };
  assert.deepEqual(readMeasures(r), []);
});

// ---------------------------------------------------------------- graph

test("graph: neighbouring rooms share corners and the shared wall", () => {
  const g = buildGraph(twoRooms().rooms);
  assert.equal(g.verts.length, 6);
  assert.equal(g.pieces.length, 7);
  assert.equal(g.roomVert[0][1], g.roomVert[1][0]);
});

test("graph: a T-junction splits the long wall into pieces", () => {
  // a wide room below two small ones: its top edge is split at x = 4
  const g = buildGraph([rect("A", 0, 0, 4, 3), rect("B", 4, 0, 8, 3), rect("C", 0, 3, 8, 6)]);
  assert.equal(g.verts.length, 8);
  // top 2 + middle 2 + bottom 1 + sides 4 + shared vertical 1
  assert.equal(g.pieces.length, 10);
});

test("graph: rooms stored clockwise and counter-clockwise merge the same way", () => {
  const b = rect("B", 4, 0, 8, 3);
  b.points.reverse();
  const g = buildGraph([rect("A", 0, 0, 4, 3), b]);
  assert.equal(g.verts.length, 6);
  assert.equal(g.pieces.length, 7);
});

// ---------------------------------------------------------------- targets

test("targets: exterior walls are measured on the outline, interior walls lose half a wall at each end", () => {
  const f = twoRooms();
  const faces = faceMap(f.rooms, settings);
  const [a] = f.rooms;
  // top of A: exterior wall; at x = 4 the shared interior wall stands 6 cm into A
  close(insideLength(faces, a, { from: 0, to: 1 }), 4 - 0.06);
  // left side of A: exterior at both ends (top and bottom walls grow outwards)
  close(insideLength(faces, a, { from: 3, to: 0 }), 3);
  // single room with only exterior walls: the outline is the inside
  const one = floorOf([rect("S", 0, 0, 5, 4)]);
  close(insideLength(faceMap(one.rooms, settings), one.rooms[0], { from: 0, to: 1 }), 5);
});

test("targets: a thicker interior wall set on the room edge counts", () => {
  const f = twoRooms();
  f.rooms[0].wall_thickness = [null, 0.2, null, null];
  const faces = faceMap(f.rooms, settings);
  close(insideLength(faces, f.rooms[0], { from: 0, to: 1 }), 4 - 0.1);
  close(insideLength(faces, f.rooms[1], { from: 0, to: 1 }), 4 - 0.1);
});

// ---------------------------------------------------------------- solve / apply

test("apply: the first measurement does not rescale the floor", () => {
  const f = twoRooms();
  const res = measureEdge(building(f), "f", "A", 3, 2.5, "centre");
  const [a, b] = res.building.floors[0].rooms;
  close(edgeLen(a, 3), 2.5);
  // widths keep their estimates: a uniform rescale would have made them 3.33
  close(edgeLen(a, 0), 4, 0.01);
  close(edgeLen(b, 0), 4, 0.01);
  close(edgeLen(b, 1), 2.5);
  assert.deepEqual(res.conflicts, []);
  // the input building is untouched
  close(edgeLen(f.rooms[0], 3), 3);
});

test("apply: stretching keeps right angles, the neighbour keeps its width and moves", () => {
  const f = twoRooms();
  f.furniture.push({ id: "sofa", type: "sofa", x: 6, z: 1.5, rotation: 0, w: 2, d: 0.9, h: 0.8, variant: null } as Floor["furniture"][number]);
  let b = measureEdge(building(f), "f", "A", 3, 3, "centre").building;
  const res = measureEdge(b, "f", "A", 0, 4.5, "centre");
  b = res.building;
  const [ra, rb] = b.floors[0].rooms;
  assert.deepEqual(res.conflicts, []);
  close(edgeLen(ra, 0), 4.5);
  close(edgeLen(ra, 2), 4.5); // the parallel estimated wall follows
  close(edgeLen(ra, 3), 3);
  close(edgeLen(rb, 0), 4, 0.02);
  for (const r of [ra, rb]) for (const p of r.points) assert.ok(Math.abs(p[1]) < 1e-3 || Math.abs(p[1] - 3) < 1e-3, `z ${p[1]}`);
  // the shared corner is still shared
  assert.deepEqual(ra.points[1], rb.points[0]);
  const shared = ra.points[1][0];
  close(b.floors[0].furniture[0].x - shared, 2, 0.1);
});

test("apply: an inside measurement on an interior-ended wall adds the half walls", () => {
  const f = twoRooms();
  const res = measureEdge(building(f), "f", "A", 0, 4.44);
  const a = res.building.floors[0].rooms[0];
  close(edgeLen(a, 0), 4.5);
  const faces = faceMap(res.building.floors[0].rooms, settings);
  close(insideLength(faces, a, { from: 0, to: 1 }), 4.44);
});

test("apply: conflicting measurements are reported", () => {
  const f = twoRooms();
  let b = measureEdge(building(f), "f", "A", 0, 4, "centre").building;
  const res = measureEdge(b, "f", "A", 2, 4.4, "centre");
  b = res.building;
  assert.ok(res.conflicts.length > 0);
  assert.ok(res.conflicts.every((c) => c.roomId === "A"));
  assert.deepEqual(floorConflicts(b.floors[0], settings).length, res.conflicts.length);
});

test("apply: measurements follow their corners after the refit", () => {
  const f = twoRooms();
  let b = measureEdge(building(f), "f", "A", 3, 3.2, "centre").building;
  b = measureEdge(b, "f", "B", 0, 5, "centre").building;
  const [ra, rb] = b.floors[0].rooms;
  assert.ok(measureOfEdge(ra, 3));
  assert.ok(measureOfEdge(rb, 0));
  close(edgeLen(ra, 3), 3.2);
  close(edgeLen(rb, 0), 5);
});

test("apply: doors keep their place along the wall in proportion", () => {
  const f = twoRooms();
  f.openings.push({ id: "d", room_id: "A", edge: 0, offset: 2, width: 0.8, type: "door", sill: 0, height: 2, hinge: "left", leaves: 1, swing: "in" } as Floor["openings"][number]);
  const b = measureEdge(building(f), "f", "A", 0, 6, "centre").building;
  close(b.floors[0].openings[0].offset, 3, 0.01);
});

test("apply: a T-junction corner stays on the long wall", () => {
  const f = floorOf([rect("A", 0, 0, 4, 3), rect("B", 4, 0, 8, 3), rect("C", 0, 3, 8, 6)]);
  const b = measureEdge(building(f), "f", "A", 0, 5, "centre").building;
  const [ra, rb, rc] = b.floors[0].rooms;
  close(edgeLen(ra, 0), 5);
  // A's and B's bottom corners stay on C's top edge (C's points: (0,3), (8,3), (8,6), (0,6))
  const t: Vec2 = ra.points[2];
  close(t[1], rc.points[0][1]);
  close(rb.points[3][0], t[0]);
  // C keeps its width as best it can but must now be 5 + B's width
  close(edgeLen(rc, 0), 5 + edgeLen(rb, 0), 0.01);
});

test("apply: clearing makes the edge estimated and leaves the plan as it is", () => {
  const f = twoRooms();
  const b = measureEdge(building(f), "f", "A", 0, 4.5, "centre").building;
  const c = clearEdge(b, "f", "A", 0);
  assert.equal(measureOfEdge(c.floors[0].rooms[0], 0), null);
  assert.deepEqual(c.floors[0].rooms[0].points, b.floors[0].rooms[0].points);
});

test("apply: refitting with nothing measured changes nothing", () => {
  const f = twoRooms();
  const before = structuredClone(f.rooms);
  refitFloor(f, settings);
  f.rooms.forEach((r, i) => r.points.forEach((p, k) => {
    close(p[0], before[i].points[k][0], 1e-6);
    close(p[1], before[i].points[k][1], 1e-6);
  }));
});

test("apply: free walls touching a room follow it", () => {
  const f = floorOf([rect("A", 0, 0, 4, 3)]);
  f.walls = [{ id: "w", a: [4, 1], b: [6, 1] }];
  const b = measureEdge(building(f), "f", "A", 0, 5, "centre").building;
  const w = b.floors[0].walls![0];
  close(w.a[0], b.floors[0].rooms[0].points[1][0]);
  close(Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), 2, 0.01);
});

test("apply: the measured wall's start corner stays put, parts not joined to it don't move", () => {
  const f = floorOf([rect("A", 0, 0, 4, 3), rect("Shed", 10, 0, 12, 2)]);
  const b = measureEdge(building(f), "f", "A", 0, 4.75, "centre").building;
  const [ra, shed] = b.floors[0].rooms;
  assert.deepEqual(ra.points[0], [0, 0]);
  assert.deepEqual(ra.points[1], [4.75, 0]);
  assert.deepEqual(shed.points, f.rooms[1].points);
});

// ---------------------------------------------------------------- linked corners

test("linked: dragging a shared corner moves the neighbour's corner and free-wall ends with it", () => {
  const f = twoRooms();
  f.walls = [{ id: "w", a: [4, 3], b: [4, 5], thickness: 0.12 } as never];
  assert.deepEqual(linkedCorners(f, "A", 2), [{ kind: "room", roomId: "B", index: 3 }, { kind: "wall", wallId: "w", end: "a" }]);
  dragCorner(f, "A", 2, [4.5, 3.2]);
  assert.deepEqual(f.rooms[0].points[2], [4.5, 3.2]);
  assert.deepEqual(f.rooms[1].points[3], [4.5, 3.2]);
  assert.deepEqual(f.walls![0].a, [4.5, 3.2]);
  // corners not on it stay
  assert.deepEqual(f.rooms[1].points[2], [8, 3]);
});

test("linked: measurements on a dragged corner follow it", () => {
  const f = twoRooms();
  setEdgeMeasure(f.rooms[1], 3, 3.5, "centre"); // B's left wall, from [4,3] to [4,0]
  dragCorner(f, "A", 2, [4, 3.4]);
  assert.deepEqual(readMeasures(f.rooms[1])[0].a, [4, 3.4]);
  assert.ok(measureOfEdge(f.rooms[1], 3));
});

test("linked: after the drag a measured wall gets its length back, its other end holds still", () => {
  const f = twoRooms();
  setEdgeMeasure(f.rooms[0], 1, 3, "centre"); // A's right wall [4,0] → [4,3]
  dragCorner(f, "A", 2, [4, 3.6]);
  const out = settleCorner(building(f), "f", "A", 2)!;
  assert.ok(out);
  assert.deepEqual(out.conflicts, []);
  const [a, b] = out.building.floors[0].rooms;
  // dragged straight along the measured wall: the corner goes back to where the length puts it
  assert.deepEqual(a.points[1], [4, 0]);
  close(a.points[2][0], 4);
  close(a.points[2][1], 3);
  close(edgeLen(a, 1), 3);
  // the shared wall stays shared
  assert.deepEqual(b.points[0], a.points[1]);
  assert.deepEqual(b.points[3], a.points[2]);
});

test("linked: a drag away from measured walls needs no refit", () => {
  const f = twoRooms();
  setEdgeMeasure(f.rooms[0], 3, 3, "centre"); // A's left wall
  dragCorner(f, "B", 2, [8.5, 3]);
  assert.equal(settleCorner(building(f), "f", "B", 2), null);
});

test("linked: a moved room keeps its measurements", () => {
  const r = rect("A", 0, 0, 4, 3);
  setEdgeMeasure(r, 0, 4, "centre");
  r.points = r.points.map(([x, z]) => [x + 1.5, z - 0.25] as Vec2);
  moveRoomMeasures(r, [1.5, -0.25]);
  assert.deepEqual(readMeasures(r)[0].a, [1.5, -0.25]);
  assert.equal(measureOfEdge(r, 0)?.m.length, 4);
});
