/** 🎁 결과물 복사·내보내기 (docs/specs/2026-12-21-next-steps.md B). The 결과물 is agent output: the HTML here is built by
 * the app only for the clipboard — every character of the text is escaped first, then a small markdown subset becomes
 * a few fixed tags. It is never put on screen. */

import type { ResultFormat } from "../types";
import { MAX_CARDS, cardWarnings, isCardLine, readCard, type Card } from "./blogCard";

/** 결과물 모양 in the owner's words (the editor's select). */
export const RESULT_FORMATS: { key: ResultFormat; label: string }[] = [
  { key: "plain", label: "그냥 글" },
  { key: "blog", label: "📝 블로그 글" },
  { key: "youtube", label: "📺 유튜브 영상" },
];

/** A saved value the app doesn't know (or none: older recipes) is "plain". */
export function formatOf(v: unknown): ResultFormat {
  return v === "blog" || v === "youtube" ? v : "plain";
}

// ---------- shared line reading ----------

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/; // a closing "##" only after a space: "C#" stays
const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^\s{0,3}(```|~~~)/;
const LINK = /\[([^[\]\n]+)\]\(([^()\s]+)\)/g;
const SAFE_URL = /^https?:\/\/[^\s]+$/i;

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "para"; lines: string[] }
  | { kind: "code"; lines: string[] }
  | { kind: "quote"; lines: string[] }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "table"; rows: string[][] }
  | { kind: "rule" }
  /** ```카드: the words of a picture (`blogCard`). */
  | { kind: "card"; lines: string[] };

function linesOf(md: string): string[] {
  return md.replace(/\r\n?/g, "\n").split("\n");
}

/** A | that is part of the words: "\|", and any inside `code` or a [link](…). */
const WORDS_WITH_BAR = /\\\||`[^`\n]+`|\[[^[\]\n]+\]\([^()\s]+\)/g;

/** "| a | b |" → ["a", "b"]. null: no | between cells in the line. */
function cellsOf(line: string): string[] | null {
  const held = line.trim().replace(WORDS_WITH_BAR, (m) => m.replace(/\\?\|/g, "\u0001"));
  const parts = held.split("|");
  if (parts.length < 2) return null;
  if (!parts[0].trim()) parts.shift();
  if (parts.length > 1 && !parts[parts.length - 1].trim()) parts.pop();
  return parts.map((c) => c.replace(/\u0001/g, "|").trim());
}

/** A line that starts something else, so it ends a table even without an empty line between. */
function startsBlock(line: string): boolean {
  return [HEADING, BULLET, NUMBERED, QUOTE, FENCE, RULE].some((re) => re.test(line));
}

/** The table that starts at line `at`: a line of cells, then "|---|---|" with as many. Every row gets the first row's
 * number of cells (what is over goes into the last one: no words are lost). null: not a table. */
function tableAt(lines: string[], at: number): string[][] | null {
  const head = cellsOf(lines[at]);
  const rule = at + 1 < lines.length ? cellsOf(lines[at + 1]) : null;
  if (!head || rule?.length !== head.length || !rule.every((c) => /^:?-+:?$/.test(c))) return null;
  const rows = [head];
  for (let i = at + 2; i < lines.length; i++) {
    const row = lines[i].trim() && !startsBlock(lines[i]) ? cellsOf(lines[i]) : null;
    if (!row) break;
    const last = head.length - 1;
    rows.push(head.map((_, k) => (k === last ? row.slice(k).join(" | ") : (row[k] ?? ""))));
  }
  return rows;
}

const CARD_FENCE = /^\s{0,3}(?:`{3,}|~{3,})\s*카드(?:\s+(\S.*?))?\s*$/;
const BARE_FENCE = /^\s{0,3}(?:`{3,}|~{3,})\s*$/;

/** The card that opens at line `at`: up to its closing ```. When that was forgotten it ends where the lines stop looking
 * like a card's, so no words after it are lost (a ``` further down belongs to something else). `next`: the line after it. */
function cardAt(lines: string[], at: number): { lines: string[]; next: number } {
  const shape = CARD_FENCE.exec(lines[at])?.[1]; // "```카드 표지"
  const done = (end: number, next: number) => {
    const inside = lines.slice(at + 1, end);
    return { lines: shape && !inside.some((l) => /^\s*모양\s*[:：]/.test(l)) ? [`모양: ${shape}`, ...inside] : inside, next };
  };
  let blank = -1; // the empty line just before
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i];
    if (BARE_FENCE.test(line)) return done(i, i + 1);
    if (FENCE.test(line) || HEADING.test(line) || RULE.test(line)) return done(i, i);
    if (!line.trim()) blank = i;
    else if (blank >= 0 && !isCardLine(line, lines.slice(at + 1, blank))) return done(blank, blank);
    else blank = -1;
  }
  return done(lines.length, lines.length);
}

/** The markdown as blocks (anything it doesn't know is a paragraph line). */
function blocksOf(md: string): Block[] {
  const out: Block[] = [];
  let open: Block | null = null;
  let fenced: { kind: "code"; lines: string[] } | null = null;
  const close = () => {
    if (open) out.push(open);
    open = null;
  };
  const lines = linesOf(md);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fenced) {
      if (FENCE.test(line)) {
        out.push(fenced);
        fenced = null;
      } else fenced.lines.push(line);
      continue;
    }
    if (CARD_FENCE.test(line)) {
      close();
      const card = cardAt(lines, i);
      out.push({ kind: "card", lines: card.lines });
      i = card.next - 1;
      continue;
    }
    if (FENCE.test(line)) {
      close();
      fenced = { kind: "code", lines: [] };
      continue;
    }
    if (!line.trim() || RULE.test(line)) {
      close();
      if (line.trim()) out.push({ kind: "rule" });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      close();
      out.push({ kind: "heading", level: h[1].length, text: h[2] });
      continue;
    }
    const q = QUOTE.exec(line);
    if (q) {
      if (open?.kind !== "quote") {
        close();
        open = { kind: "quote", lines: [] };
      }
      open.lines.push(q[1]);
      continue;
    }
    const b = BULLET.exec(line);
    const n = b ? null : NUMBERED.exec(line);
    if (b || n) {
      const ordered = n !== null;
      if (open?.kind !== "list" || open.ordered !== ordered) {
        close();
        open = { kind: "list", ordered, items: [] };
      }
      open.items.push(b ? b[1] : n![2]);
      continue;
    }
    const rows = tableAt(lines, i);
    if (rows) {
      close();
      out.push({ kind: "table", rows });
      i += rows.length; // the "|---|" line and the rows after the first
      continue;
    }
    if (open?.kind !== "para") {
      close();
      open = { kind: "para", lines: [] };
    }
    open.lines.push(line.trim());
  }
  if (fenced) out.push(fenced);
  close();
  return out;
}

// ---------- 📝 블로그용 HTML ----------

const BLOG_SECTIONS = ["제목", "본문", "태그", "올리기 전에 볼 것"];

/** "✅ 올리기 전에 볼 것 (3개):" → "올리기 전에 볼 것": the 칸 a heading names, or null. */
function blogSection(heading: string): string | null {
  const name = plainInline(heading)
    .replace(/^\d{1,2}[.)]\s*/, "")
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/\s*[:：]\s*$/, "")
    .replace(/\s*\([^)\n]{0,30}\)$/, "")
    .trim();
  return BLOG_SECTIONS.includes(name) ? name : null;
}

/** Which lines are inside a ``` or ~~~ block. A block that is never closed is not one: it must not hide the 칸 after it. */
function codeLines(lines: string[]): boolean[] {
  const inside = lines.map(() => false);
  const none: Record<string, number> = {}; // no end from here on for a fence of this mark, this long or longer
  for (let i = 0; i < lines.length; i++) {
    if (CARD_FENCE.test(lines[i])) {
      const { next } = cardAt(lines, i);
      inside.fill(true, i, next);
      i = next - 1;
      continue;
    }
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[i])?.[1];
    if (!mark || mark.length >= (none[mark[0]] ?? Infinity)) continue;
    let end = i + 1;
    for (; end < lines.length; end++) {
      const t = lines[end].trim();
      if (t.length >= mark.length && t === mark[0].repeat(t.length)) break;
    }
    if (end === lines.length) {
      none[mark[0]] = mark.length;
      continue;
    }
    inside.fill(true, i, end + 1);
    i = end;
  }
  return inside;
}

/** "제목: 캠핑" → "캠핑" ("" when it is not that). */
function titleInline(heading: string): string {
  return /^[^\p{L}\p{N}]*제목\s*[:：]\s*(\S.*)$/u.exec(plainInline(heading))?.[1].trim() ?? "";
}

export interface BlogFields {
  title: string;
  /** Markdown, without the title it may start with. */
  body: string;
  /** As written; "" when there are none. */
  tags: string;
  /** The result has an "올리기 전에 볼 것" 칸 for the owner (never copied). */
  hasCheck: boolean;
}

/** The 칸 of a result with "## 본문": the title, body and tags that go into the post. The owner's own checklist
 * ("## 올리기 전에 볼 것") and any other "##" part after the tags stay out. null: no "## 본문". */
export function blogFields(markdown: string): BlogFields | null {
  const parts = new Map<string, string[]>();
  let into: string[] | undefined;
  let name = "";
  const lines = linesOf(markdown);
  const code = codeLines(lines);
  lines.forEach((line, i) => {
    const h = code[i] ? null : HEADING.exec(line);
    const section = h && h[1].length <= 2 ? blogSection(h[2]) : null;
    if (section && !parts.has(section)) {
      name = section;
      into = [];
      parts.set(section, into);
    } else if (h && !parts.has("제목") && !parts.has("본문") && titleInline(h[2])) {
      name = "제목"; // "## 제목: 캠핑"
      into = [titleInline(h[2])];
      parts.set(name, into);
    } else if (h && name === "제목" && into?.every((l) => !l.trim())) into.push(h[2]); // the title itself as a heading
    else if (h && h[1].length <= 2 && name !== "본문") into = undefined;
    else into?.push(line);
  });
  const of = (n: string) => (parts.get(n) ?? []).join("\n").trim();
  let body = of("본문");
  if (!body) return null;
  const bare = (l: string) => plainInline(l.replace(/^\s*(?:#+|[-*+>]\s)\s*/, "")).trim();
  const title = bare(of("제목").split("\n", 1)[0]);
  const rest = body.split("\n").slice(1).join("\n").trim();
  if (title && rest && bare(body.split("\n", 1)[0]) === title) body = rest;
  return { title, body, tags: of("태그"), hasCheck: of("올리기 전에 볼 것") !== "" };
}

/** Naver takes at most this many tags. */
export const MAX_BLOG_TAGS = 30;

/** Tags as a blog takes them: "#홈카페 #원두추천" (letters, numbers and _ only, no doubles). These go into the post, so
 * words around them stay out: when some lines have #tags the others are notes, and "추천 태그:" is a label. */
export function hashTags(text: string): string {
  const lines = linesOf(text.normalize("NFC"))
    .filter((l) => !RULE.test(l) && !FENCE.test(l))
    .map((l) => l.replace(/^\s*(?:[-*+•]|\d{1,3}[.)])\s+/, "").replace(LINK, "$1").replace(/[*`]/g, ""));
  const marked = lines.filter((l) => HASH_TAG.test(l));
  const tags = (marked.length ? marked : lines)
    .flatMap((l) => l.replace(/^[^,，#:：]*[:：]/, "").split(/[,，]/))
    .flatMap((t) => (t.includes("#") ? (t.match(/#[\p{L}\p{N}_]+/gu) ?? []) : [t]))
    .map((t) => t.replace(/[^\p{L}\p{N}_]/gu, "").replace(/^_+|_+$/g, ""))
    .filter((t) => /[\p{L}\p{N}]/u.test(t) && t !== "없음");
  return [...new Set(tags)].slice(0, MAX_BLOG_TAGS).map((t) => `#${t}`).join(" ");
}

const HASH_TAG = /#[\p{L}\p{N}]/u;

/** One thing to paste, in order. */
export type BlogPiece =
  /** `start`: its first words after a caption. */
  | { kind: "text"; html: string; plain: string; start: string }
  | { kind: "image"; n: number; card: Card; index: number; warnings: string[] };

export interface BlogPieces {
  pieces: BlogPiece[];
  /** The tags at the end of the last text piece. */
  tags: string;
  /** Cards that can't be drawn, in the owner's words. The rest of the post is as it was. */
  problems: string[];
}

/** The body as it is pasted. Naver takes words and pictures only apart, so the words are cut where a picture goes; the
 * caption opens the words after it. The tags are the last paragraph (put on after the markdown is read, so nothing in the
 * body can change them): Naver's editor makes them the post's tags, while its tag box takes only one at a time.
 * `cannotDraw`: why the card doesn't fit when drawn (needs the browser's letters), or null. `color`: of the bars before
 * headings and the key lines, one of ours (`#rrggbb`), the same as in the pictures. */
export function blogPieces(fields: BlogFields, cannotDraw: (card: Card, index: number) => string | null = () => null, color = GREEN): BlogPieces {
  const tags = hashTags(fields.tags);
  const blocks = blocksOf(fields.body);
  const words = `${fields.title}\n${plainOf(blocks.filter((b) => b.kind !== "card"))}`;
  const pieces: BlogPiece[] = [];
  const problems: string[] = [];
  let run: Block[] = [];
  let caption = "";
  let seen = 0;
  let drawn = 0;
  let opening = true; // the next words are the first ones of the post or of a part
  const flush = (last = false) => {
    // a line at either end only parted the 칸 of the result, or stands next to a picture
    while (run[0]?.kind === "rule") run.shift();
    while (run.at(-1)?.kind === "rule") run.pop();
    const endTags = last && plainOf(run).trimEnd().split("\n").at(-1)?.trim() !== tags ? tags : "";
    if (!run.length && !caption && !endTags) return;
    const html = [caption && `<p style="text-align:center"><span style="font-size:13px;color:#666666;font-weight:normal">${escapeHtml(caption)}</span></p>`];
    // the picture pasted next goes after a line of no look, not after a colored one
    const body = lookHtml(run, opening, color) + (!last && endsColored(run, opening) ? `\n${EMPTY_LINE}` : "");
    html.push(body, endTags && `<p>${ordinary(escapeHtml(endTags))}</p>`);
    pieces.push({
      kind: "text",
      html: html.filter(Boolean).join(`\n${EMPTY_LINE}\n`),
      plain: [caption, plainOf(run), endTags].filter(Boolean).join("\n\n"),
      start: plainOf(run) || endTags || caption,
    });
    if (run.length) opening = run.at(-1)?.kind === "heading";
    run = [];
    caption = "";
  };
  for (const b of blocks) {
    if (b.kind !== "card") {
      run.push(b);
      continue;
    }
    seen++;
    const read = readCard(b.lines);
    const problem = drawn >= MAX_CARDS ? `그림은 ${MAX_CARDS}장까지 만들어요` : (read.problem ?? cannotDraw(read.card!, drawn));
    if (problem) {
      problems.push(`만들지 못한 그림 ${seen}: ${problem}`);
      continue;
    }
    const card = read.card!;
    flush();
    pieces.push({ kind: "image", n: seen, card, index: drawn++, warnings: cardWarnings(card, words) });
    caption = card.caption;
  }
  flush(true);
  return { pieces, tags, problems };
}

/** A card where there is no picture: "[그림: 설명]". */
function cardLine(lines: string[]): string {
  return `[그림: ${readCard(lines).card?.caption ?? "만들지 못한 그림"}]`;
}

const GREEN = "#1f7a55";
const KEY_LINE = /^\*\*(?=\S)([^*\n]*\S)\*\*$/;

/** An ordinary line says so itself: Naver gives a pasted line without a look the look of the line the cursor was on, so
 * after a key line and a picture the rest of the post came out bold and colored (2026-12-27). 15px is Naver's own size. */
const ordinary = (html: string, head = false) => // the head of a table stays as bold as Naver makes it
  html ? `<span style="font-size:15px;color:#000000${head ? "" : ";font-weight:normal"}">${html}</span>` : "";

/** The last line of these blocks is a key line or a heading. */
function endsColored(blocks: Block[], opening: boolean): boolean {
  const b = blocks.at(-1);
  if (b?.kind === "heading") return true;
  const first = blocks.length > 1 ? blocks.at(-2)?.kind === "heading" : opening;
  return first && b?.kind === "para" && b.lines.length === 1 && KEY_LINE.test(b.lines[0]);
}

/** The blocks in the look of docs/specs/2026-12-25-blog-look.md: a colored bar before headings, and the bold first line
 * under a heading (or of the post) in that color. */
function lookHtml(blocks: Block[], opening: boolean, color: string): string {
  let key = opening;
  return blocks
    .map((b, i) => {
      const before = blocks[i - 1]?.kind;
      const near = !before || b.kind === "table" || before === "table" || b.kind === "rule" || (b.kind === "list" && before === "list");
      const gap = b.kind === "heading" && before ? `${EMPTY_LINE}\n${EMPTY_LINE}\n` : near ? "" : `${EMPTY_LINE}\n`;
      const first = key;
      key = b.kind === "heading";
      if (b.kind === "heading")
        return `${gap}<p><span style="font-size:19px;color:${color}"><strong>▌</strong></span><span style="font-size:19px;color:#000000"><strong> ${inlineHtml(b.text)}</strong></span></p>`;
      if (first && b.kind === "para" && KEY_LINE.test(b.lines[0])) {
        const [line, ...rest] = b.lines;
        const colored = `<span style="font-size:16px;color:${color}">${inlineHtml(line)}</span>`;
        return `${gap}<p>${[colored, ...rest.map((l) => ordinary(inlineHtml(l)))].join("<br>")}</p>`;
      }
      return gap + blockHtml(b, ordinary);
    })
    .join("\n");
}

/** Every character that means something in HTML (text or an attribute value) becomes an entity. */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** **굵게**, __굵게__, *기울임*, `코드` (marks only) on text that is already escaped. */
function emphasis(escaped: string): string {
  return escaped
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, "<strong>$1</strong>")
    .replace(/__(?=\S)([^_\n]*?\S)__/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*(?=\S)([^*\n]*?\S)\*(?![*\w])/g, "$1<em>$2</em>");
}

/** One line of text as HTML: escaped first, then [글](http…) links and emphasis. */
function inlineHtml(text: string): string {
  const escaped = escapeHtml(text);
  let out = "";
  let at = 0;
  for (const m of escaped.matchAll(LINK)) {
    out += emphasis(escaped.slice(at, m.index));
    const label = emphasis(m[1]);
    // the url is escaped too (&amp; and &quot; stay entities inside the attribute)
    out += SAFE_URL.test(m[2]) ? `<a href="${m[2]}" rel="noopener noreferrer">${label}</a>` : label;
    at = m.index + m[0].length;
  }
  return out + emphasis(escaped.slice(at));
}

/** The 결과물 as HTML for 📝 블로그용 복사 (clipboard `text/html` only): h2/h3, p, strong, em, ul/ol/li, blockquote,
 * br, table/tbody/tr/th/td, span and http(s) links — nothing else. Any HTML in the text comes out as text.
 * The styles are the constants below: Naver's editor drops the size of h2/h3, the space between paragraphs and the
 * lines of a table unless they are spelled out (docs/specs/2026-12-23-naver-blog.md). */
export function blogHtml(markdown: string): string {
  const blocks = blocksOf(markdown).filter((b) => b.kind !== "rule");
  return blocks
    .map((b, i) => {
      const before = blocks[i - 1]?.kind;
      // a table has its own space around it, and a list with other items inside comes as several lists
      const close = !before || b.kind === "table" || before === "table" || (b.kind === "list" && before === "list");
      return (close ? "" : `${EMPTY_LINE}\n`) + blockHtml(b);
    })
    .join("\n");
}

const EMPTY_LINE = "<p><br></p>";
const CELL = 'style="border:1px solid #d5d5d5"';

/** `look` goes around each line (headings keep their own); `head`: in the first row of a table. */
function blockHtml(b: Block, look: (html: string, head?: boolean) => string = (html) => html): string {
  switch (b.kind) {
    case "heading": {
      const tag = b.level <= 2 ? "h2" : "h3";
      const size = b.level <= 2 ? "21pt" : "19pt";
      return `<${tag}><span style="font-size:${size}"><strong>${inlineHtml(b.text)}</strong></span></${tag}>`;
    }
    case "para":
      return `<p>${b.lines.map((l) => look(inlineHtml(l))).join("<br>")}</p>`;
    case "rule":
      return "<hr>";
    case "card":
      return `<p>${escapeHtml(cardLine(b.lines))}</p>`;
    case "code":
      return `<p>${b.lines.map((l) => look(escapeHtml(l))).join("<br>")}</p>`;
    case "quote":
      return `<blockquote>${b.lines.map((l) => look(inlineHtml(l))).join("<br>")}</blockquote>`;
    case "list": {
      const tag = b.ordered ? "ol" : "ul";
      return `<${tag}>${b.items.map((i) => `<li>${look(inlineHtml(i))}</li>`).join("")}</${tag}>`;
    }
    case "table": {
      const [head, ...rows] = b.rows;
      const tr = (cells: string[], tag: "th" | "td") =>
        `<tr>${cells.map((c) => `<${tag} ${CELL}>${look(inlineHtml(c), tag === "th")}</${tag}>`).join("")}</tr>`;
      return `<table border="1" style="border-collapse:collapse"><tbody>${tr(head, "th")}${rows.map((r) => tr(r, "td")).join("")}</tbody></table>`;
    }
  }
}

// ---------- 꾸밈 뺀 글 ----------

/** One line without its marks: links as "글 (주소)" (only http(s) addresses are kept). */
function plainInline(text: string): string {
  return text
    .replace(LINK, (_m, label: string, url: string) => (SAFE_URL.test(url) ? `${label} (${url})` : label))
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, "$1")
    .replace(/__(?=\S)([^_\n]*?\S)__/g, "$1")
    .replace(/(^|[^*\w])\*(?=\S)([^*\n]*?\S)\*(?![*\w])/g, "$1$2");
}

/** The 결과물 without markdown marks (clipboard `text/plain`, .txt): headings and paragraphs, "• " and "1. " lists. */
export function plainText(markdown: string): string {
  return plainOf(blocksOf(markdown));
}

function plainOf(blocks: Block[]): string {
  return blocks
    .filter((b) => b.kind !== "rule")
    .map((b) => {
      switch (b.kind) {
        case "card":
          return cardLine(b.lines);
        case "heading":
          return plainInline(b.text);
        case "para":
        case "quote":
          return b.lines.map(plainInline).join("\n");
        case "code":
          return b.lines.join("\n");
        case "list":
          return b.items.map((i, k) => `${b.ordered ? `${k + 1}.` : "•"} ${plainInline(i)}`).join("\n");
        case "table":
          return b.rows.map((r) => r.map(plainInline).join(" | ")).join("\n");
      }
    })
    .join("\n\n");
}

// ---------- 📺 유튜브 칸 ----------

export type YoutubeFieldName = "제목" | "설명" | "태그" | "썸네일 문구" | "대본";

export interface YoutubeField {
  name: YoutubeFieldName;
  /** What 복사 copies (태그: "a, b, c"). */
  text: string;
  /** YouTube's limit in characters (null: none). */
  limit: number | null;
  over: boolean;
}

const YOUTUBE: { name: YoutubeFieldName; words: string[]; limit: number | null }[] = [
  { name: "제목", words: ["제목", "영상 제목"], limit: 100 },
  { name: "설명", words: ["설명", "영상 설명", "설명란"], limit: 5000 },
  { name: "태그", words: ["태그", "해시태그"], limit: 500 },
  { name: "썸네일 문구", words: ["썸네일 문구", "썸네일"], limit: null },
  { name: "대본", words: ["대본", "스크립트"], limit: null },
];

/** Characters as YouTube counts them (an emoji is one). */
export function charCount(s: string): number {
  return Array.from(s).length;
}

/** A line that opens a 칸: "## 제목", "**제목**", "제목:", "**제목:** 값", "1. 제목 (100자)". `inline`: a value after
 * the label on the same line; `level`: the heading's # count (0: not a heading). */
function fieldHeader(line: string): { name: YoutubeFieldName; inline: string; level: number } | null {
  let s = line.trim();
  const h = /^(#{1,6})\s*/.exec(s);
  const level = h ? h[1].length : 0;
  if (h) s = s.slice(h[0].length);
  const bold = /^(\*\*|__)/.test(s);
  s = s.replace(/^(\*\*|__)/, "");
  // a leading number or emoji ("1." "📌") is decoration
  s = s.replace(/^\d{1,2}[.)]\s*/, "").replace(/^[^\p{L}\p{N}]+\s*/u, "");
  for (const f of YOUTUBE) {
    for (const w of [...f.words].sort((a, b) => b.length - a.length)) {
      if (!s.startsWith(w)) continue;
      let rest = s.slice(w.length).replace(/^\s*\([^)\n]{0,30}\)/, ""); // "(100자 이내)"
      let colon = false;
      let closed = false;
      let m: RegExpExecArray | null;
      if ((m = /^\s*[:：]\s*/.exec(rest))) {
        colon = true;
        rest = rest.slice(m[0].length);
      }
      if (bold && (m = /^\s*(\*\*|__)\s*/.exec(rest))) {
        closed = true;
        rest = rest.slice(m[0].length);
      }
      if (!colon && (m = /^\s*[:：]\s*/.exec(rest))) {
        colon = true;
        rest = rest.slice(m[0].length);
      }
      if (bold && !closed) rest = rest.replace(/(\*\*|__)\s*$/, ""); // "**제목: 값**"
      rest = rest.replace(/\s+#+\s*$/, "").trim();
      if (!(level > 0 || closed || colon)) continue;
      // "## 제목 만들기 팁" is not the 칸: after a bare label only a value behind ":" may follow
      if (rest && !colon && !closed) continue;
      return { name: f.name, inline: rest, level };
    }
  }
  return null;
}

/** Tags as one line: "a, b, c" (# taken off, no doubles). */
export function tagLine(text: string): string {
  // "a, b" or one per line; hashtags ("#a #b") may also be apart by spaces only
  const parts = text
    .split(/[,\n，]/)
    .flatMap((p) => (p.includes("#") ? p.trim().split(/\s+(?=#)/) : [p]));
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const p of parts) {
    const t = plainInline(p.trim().replace(/^(?:[-*+•]|\d{1,3}[.)])\s+/, ""))
      .replace(/^#+/, "")
      .trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      tags.push(t);
    }
  }
  return tags.join(", ");
}

/** 📺 the 칸 found in the 결과물, in YouTube's order (each once: the first one counts). Empty when none. */
export function youtubeFields(markdown: string): YoutubeField[] {
  const found = new Map<YoutubeFieldName, string[]>();
  let current: { name: YoutubeFieldName; level: number; lines: string[] } | null = null;
  for (const line of linesOf(markdown)) {
    const head = fieldHeader(line);
    // a 칸 already found is not opened again: such a line is just text of the 칸 it is in
    if (head && !found.has(head.name)) {
      current = { name: head.name, level: head.level, lines: head.inline ? [head.inline] : [] };
      found.set(current.name, current.lines);
      continue;
    }
    const h = HEADING.exec(line);
    // a heading as big as the 칸's own ends it ("## 대본" … "## 마무리")
    if (h && current && current.level > 0 && h[1].length <= current.level) current = null;
    current?.lines.push(line);
  }
  return YOUTUBE.filter((f) => found.has(f.name))
    .map((f) => {
      const body = found.get(f.name)!.join("\n");
      const text = f.name === "태그" ? tagLine(body) : plainText(body).trim();
      const limit = f.limit;
      return { name: f.name, text, limit, over: limit !== null && charCount(text) > limit };
    })
    .filter((f) => f.text !== "");
}

// ---------- ⬇️ 파일 이름 ----------

export const MAX_FILE_NAME = 80;

function ymd(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/** "레시피 이름 2026-12-21.md": characters files can't have (/ \ : * ? " < > | and control characters) taken out, at
 * most 80 characters before the extension. */
export function fileName(title: string, date: Date | null, ext: "md" | "txt" | "png" | "auco.json"): string {
  const day = date && !Number.isNaN(date.getTime()) ? ymd(date) : "";
  const clean = (s: string) =>
    s
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/[/\\:*?"<>|]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  let base = clean(title).replace(/^\.+/, "") || "결과물";
  const room = MAX_FILE_NAME - (day ? day.length + 1 : 0);
  base = Array.from(base).slice(0, room).join("").trim();
  return `${day ? `${base} ${day}` : base}.${ext}`;
}
