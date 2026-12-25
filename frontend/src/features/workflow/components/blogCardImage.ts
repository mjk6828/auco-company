import { HILL, SCENES, thing, type Stroke } from "../model/cardArt";
import { CARD_WIDTH, type Card, type CardFont, type Layout, type Measure } from "../model/blogCard";

/** The letters of the app as the canvas needs them. Hangul comes in slices, so the ones for this text are fetched first. */
export interface CardFonts {
  css: (font: CardFont, size: number) => string;
  measure: Measure;
  /** false: the app's letters didn't come, so the browser's own are used. */
  ours: boolean;
}

const WAIT = 8000;

export async function loadCardFonts(text: string): Promise<CardFonts> {
  const display = getComputedStyle(document.documentElement).getPropertyValue("--font-jua").trim() || "sans-serif";
  const body = getComputedStyle(document.body).fontFamily || "sans-serif";
  const css = (font: CardFont, size: number) =>
    font === "display" ? `400 ${size}px ${display}, ${body}` : `${font === "bold" ? 700 : 400} ${size}px ${body}`;
  const wanted = (["display", "body", "bold"] as const).map((f) => document.fonts.load(css(f, 40), `${text}0123456789`));
  const got = await Promise.race([
    Promise.all(wanted).catch(() => []),
    new Promise<FontFace[][]>((r) => setTimeout(() => r([]), WAIT)),
  ]);
  const pen = document.createElement("canvas").getContext("2d");
  return {
    css,
    ours: got.length > 0 && got.every((faces) => faces.length > 0),
    measure: (t, font, size) => {
      if (!pen) return Infinity;
      pen.font = css(font, size);
      return pen.measureText(t).width;
    },
  };
}

const INK = "#3d3a50";

function stroke(pen: CanvasRenderingContext2D, s: Stroke) {
  const path = new Path2D(s.d);
  if (s.fill) {
    pen.fillStyle = s.fill;
    pen.fill(path);
  }
  if (s.line === "") return;
  pen.strokeStyle = s.line ?? INK;
  pen.lineWidth = s.width ?? 7;
  pen.stroke(path);
}

/** Draws the card (letters only: nothing of the card is read as HTML, SVG or an address). */
export function drawCard(canvas: HTMLCanvasElement, layout: Extract<Layout, { problem: null }>, fonts: CardFonts) {
  canvas.width = CARD_WIDTH;
  canvas.height = layout.height;
  const pen = canvas.getContext("2d");
  if (!pen) return;
  pen.lineJoin = "round";
  pen.lineCap = "round";
  pen.textBaseline = "middle";
  pen.fillStyle = layout.back;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  for (const s of layout.shapes) {
    if (s.kind === "art") {
      pen.save();
      pen.translate(0, s.y);
      stroke(pen, HILL);
      for (const [name, x, y, scale] of SCENES[s.art]) {
        pen.save();
        pen.translate(x, y);
        pen.scale(scale, scale);
        for (const part of thing(name)) stroke(pen, part);
        pen.restore();
      }
      pen.restore();
    } else if (s.kind === "box") {
      pen.beginPath();
      // the line is drawn inside, so boxes are as wide as they say
      const edge = s.line ? 2 : 0;
      pen.roundRect(s.x + edge, s.y + edge, Math.max(0, s.w - edge * 2), s.h - edge * 2, Math.max(0, s.r - edge));
      pen.fillStyle = s.fill;
      pen.fill();
      if (s.line) {
        pen.strokeStyle = s.line;
        pen.lineWidth = 4;
        pen.stroke();
      }
    } else {
      pen.font = fonts.css(s.font, s.size);
      pen.fillStyle = s.color;
      pen.textAlign = s.align;
      pen.fillText(s.text, s.x, s.y);
    }
  }
}

/** The picture as a PNG file. */
export function cardPng(layout: Layout, fonts: CardFonts): Promise<Blob> {
  return new Promise((done, fail) => {
    if (layout.problem !== null) return fail(new Error(layout.problem));
    const canvas = document.createElement("canvas");
    drawCard(canvas, layout, fonts);
    canvas.toBlob((b) => (b ? done(b) : fail(new Error("그림을 만들지 못했어요"))), "image/png");
  });
}

/** All the letters the cards may need. */
export function lettersOf(cards: Card[]): string {
  return [...new Set(JSON.stringify(cards) + `모두 "네" 하나라도 "아니요"`)].join("");
}
