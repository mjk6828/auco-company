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
export const LOUNGE = { x0: 640, x1: 830, y0: 230, y1: 480 };
export const DOOR = { x: 96, y: H - 20 };

export function randomLoungeSpot() {
  return {
    x: LOUNGE.x0 + Math.random() * (LOUNGE.x1 - LOUNGE.x0),
    y: LOUNGE.y0 + Math.random() * (LOUNGE.y1 - LOUNGE.y0),
  };
}
