# Measured lengths: where we are (paused 2026-12-24)

Brief: /root/floorplan/docs/neonplan-measure-brief.md. Plan: `neonplan-fork-start.md` section 3 (branch
neonplan-fork-start of /root/floorplan).

## Done (plan steps 1–3)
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
- Tests: 20 in `measure.test.ts`; full suite 854/854, typecheck clean, build within budgets (editor 1059.6 / 1160 KB).
- Browser check: `calibre/e2e/measure.mjs` (serve repo root on :8765, `PLAYWRIGHT=<path to playwright/index.mjs>`).
  Selects a room, types a length, checks outline, mod data, lock mark and undo. Passes.

## Next
1. Look at the screenshots from the e2e script (plan + form) and tidy the field's look on a phone width.
2. Step 4: `linked.ts` (`dragCorner` moves every room point on the same corner) + hook 2 (vertex drag: re-solve on
   pointer-up when the corner touches a measured wall), then hook 3 (room drag re-keys its measurements; today they
   go stale and show as estimated until the corners match again).
3. Optional hook 4: lengths typed while drawing become measured.
4. Step 5: fixture of our house via the fixed converter (kitchen + dining 6.03 × 2.893 m), try in a test HA plan
   (needs Nadim's OK; never the live one).
