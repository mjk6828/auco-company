/** Puts words and forms on a 🎨 card: used by `cardLayout.ts` and `coverScenes.ts`. */

export const MIN_TEXT = 26;

/** The app's own letters, two handwritings, a round note hand and a book. */
export type CardFont = "heavy" | "bold" | "body" | "hand" | "pen" | "note" | "book";
/** The width of the text in px. */
export type Measure = (text: string, font: CardFont, size: number) => number;
export type Align = "left" | "center" | "right";

/** `turn`: turned by so many degrees around a point. */
export interface Turn {
  deg: number;
  x: number;
  y: number;
}
export type Shape =
  /** `round`: of the corners. `to`: the fill runs down to this color. `shade`: a soft shadow under it. */
  | { kind: "box"; x: number; y: number; w: number; h: number; fill: string; round?: number; to?: string; shade?: boolean; turn?: Turn }
  /** `y`: the middle of the line. */
  | { kind: "text"; x: number; y: number; text: string; font: CardFont; size: number; color: string; align: Align; turn?: Turn }
  /** A line or a drawn form; `d` is made by our code only. */
  | { kind: "path"; d: string; stroke?: string; width?: number; fill?: string; turn?: Turn };

export class TooLong extends Error {}
export const TOO_LONG = "글이 너무 길어 다 들어가지 않아요";

/** The text in lines no wider than fits: at spaces, inside a word only when the word alone is too wide. */
export function wrap(text: string, fits: (s: string) => boolean): string[] {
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
export function even(loose: string[], text: string, width: number, wide: (s: string) => number): string[] {
  if (loose.length < 2) return loose;
  const word = Math.max(...text.split(" ").map(wide));
  for (let w = Math.max(word, Math.ceil(width / 2)); w < width; w += 16) {
    const lines = wrap(text, (t) => wide(t) <= w);
    if (lines.length === loose.length) return lines;
  }
  return loose;
}

export interface Fitted {
  font: CardFont;
  size: number;
  lines: string[];
  height: number;
}

/** Puts words and boxes into `shapes`. */
export function writer(shapes: Shape[], measure: Measure, scale: number) {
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
export type Writer = ReturnType<typeof writer>;
