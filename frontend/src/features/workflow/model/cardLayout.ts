/** 📊 where every shape of a 🎨 card goes (docs/specs/2026-12-27-data-cards.md): plain boxes and letters, the numbers first. */

import { TONES, type Bar, type Card, type Cell, type Look, type Tone } from "./blogCard";

export const CARD_WIDTH = 1080;
export const MIN_TEXT = 26;

export type CardFont = "heavy" | "bold" | "body";
/** The width of the text in px. */
export type Measure = (text: string, font: CardFont, size: number) => number;
type Align = "left" | "center" | "right";

export type Shape =
  | { kind: "box"; x: number; y: number; w: number; h: number; fill: string }
  /** `y`: the middle of the line. */
  | { kind: "text"; x: number; y: number; text: string; font: CardFont; size: number; color: string; align: Align };

export type Layout = { height: number; back: string; shapes: Shape[]; problem: null } | { problem: string };

/** The app's own words on a card (their letters must be fetched too). */
const YES = "모두 “네”라면";
const NO = "하나라도 “아니요”라면";
const FROM = "출처: ";
const RANGE = "막대는 값의 범위를 나타내요.";
export const FIXED_WORDS = `${YES}${NO}${FROM}${RANGE}0123456789–`;

export const INK = "#1d2733";
export const SOFT = "#5c6872";
const LINE = "#dde4e7";
const WHITE = "#ffffff";
/** On a dark ground: the big words, small words and lines. */
export const GOLD = "#ffd15c";
export const PALE = "#dbe5e7";
const FAINT = "#ffffff50";
/** Up and down as our market pages show them: on white and on a dark ground. */
export const UP = "#c4442f";
export const DOWN = "#1565b8";
export const UP_DARK = "#ffb3a3";
export const DOWN_DARK = "#a9d4ff";

/** The color of words that start with ▲ or ▼. */
function moving(text: string, plain: string, dark = false): string {
  if (/^\s*▲/.test(text)) return dark ? UP_DARK : UP;
  if (/^\s*▼/.test(text)) return dark ? DOWN_DARK : DOWN;
  return plain;
}

class TooLong extends Error {}
const TOO_LONG = "글이 너무 길어 다 들어가지 않아요";

/** The text in lines no wider than fits: at spaces, inside a word only when the word alone is too wide. */
function wrap(text: string, fits: (s: string) => boolean): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && fits(`${line} ${word}`)) {
      line = `${line} ${word}`;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const ch of fits(word) ? [word] : Array.from(word)) {
      if (line && !fits(line + ch)) {
        lines.push(line);
        line = "";
      }
      line += ch;
    }
  }
  return line ? [...lines, line] : lines;
}

/** `loose` in the same number of lines, but as even as can be: no last word alone on its line. */
function even(loose: string[], text: string, width: number, wide: (s: string) => number): string[] {
  if (loose.length < 2) return loose;
  const word = Math.max(...text.split(" ").map(wide));
  for (let w = Math.max(word, Math.ceil(width / 2)); w < width; w += 16) {
    const lines = wrap(text, (t) => wide(t) <= w);
    if (lines.length === loose.length) return lines;
  }
  return loose;
}

interface Fitted {
  font: CardFont;
  size: number;
  lines: string[];
  height: number;
}

/** Puts words and boxes into `shapes`. */
function writer(shapes: Shape[], measure: Measure, scale: number) {
  const fit = (text: string, font: CardFont, size: number, width: number, maxLines: number): Fitted => {
    for (let s = Math.max(MIN_TEXT, Math.round((size * scale) / 2) * 2); s >= MIN_TEXT; s -= 2) {
      const wide = (t: string) => measure(t, font, s);
      const lines = wrap(text, (t) => wide(t) <= width);
      // a word cut in two is the last resort: smaller letters first
      const cut = text.split(" ").some((w) => wide(w) > width);
      if (lines.length <= maxLines && !(cut && s > MIN_TEXT))
        return { font, size: s, lines: font === "heavy" && !cut ? even(lines, text, width, wide) : lines, height: lines.length * s * 1.3 };
    }
    throw new TooLong();
  };
  /** Its top at `top`. */
  const put = (f: Fitted, x: number, top: number, color: string, align: Align = "left") =>
    f.lines.forEach((text, i) =>
      shapes.push({ kind: "text", x, y: top + (i + 0.5) * f.size * 1.3, text, font: f.font, size: f.size, color, align }),
    );
  const box = (x: number, y: number, w: number, h: number, fill: string) => shapes.push({ kind: "box", x, y, w, h, fill });
  return { fit, put, box };
}
type Writer = ReturnType<typeof writer>;

/** Numbers side by side, four of them two by two. `sizes`: of the name, the value and the note. */
function gridOf(cells: Cell[], w: Writer, width: number, sizes: [number, number, number]) {
  const across = cells.length === 4 ? 2 : cells.length;
  const cw = width / across;
  const pad = 30;
  const made = cells.map((c) => ({
    name: w.fit(c.name, "body", sizes[0], cw - pad * 2, 2),
    value: w.fit(c.value, "heavy", sizes[1], cw - pad * 2, 1),
    note: c.note ? w.fit(c.note, "body", sizes[2], cw - pad * 2, 3) : null,
  }));
  // names and values stand in line across the row
  const most = (of: (m: (typeof made)[number]) => number) => Math.max(...made.map(of));
  const nameH = most((m) => m.name.height);
  const valueH = most((m) => m.value.height);
  const row = pad * 2 + nameH + 4 + valueH + most((m) => (m.note ? m.note.height + 4 : 0));
  const rows = cells.length / across;
  return {
    height: row * rows,
    draw(x: number, y: number, colors: { name: string; value: string; line: string; dark: boolean }) {
      made.forEach((m, i) => {
        const left = x + (i % across) * cw + pad;
        const top = y + Math.floor(i / across) * row + pad;
        w.put(m.name, left, top, colors.name);
        w.put(m.value, left, top + nameH + 4, moving(cells[i].value, colors.value, colors.dark));
        if (m.note) w.put(m.note, left, top + nameH + valueH + 8, colors.name);
      });
      for (let c = 1; c < across; c++) w.box(x + c * cw - 1, y, 2, row * rows, colors.line);
      for (let r = 1; r < rows; r++) w.box(x, y + r * row - 1, width, 2, colors.line);
    },
  };
}

/** Where every shape of the card goes. A text that is too long gets smaller and wraps; when it still doesn't fit the card
 * is refused, never cut. */
export function layoutCard(card: Card, look: Look, measure: Measure): Layout {
  const tone = TONES[look.tone];
  // a cover has one size: all of it gets smaller together until it fits
  for (const scale of card.kind === "cover" ? [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4] : [1]) {
    try {
      return card.kind === "cover" ? cover(card, tone, look.form, measure, scale) : sheet(card, tone, measure);
    } catch (e) {
      if (!(e instanceof TooLong)) throw e;
    }
  }
  return { problem: TOO_LONG };
}

/** The square picture a post starts with: the title on top, the numbers at the foot. Without numbers the title stands at the foot. */
function cover(card: Extract<Card, { kind: "cover" }>, tone: Tone, form: number, measure: Measure, scale: number): Layout {
  const shapes: Shape[] = [];
  const w = writer(shapes, measure, scale);
  const W = CARD_WIDTH;
  const pad = 76;
  const inner = W - pad * 2;
  const head = form === 1 ? { small: tone.deep, title: INK, big: tone.deep } : { small: PALE, title: WHITE, big: GOLD };
  const foot = form === 0 ? { small: PALE, value: WHITE, line: FAINT, dark: true } : { small: SOFT, value: INK, line: form === 1 ? "#c6d0d4" : LINE, dark: false };

  const top = card.top ? w.fit(card.top, "bold", 34, inner, 1) : null;
  const title = w.fit(card.title, "heavy", card.big ? 80 : 104, inner, 3);
  const big = card.big ? w.fit(card.big, "heavy", 128, inner, 1) : null;
  const bottom = card.bottom ? w.fit(card.bottom, "body", 32, inner, 2) : null;
  const grid = card.cells.length ? gridOf(card.cells, w, inner, [30, 66, 26]) : null;

  const footTop = W - pad - (bottom ? bottom.height : 0);
  const gridTop = grid ? footTop - (bottom ? 36 : 0) - grid.height : footTop;
  const words = title.height + (big ? big.height : 0);
  let y = pad;
  const split = gridTop - (grid ? 48 : bottom ? 40 : -pad);
  if (form === 2) w.box(0, 0, W, split, tone.dark);
  if (top) {
    w.put(top, pad, y, head.small);
    y += top.height + 22;
  }
  w.box(pad, y, 84, 8, head.big);
  y += 8 + 26;
  const end = (form === 2 ? split : gridTop) - (grid || bottom || form === 2 ? 40 : 0);
  if (y + words > end) throw new TooLong();
  if (!grid) y = end - words;
  w.put(title, pad, y, head.title);
  if (big) w.put(big, pad, y + title.height, head.big);
  if (grid) {
    if (form) w.box(pad, gridTop, inner, grid.height, WHITE);
    // the frame, inside the grid's edge
    for (const [x, t, bw, bh] of [[pad, gridTop, inner, 2], [pad, gridTop + grid.height - 2, inner, 2], [pad, gridTop, 2, grid.height], [W - pad - 2, gridTop, 2, grid.height]])
      w.box(x, t, bw, bh, foot.line);
    grid.draw(pad, gridTop, { name: foot.small, value: foot.value, line: foot.line, dark: foot.dark });
  }
  if (bottom) w.put(bottom, pad, footTop, foot.small);
  return { height: W, back: form === 0 ? tone.dark : tone.back, shapes, problem: null };
}

/** The other cards: a title, a white panel under a line, and where it comes from. */
function sheet(card: Exclude<Card, { kind: "cover" }>, tone: Tone, measure: Measure): Layout {
  const shapes: Shape[] = [];
  const w = writer(shapes, measure, 1);
  const pad = 60;
  const inner = CARD_WIDTH - pad * 2;
  let y = 56;
  if (card.top) {
    const top = w.fit(card.top, "bold", 28, inner, 1);
    w.put(top, pad, y, tone.deep);
    y += top.height + 6;
  }
  const title = w.fit(card.title, "heavy", 52, inner, 2);
  w.put(title, pad, y, INK);
  y += title.height + 28;
  w.box(pad, y, inner, 6, tone.deep);
  y += 6;

  if (card.kind === "table") y = table(card.head, card.rows, tone, w, measure, pad, y, inner);
  else if (card.kind === "bars") y = card.bars.some((b) => b.from < 0 || b.from !== b.to) ? columnsOf(card.bars, w, pad, y, inner) : rowsOf(card.bars, tone, w, measure, pad, y, inner);
  else if (card.kind === "numbers") {
    const grid = gridOf(card.cells, w, inner, [28, 60, 26]);
    w.box(pad, y, inner, grid.height, WHITE);
    grid.draw(pad, y, { name: SOFT, value: INK, line: LINE, dark: false });
    y += grid.height;
  } else {
    card.items.forEach((item, i) => {
      const t = w.fit(item, "bold", 36, inner - 150, 2);
      const h = Math.max(108, t.height + 48);
      w.box(pad, y, inner, h, WHITE);
      if (i) w.box(pad, y, inner, 2, LINE);
      w.put(w.fit(String(i + 1), "heavy", 44, 60, 1), pad + 62, y + (h - 44 * 1.3) / 2, tone.deep, "center");
      w.put(t, pad + 120, y + (h - t.height) / 2, INK);
      y += h;
    });
    y += 24;
    const half = inner / 2;
    const ends = [card.all, card.otherwise].map((t) => w.fit(t, "heavy", 54, half - 72, 2));
    const names = [YES, NO].map((t) => w.fit(t, "body", 28, half - 72, 1));
    const h = 28 + names[0].height + 8 + Math.max(...ends.map((e) => e.height)) + 32;
    ends.forEach((e, i) => {
      w.box(pad + i * half, y, half, h, i ? WHITE : tone.dark);
      w.put(names[i], pad + i * half + 36, y + 28, i ? SOFT : PALE);
      w.put(e, pad + i * half + 36, y + 36 + names[i].height, i ? INK : WHITE);
    });
    y += h;
  }
  const source = w.fit(card.source.startsWith("출처") ? card.source : FROM + card.source, "body", MIN_TEXT, inner, 3);
  w.put(source, pad, y + 24, SOFT);
  return { height: Math.ceil(y + 24 + source.height + 40), back: tone.back, shapes, problem: null };
}

/** Bars from 0 to the right, to scale. Gives where they end. */
function rowsOf(bars: Bar[], tone: Tone, w: Writer, measure: Measure, x: number, top: number, width: number): number {
  const row = 132;
  const pad = 34;
  w.box(x, top, width, bars.length * row + 20, WHITE);
  const labels = bars.map((b) => w.fit(b.label, "heavy", 40, 330, 1));
  const longest = width - pad * 2 - 20 - Math.max(...labels.map((l) => measure(l.lines[0], l.font, l.size)));
  const most = Math.max(...bars.map((b) => b.to));
  bars.forEach((b, i) => {
    const y = top + 10 + i * row;
    if (i) w.box(x + pad, y, width - pad * 2, 2, LINE);
    w.put(w.fit(b.name, "bold", 30, width - pad * 2, 1), x + pad, y + 18, INK);
    // from 0 and to scale; a bar too short to see still gets a sliver unless it is 0
    const long = b.to === 0 ? 0 : Math.max(6, (b.to / most) * longest);
    if (long) w.box(x + pad, y + 68, long, 40, tone.deep);
    w.put(labels[i], x + pad + (long ? long + 20 : 0), y + 88 - labels[i].height / 2, moving(b.label, INK));
  });
  return top + bars.length * row + 20;
}

/** Columns up and down from a line at 0, to scale; a range hangs where it is. Gives where they end. */
function columnsOf(bars: Bar[], w: Writer, x: number, top: number, width: number): number {
  const pad = 30;
  const plot = 330;
  const left = pad + 34; // the 0 stands before the columns
  const cw = (width - left - pad) / bars.length;
  const high = Math.max(0, ...bars.map((b) => b.to));
  const low = Math.min(0, ...bars.map((b) => b.from));
  const labels = bars.map((b) => w.fit(b.label, "heavy", 40, cw - 16, 2));
  const names = bars.map((b) => w.fit(b.name, "bold", 30, cw - 16, 2));
  const room = Math.max(...labels.map((l) => l.height)) + 10;
  const nameH = Math.max(...names.map((n) => n.height));
  const range = bars.some((b) => b.from !== b.to) ? w.fit(RANGE, "body", MIN_TEXT, width - pad * 2, 1) : null;
  const start = top + 28 + (high > 0 ? room : 0);
  const at = (v: number) => start + ((high - v) / (high - low)) * plot;
  const under = start + plot + (low < 0 ? room : 0) + 24;
  const end = under + nameH + (range ? range.height + 14 : 0) + 28;
  w.box(x, top, width, end - top, WHITE);
  const thick = Math.min(170, cw * 0.6);
  bars.forEach((b, i) => {
    const mid = x + left + (i + 0.5) * cw;
    const down = b.to <= 0 && b.from < 0;
    // a point is drawn from 0, a range between its ends
    const [from, to] = b.from === b.to ? [Math.min(0, b.from), Math.max(0, b.to)] : [b.from, b.to];
    const h = Math.max(from === to ? 0 : 6, at(from) - at(to));
    const y = down ? at(to) : at(from) - h;
    // a range over 0 goes both ways, so it has neither color
    const color = b.from < 0 && b.to > 0 ? SOFT : down ? DOWN : b.to > 0 ? UP : SOFT;
    if (h) w.box(mid - thick / 2, y, thick, h, color);
    w.put(labels[i], mid, down ? y + h + 6 : y - labels[i].height - 4, color, "center");
    w.put(names[i], mid, under, INK, "center");
  });
  w.box(x + pad, at(0) - 1, width - pad * 2, 3, SOFT);
  w.put(w.fit("0", "body", MIN_TEXT, 30, 1), x + pad, at(0) - 36, SOFT);
  if (range) w.put(range, x + width / 2, under + nameH + 14, SOFT, "center");
  return end;
}

/** The rows under their head. One line in each cell when they fit side by side, else as many as three. Gives where it ends. */
function table(head: string[], rows: string[][], tone: Tone, w: Writer, measure: Measure, x: number, top: number, width: number): number {
  const gap = 22;
  const room = width - gap * 2 * head.length;
  const last = head.length - 1;
  const fontOf = (r: number, c: number): CardFont => (r < 0 ? "bold" : c === 0 ? "bold" : c === last ? "heavy" : "body");
  const all = [head, ...rows];
  /** The width each column wants, as a whole or for its longest word. */
  const wants = (size: number, part: (s: string) => string[]) =>
    head.map((_, c) => Math.ceil(Math.max(...all.flatMap((row, r) => part(row[c]).map((s) => measure(s, fontOf(r - 1, c), size))))) + 1);
  const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
  let size = 32;
  while (size > MIN_TEXT && sum(wants(size, (s) => [s])) > room) size -= 2;
  let widths = wants(size, (s) => [s]);
  if (sum(widths) > room) {
    const least = wants(size, (s) => s.split(" "));
    const spare = room - sum(least);
    if (spare < 0) throw new TooLong();
    const more = widths.map((n, i) => n - least[i]);
    widths = least.map((n, i) => n + (spare * more[i]) / sum(more));
  } else widths = widths.map((n) => n + (room - sum(widths)) / head.length);
  // a last column of numbers stands to the right
  const right = rows.every((row) => /\d|^–$/.test(row[last]));
  let y = top;
  all.forEach((row, r) => {
    const cells = row.map((c, i) => w.fit(c, fontOf(r - 1, i), size, widths[i], 3));
    const h = Math.max(...cells.map((c) => c.height)) + (r ? 40 : 32);
    w.box(x, y, width, h, r ? WHITE : tone.dark);
    if (r > 1) w.box(x, y, width, 2, LINE);
    let left = x;
    cells.forEach((c, i) => {
      const toRight = right && i === last;
      w.put(c, toRight ? left + gap + widths[i] : left + gap, y + (h - c.height) / 2, r ? moving(row[i], INK) : WHITE, toRight ? "right" : "left");
      left += widths[i] + gap * 2;
    });
    y += h;
  });
  return y;
}
