// Calibre fork: the measure module's pieces of the editor. The editor calls these from two small hooks: the length
// field in each wall row of the room form, and a layer of marks in the 2D plan.

import { html, nothing, svg } from "lit";
import type { Building, Floor, Room, Vec2 } from "../../model.ts";
import { signedArea } from "../../model.ts";
import { formatImperial, parseLength, type LengthUnit } from "../../units.ts";
import { floorConflicts, measureEdge, clearEdge, type Conflict } from "./apply.ts";
import { mt } from "./i18n.ts";
import { findSpan, measureOfEdge, readMeasures } from "./store.ts";
import { faceMap, insideLength, type FaceMap } from "./targets.ts";

/** What the editor hands the module. */
export interface MeasureHost {
  doc: Building;
  floor: Floor;
  lang?: string;
  unit: LengthUnit;
  /** May change the plan (admin, plan not locked). */
  editable: boolean;
  /** A length as text with its unit. */
  fmt(m: number): string;
  toScreen(p: Vec2): [number, number];
  /** Store a new document (the current one goes into the undo history). */
  commit(next: Building): void;
}

// the editor copies the document on every change, so a floor object stands for one state of it
const facesCache = new WeakMap<Floor, FaceMap>();
const conflictCache = new WeakMap<Floor, Conflict[]>();
const facesOf = (h: MeasureHost) => {
  let f = facesCache.get(h.floor);
  if (!f) facesCache.set(h.floor, (f = faceMap(h.floor.rooms, h.doc.settings, h.floor.walls ?? [])));
  return f;
};
const conflictsOf = (h: MeasureHost) => {
  let c = conflictCache.get(h.floor);
  if (!c) conflictCache.set(h.floor, (c = floorConflicts(h.floor, h.doc.settings)));
  return c;
};

const inputValue = (v: number, unit: LengthUnit) => (unit === "imperial" ? formatImperial(v) : String(Math.round(v * 1000) / 1000));

/** The measured-length field of a room's wall row. */
export function measureEdgeField(h: MeasureHost, room: Room, edge: number) {
  const n = room.points.length;
  if (n < 3 || edge >= n) return nothing;
  const hit = measureOfEdge(room, edge);
  const span = hit?.span ?? { from: edge, to: (edge + 1) % n };
  const value = hit ? hit.m.length : insideLength(facesOf(h), room, span);
  const conflict = hit ? conflictsOf(h).find((c) => c.roomId === room.id && c.edges.includes(edge)) : undefined;
  const state = conflict ? "conflict" : hit ? "measured" : "estimated";
  const colour = conflict ? "var(--fp3d-danger, #ff6b7a)" : hit ? "#34c38f" : "inherit";
  const onChange = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const v = parseLength(input.value, h.unit);
    if (v === null || !(v > 0.05) || v > 500) {
      input.value = inputValue(value, h.unit);
      return;
    }
    if (hit && Math.abs(v - hit.m.length) < 1e-6) return;
    h.commit(measureEdge(h.doc, h.floor.id, room.id, edge, v).building);
  };
  return html`<span class="fp3d-wide fp3d-split-row calibre-measure" data-calibre-measure=${`${room.id}:${edge}`} data-state=${state} title=${mt(h.lang, "hint")}>
    <label class="fp3d-field"
      ><span style="color:${colour}">${hit ? "🔒 " : ""}${mt(h.lang, "inside")} · ${mt(h.lang, hit ? "measured" : "estimated")}</span>
      <input
        type="text"
        inputmode="decimal"
        spellcheck="false"
        style=${hit ? `border-color:${colour};font-weight:600` : "font-style:italic"}
        .value=${inputValue(value, h.unit)}
        ?disabled=${!h.editable}
        @change=${onChange}
    /></label>
    ${hit && h.editable ? html`<button class="fp3d-btn" title=${mt(h.lang, "clear")} @click=${() => h.commit(clearEdge(h.doc, h.floor.id, room.id, edge))}>✕</button>` : nothing}
    ${conflict ? html`<span class="fp3d-muted" style="color:${colour};flex-basis:100%">⚠ ${mt(h.lang, "conflict", { got: h.fmt(conflict.got), wanted: h.fmt(conflict.wanted) })}</span>` : nothing}
  </span>`;
}

/** Measured walls in the 2D plan: a solid line just inside the room with a lock; red where measurements disagree. */
export function renderMeasureMarks(h: MeasureHost) {
  const conflicts = conflictsOf(h);
  const marks = h.floor.rooms.flatMap((room) => {
    const ccw = signedArea(room.points) > 0;
    return readMeasures(room).flatMap((m) => {
      const span = findSpan(room, m);
      if (!span) return [];
      const [ax, ay] = h.toScreen(room.points[span.from]);
      const [bx, by] = h.toScreen(room.points[span.to]);
      const l = Math.hypot(bx - ax, by - ay);
      if (l < 8) return [];
      // inward on screen (the plan's z runs down the screen, as in toScreen)
      const k = (ccw ? 1 : -1) * 6;
      const nx = (-(by - ay) / l) * k;
      const ny = ((bx - ax) / l) * k;
      const bad = conflicts.some((c) => c.roomId === room.id && c.edges.includes(span.from));
      const cls = bad ? "calibre-measure-mark calibre-measure-bad" : "calibre-measure-mark";
      const stroke = bad ? "var(--fp3d-danger, #ff6b7a)" : "#34c38f";
      const mx = (ax + bx) / 2 + nx * 2.4;
      const my = (ay + by) / 2 + ny * 2.4;
      return [
        svg`<g class=${cls} data-calibre-mark=${`${room.id}:${span.from}`}>
          <title>${mt(h.lang, "lock")}: ${h.fmt(m.length)}</title>
          <line x1=${ax + nx} y1=${ay + ny} x2=${bx + nx} y2=${by + ny} stroke=${stroke} stroke-width="3" stroke-linecap="round" />
          <g transform="translate(${mx} ${my})" fill=${stroke}>
            <path d="M-3 -1 v-2 a3 3 0 0 1 6 0 v2" fill="none" stroke=${stroke} stroke-width="1.6" />
            <rect x="-4.5" y="-1" width="9" height="7" rx="1.5" />
          </g>
        </g>`,
      ];
    });
  });
  return marks.length ? svg`<g class="calibre-measure-marks" pointer-events="none">${marks}</g>` : nothing;
}
