/** ✍️ covers that look written by hand or said by someone (docs/specs/2026-12-28-hand-covers.md): where each shape goes. The
 * agent says what kind of thing the cover tells (`Scene`); which of these draws it is the app's and the owner's. */

import { type Card, type Scene, type Tone } from "./blogCard";
import { TooLong, even, wrap, writer, type Align, type CardFont, type Fitted, type Measure, type Shape, type Turn } from "./cardWriter";
import type { Layout } from "./cardLayout";

type Cover = Extract<Card, { kind: "cover" }>;
type Kind = Scene["kind"];

/** Every look, by what it can tell. `takes`: whether it suits so many items. `small`: false when it has no room for 아래. */
export const SCENES = [
  { name: "대화", kind: "문답" },
  { name: "문자", kind: "문답" },
  { name: "검색창", kind: "문답", takes: (n: number) => n >= 2 },
  { name: "갈림길", kind: "갈림길" },
  { name: "공책", kind: "목록" },
  { name: "붙임쪽지", kind: "목록", takes: (n: number) => n <= 3, small: false },
  { name: "냉장고 메모", kind: "목록" },
  { name: "장보기 목록", kind: "목록" },
  { name: "수첩", kind: "목록" },
  { name: "칠판", kind: "계산" },
  { name: "연습장", kind: "계산" },
  { name: "계산기", kind: "계산", takes: (n: number) => n <= 3 },
  { name: "화이트보드", kind: "흐름" },
  { name: "손으로 그린 표", kind: "비교" },
  { name: "퀴즈", kind: "OX", takes: (n: number) => n === 1 },
  { name: "시험지", kind: "OX", takes: (n: number) => n >= 2 },
  { name: "휴대폰 알림", kind: "날짜" },
  { name: "다이어리 달력", kind: "날짜" },
  { name: "밑줄 그은 책", kind: "풀이" },
] as const satisfies readonly { name: string; kind: Kind; takes?: (n: number) => boolean; small?: boolean }[];
export type SceneLook = (typeof SCENES)[number]["name"];

/** The looks in handwriting: the other pictures of the post follow them. */
export const HAND_LOOKS: ReadonlySet<SceneLook> = new Set<SceneLook>([
  "갈림길", "공책", "붙임쪽지", "냉장고 메모", "장보기 목록", "수첩", "칠판", "연습장", "화이트보드", "손으로 그린 표", "퀴즈", "다이어리 달력",
]);

const countOf = (s: Scene) => (s.kind === "문답" ? s.pairs.length : s.kind === "목록" || s.kind === "계산" || s.kind === "OX" ? s.items.length : 1);

/** The looks that can tell this cover's scene. */
export function looksFor({ scene, bottom }: Cover): SceneLook[] {
  if (!scene) return [];
  return SCENES.filter((l) => l.kind === scene.kind && (!("takes" in l) || l.takes(countOf(scene))) && !("small" in l && bottom)).map((l) => l.name);
}

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const QUIZ = "깜짝 퀴즈";
const YES = "맞아요";
const NO = "아니에요";
/** The app's own words on these covers (their letters must be fetched too). */
export const sceneFixed = `${QUIZ}${YES}${NO}예아니요년월일요일${WEEK.join("")}①②③④⑤0123456789:()O.←C÷×−+=⌫`;

const W = 1080;
const INK = "#23272e";
const RED = "#c8362a";
const BLUE = "#2757b5";
const NOTES = ["#fff08a", "#ffc4cf", "#bfe6d8"];

interface Desk {
  w: ReturnType<typeof writer>;
  shapes: Shape[];
  measure: Measure;
  scale: number;
  tone: Tone;
  card: Cover;
}

/** The text at the size, a little smaller when it must, but never tiny. `alike`: it stands among others of its size. */
function say(d: Desk, text: string, font: CardFont, size: number, width: number, lines = 1, alike = false): Fitted {
  // a little smaller on one line rather than a word alone on the next
  for (let s = Math.round(size * d.scale); lines > 1 && !alike && s >= Math.max(34, size * d.scale * 0.75); s -= 2)
    if (d.measure(text, font, s) <= width) return { font, size: s, lines: [text], height: s * 1.3 };
  const f = d.w.fit(text, font, size, width, lines);
  if (f.size < Math.max(34, size * d.scale * 0.6)) throw new TooLong();
  return { ...f, lines: even(f.lines, text, width, (t) => d.measure(t, font, f.size)) };
}
const wide = (d: Desk, f: Fitted) => Math.max(...f.lines.map((l) => d.measure(l, f.font, f.size)));

/** Tops for things of these heights between two lines: as far apart as there is room for, but no more than `most`. */
function spread(heights: number[], top: number, bottom: number, least: number, most: number, center = false): number[] {
  const all = heights.reduce((a, b) => a + b, 0);
  const free = bottom - top - all;
  if (free < least * (heights.length - 1)) throw new TooLong();
  const gap = heights.length > 1 ? Math.min(most, free / (heights.length - 1)) : 0;
  let y = top + (center ? (free - gap * (heights.length - 1)) / 2 : 0);
  return heights.map((h) => {
    const at = y;
    y += h + gap;
    return at;
  });
}

/** Everything `draw` puts down, turned together. */
function turned(d: Desk, turn: Turn, draw: () => void) {
  const from = d.shapes.length;
  draw();
  for (let i = from; i < d.shapes.length; i++) d.shapes[i] = { ...d.shapes[i], turn };
}
const box = (d: Desk, x: number, y: number, w: number, h: number, fill: string, more: { round?: number; to?: string; shade?: boolean } = {}) =>
  d.shapes.push({ kind: "box", x, y, w, h, fill, ...more });
const line = (d: Desk, path: string, stroke: string, width: number, fill?: string) => d.shapes.push({ kind: "path", d: path, stroke, width, fill });
const put = (d: Desk, f: Fitted, x: number, y: number, color: string, align: Align = "left") => d.w.put(f, x, y, color, align);

/** A line drawn by hand from one side to the other. */
const stroke = (x: number, y: number, w: number) => `M${x} ${y}c${w * 0.3} -9 ${w * 0.6} 9 ${w} -3`;
/** A ring drawn by hand around a box. */
function ring(x: number, y: number, w: number, h: number): string {
  const [a, b] = [x - w * 0.06, y - h * 0.1];
  const [p, q] = [w * 1.12, h * 1.2];
  return `M${a + p * 0.18} ${b + q * 0.12}C${a + p * 0.6} ${b - q * 0.12} ${a + p} ${b + q * 0.05} ${a + p} ${b + q * 0.5}C${a + p} ${b + q * 1.02} ${a + p * 0.3} ${b + q * 1.1} ${a + p * 0.06} ${b + q * 0.75}C${a - p * 0.06} ${b + q * 0.45} ${a + p * 0.08} ${b + q * 0.12} ${a + p * 0.34} ${b + q * 0.04}`;
}
/** A box drawn by hand. */
const sketch = (x: number, y: number, w: number, h: number) =>
  `M${x} ${y + 4}C${x + w * 0.3} ${y - 6} ${x + w * 0.7} ${y - 6} ${x + w} ${y + 4}C${x + w + 7} ${y + h * 0.4} ${x + w + 7} ${y + h * 0.7} ${x + w} ${y + h - 4}C${x + w * 0.7} ${y + h + 6} ${x + w * 0.3} ${y + h + 6} ${x} ${y + h - 4}C${x - 7} ${y + h * 0.7} ${x - 7} ${y + h * 0.4} ${x} ${y + 4}Z`;

/** Words and what stands out in them: beside each other when they fit, else one under the other. */
interface Item {
  height: number;
  draw: (x: number, y: number, color: string, note: string, mark?: string) => void;
}
function item(d: Desk, text: string, note: string, font: CardFont, size: number, width: number): Item {
  const markAt = (f: Fitted, x: number, y: number, mark?: string) => {
    if (mark) f.lines.forEach((l, i) => box(d, x - 6, y + (i + 0.52) * f.size * 1.3 - f.size * 0.12, d.measure(l, f.font, f.size) + 12, f.size * 0.55, mark));
  };
  if (note)
    for (let s = Math.round(size * d.scale); s >= Math.max(34, size * d.scale * 0.8); s -= 2) {
      const gap = s * 0.45;
      const first = d.measure(text, font, s);
      if (first + gap + d.measure(note, font, s) > width) continue;
      const at = (t: string): Fitted => ({ font, size: s, lines: [t], height: s * 1.3 });
      return {
        height: s * 1.3,
        draw(x, y, color, noteColor, mark) {
          markAt(at(note), x + first + gap, y, mark);
          put(d, at(text), x, y, color);
          put(d, at(note), x + first + gap, y, noteColor);
        },
      };
    }
  const a = say(d, text, font, size, width, 2);
  const b = note ? say(d, note, font, size, width - 50, 2) : null;
  return {
    height: a.height + (b?.height ?? 0),
    draw(x, y, color, noteColor, mark) {
      put(d, a, x, y, color);
      if (!b) return;
      markAt(b, x + 50, y + a.height, mark);
      put(d, b, x + 50, y + a.height, noteColor);
    },
  };
}

type Draw = (d: Desk, s: Scene) => string;
/** Only ever called with its own kind (`looksFor`). */
const only = <K extends Kind>(kind: K, draw: (d: Desk, s: Extract<Scene, { kind: K }>) => string): Draw => (d, s) => {
  if (s.kind !== kind) throw new TooLong();
  return draw(d, s as Extract<Scene, { kind: K }>);
};

/** Bubbles in turn between two lines: the question to the right. */
function bubbles(d: Desk, pairs: { q: string; a: string }[], top: number, colors: { q: string; a: string; aText: string }, turnAround = false) {
  const all = pairs.flatMap((p, i) => [
    { f: say(d, p.q, "bold", 50, 700, 3), mine: true },
    { f: say(d, p.a, "heavy", i === 0 ? 62 : 52, 740, 3), mine: false },
  ]);
  const ys = spread(all.map((b) => b.f.height + 60), top, W - 70, 20, 44, true);
  all.forEach(({ f, mine }, i) => {
    const w = wide(d, f) + 92;
    const right = mine !== turnAround;
    const x = right ? W - 62 - w : 62;
    const h = f.height + 60;
    const fill = right ? colors.q : colors.a;
    box(d, x, ys[i], w, h, fill, { round: 46 });
    box(d, right ? x + w - 46 : x, ys[i] + h - 46, 46, 46, fill, { round: 10 });
    put(d, f, x + 46, ys[i] + 30, right ? "#ffffff" : colors.aText);
  });
}

/** Lines of a sum and its answer, on whatever is under them. */
function sum(d: Desk, items: { text: string; note: string }[], font: CardFont, at: { x: number; top: number; bottom: number }, sizes: [number, number, number, number], colors: { title: string; line: string; big: string; small: string }, twice = false) {
  const width = W - at.x * 2;
  const title = say(d, d.card.title, font, sizes[0], width, 2);
  const rows = items.map((i) => item(d, i.text, i.note, font, sizes[1], width));
  const big = say(d, d.card.big, font, sizes[2], width, 2);
  const small = d.card.bottom ? say(d, d.card.bottom, font, sizes[3], width, 2) : null;
  const ys = spread([title.height, ...rows.map((r) => r.height), 14, big.height, ...(small ? [small.height] : [])], at.top, at.bottom, 12, 40, true);
  put(d, title, at.x, ys[0], colors.title);
  rows.forEach((r, i) => r.draw(at.x, ys[i + 1], colors.line, colors.line));
  const n = rows.length + 1;
  line(d, stroke(at.x, ys[n] + 7, Math.min(width, 760)), colors.line, 7);
  put(d, big, at.x, ys[n + 1], colors.big);
  if (twice) for (const down of [0, 16]) line(d, stroke(at.x, ys[n + 1] + big.height + down - 6, wide(d, big)), colors.big, 6);
  if (small) put(d, small, at.x, ys[n + 2] + (twice ? 14 : 0), colors.small);
}

const DRAW: Record<SceneLook, Draw> = {
  대화: only("문답", (d, s) => {
    const title = say(d, d.card.title, "bold", 42, W - 160, 2);
    put(d, title, W / 2, 60, d.tone.deep, "center");
    bubbles(d, s.pairs, 60 + title.height + 24, { q: d.tone.deep, a: "#ffffff", aText: INK });
    return d.tone.back;
  }),

  문자: only("문답", (d, s) => {
    const title = say(d, d.card.title, "bold", 46, W - 160, 2);
    const h = Math.max(150, title.height + 60);
    box(d, 0, 0, W, h, "#f1f1f4");
    box(d, 0, h - 2, W, 2, "#d9d9de");
    put(d, title, W / 2, (h - title.height) / 2, INK, "center");
    // here the one who asks is the other one
    bubbles(d, s.pairs, h + 34, { q: "#1a7f4b", a: "#e7e7ec", aText: INK }, true);
    return "#ffffff";
  }),

  검색창: only("문답", (d, s) => {
    const title = say(d, d.card.title, "heavy", 56, W - 330, 2);
    const rows = s.pairs.map((p) => say(d, p.q, "body", 50, W - 250, 2));
    const h = title.height + 76;
    const list = rows.reduce((n, r) => n + r.height + 44, 44);
    const [y, y2] = spread([h, list], 90, W - 90, 40, 46, true);
    box(d, 66, y, W - 132, h, "#ffffff", { round: Math.min(90, h / 2), shade: true });
    put(d, title, 126, y + 38, INK);
    const [cx, cy] = [W - 150, y + h / 2 - 6];
    line(d, `M${cx - 24} ${cy}a24 24 0 1 1 48 0a24 24 0 1 1 -48 0M${cx + 18} ${cy + 18}l20 20`, d.tone.deep, 9);
    box(d, 66, y2, W - 132, list, "#ffffff", { round: 48, shade: true });
    let at = y2 + 44;
    for (const r of rows) {
      put(d, r, 126, at, INK);
      at += r.height + 44;
    }
    return "#eef1f4";
  }),

  갈림길: only("갈림길", (d, s) => {
    const title = say(d, d.card.title, "hand", 76, W - 160, 2);
    const ask = say(d, s.ask, "hand", 70, 740, 2);
    const ends = [s.yes, s.no].map((e) => ({ big: say(d, e.value, "hand", 78, 380, 3), note: e.note ? say(d, e.note, "hand", 54, 380, 2) : null }));
    const small = d.card.bottom ? say(d, d.card.bottom, "hand", 58, W - 160, 2) : null;
    const askH = ask.height + 64;
    const endH = Math.max(...ends.map((e) => e.big.height + (e.note?.height ?? 0))) + 84;
    const [y, y1, y2, y3] = spread([title.height, askH, endH + 190, ...(small ? [small.height] : [])], 64, W - 60, 24, 50, true);
    put(d, title, W / 2, y, INK, "center");
    line(d, sketch(140, y1, 800, askH), INK, 7, "#ffffff");
    put(d, ask, W / 2, y1 + 32, INK, "center");
    const from = y1 + askH + 10;
    const to = y2 + 180;
    [-1, 1].forEach((side, i) => {
      const x = W / 2 + side * 170;
      const tip = W / 2 + side * 255;
      line(d, `M${x} ${from}C${x + side * 20} ${(from + to) / 2} ${tip - side * 30} ${to - 50} ${tip} ${to - 14}M${tip - side * 42} ${to - 34}L${tip} ${to - 14}L${tip + side * 4} ${to - 58}`, INK, 7);
      const word = say(d, i ? "아니요" : "예", "hand", 66, 220);
      put(d, word, W / 2 + side * 340, (from + to - word.height) / 2 - 10, RED, "center");
      const left = i ? W / 2 + 26 : 64;
      line(d, sketch(left, to, 450, endH), INK, 7, i ? "#c3e1f3" : "#ffe27a");
      const e = ends[i];
      const inner = e.big.height + (e.note?.height ?? 0);
      put(d, e.big, left + 225, to + (endH - inner) / 2, INK, "center");
      if (e.note) put(d, e.note, left + 225, to + (endH - inner) / 2 + e.big.height, INK, "center");
    });
    if (small) put(d, small, W / 2, y3, "#5c584e", "center");
    return "#fff8ec";
  }),

  공책: only("목록", (d, s) => {
    const pitch = 108;
    for (let y = pitch; y < W; y += pitch) box(d, 0, y, W, 4, "#c9dbe6");
    box(d, 134, 0, 4, W, "#e59a96");
    const [x, width] = [176, W - 176 - 50];
    const title = say(d, d.card.title, "hand", 88, width, 2);
    const small = d.card.bottom ? say(d, d.card.bottom, "hand", 62, width, 2) : null;
    // one line of words on each line of the paper
    const rows = s.items.flatMap((i, n) => {
      const text = `${"①②③④⑤"[n]} ${i.text}`;
      for (let size = Math.round(74 * d.scale); size >= 56 * d.scale; size -= 2) {
        const first = d.measure(`${text}  `, "hand", size);
        if (first + d.measure(i.note, "hand", size) <= width) return [[{ text, x: 0, size, mark: false }, ...(i.note ? [{ text: i.note, x: first, size, mark: true }] : [])]];
      }
      const f = say(d, text, "hand", 74, width, 2);
      const g = i.note ? say(d, i.note, "hand", 74, width - 80, 2) : null;
      return [...f.lines.map((l) => [{ text: l, x: 0, size: f.size, mark: false }]), ...(g?.lines ?? []).map((l) => [{ text: l, x: 80, size: g!.size, mark: true }])];
    });
    const lines = title.lines.length + rows.length + (small?.lines.length ?? 0);
    const spare = 9 - lines; // of the ten, the first stays free
    if (spare < 0) throw new TooLong();
    let row = 1;
    const at = (size: number) => (row + 1) * pitch - size * 0.62;
    const write = (text: string, left: number, size: number, color: string) => d.shapes.push({ kind: "text", x: x + left, y: at(size), text, font: "hand", size, color, align: "left" });
    for (const l of title.lines) {
      write(l, 0, title.size, INK);
      row++;
    }
    if (spare > 0) row++;
    for (const r of rows) {
      for (const p of r) {
        if (p.mark) box(d, x + p.x - 8, at(p.size) - p.size * 0.08, d.measure(p.text, "hand", p.size) + 16, p.size * 0.5, "#ffe04f");
        write(p.text, p.x, p.size, INK);
      }
      row++;
    }
    if (small) {
      if (spare > 1) row++;
      for (const l of small.lines) {
        write(l, 0, small.size, "#4b5762");
        row++;
      }
    }
    return "#fffdf4";
  }),

  붙임쪽지: only("목록", (d, s) => {
    const title = say(d, d.card.title, "pen", 96, W - 140, 2);
    put(d, title, 70, 44, INK);
    const top = 44 + title.height + 26;
    const n = s.items.length;
    const [w, h] = [476, n === 2 ? 470 : Math.min(420, (W - top - 60) / 1.95)];
    const last = W - 50 - h;
    const spots = n === 2 ? [[48, top + 10], [W - w - 48, last]] : [[48, top], [W - w - 48, (top + last) / 2], [62, last]];
    if (last - top < h * 0.55) throw new TooLong();
    s.items.forEach((i, k) => {
      const [x, y] = spots[k];
      const text = say(d, i.text, "pen", 82, w - 90, 2);
      const note = i.note ? say(d, i.note, "pen", 112, w - 90, 2) : null;
      const all = text.height + (note?.height ?? 0);
      // what the next note lies on stays free
      if (all > h - 60) throw new TooLong();
      turned(d, { deg: [-2.5, 3, -1.5][k], x: x + w / 2, y: y + h / 2 }, () => {
        box(d, x, y, w, h, NOTES[k], { shade: true });
        const at = y + Math.min(46, (h - all) / 2);
        put(d, text, x + 45, at, INK);
        if (note) put(d, note, x + 45, at + text.height, INK);
      });
    });
    return "#e6e0d6";
  }),

  "냉장고 메모": only("목록", (d, s) => {
    box(d, W - 92, 300, 40, 520, "#a3adb2", { round: 20, shade: true });
    const [x, y, w, h] = [96, 110, 800, 880];
    turned(d, { deg: 1.4, x: W / 2, y: W / 2 }, () => {
      box(d, x, y, w, h, "#fff6c9", { shade: true });
      const title = say(d, d.card.title, "pen", 104, w - 130, 2);
      const rows = s.items.map((i, n) => item(d, `${n + 1}. ${i.text}`, i.note, "pen", 90, w - 130));
      const small = d.card.bottom ? say(d, d.card.bottom, "pen", 80, w - 130, 2) : null;
      const ys = spread([title.height, ...rows.map((r) => r.height), ...(small ? [small.height] : [])], y + 96, y + h - 44, 6, 40, true);
      put(d, title, x + 66, ys[0], INK);
      rows.forEach((r, i) => r.draw(x + 66, ys[i + 1], INK, BLUE));
      if (small) put(d, small, x + 66, ys[ys.length - 1], RED);
    });
    box(d, x + w / 2 - 52, 58, 104, 104, "#e2553f", { round: 52, shade: true });
    return "#e3e8ea";
  }),

  "장보기 목록": only("목록", (d, s) => {
    const [x, w] = [76, W - 152];
    const teeth = Array.from({ length: 12 }, (_, i) => `L${x + w - ((i + 0.5) * w) / 12} ${1030}L${x + w - ((i + 1) * w) / 12} 1000`).join("");
    line(d, `M${x} -8L${x + w} -8L${x + w} 1000${teeth}Z`, "#fdfbf4", 1, "#fdfbf4");
    const title = say(d, d.card.title, "hand", 86, w - 120, 2);
    const rows = s.items.map((i) => item(d, i.text, i.note, "hand", 74, w - 240));
    const small = d.card.bottom ? say(d, d.card.bottom, "hand", 58, w - 120, 2) : null;
    const ys = spread([title.height + 34, ...rows.map((r) => Math.max(74, r.height)), ...(small ? [small.height] : [])], 64, 970, 14, 56, true);
    put(d, title, x + 60, ys[0], INK);
    line(d, stroke(x + 60, ys[0] + title.height + 14, w - 120), INK, 7);
    rows.forEach((r, i) => {
      const cy = ys[i + 1] + 37;
      line(d, sketch(x + 60, cy - 32, 66, 66), INK, 7);
      line(d, `M${x + 72} ${cy - 4}l24 28 54 -78`, RED, 13);
      r.draw(x + 172, ys[i + 1] + (74 - Math.min(74, r.height)) / 2, INK, RED);
    });
    if (small) put(d, small, x + 60, ys[ys.length - 1], "#6b665a");
    return "#b98f63";
  }),

  수첩: only("목록", (d, s) => {
    const [x, y, w, h] = [112, 118, W - 224, 896];
    box(d, x, y, w, h, "#fffefa", { round: 24, shade: true });
    for (let i = 0; i < 12; i++) {
      const cx = x + 62 + i * ((w - 124) / 11);
      line(d, `M${cx} ${y + 38}c-18 -28 -18 -90 0 -98c18 8 18 70 0 98`, "#39444a", 11);
    }
    const title = say(d, d.card.title, "note", 92, w - 124, 2);
    const rows = s.items.map((i) => item(d, `- ${i.text}`, i.note, "note", 80, w - 124));
    const small = d.card.bottom ? say(d, d.card.bottom, "note", 62, w - 124, 2) : null;
    const ys = spread([title.height + 40, ...rows.map((r) => r.height), ...(small ? [small.height] : [])], y + 72, y + h - 40, 8, 48, true);
    line(d, stroke(x + 60, ys[0] + title.height + 6, Math.min(w - 124, wide(d, title))), "#f2a33c", 17);
    put(d, title, x + 62, ys[0], INK);
    rows.forEach((r, i) => r.draw(x + 62, ys[i + 1], INK, d.tone.deep));
    if (small) put(d, small, x + 62, ys[ys.length - 1], "#5d666b");
    return d.tone.dark;
  }),

  칠판: only("계산", (d, s) => {
    box(d, 28, 28, W - 56, W - 56, "#2e4a3f");
    sum(d, s.items, "hand", { x: 92, top: 76, bottom: W - 76 }, [82, 74, 128, 56], { title: "#f3f1e6", line: "#f3f1e6", big: "#ffe27a", small: "#d9ddcf" });
    return "#a9825a";
  }),

  연습장: only("계산", (d, s) => {
    for (let i = 67; i < W; i += 68) {
      box(d, i, 0, 3, W, "#d3e2eb");
      box(d, 0, i, W, 3, "#d3e2eb");
    }
    sum(d, s.items, "pen", { x: 86, top: 70, bottom: W - 80 }, [106, 94, 138, 78], { title: INK, line: INK, big: BLUE, small: "#4b5a66" }, true);
    return "#fdfdfb";
  }),

  계산기: only("계산", (d, s) => {
    const right = W - 76;
    const title = say(d, d.card.title, "body", 50, W - 152, 2);
    const rows = s.items.map((i) => say(d, `${i.text} ${i.note}`.trim(), "body", 58, W - 152, 1));
    const big = say(d, d.card.big, "bold", 160, W - 152, 1);
    const small = d.card.bottom ? say(d, d.card.bottom, "body", 40, W - 152, 2) : null;
    let y = 60;
    put(d, title, right, y, "#b9bfc8", "right");
    y += title.height + 14;
    for (const r of rows) {
      put(d, r, right, y, "#e3e6ea", "right");
      y += r.height;
    }
    put(d, big, right, y, "#ffffff", "right");
    y += big.height;
    if (small) {
      put(d, small, right, y, "#b9bfc8", "right");
      y += small.height;
    }
    const keys = ["C", "÷", "×", "⌫", "7", "8", "9", "−", "4", "5", "6", "+", "1", "2", "3", "="];
    const all = Math.floor((W - 60 - (y + 34) + 20) / 128);
    if (all < 2) throw new TooLong();
    const lines = Math.min(4, all);
    const h = (W - 60 - (y + 34) + 20) / lines - 20;
    keys.slice((4 - lines) * 4).forEach((k, i) => {
      const [kx, ky] = [76 + (i % 4) * 237, y + 34 + Math.floor(i / 4) * (h + 20)];
      box(d, kx, ky, 217, h, i % 4 === 3 ? "#c8631a" : "#3a3f47", { round: Math.min(58, h / 2) });
      d.shapes.push({ kind: "text", x: kx + 108, y: ky + h / 2, text: k, font: "body", size: 54, color: "#ffffff", align: "center" });
    });
    return "#23262b";
  }),

  화이트보드: only("흐름", (d, s) => {
    box(d, 32, 32, W - 64, W - 64, "#fafcfc");
    const title = say(d, d.card.title, "hand", 86, W - 180, 2);
    const small = d.card.bottom ? say(d, d.card.bottom, "hand", 64, W - 180, 2) : null;
    put(d, title, 90, 78, BLUE);
    if (small) put(d, small, 90, 78 + title.height + 6, "#40474d");
    // the times stand as far apart as they are, when they are numbers
    const when = s.points.map((p) => timeOf(p.name));
    const real = when.every((n, i) => !Number.isNaN(n) && (i === 0 || n > when[i - 1]));
    const [left, right] = [180, W - 180];
    const xs = s.points.map((_, i) => left + (right - left) * (real ? (when[i] - when[0]) / (when[when.length - 1] - when[0]) : i / (s.points.length - 1)));
    const room = Math.min(...xs.slice(1).map((x, i) => x - xs[i]));
    if (room < 150) throw new TooLong();
    const names = s.points.map((p) => say(d, p.name, "hand", 58, room - 10, 1));
    const labels = s.points.map((p, i) => say(d, p.label, "hand", i === s.points.length - 1 ? 92 : 74, room - 10, 1));
    const base = W - 180;
    const top = 78 + title.height + (small ? small.height + 6 : 0) + 150;
    const low = base - 130;
    if (low - top < 220) throw new TooLong();
    const [min, max] = [Math.min(...s.points.map((p) => p.value)), Math.max(...s.points.map((p) => p.value))];
    const ys = s.points.map((p) => (max === min ? (low + top) / 2 : low - ((p.value - min) / (max - min)) * (low - top)));
    line(d, stroke(90, base, W - 180), INK, 9);
    line(d, xs.map((x, i) => `${i ? "L" : "M"}${x} ${ys[i]}`).join(""), BLUE, 14);
    names.forEach((n, i) => put(d, n, xs[i], base + 18, INK, "center"));
    const taken: [number, number, number, number][] = [];
    const heightAt = (x: number) => {
      const i = Math.max(1, xs.findIndex((at) => at >= x));
      return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
    };
    /** Neither on the line, nor on another label, nor off the board. */
    const free = ([l, t, r, b]: [number, number, number, number]) => {
      if (l < 46 || r > W - 46 || t < top - 150 || b > base - 6) return false;
      if (taken.some(([l2, t2, r2, b2]) => l < r2 + 14 && r > l2 - 14 && t < b2 && b > t2)) return false;
      for (let x = Math.max(l, xs[0]); x <= Math.min(r, xs[xs.length - 1]); x += 6) if (heightAt(x) > t - 8 && heightAt(x) < b + 8) return false;
      return true;
    };
    // the last one first: it is the largest and in red
    for (const i of s.points.map((_, n) => n).reverse()) {
      const [half, h] = [wide(d, labels[i]) / 2, labels[i].height];
      const spots = [0, -0.4, 0.4, -0.8, 0.8, -1.1, 1.1].flatMap((to) => [ys[i] - h - 20, ys[i] + 20].map((y): [number, number] => [xs[i] + to * half, y]));
      const spot = spots.find(([x, y]) => free([x - half, y, x + half, y + h]));
      if (!spot) throw new TooLong();
      taken.push([spot[0] - half, spot[1], spot[0] + half, spot[1] + h]);
      line(d, `M${xs[i] - 15} ${ys[i]}a15 15 0 1 1 30 0a15 15 0 1 1 -30 0Z`, RED, 4, RED);
      put(d, labels[i], spot[0], spot[1], i === s.points.length - 1 ? RED : INK, "center");
    }
    return "#bfc8cc";
  }),

  "손으로 그린 표": only("비교", (d, s) => {
    const x = 70;
    const width = W - 140;
    const title = say(d, d.card.title, "hand", 86, width, 2);
    const cols = s.head.length;
    const widths = cols === 2 ? [0.5, 0.5] : [0.36, 0.32, 0.32];
    const lefts = widths.map((_, i) => x + width * widths.slice(0, i).reduce((a, b) => a + b, 0));
    const rows = [s.head, ...s.rows].map((r, n) => r.map((c, i) => say(d, c, "hand", n ? 68 : 54, width * widths[i] - 26, 2)));
    const heights = rows.map((r) => Math.max(...r.map((c) => c.height)) + 36);
    const small = d.card.bottom ? say(d, d.card.bottom, "hand", 62, width, 2) : null;
    const table = heights.reduce((a, b) => a + b, 0);
    const [y, y1, y2] = spread([title.height, table, ...(small ? [small.height + 100] : [])], 66, W - 56, 20, 50, true);
    put(d, title, x, y, INK);
    let at = y1;
    const target = { x: 0, y: 0, w: 0 };
    rows.forEach((r, n) => {
      r.forEach((c, i) => put(d, c, lefts[i] + 10, at + (heights[n] - c.height) / 2, n ? INK : "#5d6269"));
      at += heights[n];
      line(d, stroke(x, at, width), INK, 6);
      if (n === 1) {
        const c = r[cols - 1];
        const w = wide(d, c);
        line(d, ring(lefts[cols - 1] + 2, at - heights[n] + (heights[n] - c.height) / 2, w + 16, c.height), RED, 8);
        target.x = lefts[cols - 1] + w / 2;
        target.w = w;
      }
    });
    if (small) {
      const tip = at + 24;
      line(d, `M${target.x - 6} ${tip + 84}c10 -30 12 -54 6 -80m-26 30l26 -30 28 26`, RED, 8);
      const half = wide(d, small) / 2;
      put(d, small, Math.min(W - 60 - half, Math.max(60 + half, target.x)), y2 + 100, RED, "center");
    }
    return "#fbfaf7";
  }),

  퀴즈: only("OX", (d, s) => {
    const [x, y, w, h] = [86, 80, W - 172, W - 160];
    const q = s.items[0];
    turned(d, { deg: -1.4, x: W / 2, y: W / 2 }, () => {
      box(d, x, y, w, h, "#fffef8", { shade: true });
      const { title } = d.card;
      const head = say(d, title.includes("퀴즈") ? title : `${QUIZ}: ${title}`, "hand", 66, w - 130, 2);
      const ask = say(d, q.text, "hand", 86, w - 130, 4);
      const answers = [`① ${YES}`, `② ${NO}`].map((t) => say(d, t, "hand", 86, w - 200));
      const more = [q.fix, d.card.bottom].filter(Boolean).map((t) => say(d, t, "pen", 80, w - 130, 2));
      const ys = spread([head.height, ask.height, answers[0].height, answers[1].height, ...more.map((m) => m.height)], y + 60, y + h - 50, 14, 58, true);
      put(d, head, x + 66, ys[0], RED);
      put(d, ask, x + 66, ys[1], INK);
      answers.forEach((a, i) => put(d, a, x + 116, ys[2 + i], INK));
      const right = q.ok ? 0 : 1;
      line(d, ring(x + 100, ys[2 + right], wide(d, answers[right]) + 32, answers[right].height), RED, 11);
      more.forEach((m, i) => put(d, m, x + 66, ys[4 + i], i || !q.fix ? INK : RED));
    });
    return mix(d.tone.deep);
  }),

  시험지: only("OX", (d, s) => {
    const width = W - 290;
    const title = say(d, d.card.title, "book", 66, W - 160, 2);
    const rows = s.items.map((i, n) => ({
      ok: i.ok,
      text: say(d, `${n + 1}. ${i.text} ( O )`, "book", 56, width, 3, true),
      fix: i.fix ? say(d, i.fix, "pen", 80, width, 2) : null,
    }));
    const small = d.card.bottom ? say(d, d.card.bottom, "body", 42, width, 2) : null;
    const ys = spread([title.height + 40, ...rows.map((r) => Math.max(140, r.text.height + (r.fix?.height ?? 0))), ...(small ? [small.height] : [])], 60, W - 56, 24, 70, true);
    put(d, title, W / 2, ys[0], INK, "center");
    box(d, 70, ys[0] + title.height + 18, W - 140, 4, INK);
    box(d, 70, ys[0] + title.height + 27, W - 140, 4, INK);
    rows.forEach((r, i) => {
      const y = ys[i + 1];
      put(d, r.text, 220, y, INK);
      if (r.fix) put(d, r.fix, 250, y + r.text.height, RED);
      line(d, r.ok ? ring(72, y - 4, 118, 112) : `M186 ${y - 14}L74 ${y + 122}`, RED, 11);
    });
    if (small) put(d, small, 220, ys[ys.length - 1], "#62666b");
    return "#ffffff";
  }),

  "휴대폰 알림": only("날짜", (d, s) => {
    box(d, 0, 0, W, W, d.tone.deep, { to: d.tone.dark });
    const date = say(d, `${s.month}월 ${s.day}일 ${WEEK[weekday(s)]}요일`, "bold", 54, W - 160);
    put(d, date, W / 2, 96, "#ffffff", "center");
    const clock = say(d, "9:00", "heavy", 190, W - 160);
    put(d, clock, W / 2, 96 + date.height, "#ffffff", "center");
    const texts = [d.card.big, d.card.bottom].filter(Boolean);
    const title = say(d, d.card.title, "heavy", 62, W - 200, 3);
    const more = texts.map((t, i) => say(d, t, i === 0 && d.card.big ? "heavy" : "body", i === 0 && d.card.big ? 84 : 50, W - 200, 2));
    const heights = [title.height + (more[0]?.height ?? 0) + 76, ...(more[1] ? [more[1].height + 64] : [])];
    const ys = spread(heights, 96 + date.height + clock.height + 30, W - 60, 20, 26);
    box(d, 50, ys[0], W - 100, heights[0], "#ffffff", { round: 46 });
    put(d, title, 98, ys[0] + 36, INK);
    if (more[0]) put(d, more[0], 98, ys[0] + 40 + title.height, d.card.big ? d.tone.deep : INK);
    if (more[1]) {
      box(d, 50, ys[1], W - 100, heights[1], "#ffffff", { round: 46 });
      put(d, more[1], 98, ys[1] + 32, INK);
    }
    return d.tone.deep;
  }),

  "다이어리 달력": only("날짜", (d, s) => {
    const first = weekday({ ...s, day: 1 });
    const days = new Date(Date.UTC(s.year, s.month, 0)).getUTCDate();
    const weeks = Math.ceil((first + days) / 7);
    const month = say(d, `${s.month}월`, "hand", 120, 260);
    put(d, say(d, String(s.year), "hand", 54, 260), 76, 34, "#8a746a");
    put(d, month, 76, 84, RED);
    const width = W - 330 - 60;
    const title = say(d, d.card.title, "hand", 72, width, 2);
    const big = d.card.big ? say(d, d.card.big, "hand", 92, width, 1) : null;
    const small = d.card.bottom ? say(d, d.card.bottom, "hand", 58, width, 1) : null;
    let y = 44;
    for (const f of [title, big, small]) {
      if (!f) continue;
      put(d, f, 330, y, BLUE);
      y += f.height;
    }
    const top = Math.max(270, y + 66);
    const pitch = (W - 40 - top - 70) / weeks;
    if (pitch < 84) throw new TooLong();
    const cw = (W - 120) / 7;
    const cell = (i: number) => 60 + (i + 0.5) * cw;
    WEEK.forEach((n, i) => put(d, say(d, n, "hand", 50, cw), cell(i), top, "#8a746a", "center"));
    for (let n = 1; n <= days; n++) {
      const i = first + n - 1;
      const f = say(d, String(n), "hand", 58, cw);
      const at = top + 72 + Math.floor(i / 7) * pitch + (pitch - f.height) / 2;
      put(d, f, cell(i % 7), at, i % 7 ? INK : RED, "center");
      if (n !== s.day) continue;
      const cx = cell(i % 7);
      line(d, ring(cx - 46, at, 92, f.height), BLUE, 9);
      if (i > 6) continue;
      // from the first week up to the words (from a later one it would run over the days)
      const tip = Math.min(W - 90, Math.max(400, cx - 30));
      const from = at - 14;
      line(d, `M${cx + 24} ${from}C${cx + 58} ${(from + y) / 2 + 20} ${tip + 50} ${y + 44} ${tip} ${y + 14}M${tip + 44} ${y + 8}L${tip} ${y + 14}L${tip + 18} ${y + 54}`, BLUE, 7);
    }
    return "#fdf3ee";
  }),

  "밑줄 그은 책": only("풀이", (d, s) => {
    const x = 92;
    const width = W - x * 2;
    const title = say(d, d.card.title, "book", 70, width, 2);
    const over = d.card.big ? say(d, d.card.big, "pen", 92, width, 1) : null;
    const small = d.card.bottom ? say(d, d.card.bottom, "pen", 84, width, 2) : null;
    const size = Math.round((56 * d.scale) / 2) * 2;
    const pitch = size * 1.8;
    if (size < 34) throw new TooLong();
    const text = s.lines.join(" ");
    const plain = unmarkedWith(text);
    const lines = wrap(plain.text, (t) => d.measure(t, "book", size) <= width);
    const ys = spread([...(over ? [over.height] : []), title.height, lines.length * pitch, ...(small ? [small.height] : [])], 60, W - 60, 16, 44, true);
    let n = 0;
    if (over) put(d, over, W - x, ys[n++], RED, "right");
    put(d, title, x, ys[n++], INK);
    let at = 0;
    lines.forEach((l, i) => {
      const y = ys[n] + (i + 0.5) * pitch;
      for (const [a, b] of plain.marks) {
        const [from, to] = [Math.max(a, at) - at, Math.min(b, at + l.length) - at];
        if (from >= to) continue;
        const left = d.measure(l.slice(0, from), "book", size);
        box(d, x + left - 4, y - size * 0.62, d.measure(l.slice(from, to), "book", size) + 8, size * 1.24, "#ffe95c");
      }
      d.shapes.push({ kind: "text", x, y, text: l, font: "book", size, color: INK, align: "left" });
      at += l.length;
      if (plain.text[at] === " ") at++;
    });
    if (small) put(d, small, W / 2, ys[n + 1], RED, "center");
    return "#ffffff";
  }),
};

/** When it is, in months or as the one number in it (NaN: can't tell). */
function timeOf(name: string): number {
  const year = /(\d{4})\s*년/.exec(name);
  const [month, quarter] = [/(\d{1,2})\s*월/, /([1-4])\s*분기/].map((r) => Number(r.exec(name)?.[1] ?? NaN));
  const day = Number(/(\d{1,2})\s*일/.exec(name)?.[1] ?? 1);
  const inYear = !Number.isNaN(month) ? month + (day - 1) / 31 : !Number.isNaN(quarter) ? quarter * 3 - 2 : 1;
  if (year) return Number(year[1]) * 12 + inYear;
  if (!Number.isNaN(month)) return inYear;
  const all = name.match(/\d+(\.\d+)?/g) ?? [];
  return all.length === 1 ? Number(all[0]) : NaN;
}

const weekday = (s: { year: number; month: number; day: number }) => new Date(Date.UTC(s.year, s.month - 1, s.day)).getUTCDay();

/** A light ground in the color. */
function mix(hex: string): string {
  const part = (i: number) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.28 + 255 * 0.72);
  return `#${[1, 3, 5].map((i) => part(i).toString(16).padStart(2, "0")).join("")}`;
}

/** The sentence as shown, and where the [ ] parts are in it. */
function unmarkedWith(text: string): { text: string; marks: [number, number][] } {
  const marks: [number, number][] = [];
  let out = "";
  let from = -1;
  for (const ch of text) {
    if (ch === "[") from = out.length;
    else if (ch === "]") {
      if (from >= 0 && out.length > from) marks.push([from, out.length]);
      from = -1;
    } else if (!(ch === " " && (out === "" || out.endsWith(" ")))) out += ch;
  }
  return { text: out.trimEnd(), marks };
}

/** The cover in this look. Throws `TooLong` when it doesn't fit at this scale. */
export function drawScene(look: SceneLook, card: Cover, tone: Tone, measure: Measure, scale: number): Layout {
  if (!card.scene) throw new TooLong();
  const shapes: Shape[] = [];
  const back = DRAW[look]({ w: writer(shapes, measure, scale), shapes, measure, scale, tone, card }, card.scene);
  return { height: W, back, shapes, problem: null };
}

/** Kept for a run whose owner wants the plain cover. */
export const PLAIN_COVER = "기본";
const MAX_USED = 500;

/** The look a run's cover got from the app, and the one it has now (the owner may have picked another). */
export interface Kept {
  first: SceneLook;
  now: SceneLook | typeof PLAIN_COVER;
}
export type Used = Readonly<Record<string, Kept>>;

/** Run → its cover's look, as this browser kept it (anything may be there). */
export function readUsed(kept: string | null): Used {
  const known = (name: unknown): name is SceneLook => SCENES.some((l) => l.name === name);
  try {
    const all: unknown = JSON.parse(kept ?? "{}");
    if (!all || typeof all !== "object") return {};
    const good = Object.entries(all as Record<string, Partial<Kept> | null>).flatMap(([run, k]): [string, Kept][] =>
      /^\d{1,12}$/.test(run) && known(k?.first) && (known(k.now) || k.now === PLAIN_COVER) ? [[run, { first: k.first, now: k.now }]] : [],
    );
    return Object.fromEntries(good.sort(([a], [b]) => Number(b) - Number(a)).slice(0, MAX_USED));
  } catch {
    return {};
  }
}

/** The look of a run's cover: the one it has, while that still fits, else the one of these its earlier runs haven't used for
 * the longest (null: none fits). `plain`: whether the plain cover fits. */
export function pickLook(run: number, fits: readonly SceneLook[], used: Used, plain = true): Kept | null {
  const had = used[run];
  if (had && fits.includes(had.first) && (had.now === PLAIN_COVER ? plain : fits.includes(had.now))) return had;
  if (!fits.length) return null;
  const last = (l: SceneLook) => Math.max(-1, ...Object.entries(used).flatMap(([r, k]) => (k.now === l && Number(r) < run ? [Number(r)] : [])));
  const from = Number.isSafeInteger(run) && run > 0 ? run % fits.length : 0;
  const turned = [...fits.slice(from), ...fits.slice(0, from)]; // among those never used, not always the first
  const first = turned.reduce((a, b) => (last(b) < last(a) ? b : a));
  return { first, now: first };
}
