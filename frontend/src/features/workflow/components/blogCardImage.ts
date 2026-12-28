import { CARD_WIDTH, FIXED_WORDS, SCENE_WORDS, type CardFont, type Layout, type Measure, type Shape } from "../model/cardLayout";

/** The letters of the app as the canvas needs them. Hangul comes in slices, so the ones for this text are fetched first. */
export interface CardFonts {
  css: (font: CardFont, size: number) => string;
  measure: Measure;
  /** false: the app's letters didn't come, so the browser's own are used. */
  ours: boolean;
}

const WAIT = 8000;

/** `scenes`: some cover is written by hand, so those letters are needed too. */
export async function loadCardFonts(text: string, scenes = false): Promise<CardFonts> {
  const body = getComputedStyle(document.body).fontFamily || "sans-serif";
  const own = scenes ? (await import("./coverFonts").catch(() => null))?.COVER_FONTS : null;
  const css = (font: CardFont, size: number) =>
    font === "heavy" || font === "bold" || font === "body"
      ? `${{ heavy: 800, bold: 700, body: 400 }[font]} ${size}px ${body}`
      : `${own?.[font].weight ?? 700} ${size}px ${own ? `${own[font].family}, ` : ""}${body}`;
  const letters = [...new Set(`${text}${FIXED_WORDS}${scenes ? SCENE_WORDS : ""}`)].join("");
  const wanted = (["heavy", "body", "bold", ...(scenes ? (["hand", "pen", "note", "book"] as const) : [])] as const).map((f) => document.fonts.load(css(f, 40), letters));
  const got = await Promise.race([
    Promise.all(wanted).catch(() => []),
    new Promise<FontFace[][]>((r) => setTimeout(() => r([]), WAIT)),
  ]);
  const pen = document.createElement("canvas").getContext("2d");
  return {
    css,
    ours: (!scenes || !!own) && got.length > 0 && got.every((faces) => faces.length > 0),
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
    pen.save();
    if (s.turn) {
      pen.translate(s.turn.x, s.turn.y);
      pen.rotate((s.turn.deg * Math.PI) / 180);
      pen.translate(-s.turn.x, -s.turn.y);
    }
    drawShape(pen, s, fonts);
    pen.restore();
  }
}

function drawShape(pen: CanvasRenderingContext2D, s: Shape, fonts: CardFonts) {
  if (s.kind === "text") {
    pen.font = fonts.css(s.font, s.size);
    pen.fillStyle = s.color;
    pen.textAlign = s.align;
    pen.fillText(s.text, s.x, s.y);
  } else if (s.kind === "path") {
    const path = new Path2D(s.d);
    if (s.fill) {
      pen.fillStyle = s.fill;
      pen.fill(path);
    }
    if (s.stroke) {
      pen.strokeStyle = s.stroke;
      pen.lineWidth = s.width ?? 4;
      pen.lineCap = pen.lineJoin = "round";
      pen.stroke(path);
    }
  } else {
    pen.fillStyle = s.fill;
    if (s.to) {
      const down = pen.createLinearGradient(0, s.y, 0, s.y + s.h);
      down.addColorStop(0, s.fill);
      down.addColorStop(1, s.to);
      pen.fillStyle = down;
    }
    if (s.shade) {
      pen.shadowColor = "rgba(0, 0, 0, 0.2)";
      pen.shadowBlur = 26;
      pen.shadowOffsetY = 10;
    }
    if (!s.round) return pen.fillRect(s.x, s.y, s.w, s.h);
    pen.beginPath();
    pen.roundRect(s.x, s.y, s.w, s.h, s.round);
    pen.fill();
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
