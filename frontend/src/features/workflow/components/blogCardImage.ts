import { CARD_WIDTH, FIXED_WORDS, type CardFont, type Layout, type Measure } from "../model/cardLayout";

/** The letters of the app as the canvas needs them. Hangul comes in slices, so the ones for this text are fetched first. */
export interface CardFonts {
  css: (font: CardFont, size: number) => string;
  measure: Measure;
  /** false: the app's letters didn't come, so the browser's own are used. */
  ours: boolean;
}

const WAIT = 8000;

export async function loadCardFonts(text: string): Promise<CardFonts> {
  const body = getComputedStyle(document.body).fontFamily || "sans-serif";
  const css = (font: CardFont, size: number) =>
    `${{ heavy: 800, bold: 700, body: 400 }[font]} ${size}px ${body}`;
  const letters = [...new Set(`${text}${FIXED_WORDS}`)].join("");
  const wanted = (["heavy", "body", "bold"] as const).map((f) => document.fonts.load(css(f, 40), letters));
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

/** Draws the card (letters only: nothing of the card is read as HTML, SVG or an address). */
export function drawCard(canvas: HTMLCanvasElement, layout: Extract<Layout, { problem: null }>, fonts: CardFonts) {
  canvas.width = CARD_WIDTH;
  canvas.height = layout.height;
  const pen = canvas.getContext("2d");
  if (!pen) return;
  pen.textBaseline = "middle";
  pen.fillStyle = layout.back;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  for (const s of layout.shapes) {
    if (s.kind === "box") {
      pen.fillStyle = s.fill;
      pen.fillRect(s.x, s.y, s.w, s.h);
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
