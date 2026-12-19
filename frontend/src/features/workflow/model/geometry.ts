import type { WorkflowNode } from "../types";

/** A node card's size on the canvas (px). */
export const NODE_W = 196;
export const NODE_H = 88;
export const GRID = 16;
const PAD = 240;

export interface Point {
  x: number;
  y: number;
}

/** Where arrows leave (right middle) and arrive (left middle). */
export function outPort(n: Pick<WorkflowNode, "x" | "y">): Point {
  return { x: n.x + NODE_W, y: n.y + NODE_H / 2 };
}

export function inPort(n: Pick<WorkflowNode, "x" | "y">): Point {
  return { x: n.x, y: n.y + NODE_H / 2 };
}

function bend(a: Point, b: Point): number {
  return Math.max(48, Math.abs(b.x - a.x) / 2);
}

/** A soft S curve from `a` to `b` (an SVG path). */
export function curve(a: Point, b: Point): string {
  const d = bend(a, b);
  return `M ${a.x} ${a.y} C ${a.x + d} ${a.y}, ${b.x - d} ${b.y}, ${b.x} ${b.y}`;
}

/** The curve's middle (t = 0.5 of the cubic): where an arrow's 🗑️ goes. */
export function middle(a: Point, b: Point): Point {
  const d = bend(a, b);
  const c1 = { x: a.x + d, y: a.y };
  const c2 = { x: b.x - d, y: b.y };
  return { x: (a.x + 3 * c1.x + 3 * c2.x + b.x) / 8, y: (a.y + 3 * c1.y + 3 * c2.y + b.y) / 8 };
}

/** The canvas grows with what is on it, never smaller than the view. */
export function canvasSize(nodes: Pick<WorkflowNode, "x" | "y">[]): { width: number; height: number } {
  const width = Math.max(1100, ...nodes.map((n) => n.x + NODE_W + PAD));
  const height = Math.max(640, ...nodes.map((n) => n.y + NODE_H + PAD));
  return { width, height };
}

export function snap(v: number): number {
  return Math.round(v / GRID) * GRID;
}

/** A free spot for a node added without dragging: the next column to the right of what is there. */
export function freeSpot(nodes: Pick<WorkflowNode, "x" | "y">[]): Point {
  if (nodes.length === 0) return { x: 48, y: 160 };
  const right = Math.max(...nodes.map((n) => n.x));
  const column = nodes.filter((n) => n.x === right);
  return { x: right + NODE_W + 64, y: Math.min(...column.map((n) => n.y)) };
}
