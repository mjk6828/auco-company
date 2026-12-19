// Map is laid out in pixels on an 18×11 grid of 48px tiles, then scaled to fit.
export const TILE = 48;
export const W = 18 * TILE;
export const H = 11 * TILE;
export const WALL = 2 * TILE;

/** Must match backend MAX_DESKS. */
export const DESK_COUNT = 8;

// 8 desks: 2 rows × 4 columns in the work area (left 12 tiles).
export const DESKS = Array.from({ length: DESK_COUNT }, (_, i) => ({
  x: 84 + (i % 4) * 132,
  y: 190 + Math.floor(i / 4) * 170,
}));
export const SEAT = (d: number) => ({ x: DESKS[d].x, y: DESKS[d].y + 4 });
/** Lounge (strolls, small talk): the lower right, under the meeting room. */
export const LOUNGE = { x0: 640, x1: 830, y0: 300, y1: 480 };
/** 🗣️ meeting room, upper right: a table and five seats; seat 0 (the left end) is the lead's. */
export const MEETING_TABLE = { x: 735, y: 190 };
export const MEETING_SEATS = [
  { x: 668, y: 214 },
  { x: 712, y: 160 },
  { x: 764, y: 160 },
  { x: 712, y: 250 },
  { x: 764, y: 250 },
];
/** 📌 the issue board on the back wall, and where the lead stops to read it. */
export const BOARD = { x: 290, y: 22 };
export const BOARD_SPOT = { x: 290, y: 132 };
/** 🧩 the workflow whiteboard on the back wall, right of the clock (its top-left corner). */
export const WHITEBOARD = { x: 690, y: 14, w: 112, h: 66 };
export const DOOR = { x: 96, y: H - 20 };

/** 📥 report box by the door (bottom centre of the furniture), and where a reporting employee stands. */
export const REPORT_BOX = { x: 176, y: 480 };
export const REPORT_SPOT = { x: 222, y: 488 };
/** Walking speed in px/s. */
export const SPEED = 90;

export function randomLoungeSpot(rng: () => number = Math.random) {
  return {
    x: LOUNGE.x0 + rng() * (LOUNGE.x1 - LOUNGE.x0),
    y: LOUNGE.y0 + rng() * (LOUNGE.y1 - LOUNGE.y0),
  };
}

export function inLounge(p: { x: number; y: number }): boolean {
  return p.x >= LOUNGE.x0 && p.x <= LOUNGE.x1 && p.y >= LOUNGE.y0 && p.y <= LOUNGE.y1;
}
