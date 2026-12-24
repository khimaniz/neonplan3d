// Calibre fork: browser check of measured wall lengths on the preview (no Home Assistant).
// Serve the repo root (python3 -m http.server 8765) and run:
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs node calibre/e2e/measure.mjs [outdir]
// Opens the editor, selects a room, types a wall length, checks the outline, the lock mark, a corner drag and undo.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";

const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");
const base = process.env.BASE ?? "http://127.0.0.1:8765";
const out = process.argv[2] ?? "preview/screenshots/calibre";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(`${base}/preview/index.html?lang=en`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

const editor = () => `document.querySelector("neonplan3d-panel").shadowRoot.querySelector("fp3d-editor")`;
await page.evaluate(() => {
  const find = (root) => {
    for (const el of root.querySelectorAll("button")) if (el.textContent.trim() === "Editor") return el;
    for (const el of root.querySelectorAll("*")) if (el.shadowRoot) { const h = find(el.shadowRoot); if (h) return h; }
    return null;
  };
  find(document)?.click();
});
await page.waitForTimeout(2000);

// select the floor's first room with four corners
const picked = await page.evaluate(`(async () => {
  const e = ${editor()};
  const f = e._doc.floors.find((x) => x.id === e._floorId);
  const r = f.rooms.find((x) => x.points.length === 4) ?? f.rooms[0];
  e._roomId = r.id;
  e.requestUpdate();
  await e.updateComplete;
  return { room: r.id, name: r.name, points: r.points };
})()`);
await page.waitForTimeout(800);
console.log("room", picked.name, JSON.stringify(picked.points));

const field = (edge) => `${editor()}.renderRoot.querySelector('[data-calibre-measure="${picked.room}:${edge}"] input')`;
const before = await page.evaluate(`${field(0)}.value`);
console.log("estimated inside length of wall 1:", before);
assert.equal(await page.evaluate(`${editor()}.renderRoot.querySelector('[data-calibre-measure="${picked.room}:0"]').dataset.state`), "estimated");

// type a length half a metre longer than its estimate
const typed = (Math.round((parseFloat(before) + 0.5) * 1000) / 1000).toString();
const handle = await page.evaluateHandle(field(0));
await handle.scrollIntoViewIfNeeded();
await handle.fill(typed);
await handle.press("Enter");
await page.waitForTimeout(800);

const after = await page.evaluate(`(() => {
  const e = ${editor()};
  const f = e._doc.floors.find((x) => x.id === e._floorId);
  const r = f.rooms.find((x) => x.id === "${picked.room}");
  const box = e.renderRoot.querySelector('[data-calibre-measure="${picked.room}:0"]');
  return { points: r.points, mods: r.mods?.["calibre.measure"], state: box.dataset.state, value: box.querySelector("input").value,
    marks: e.renderRoot.querySelectorAll(".calibre-measure-mark").length };
})()`);
console.log("after", JSON.stringify(after));
assert.equal(after.state, "measured");
assert.equal(after.value, typed);
assert.equal(after.mods.edges.length, 1);
assert.equal(after.marks, 1);
const len = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);
const grew = len(after.points[0], after.points[1]) - len(picked.points[0], picked.points[1]);
assert.ok(Math.abs(grew - 0.5) < 0.01, `wall grew by ${grew}`);

// the plan around the room, then the form
const svgBox = await page.evaluate(`(() => { const r = ${editor()}.renderRoot.querySelector("svg").getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
await page.screenshot({ path: `${out}/measure-plan.png`, clip: { x: svgBox[0], y: svgBox[1], width: svgBox[2], height: svgBox[3] } });
await handle.evaluate((el) => el.closest(".fp3d-edge-box").scrollIntoView());
await page.screenshot({ path: `${out}/measure-form.png` });

// drag the measured wall's end corner down: the neighbour's corner goes along, the wall keeps its length
const corner = await page.evaluateHandle(`${editor()}.renderRoot.querySelector('[data-vertex="1"]')`);
await corner.scrollIntoViewIfNeeded();
const cb = await corner.boundingBox();
const at = [cb.x + cb.width / 2, cb.y + cb.height / 2];
const sharedBefore = await page.evaluate(`(() => {
  const e = ${editor()};
  const f = e._doc.floors.find((x) => x.id === e._floorId);
  const p = f.rooms.find((x) => x.id === "${picked.room}").points[1];
  return f.rooms.filter((r) => r.id !== "${picked.room}" && r.points.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.005)).map((r) => r.id);
})()`);
await page.mouse.move(at[0], at[1]);
await page.mouse.down();
for (let i = 1; i <= 8; i++) await page.mouse.move(at[0] + i * 3, at[1] + i * 6);
await page.mouse.up();
await page.waitForTimeout(600);
const dragged = await page.evaluate(`(() => {
  const e = ${editor()};
  const f = e._doc.floors.find((x) => x.id === e._floorId);
  const r = f.rooms.find((x) => x.id === "${picked.room}");
  const p = r.points[1];
  return { points: r.points, mods: r.mods?.["calibre.measure"],
    linked: f.rooms.filter((o) => o.id !== r.id && o.points.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.005)).map((o) => o.id),
    state: e.renderRoot.querySelector('[data-calibre-measure="${picked.room}:0"]').dataset.state };
})()`);
console.log("after corner drag", JSON.stringify(dragged), "shared with", JSON.stringify(sharedBefore));
assert.notDeepEqual(dragged.points[1], after.points[1], "corner moved");
// the far end of the measured wall holds still; "measured" (not "conflict") means the typed length still holds
assert.deepEqual(dragged.points[0], after.points[0], "far end held");
assert.equal(dragged.state, "measured");
for (const id of sharedBefore) assert.ok(dragged.linked.includes(id), `${id} kept the shared corner`);
await page.screenshot({ path: `${out}/measure-drag.png`, clip: { x: svgBox[0], y: svgBox[1], width: svgBox[2], height: svgBox[3] } });
await page.evaluate(`${editor()}.undo()`);
await page.waitForTimeout(300);

// undo brings the old outline and no measurement back
await page.evaluate(`${editor()}.undo()`);
await page.waitForTimeout(500);
const undone = await page.evaluate(`(() => {
  const e = ${editor()};
  const r = e._doc.floors.find((x) => x.id === e._floorId).rooms.find((x) => x.id === "${picked.room}");
  return { points: r.points, mods: r.mods?.["calibre.measure"] ?? null };
})()`);
assert.deepEqual(undone.points, picked.points);
assert.equal(undone.mods, null);
assert.deepEqual(errors, []);
console.log("ok: measured, lock mark shown, corner drag keeps the length and the neighbours, undo restores; screenshots in", out);
await browser.close();
