/** 🎨 블로그 그림 카드 (docs/specs/2026-12-25-blog-look.md). An agent writes only the words and numbers of a card (a
 * ```카드 block in the 본문); the app reads them here and `cardLayout.ts` says where each shape goes. The text is untrusted: it is only
 * ever drawn as letters on a canvas, and what doesn't fit the few known forms is refused with a reason. */

export const MAX_CARDS = 4;
export const MAX_CARD_LINES = 20;
export const MAX_CARD_CHARS = 1000;

/** What a post is about, as the agent names it on the cover ("그림"): it decides the colors. */
export const ART_NAMES = ["돈", "집", "가게", "달력", "서류", "지구", "반도체", "로켓", "자동차", "병원", "스마트폰", "AI", "그래프", "은행", "기본"] as const;
export type ArtName = (typeof ART_NAMES)[number];

interface Common {
  /** Small words over the title ("" none). */
  top: string;
  title: string;
  /** Under the picture in the post, and what the picture says to a screen reader. */
  caption: string;
}
export interface Cell {
  name: string;
  value: string;
  note: string;
}
/** `from` and `to` are the same unless the bar is a range. */
export interface Bar {
  name: string;
  from: number;
  to: number;
  label: string;
}
export type Card =
  | (Common & { kind: "cover"; big: string; bottom: string; art: ArtName; cells: Cell[] })
  | (Common & { kind: "bars"; bars: Bar[]; source: string })
  | (Common & { kind: "numbers"; cells: Cell[]; source: string })
  | (Common & { kind: "table"; head: string[]; rows: string[][]; source: string })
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

const FIELD_NAMES = ["모양", "위", "제목", "크게", "아래", "그림", "설명", "출처", "모두", "아니면", "머리"];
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

/** "가 | 나", also written as a markdown row (`| 가 | 나 |`). `count`: how many there should be, when an empty cell at both
 * ends looks just like such a row. */
function columns(row: string, count = 0): string[] {
  const all = row.split("|").map((c) => c.trim());
  const edged = all.length > 2 && all[0] === "" && all[all.length - 1] === "";
  return edged && all.length !== count ? all.slice(1, -1) : all;
}

/** "이름 | 값 | 덧붙임" (null: a name or value is missing). */
function cellsOf(items: string[]): Cell[] | null {
  const cells = items.map((i) => {
    const [name, value = "", ...note] = columns(i);
    return { name, value, note: note.join(" ").trim() };
  });
  return cells.every((c) => c.name && c.value) ? cells : null;
}

const NUMBER = /^([+-]?)(\d{1,15}(?:\.\d{1,6})?)$/;
/** "18240", "-8", "8~13" as the two ends of a bar, or null. */
function rangeOf(text: string): [number, number] | null {
  const ends = text.replace(/[,\s]/g, "").replace(/[−–]/g, "-").split(/[~〜～]/).map((t) => {
    const m = NUMBER.exec(t);
    return m ? Number(m[2]) * (m[1] === "-" ? -1 : 1) || 0 : NaN;
  });
  if (ends.length > 2 || ends.some(Number.isNaN)) return null;
  return [Math.min(...ends), Math.max(...ends)];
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
      // a plain list on a cover was never drawn
      const cells = cellsOf(items.some((i) => i.includes("|")) ? items : []);
      if (!cells) return no("숫자 칸에 이름이나 값이 없어요");
      if (cells.length && (cells.length < 2 || cells.length > 4)) return no("숫자 칸은 2~4개여야 해요");
      return { card: { ...common, kind: "cover", big: get("크게"), bottom: get("아래"), art, cells }, problem: null };
    }
    case "막대": {
      if (items.length < 2 || items.length > 5) return no("막대는 2~5개여야 해요");
      const bars: Bar[] = [];
      for (const i of items) {
        const [name, value = "", ...label] = columns(i);
        const range = rangeOf(value);
        if (!range) return no("막대의 숫자가 이상해요");
        if (!name) return no("막대의 이름이 없어요");
        bars.push({ name, from: range[0], to: range[1], label: label.join(" ").trim() || value });
      }
      if (bars.every((b) => b.from === 0 && b.to === 0)) return no("막대의 숫자가 모두 0이에요");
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
    case "숫자": {
      if (items.length < 2 || items.length > 4) return no("숫자는 2~4개여야 해요");
      const cells = cellsOf(items);
      if (!cells) return no("숫자 칸에 이름이나 값이 없어요");
      if (!source) return no("출처가 없어요");
      return { card: { ...common, kind: "numbers", cells, source }, problem: null };
    }
    case "표": {
      const head = columns(get("머리"));
      if (!get("머리")) return no("표의 머리가 없어요");
      if (head.length < 2 || head.length > 5) return no("표는 2~5칸이어야 해요");
      if (items.length < 2 || items.length > 6) return no("표는 2~6줄이어야 해요");
      const rows = items.map((i) => columns(i, head.length));
      if (rows.some((row) => row.length !== head.length)) return no("표의 칸 수가 머리와 달라요");
      if (!source) return no("출처가 없어요");
      return { card: { ...common, kind: "table", head, rows: rows.map((row) => row.map((c) => c || "–")), source }, problem: null };
    }
    default:
      return no(get("모양") ? "모르는 모양이에요" : "모양이 없어요");
  }
}

/** Everything the picture says, for a screen reader. */
export function cardWords(card: Card): string {
  const head = [card.caption, card.top, card.title];
  const said = (cells: Cell[]) => cells.map((c) => [c.name, c.value, c.note].filter(Boolean).join(" "));
  const rest =
    card.kind === "cover"
      ? [card.big, ...said(card.cells), card.bottom]
      : card.kind === "bars"
        ? [...card.bars.map((b) => `${b.name} ${b.label}`), card.source]
        : card.kind === "numbers"
          ? [...said(card.cells), card.source]
          : card.kind === "table"
            ? [...card.rows.map((row) => row.map((c, i) => `${card.head[i]} ${c}`.trim()).join(" ")), card.source]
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
  // "8~13만원": the unit is of both
  text = text.replace(/(\d[\d,.]{0,20})(\s?[~〜～]\s?[+−–-]?)(\d[\d,.]{0,20}\s?)(조|억|천만|백만|만|천|백)/g, "$1$4$2$3$4");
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

/** Whether the words say up (1) or down (-1): by ▲ or ▼, else by the sign of their first number. */
function saidDirection(label: string): number {
  if (/[▲▼]/.test(label)) return label.includes("▲") ? (label.includes("▼") ? 0 : 1) : -1;
  const sign = /^[^\d+−–-]*([+−–-])?\s?\d/.exec(label)?.[1];
  return sign ? (sign === "+" ? 1 : -1) : 0;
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
      ? [card.big, card.bottom, ...card.cells.flatMap((c) => [c.name, c.value, c.note])]
      : card.kind === "bars"
        ? card.bars.flatMap((b) => [b.name, b.label, ...(numbersIn(b.label).length ? [] : [b.from, b.to].filter(Boolean).map((n) => String(Math.abs(n))))])
        : card.kind === "numbers"
          ? card.cells.flatMap((c) => [c.name, c.value, c.note])
          : card.kind === "table"
            ? [...card.head, ...card.rows.flat()]
            : [...card.items, card.all, card.otherwise];
  const strange = [...new Set([card.caption, card.top, card.title, ...parts].flatMap(numbersIn))].filter((n) => !known.has(n) && !isDifference(n, known));
  if (strange.length) out.push(`본문에 없는 숫자예요: ${strange.slice(0, 5).map((n) => n.toLocaleString("ko-KR")).join(" · ")}`);
  if (card.kind === "bars") {
    // the value may be in 만원 and the words in 억원, so what counts is that all bars have the same step between them
    const steps = card.bars.flatMap((b) => {
      const said = numbersIn(b.label).sort((x, y) => x - y);
      const ends = (b.from === b.to ? [b.to] : [b.from, b.to]).map(Math.abs).sort((x, y) => x - y);
      if (said.length !== ends.length) return [];
      return ends.flatMap((end, i) => (end > 0 || said[i] > 0 ? [{ name: b.name, step: said[i] / end }] : []));
    });
    const same = (a: number, b: number) => a === b || (Number.isFinite(a + b) && Math.abs(a - b) <= 0.02 * Math.max(a, b));
    const agree = (x: number) => steps.filter((s) => same(s.step, x)).length;
    const most = Math.max(0, ...steps.map((s) => agree(s.step)));
    const off = most > 1 ? steps.filter((s) => agree(s.step) < most) : steps.length > 1 ? steps : [];
    if (off.length) out.push(`막대 길이와 적힌 숫자가 달라요: ${[...new Set(off.map((b) => b.name))].join(" · ")}`);
    const turned = card.bars.filter((b) => (saidDirection(b.label) < 0 && b.from >= 0 && b.to > 0) || (saidDirection(b.label) > 0 && b.to <= 0 && b.from < 0));
    if (turned.length) out.push(`막대 방향과 적힌 글의 오르내림이 달라요: ${turned.map((b) => b.name).join(" · ")}`);
  }
  return out;
}

// ---------- 모양 ----------

/** The colors of a post's pictures. `deep`: letters on `back` and on white (and in the post itself). `dark`: a ground for
 * white letters. The order stays: a kept choice is a place in this list. */
export const TONES = [
  { name: "초록", back: "#f0f5f2", deep: "#1b7350", dark: "#153f32" },
  { name: "벽돌", back: "#f8f3f0", deep: "#ad3d20", dark: "#552619" },
  { name: "파랑", back: "#f0f4f8", deep: "#1c5f96", dark: "#14375a" },
  { name: "황토", back: "#f7f5ed", deep: "#785800", dark: "#43360f" },
  { name: "보라", back: "#f3f3f9", deep: "#5145a8", dark: "#2d2960" },
  { name: "청록", back: "#f0f5f5", deep: "#14696b", dark: "#12414a" },
  { name: "자주", back: "#f9f2f5", deep: "#a8325f", dark: "#53203a" },
  { name: "밤색", back: "#f8f4ef", deep: "#98490c", dark: "#4d2d12" },
] as const;
export type Tone = (typeof TONES)[number];
type ToneName = Tone["name"];

/** How a cover is laid out. */
export const FORMS = ["진한 바탕", "밝은 바탕", "위쪽 띠"] as const;

/** The tones that suit what a post is about: the first is the most like it. */
export const FITTING: Record<ArtName, readonly ToneName[]> = {
  돈: ["황토", "밤색", "초록"],
  집: ["밤색", "벽돌", "초록"],
  가게: ["벽돌", "황토", "밤색"],
  달력: ["자주", "보라", "파랑"],
  서류: ["파랑", "보라", "청록"],
  지구: ["파랑", "초록", "청록"],
  반도체: ["청록", "파랑", "보라"],
  로켓: ["보라", "파랑", "청록"],
  자동차: ["파랑", "벽돌", "황토"],
  병원: ["자주", "초록", "청록"],
  스마트폰: ["보라", "자주", "파랑"],
  AI: ["보라", "청록", "파랑"],
  그래프: ["파랑", "초록", "보라"],
  은행: ["초록", "파랑", "청록"],
  기본: ["황토", "보라", "초록"],
};

/** All the tones, the fitting ones first. */
export function tonesFor(art: ArtName): number[] {
  const fitting = FITTING[art].map((name) => TONES.findIndex((t) => t.name === name));
  return [...fitting, ...TONES.map((_, i) => i).filter((i) => !fitting.includes(i))];
}

/** How the pictures of one post look: all in one tone; `form` is for its cover. */
export interface Look {
  tone: number;
  form: number;
}

/** What the owner chose for a run (null: left to the app). */
export type Choice = { [K in keyof Look]: Look[K] | null };
export const NO_CHOICE: Choice = { tone: null, form: null };

/** The look of a run's pictures: a tone that suits what it is about, and one of the forms. Runs in a row about the same
 * thing differ: their looks come back after 9. */
export function lookOf(run: number, about: ArtName, choice: Choice = NO_CHOICE): Look {
  const n = Number.isSafeInteger(run) && run > 0 ? run : 0;
  const fitting = FITTING[about].length;
  return {
    tone: choice.tone ?? tonesFor(about)[n % fitting],
    form: choice.form ?? (n + Math.floor(n / fitting)) % FORMS.length,
  };
}

/** A choice as it was kept (anything may be there), or none. */
export function readChoice(kept: string | null): Choice {
  try {
    const { tone, form } = JSON.parse(kept ?? "null") ?? {};
    const one = (n: unknown, list: readonly unknown[]) => n === null || (Number.isInteger(n) && (n as number) >= 0 && (n as number) < list.length);
    return one(tone, TONES) && one(form, FORMS) ? { tone, form } : NO_CHOICE;
  } catch {
    return NO_CHOICE;
  }
}
