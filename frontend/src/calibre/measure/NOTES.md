# Measured lengths: where we are (2026-12-24)

Brief: /root/floorplan/docs/neonplan-measure-brief.md. Plan: `neonplan-fork-start.md` section 3 (branch
neonplan-fork-start of /root/floorplan).

## Done (plan steps 1–4)
- `store.ts`: measurements in `room.mods["calibre.measure"]` (`{v:1, edges:[{a,b,length,ref,source,at}]}`),
  keyed by corner coordinates. A corner put on a measured wall keeps the measurement over both pieces (a "span").
- `graph.ts`: the floor's rooms (and free walls) as shared corners, with T-junction splits, same merge as generateWalls.
- `targets.ts`: inside (tape) length → corner-to-corner length, using generateWalls' own wall faces (exterior walls
  grow outwards, interior ones stand half into the room).
- `solve.ts`: our CGLS solver, two passes so typed lengths land exactly. **No first-measure rescale, no re-centring**:
  the measured wall's start corner stays put; unconnected parts don't move. Results rounded to 0.1 mm.
- `apply.ts`: `measureEdge` / `clearEdge` / `refitFloor` / `floorConflicts`. Furniture, placements and outdoor
  points follow nearby corners; openings and wall splits keep their place in proportion; measurements re-keyed.
- `ui.ts` + `i18n.ts`: hook 1 (a "Measured inside" field in every wall row of the room form, 🔒 when measured, ✕ to
  clear, red conflict line) and hook 5 (solid green line with a lock just inside each measured wall in the 2D plan, red on
  conflict). Editor changes: one import, `measureHost()`, two template lines.
- `linked.ts`: hook 2 (dragging a corner moves every room point and free-wall end on it; measurements follow; on
  pointer-up a corner of a measured wall gets the length back, the wall's other end holding still, same undo step)
  and hook 3 (dragging a room moves its measurements with it).
- Tests: 25 in `measure.test.ts`; full suite 859/859, typecheck clean, build within budgets (editor 1061.2 / 1160 KB).
- Browser check: `calibre/e2e/measure.mjs` (serve repo root on :8765, `PLAYWRIGHT=<path to playwright/index.mjs>`).
  Selects a room, types a length, checks outline, mod data, lock mark, a corner drag (neighbours stay joined, length
  kept) and undo. Passes.

## Next
1. Optional hook 4: lengths typed while drawing (the Build › measure tool) become measured.
2. Phone width check of the wall-row field.
3. Fixture of our house via the fixed converter (kitchen + dining 6.03 × 2.893 m); try in a test HA plan
   (needs Nadim's OK; never the live one).

Behaviour to know: a dragged corner of a measured wall can't change that wall's length (it settles back at the measured
length along the dragged direction). To change it, clear the measurement (✕) or type a new length.
