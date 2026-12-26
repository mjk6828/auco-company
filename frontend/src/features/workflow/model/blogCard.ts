/** 🎨 블로그 그림 카드 (docs/specs/2026-12-25-blog-look.md). An agent writes only the words and numbers of a card (a
 * ```카드 block in the 본문); the app reads them here and says where each shape goes. The text is untrusted: it is only
 * ever drawn as letters on a canvas, and what doesn't fit the few known forms is refused with a reason. */

import { SCENES, SIZES, type ThingName } from "./cardArt";

export const MAX_CARDS = 4;
export const MAX_CARD_LINES = 20;
export const MAX_CARD_CHARS = 1000;

export const ART_NAMES = ["돈", "집", "가게", "달력", "서류", "지구", "반도체", "로켓", "자동차", "병원", "스마트폰", "AI", "그래프", "은행", "기본"] as const;
export type ArtName = (typeof ART_NAMES)[number];

interface Common {
  /** Small words over the title ("" none). */
  top: string;
  title: string;
  /** Under the picture in the post, and what the picture says to a screen reader. */
  caption: string;
}
export type Card =
  | (Common & { kind: "cover"; big: string; bottom: string; art: ArtName })
  | (Common & { kind: "bars"; bars: { name: string; value: number; label: string }[]; source: string })
  | (Common & { kind: "conditions"; items: string[]; all: string; otherwise: string; source: string });

export type ReadCard = { card: Card; problem: null } | { card: null; problem: string };

const no = (problem: string): ReadCard => ({ card: null, problem });

/** The words as drawn: no markdown marks, no control or direction characters, single spaces. */
function clean(s: string): string {
  return s
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const FIELD_NAMES = ["모양", "위", "제목", "크게", "아래", "그림", "설명", "출처", "모두", "아니면"];
const ITEM = /^\s*[-*•]\s*(.*)$/;

/** "이름: 값" with a name we know. */
function fieldOf(line: string): { name: string; value: string } | null {
  const m = /^\s*([^:：]{1,10}?)\s*[:：](.*)$/.exec(line);
  const name = m && clean(m[1]);
  return name && FIELD_NAMES.includes(name) ? { name, value: clean(m[2]) } : null;
}

/** Whether the line can be one of a card (where a card that was never closed ends). */
export function isCardLine(line: string): boolean {
  return ITEM.test(line) || fieldOf(line) !== null;
}

/** The lines between ```카드 and ``` as a card, or why it can't be drawn. */
export function readCard(lines: string[]): ReadCard {
  if (lines.length > MAX_CARD_LINES || lines.reduce((n, l) => n + l.length, 0) > MAX_CARD_CHARS) return no("내용이 너무 길어요");
  const fields = new Map<string, string>();
  const items: string[] = [];
  let more: ((words: string) => void) | null = null; // a line without a name goes on with the one before it
  for (const line of lines) {
    if (!clean(line)) continue;
    const f = fieldOf(line);
    const item = f ? null : ITEM.exec(line);
    if (f) {
      if (fields.has(f.name)) return no(`'${f.name}'이 두 번 나와요`);
      fields.set(f.name, f.value);
      more = (w) => fields.set(f.name, `${fields.get(f.name)} ${w}`.trim());
    } else if (item) {
      const at = items.push(clean(item[1])) - 1;
      more = (w) => (items[at] = `${items[at]} ${w}`.trim());
    } else if (more) more(clean(line));
    else return no("알 수 없는 줄이 있어요");
  }
  if (items.some((i) => !i)) return no("빈 항목이 있어요");
  const get = (n: string) => fields.get(n) ?? "";
  const title = get("제목");
  if (!title) return no("제목이 없어요");
  const common = { top: get("위"), title, caption: get("설명") || title };
  const source = get("출처");
  switch (get("모양")) {
    case "표지": {
      const art = ART_NAMES.find((a) => a === get("그림")) ?? "기본";
      return { card: { ...common, kind: "cover", big: get("크게"), bottom: get("아래"), art }, problem: null };
    }
    case "막대": {
      if (items.length < 2 || items.length > 5) return no("막대는 2~5개여야 해요");
      const bars = items.map((i) => {
        const [name, value = "", ...label] = i.split("|").map((c) => c.trim());
        const digits = value.replace(/,/g, "");
        return { name, value: /^\d{1,15}(\.\d{1,6})?$/.test(digits) ? Number(digits) : NaN, label: label.join(" ") || value };
      });
      if (bars.some((b) => Number.isNaN(b.value))) return no("막대의 숫자가 이상해요");
      if (bars.some((b) => !b.name)) return no("막대의 이름이 없어요");
      if (bars.every((b) => b.value === 0)) return no("막대의 숫자가 모두 0이에요");
      if (!source) return no("출처가 없어요");
      return { card: { ...common, kind: "bars", bars, source }, problem: null };
    }
    case "조건": {
      if (items.length < 2 || items.length > 4) return no("조건은 2~4개여야 해요");
      if (!get("모두") || !get("아니면")) return no("'모두'나 '아니면'이 없어요");
      if (!source) return no("출처가 없어요");
      return {
        card: { ...common, kind: "conditions", items, all: get("모두"), otherwise: get("아니면"), source },
        problem: null,
      };
    }
    default:
      return no(get("모양") ? "모르는 모양이에요" : "모양이 없어요");
  }
}

/** Everything the picture says, for a screen reader. */
export function cardWords(card: Card): string {
  const head = [card.caption, card.top, card.title];
  const rest =
    card.kind === "cover"
      ? [card.big, card.bottom]
      : card.kind === "bars"
        ? [...card.bars.map((b) => `${b.name} ${b.label}`), card.source]
        : [...card.items, `모두 맞으면 ${card.all}`, `아니면 ${card.otherwise}`, card.source];
  return [...new Set([...head, ...rest])].filter(Boolean).join(", ");
}

// ---------- 숫자 대조 ----------

const UNITS: Record<string, number> = { 조: 1e12, 억: 1e8, 천만: 1e7, 백만: 1e6, 만: 1e4, 천: 1e3, 백: 100 };

/** The numbers in the words, "1만700원" and "10,700원" both as 10700. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  let unit = 0; // of the number just read (0: none, so the next one starts anew)
  let end = -1;
  for (const m of text.matchAll(/(\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d+(?:\.\d+)?)(?:\s?(조|억|천만|백만|만|천|백))?/g)) {
    const times = m[2] ? UNITS[m[2]] : 1;
    const value = Number((Number(m[1].replace(/,/g, "")) * times).toPrecision(12)); // 2.3 × 1억 is 230,000,000 sharp
    const between = text.slice(end, m.index);
    // "1만 700원" is one number, "2000만 3.7%" two
    const joined = unit > times && (between === "" || (between === " " && (m[2] || text[m.index + m[0].length] === "원")));
    if (joined) out[out.length - 1] += value;
    else out.push(value);
    unit = m[2] ? times : 0;
    end = m.index + m[0].length;
  }
  return out;
}

/** How much one number of the post is over another ("얼마나 오를까"). Not for small ones: those come out by chance. */
function isDifference(n: number, known: Set<number>): boolean {
  return n >= 1000 && known.size <= 500 && [...known].some((k) => known.has(k + n));
}

/** What the owner should look at before using the picture (it is still drawn). `post`: the title and body in words. */
export function cardWarnings(card: Card, post: string): string[] {
  const out: string[] = [];
  const known = new Set(numbersIn(post));
  const parts =
    card.kind === "cover"
      ? [card.big, card.bottom]
      : card.kind === "bars"
        ? card.bars.flatMap((b) => [b.name, numbersIn(b.label).length || !b.value ? b.label : String(b.value)])
        : [...card.items, card.all, card.otherwise];
  const strange = [...new Set([card.caption, card.top, card.title, ...parts].flatMap(numbersIn))].filter((n) => !known.has(n) && !isDifference(n, known));
  if (strange.length) out.push(`본문에 없는 숫자예요: ${strange.slice(0, 5).map((n) => n.toLocaleString("ko-KR")).join(" · ")}`);
  if (card.kind === "bars") {
    // the value may be in 만원 and the words in 억원, so what counts is that all bars have the same step between them
    const steps = card.bars.flatMap((b) => {
      const said = numbersIn(b.label);
      return said.length === 1 && (b.value > 0 || said[0] > 0) ? [{ name: b.name, step: said[0] / b.value }] : [];
    });
    const same = (a: number, b: number) => a === b || Math.abs(a - b) <= 0.02 * Math.max(a, b);
    const agree = (x: number) => steps.filter((s) => same(s.step, x)).length;
    const most = Math.max(0, ...steps.map((s) => agree(s.step)));
    const off = most > 1 ? steps.filter((s) => agree(s.step) < most) : steps.length > 1 ? steps : [];
    if (off.length) out.push(`막대 길이와 적힌 숫자가 달라요: ${off.map((b) => b.name).join(" · ")}`);
  }
  return out;
}

// ---------- 배치 ----------

export const CARD_WIDTH = 1080;
export const MIN_TEXT = 26;

export type CardFont = "display" | "body" | "bold";
/** The width of the text in px. */
export type Measure = (text: string, font: CardFont, size: number) => number;

export type Shape =
  | { kind: "box"; x: number; y: number; w: number; h: number; r: number; fill: string; line?: string }
  /** `y`: the middle of the line. */
  | { kind: "text"; x: number; y: number; text: string; font: CardFont; size: number; color: string; align: "left" | "center" | "right" }
  /** The hill a scene stands on, 1080 × 560, with its top at y. */
  | { kind: "hill"; y: number; fill: string }
  /** A drawing of ours; x and y: the middle of its bottom. */
  | { kind: "thing"; name: ThingName; x: number; y: number; scale: number };

export type Layout = { height: number; back: string; shapes: Shape[]; problem: null } | { problem: string };

const INK = "#3d3a50";
const SOFT = "#6f6b80";
const WHITE = "#ffffff";

/** The colors of a post's pictures. `deep` is for letters: readable on `back` and on white (and they on it). */
export const TONES = [
  { name: "민트", back: "#d9f0e3", hill: "#a9dcc0", bar: "#7ccba2", deep: "#1b7350" },
  { name: "복숭아", back: "#ffe6dc", hill: "#ffc4ac", bar: "#ff9d8a", deep: "#ad3d20" },
  { name: "하늘", back: "#dceefc", hill: "#a8d3f2", bar: "#7fbce8", deep: "#1c5f96" },
  { name: "레몬", back: "#fff4bd", hill: "#f3dc7a", bar: "#f0cf4f", deep: "#785800" },
  { name: "라벤더", back: "#e9e8ff", hill: "#c6c3f7", bar: "#a9a3ee", deep: "#5145a8" },
  { name: "바다", back: "#d5f1f1", hill: "#9cdad9", bar: "#6cc7c6", deep: "#14696b" },
  { name: "분홍", back: "#ffe3ec", hill: "#f9bdd0", bar: "#f291b2", deep: "#a8325f" },
  { name: "살구", back: "#ffefd6", hill: "#ffd39a", bar: "#ffbd66", deep: "#98490c" },
] as const;
type Tone = (typeof TONES)[number];
type ToneName = Tone["name"];

/** How a cover is laid out. */
export const FORMS = ["언덕", "가운데", "큰 그림"] as const;

/** The tones that suit each drawing, so a post's colors go with what it is about: the first is the most like it. */
export const FITTING: Record<ArtName, readonly ToneName[]> = {
  돈: ["레몬", "살구", "민트"],
  집: ["살구", "복숭아", "민트"],
  가게: ["복숭아", "레몬", "살구"],
  달력: ["분홍", "라벤더", "하늘"],
  서류: ["하늘", "라벤더", "바다"],
  지구: ["하늘", "민트", "바다"],
  반도체: ["바다", "하늘", "라벤더"],
  로켓: ["라벤더", "하늘", "바다"],
  자동차: ["하늘", "복숭아", "레몬"],
  병원: ["분홍", "민트", "바다"],
  스마트폰: ["라벤더", "분홍", "하늘"],
  AI: ["라벤더", "바다", "하늘"],
  그래프: ["하늘", "민트", "라벤더"],
  은행: ["민트", "하늘", "바다"],
  기본: ["레몬", "라벤더", "민트"],
};

/** All the tones, the fitting ones first. */
export function tonesFor(art: ArtName): number[] {
  const fitting = FITTING[art].map((name) => TONES.findIndex((t) => t.name === name));
  return [...fitting, ...TONES.map((_, i) => i).filter((i) => !fitting.includes(i))];
}

/** How the pictures of one post look: all in one tone; `form` and `art` (null: the agent's word) are for its cover. */
export interface Look {
  tone: number;
  form: number;
  art: ArtName | null;
}

/** What the owner chose for a run (null: left to the app). */
export type Choice = { [K in keyof Look]: Look[K] | null };
export const NO_CHOICE: Choice = { tone: null, form: null, art: null };

/** The look of a run's pictures: a tone that suits the cover's drawing (`word`: the agent's), and one of the forms. Runs in
 * a row about the same thing differ: their looks come back after 9. */
export function lookOf(run: number, word: ArtName, choice: Choice = NO_CHOICE): Look {
  const n = Number.isSafeInteger(run) && run > 0 ? run : 0;
  const fitting = FITTING[choice.art ?? word].length;
  return {
    tone: choice.tone ?? tonesFor(choice.art ?? word)[n % fitting],
    form: choice.form ?? (n + Math.floor(n / fitting)) % FORMS.length,
    art: choice.art,
  };
}

/** A choice as it was kept (anything may be there), or none. */
export function readChoice(kept: string | null): Choice {
  try {
    const { tone, form, art } = JSON.parse(kept ?? "null") ?? {};
    const one = (n: unknown, list: readonly unknown[]) => n === null || (Number.isInteger(n) && (n as number) >= 0 && (n as number) < list.length);
    if (!one(tone, TONES) || !one(form, FORMS) || !(art === null || ART_NAMES.includes(art))) return NO_CHOICE;
    return { tone, form, art };
  } catch {
    return NO_CHOICE;
  }
}

class TooLong extends Error {}

/** The text in lines no wider than `width`: at spaces, inside a word only when the word alone is too wide. */
function wrap(text: string, width: number, fits: (s: string) => boolean): string[] {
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

/** Where every shape of the card goes. A text that is too long gets smaller and wraps; when it still doesn't fit the card
 * is refused, never cut. */
export function layoutCard(card: Card, look: Look, measure: Measure): Layout {
  const tone = TONES[look.tone];
  if (card.kind !== "cover") return place(card, tone, measure);
  const drawn = look.art ? { ...card, art: look.art } : card;
  // all of it smaller together until it fits, and on the hill when the words are too many for the other forms
  for (const form of look.form ? [look.form, 0] : [0])
    for (const scale of [1, 0.9, 0.8, 0.7, 0.6, 0.5]) {
      const l = cover(drawn, tone, form, measure, scale);
      if (l.problem === null) return l;
    }
  return { problem: TOO_LONG };
}

const TOO_LONG = "글이 너무 길어 다 들어가지 않아요";

/** Puts words into `shapes`. */
function writer(shapes: Shape[], measure: Measure, scale: number) {
  /** The text at the largest size that fits, and the height it takes. */
  const fit = (text: string, font: CardFont, size: number, width: number, maxLines: number) => {
    for (let s = Math.max(MIN_TEXT, Math.round((size * scale) / 2) * 2); s >= MIN_TEXT; s -= 2) {
      const lines = wrap(text, width, (t) => measure(t, font, s) <= width);
      // a word cut in two is the last resort: smaller letters first
      const cut = s > MIN_TEXT && text.split(" ").some((w) => measure(w, font, s) > width);
      if (lines.length <= maxLines && !cut) return { size: s, lines, height: lines.length * s * 1.3 };
    }
    throw new TooLong();
  };
  /** Its top at `top`. */
  const put = (f: ReturnType<typeof fit>, font: CardFont, x: number, top: number, color: string, align: "left" | "center" | "right" = "left") =>
    f.lines.forEach((text, i) =>
      shapes.push({ kind: "text", x, y: top + (i + 0.5) * f.size * 1.3, text, font, size: f.size, color, align }),
    );
  /** The small words in their pill; `x`: its left, or its middle. Gives its height. */
  const pill = (text: string, size: number, x: number, y: number, width: number, fill: string, ink: string, align: "left" | "center" = "left") => {
    const t = fit(text, "display", size, width - 52, 1);
    const w = measure(t.lines[0], "display", t.size) + 52;
    const h = t.size + 28;
    const left = align === "left" ? x : x - w / 2;
    shapes.push({ kind: "box", x: left, y, w, h, r: h / 2, fill });
    put(t, "display", left + 26, y + (h - t.height) / 2, ink);
    return h;
  };
  return { fit, put, pill };
}

/** One drawing as large as it can be in w × h, standing at (x, y). */
function alone(art: ArtName, x: number, y: number, w: number, h: number): Shape {
  const name = SCENES[art][0][0];
  const [tw, th] = SIZES[name] ?? [420, 420];
  return { kind: "thing", name, x, y, scale: Math.min(w / tw, h / th) };
}

/** The square picture a post starts with. */
function cover(card: Extract<Card, { kind: "cover" }>, tone: Tone, form: number, measure: Measure, scale: number): Layout {
  const behind: Shape[] = [];
  const words: Shape[] = [];
  const { fit, put, pill } = writer(words, measure, scale);
  const W = CARD_WIDTH;
  // where the words go, and their colors
  const at = [
    { top: 80, bottom: 600, pad: 80, align: "left", pill: WHITE, pillInk: tone.deep, ink: INK, big: tone.deep },
    { top: 120, bottom: 610, pad: 116, align: "center", pill: tone.back, pillInk: tone.deep, ink: INK, big: tone.deep },
    { top: 576, bottom: 1036, pad: 80, align: "left", pill: tone.back, pillInk: tone.deep, ink: WHITE, big: tone.back },
  ][form] as { top: number; bottom: number; pad: number; align: "left" | "center"; pill: string; pillInk: string; ink: string; big: string };
  if (form === 0) {
    behind.push({ kind: "hill", y: W - 560, fill: tone.hill });
    for (const [name, x, y, size] of SCENES[card.art]) behind.push({ kind: "thing", name, x, y: W - 560 + y, scale: size });
  } else if (form === 1) {
    behind.push({ kind: "box", x: 56, y: 56, w: W - 112, h: W - 112, r: 56, fill: WHITE });
    behind.push({ kind: "box", x: 230, y: 930, w: W - 460, h: 48, r: 24, fill: tone.hill });
    behind.push(alone(card.art, W / 2, 954, 480, 310));
  } else {
    behind.push({ kind: "box", x: W / 2 - 225, y: 40, w: 450, h: 450, r: 225, fill: tone.hill });
    behind.push(alone(card.art, W / 2, 478, 520, 400));
    behind.push({ kind: "box", x: 0, y: 532, w: W, h: W - 532, r: 0, fill: tone.deep });
  }
  try {
    const x = at.align === "left" ? at.pad : W / 2;
    const inner = W - at.pad * 2;
    let y = at.top;
    if (card.top) y += pill(card.top, 36, x, y, inner, at.pill, at.pillInk, at.align) + (form ? 24 : 36);
    const title = fit(card.title, "display", card.big ? 66 : 96, inner, card.big ? 2 : 3);
    put(title, "display", x, y, at.ink, at.align);
    y += title.height + 4;
    if (card.big) {
      const big = fit(card.big, "display", 150, inner, 1);
      put(big, "display", x, y, at.big, at.align);
      y += big.height;
    }
    if (card.bottom) {
      const b = fit(card.bottom, "bold", 42, inner, 2);
      put(b, "bold", x, y + 6, at.ink, at.align);
      y += b.height + 6;
    }
    if (y > at.bottom) throw new TooLong();
    // in the middle of its place, except over the hill
    const down = form ? (at.bottom - y) / 2 : 0;
    return { height: W, back: tone.back, shapes: [...behind, ...words.map((s) => ({ ...s, y: s.y + down }))], problem: null };
  } catch (e) {
    if (e instanceof TooLong) return { problem: TOO_LONG };
    throw e;
  }
}

/** The bars and the conditions. */
function place(card: Exclude<Card, { kind: "cover" }>, tone: Tone, measure: Measure): Layout {
  const shapes: Shape[] = [];
  const { fit, put, pill } = writer(shapes, measure, 1);
  const pad = 64;
  const inner = CARD_WIDTH - pad * 2;
  try {
    let y = pad;
    if (card.top) y += pill(card.top, 30, pad, y, inner, WHITE, tone.deep) + 20;
    const title = fit(card.title, "display", 60, inner, 2);
    put(title, "display", pad, y, INK);
    y += title.height + 32;
    const box = (x: number, top: number, w: number, h: number, fill: string) =>
      shapes.push({ kind: "box", x, y: top, w, h, r: 32, fill, line: INK });
    const right = CARD_WIDTH - pad;

    if (card.kind === "bars") {
      const row = 148;
      box(pad, y, inner, card.bars.length * row + 44, WHITE);
      y += 22;
      const labels = card.bars.map((b) => fit(b.label, "display", 44, 330, 1));
      const longest = inner - 76 - 22 - Math.max(...labels.map((l) => measure(l.lines[0], "display", l.size)));
      const most = Math.max(...card.bars.map((b) => b.value));
      card.bars.forEach((b, i) => {
        put(fit(b.name, "bold", 34, inner - 76, 1), "bold", pad + 38, y + 16, INK);
        // from 0 and to scale; a bar too short to see still gets a sliver unless it is 0
        const w = b.value === 0 ? 0 : Math.max(8, (b.value / most) * longest);
        if (w) shapes.push({ kind: "box", x: pad + 38, y: y + 72, w, h: 52, r: Math.min(14, w / 2), fill: tone.bar, line: INK });
        const l = labels[i];
        put(l, "display", pad + 38 + (w ? w + 22 : 0), y + 72 + (52 - l.height) / 2, tone.deep);
        y += row;
      });
      y += 22;
    } else {
      card.items.forEach((item, i) => {
        const t = fit(item, "bold", 38, inner - 164, 2);
        const h = Math.max(122, t.height + 48);
        box(pad, y, inner, h, WHITE);
        shapes.push({ kind: "box", x: pad + 34, y: y + h / 2 - 33, w: 66, h: 66, r: 33, fill: tone.back });
        shapes.push({ kind: "text", x: pad + 67, y: y + h / 2, text: String(i + 1), font: "display", size: 38, color: tone.deep, align: "center" });
        put(t, "bold", pad + 130, y + (h - t.height) / 2, INK);
        y += h + 20;
      });
      y += 14;
      const half = (inner - 24) / 2;
      const ends = [card.all, card.otherwise].map((t) => fit(t, "display", 58, half - 76, 2));
      const h = 118 + Math.max(...ends.map((e) => e.height));
      [`모두 "네"`, `하나라도 "아니요"`].forEach((name, i) => {
        const x = pad + i * (half + 24);
        box(x, y, half, h, i ? WHITE : tone.hill);
        put(fit(name, "bold", 32, half - 76, 1), "bold", x + 38, y + 32, INK);
        put(ends[i], "display", x + 38, y + 84, i ? tone.deep : INK);
      });
      y += h;
    }
    const source = fit(card.source, "body", MIN_TEXT, right - pad, 3);
    put(source, "body", pad, y + 26, SOFT);
    return { height: Math.ceil(y + 26 + source.height + 44), back: tone.back, shapes, problem: null };
  } catch (e) {
    if (e instanceof TooLong) return { problem: TOO_LONG };
    throw e;
  }
}
