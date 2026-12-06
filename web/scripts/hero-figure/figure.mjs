// The landing hero's figure, after the Graspnote (Recall) landing page: a phone standing in a
// desk charging dock on a square base, showing the founder's approvals chat with Folktender.
// Flat logo tiles sit around the base on a faint floor grid, joined to it by dashed
// lines: the community's chats and the web on the left (Discord, Telegram, Slack, Chrome), where
// reports come in, and the trackers on the right (Linear, GitHub, Jira), where approved issues go. Each tile sits on
// one edge of a square board and links straight to the base side it faces. Built with the
// Anatomy kit (MIT, github.com/wheresryan22/anatomy, ./kit/LICENSE).

import * as k from "./kit/iso-kit.mjs";
import * as G from "./kit/lathe.mjs";
import { LOGOS } from "./logos.mjs";

export const WIDTH = 1000;
export const HEIGHT = 640;

const BASE = { x: -160, y: -160, w: 320, d: 320, r: 18 };
const BASE_H = 26;
// The phone stands nearly upright in a desk charging dock. Dock and phone share
// one heading, turned a little right of the camera so the phone's right edge,
// with its buttons, shows its thickness.
const TILT = (6 * Math.PI) / 180;
const YAW = (56 * Math.PI) / 180;
const NH = [Math.cos(YAW), Math.sin(YAW), 0];
const UX = [Math.sin(YAW), -Math.cos(YAW), 0];
const UP = [-Math.sin(TILT) * NH[0], -Math.sin(TILT) * NH[1], Math.cos(TILT)];
const FACE = [Math.cos(TILT) * NH[0], Math.cos(TILT) * NH[1], Math.sin(TILT)];
const PHONE = { w: 196, h: 404, t: 20, r: 34 };
// The dock, in its own frame: x along UX, y toward the front (NH), z up.
const DOCK = { x0: -122, x1: 122, y0: -48, y1: 48, h: 30, r: 18 };
const DOCK_TOP = BASE_H + DOCK.h;
const SLOT = { x0: -106, x1: 106, y0: -10, y1: 18 };
const SINK = 8;
const DOCK_C = [NH[0] * 14, NH[1] * 14, BASE_H];
const dockAt = (x, y, z) => [DOCK_C[0] + UX[0] * x + NH[0] * y, DOCK_C[1] + UX[1] * x + NH[1] * y, BASE_H + z];
const ORIGIN = dockAt(0, -6, DOCK.h - SINK);
export const SCREEN = { x0: -90, x1: 90, z0: 11, z1: 393, r: 27 };

const TILE = { half: 42, plate: 52, h: 14, r: 12 };
const EDGE = 360;
// Each tile sits on one edge of the square board and links straight to the
// base side facing it. The camera looks from the +x/+y corner, so the −x and
// +y edges fall on the left of the picture and the −y and +x edges on the
// right. Nothing sits near the back (−x, −y) corner, behind the phone.
export const SOURCES = [
  { name: "Discord", kind: "discord", cx: -EDGE, cy: 30, edge: "-x" },
  { name: "Telegram", kind: "telegram", cx: -EDGE, cy: 145, edge: "-x" },
  { name: "Slack", kind: "slack", cx: -145, cy: EDGE, edge: "+y" },
  { name: "Chrome", kind: "chrome", cx: -30, cy: EDGE, edge: "+y" },
];
export const TOOLS = [
  { name: "Linear", kind: "linear", cx: 30, cy: -EDGE, edge: "-y" },
  { name: "GitHub", kind: "github", cx: EDGE, cy: -90, edge: "+x" },
  { name: "Jira", kind: "jira", cx: 145, cy: -EDGE, edge: "-y" },
];
export const ITEM = { rise: 26 };
const centreOf = (spec) => [spec.cx, spec.cy];

export const P = k.fitProjection(
  [...k.boxCorners({ x: -EDGE - TILE.plate, y: -EDGE - TILE.plate, w: 2 * (EDGE + TILE.plate), d: 2 * (EDGE + TILE.plate), r: 0 }, 0, 0), [ORIGIN[0] + UP[0] * PHONE.h, ORIGIN[1] + UP[1] * PHONE.h, ORIGIN[2] + UP[2] * PHONE.h + 10]],
  WIDTH,
  HEIGHT,
  { pad: 8, azimuth: 45 },
);

const at = (point) => k.iso(point, P);
const S = (paths, style) => k.solidSvg(paths, style);
const L = (d, style) => k.lineSvg(d, style);
const D = (points, style) => k.dotsSvg(points, style);
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const byDepth = (points) => [...points].sort((a, b) => k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P));
const flat = (x0, z0, x1, z1, r, steps = 6) =>
  k.pathOf(k.roundedPlan({ x: x0, y: z0, w: x1 - x0, d: z1 - z0, r }, steps).map(([u, z]) => [u, -z]), true);
const roundRect = (x0, y0, x1, y1, r, steps = 8) => k.roundedPlan({ x: x0, y: y0, w: x1 - x0, d: y1 - y0, r }, steps);
// A transform that lays (x, −h) coordinates onto the plane through `o` with
// axes `u` (x) and `v` (h), like the kit's sideMatrix for a tilted face.
function planeMatrix(o, u, v) {
  const p0 = at(o), pu = at(add(o, u)), pv = at(add(o, v));
  const f = (n) => Math.round(n * 1000) / 1000;
  return `matrix(${f(pu[0] - p0[0])} ${f(pu[1] - p0[1])} ${f(p0[0] - pv[0])} ${f(p0[1] - pv[1])} ${f(p0[0])} ${f(p0[1])})`;
}

// ── Logos (web/public/logos; trademarks belong to their owners) ───────────
// Markup for a logo fitted into a `size` square centred at (cx, cy) in the current plane.
export function logoSvg(kind, cx, cy, size) {
  const { box: [w, h], body } = LOGOS[kind];
  const s = size / Math.max(w, h);
  const x = cx - (w * s) / 2, y = cy - (h * s) / 2;
  return `<g transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${s.toFixed(4)})">${body}</g>`;
}
export const receiptIcon = (kind) => logoSvg(kind, 0, 0, 8.4);

// ── Floor grid, fading out at its edges ───────────────────────────────────
function grid() {
  const reach = EDGE + 150;
  const out = [];
  for (let c = -reach; c <= reach + 0.1; c += 60) {
    out.push(k.fadeLineSvg([at([c, -reach, 0]), at([c, reach, 0])], { fade: [90, 90], tone: "faint" }));
    out.push(k.fadeLineSvg([at([-reach, c, 0]), at([reach, c, 0])], { fade: [90, 90], tone: "faint" }));
  }
  return `<g class="cm-grid">${out.join("")}</g>`;
}

// ── Dashed links from each tile to the base, on the floor ─────────────────
// Written from the base end outward, so a packet runs along them forward (out
// to a tool) or backward (in from a source).
function linkEnds(spec) {
  const half = BASE.w / 2;
  const { cx, cy } = spec;
  switch (spec.edge) {
    case "-x": return [[-half, cy, 0], [cx + TILE.plate, cy, 0]];
    case "+x": return [[half, cy, 0], [cx - TILE.plate, cy, 0]];
    case "-y": return [[cx, -half, 0], [cx, cy + TILE.plate, 0]];
    default: return [[cx, half, 0], [cx, cy - TILE.plate, 0]];
  }
}
function links() {
  const one = (side, spec, index) => {
    const [a, b] = linkEnds(spec);
    return `<path class="cm-link-line" data-cable="${side}-${index}" d="${k.pathOf([at(a), at(b)])}"/>`;
  };
  return [...SOURCES.map((s, i) => one("in", s, i)), ...TOOLS.map((t, i) => one("out", t, i))].join("");
}

// ── Tiles: a flat pad with the logo on top, on a thin outer plate ─────────
function tile(spec, side, index) {
  const [cx, cy] = centreOf(spec);
  const plate = { x: cx - TILE.plate, y: cy - TILE.plate, w: TILE.plate * 2, d: TILE.plate * 2, r: TILE.r + 6 };
  const pad = { x: cx - TILE.half, y: cy - TILE.half, w: TILE.half * 2, d: TILE.half * 2, r: TILE.r };
  const out = [];
  out.push(S(k.slabOf(plate, 0, 2.4, P, 8, 0.4), { tone: "lo", crease: "none" }));
  out.push(`<path class="iso-halo" d="${k.haloOf(pad, 2.4, 6, P)}"/>`);
  out.push(S(k.slabOf(pad, 2.4, TILE.h, P, 8, 1.2), { tone: "mid" }));
  const top = 2.4 + TILE.h;
  out.push(L(k.planOutline(k.insetPlan(pad, 4), top, P, 8), { tone: "faint" }));
  const screws = k.corners(pad, 9);
  out.push(L(screws.map(([x, y]) => k.ring(x, y, 2, top, P, 14)).join(""), { tone: "lo" }));
  out.push(D(screws.map(([x, y]) => at([x, y, top])), { size: 0.45 }));
  out.push(`<g data-part="item" data-side="${side}" data-index="${index}"></g>`);
  // Lay the logo flat on the top, upright as seen from the camera: its right
  // runs across the picture and its top points away from the viewer.
  const r2 = Math.SQRT1_2;
  out.push(`<g transform="${planeMatrix([cx, cy, top], [r2, -r2, 0], [-r2, -r2, 0])}">${logoSvg(spec.kind, 0, 0, 40)}</g>`);
  return out.join("");
}

// A tile lighting up while its piece travels: an accent wash over its top.
export function itemSvg(side, index, rise, active) {
  if (rise < 0.4) return "";
  const spec = (side === "in" ? SOURCES : TOOLS)[index];
  const [cx, cy] = centreOf(spec);
  const pad = k.insetPlan({ x: cx - TILE.half, y: cy - TILE.half, w: TILE.half * 2, d: TILE.half * 2, r: TILE.r }, 2.4);
  const alpha = Math.min(1, rise / ITEM.rise);
  return `<path class="cm-tile-glow" style="opacity:${(alpha * (active ? 1 : 0.6)).toFixed(3)}" d="${k.planOutline(pad, 2.4 + TILE.h, P, 8)}"/>`;
}

// ── Base, charging dock, phone ────────────────────────────────────────────
function base() {
  const out = [`<path class="iso-halo" d="${k.haloOf(BASE, 0, 16, P)}"/>`];
  out.push(S(k.slabOf(BASE, 0, BASE_H, P, 10, 1.6), { tone: "mid", inner: L(k.sideSeam(BASE, 6, P, 10), { tone: "faint" }) }));
  out.push(L(k.planOutline(k.insetPlan(BASE, 8), BASE_H, P, 10), { tone: "faint" }));
  const screws = k.corners(BASE, 18);
  out.push(L(screws.map(([x, y]) => k.ring(x, y, 3, BASE_H, P, 16)).join(""), { tone: "lo" }));
  out.push(D(screws.map(([x, y]) => at([x, y, BASE_H])), { size: 0.55 }));
  return out.join("");
}

// A rectangle in the dock's plane with its own radius per corner
// ([x0y0, x1y0, x1y1, x0y1]), as a convex polygon for prismOf.
function cornered(x0, y0, x1, y1, [r00, r10, r11, r01], steps = 6) {
  const arc = (cx, cy, r, a0) => (r ? Array.from({ length: steps + 1 }, (_, i) => {
    const a = a0 + (i / steps) * (Math.PI / 2);
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  }) : [[cx, cy]]);
  return [...arc(x0 + r00, y0 + r00, r00, Math.PI), ...arc(x1 - r10, y0 + r10, r10, -Math.PI / 2), ...arc(x1 - r11, y1 - r11, r11, 0), ...arc(x0 + r01, y1 - r01, r01, Math.PI / 2)];
}
const dockFrame = { o: dockAt(0, 0, 0), a: [0, 0, 1], u: UX, v: NH };
const dockPiece = (poly) => S(G.prismOf(dockFrame, poly, 0, DOCK.h, P), { tone: "mid" });
const { r: R } = DOCK;
// Drawn in depth order around the phone: the parts behind it, then the phone,
// then the parts in front.
function dockBehind() {
  const out = [];
  const plan = { x: DOCK_C[0] - 120, y: DOCK_C[1] - 120, w: 240, d: 240, r: 60 };
  out.push(`<path class="iso-halo" d="${k.haloOf(plan, BASE_H, 10, P)}"/>`);
  out.push(dockPiece(cornered(DOCK.x0, DOCK.y0, DOCK.x1, SLOT.y0, [R, R, 0, 0])));
  out.push(dockPiece(cornered(DOCK.x0, SLOT.y0, SLOT.x0, SLOT.y1, [0, 0, 0, 0])));
  // The slot's floor, dark, seen around the phone's foot.
  const top = planeMatrix(dockAt(0, 0, DOCK.h), UX, NH);
  out.push(`<g transform="${top}"><path class="cm-slot" d="${flat(SLOT.x0, SLOT.y0, SLOT.x1, SLOT.y1, 4)}"/></g>`);
  // A soft back support, leaning with the phone.
  const lean = Math.tan(TILT);
  const F = { o: dockAt(0, -7.5, DOCK.h), a: UX, u: [-NH[0], -NH[1], 0], v: [0, 0, 1] };
  out.push(S(G.prismOf(F, [[0, 0], [30, 0], [lean * 150 + 10, 150], [lean * 150, 150]], -62, 62, P), { tone: "lo" }));
  return out.join("");
}
function dockFront() {
  const out = [];
  out.push(dockPiece(cornered(SLOT.x1, SLOT.y0, DOCK.x1, SLOT.y1, [0, 0, 0, 0])));
  out.push(dockPiece(cornered(DOCK.x0, SLOT.y1, DOCK.x1, DOCK.y1, [0, 0, R, R])));
  // Top of the dock: a groove round the slot, two screws.
  const top = planeMatrix(dockAt(0, 0, DOCK.h), UX, NH);
  out.push(`<g transform="${top}"><path class="iso-line" data-tone="faint" d="${flat(SLOT.x0 - 5, SLOT.y0 - 5, SLOT.x1 + 5, SLOT.y1 + 5, 7)}"/></g>`);
  out.push(D([at(dockAt(DOCK.x0 + 10, 34, DOCK.h)), at(dockAt(DOCK.x1 - 10, 34, DOCK.h))], { size: 0.5 }));
  // The front: a charging light.
  const face = planeMatrix(dockAt(0, DOCK.y1, 0), UX, [0, 0, 1]);
  out.push(`<g transform="${face}"><path class="cm-led" d="${flat(-11, 12.6, 11, 16.6, 2)}"/></g>`);
  return out.join("");
}

const phoneFrame = (o) => ({ o, a: FACE, u: UX, v: UP });
function phone() {
  const out = [];
  const body = roundRect(-PHONE.w / 2, 0, PHONE.w / 2, PHONE.h, PHONE.r, 10);
  out.push(S(G.prismOf(phoneFrame(ORIGIN), body, 0, PHONE.t, P), { tone: "hi" }));
  // Side buttons on the right edge.
  for (const [h0, h1] of [[272, 322], [218, 248]]) {
    const btn = roundRect(PHONE.w / 2 - 1, h0, PHONE.w / 2 + 2.2, h1, 1.2, 3);
    out.push(S(G.prismOf(phoneFrame(add(ORIGIN, FACE, 5)), btn, 0, PHONE.t - 10, P), { tone: "mid" }));
  }
  // The front face: a light frame with a lit edge, a thin dark border, then
  // the screen with the chat on it and a camera pill.
  const face = add(ORIGIN, FACE, PHONE.t);
  const m = planeMatrix(face, UX, UP);
  const id = "cm-screen-clip";
  out.push(`<g transform="${m}">`);
  out.push(`<path class="cm-frame-hi" d="${flat(-PHONE.w / 2 + 1.6, 1.6, PHONE.w / 2 - 1.6, PHONE.h - 1.6, PHONE.r - 1.6, 10)}"/>`);
  out.push(`<path class="cm-bezel" d="${flat(SCREEN.x0 - 3.4, SCREEN.z0 - 3.4, SCREEN.x1 + 3.4, SCREEN.z1 + 3.4, SCREEN.r + 3, 10)}"/>`);
  out.push(`<clipPath id="${id}"><path d="${flat(SCREEN.x0, SCREEN.z0, SCREEN.x1, SCREEN.z1, SCREEN.r, 10)}"/></clipPath>`);
  out.push(`<g clip-path="url(#${id})">${chat()}</g>`);
  out.push(`<path class="cm-camera" d="${flat(-15, SCREEN.z1 - 15, 15, SCREEN.z1 - 6, 4.5)}"/>`);
  out.push(`</g>`);
  return out.join("");
}

// ── The chat, drawn in the plane of the phone's screen ────────────────────
// The founder's approvals chat: reports land as receipts, the bot groups them into one
// card with Create issue and Skip, and after the tap it says where the issue went.
export const CHAT = {
  header: SCREEN.z1 - 44,
  receipts: { x0: SCREEN.x0 + 8, x1: SCREEN.x1 - 8, top: SCREEN.z1 - 52, h: 18, gap: 4 },
  card: { x0: SCREEN.x0 + 8, x1: SCREEN.x1 - 8, top: SCREEN.z1 - 126, bottom: SCREEN.z1 - 206 },
  reply: { x0: SCREEN.x0 + 8, x1: SCREEN.x1 - 22, top: SCREEN.z1 - 214, bottom: SCREEN.z1 - 234 },
};
function chat() {
  const { x0, x1, z0, z1 } = SCREEN;
  const t = (x, z, size, cls, text, part = "", anchor = "") =>
    `<text class="${cls}" x="${x}" y="${(-z).toFixed(1)}" font-size="${size}"${part ? ` data-part="${part}"` : ""}${anchor ? ` text-anchor="${anchor}"` : ""}>${text}</text>`;
  const { receipts: rc, card: c, reply: r } = CHAT;
  const receiptRows = [0, 1, 2].map((i) => {
    const top = rc.top - i * (rc.h + rc.gap);
    const mid = top - rc.h / 2;
    return [
      `<g data-receipt="${i}" style="opacity:0">`,
      `<path class="cm-receipt" d="${flat(rc.x0, top - rc.h, rc.x1, top, 6)}"/>`,
      `<path class="cm-receipt-icon" d="${flat(rc.x0 + 3, top - rc.h + 3, rc.x0 + 15, top - 3, 3.4)}"/>`,
      `<g data-receipt-glyph="${i}" transform="translate(${rc.x0 + 9} ${-mid})"></g>`,
      t(rc.x0 + 20, mid - 3, 7.6, "cm-receipt-text", "", `receipt-title-${i}`),
      t(rc.x1 - 5, mid - 2.6, 6.2, "cm-receipt-meta", "Report", "", "end"),
      `</g>`,
    ].join("");
  }).join("");
  const btn = (bx0, bx1, label, cls, part) =>
    `<g data-part="${part}"><path class="${cls}" d="${flat(bx0, c.bottom + 7, bx1, c.bottom + 23, 8)}"/>${t((bx0 + bx1) / 2, c.bottom + 12, 8.2, cls + "-text", label, part === "approve" ? "approve-label" : "", "middle")}</g>`;
  const split = c.x0 + 9 + (c.x1 - c.x0 - 21) * 0.62;
  return [
    `<path class="cm-glass" d="${flat(x0, z0, x1, z1 + 4, SCREEN.r)}"/>`,
    `<path class="cm-screen-bar" d="${flat(x0, CHAT.header, x1, z1 + 4, 0)}"/>`,
    `<circle class="cm-avatar" cx="${x0 + 16}" cy="${-(CHAT.header + 13)}" r="8.6"/>`,
    `<path class="cm-avatar-mark" d="M${x0 + 12} ${-(CHAT.header + 12.4)}l3 3.2l5.6-6.2"/>`,
    t(x0 + 31, CHAT.header + 14.6, 9.2, "cm-screen-name", "Folktender"),
    t(x0 + 31, CHAT.header + 4.6, 6.6, "cm-screen-sub", "#approvals"),
    `<path class="iso-line" data-tone="faint" data-free="" d="M${x0} ${-CHAT.header}H${x1}"/>`,
    receiptRows,
    `<g data-part="dots" style="opacity:0"><path class="cm-bubble-bot" d="${flat(c.x0, c.top - 18, c.x0 + 40, c.top, 9)}"/>`,
    [0, 1, 2].map((i) => `<circle class="cm-dot" data-dot="${i}" cx="${c.x0 + 11 + i * 9}" cy="${-(c.top - 9)}" r="2.2"/>`).join(""),
    `</g>`,
    `<g data-part="card" style="opacity:0">`,
    `<path class="cm-card" d="${flat(c.x0, c.bottom, c.x1, c.top, 10)}"/>`,
    t(c.x0 + 9, c.top - 16, 9.4, "cm-card-title", "", "card-title"),
    t(c.x0 + 9, c.top - 29.6, 8.2, "cm-card-field", "", "card-f1"),
    `<path class="cm-chip" d="${flat(c.x0 + 9, c.top - 48, c.x1 - 9, c.top - 35, 6.5)}"/>`,
    t(c.x0 + 15, c.top - 44.4, 7, "cm-chip-text", "", "card-src"),
    btn(c.x0 + 9, split, "Create issue", "cm-approve", "approve"),
    btn(split + 3, c.x1 - 9, "Skip", "cm-quiet", "skip"),
    `<circle class="cm-tap" data-part="tap" cx="${(c.x0 + 9 + split) / 2}" cy="${-(c.bottom + 15)}" r="9" style="opacity:0"/>`,
    `</g>`,
    `<g data-part="reply" style="opacity:0"><path class="cm-bubble-bot" d="${flat(r.x0, r.bottom, r.x1, r.top, 9)}"/>`,
    t(r.x0 + 8, r.top - 12.6, 8.6, "cm-bubble-text", "", "reply-l1"),
    `</g>`,
    `<path class="cm-composer" d="${flat(x0 + 8, z0 + 10, x1 - 32, z0 + 30, 10)}"/>`,
    t(x0 + 18, z0 + 17, 7.8, "cm-screen-sub", "Message #approvals"),
    `<circle class="cm-send" cx="${x1 - 18}" cy="${-(z0 + 20)}" r="10"/>`,
    `<path class="cm-send-mark" d="M${x1 - 22} ${-(z0 + 20)}h8m-3.6-3.8l3.8 3.8l-3.8 3.8"/>`,
  ].join("");
}

export function figure() {
  const tiles = [...SOURCES.map((s, i) => ({ spec: s, side: "in", i })), ...TOOLS.map((t, i) => ({ spec: t, side: "out", i }))];
  const sorted = [...tiles].sort((a, b) => k.depthOf([...centreOf(a.spec), 0], P) - k.depthOf([...centreOf(b.spec), 0], P));
  const behind = sorted.filter((x) => k.depthOf([...centreOf(x.spec), 0], P) < 0);
  const front = sorted.filter((x) => k.depthOf([...centreOf(x.spec), 0], P) >= 0);
  return k.figureSvg({
    width: WIDTH,
    height: HEIGHT,
    label:
      "A phone standing upright in a charging dock on a square base shows the founder's approvals chat with Folktender. Flat tiles carry the logos of Discord, Telegram, Slack and Chrome on the left and Linear, GitHub and Jira on the right, each joined to the base by a dashed line. Bug reports come in from the left, the founder approves one grouped card, and the issue goes out to the right.",
    body: [
      grid(),
      links(),
      behind.map((x) => tile(x.spec, x.side, x.i)).join(""),
      base(),
      dockBehind(),
      phone(),
      dockFront(),
      front.map((x) => tile(x.spec, x.side, x.i)).join(""),
      `<circle class="cm-packet" data-part="packet" r="4.2" cx="0" cy="0" style="opacity:0"/>`,
    ],
  });
}
