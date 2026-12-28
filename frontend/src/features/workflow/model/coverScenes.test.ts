import { describe, expect, it } from "vitest";
import { cardWarnings, cardWords, isCardLine, readCard, type Card } from "./blogCard";
import { fitting, layoutCard, type Measure } from "./cardLayout";
import { PLAIN_COVER, SCENES, looksFor, pickLook, readUsed, type Kept, type SceneLook } from "./coverScenes";

const measure: Measure = (t, _f, size) => Array.from(t).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 0.9 : 0.5), 0) * size;
type Cover = Extract<Card, { kind: "cover" }>;
function cover(kind: string, items: string[], more: string[] = []): Cover {
  const { card } = readCard(["모양: 표지", "제목: 월세 공제", `꼴: ${kind}`, ...more, ...items.map((i) => `- ${i}`)]);
  if (card?.kind !== "cover") throw new Error("no cover");
  return card;
}
const ALL: Cover[] = [
  cover("문답", ["되나요? | 네", "언제요? | 1월부터"]),
  cover("갈림길", ["질문 | 급여뿐인가요?", "예 | 750만 원 | 총급여", "아니요 | 300만 원"]),
  cover("목록", ["소득 | 300만 원", "나이 | 20세"]),
  cover("계산", ["10,700 × 209"], ["크게: 2,236,300원", "아래: 주휴 포함"]),
  cover("흐름", ["2027년 | 10 | 10%", "2029년 | 11 | 11%", "2033년 | 13 | 13%"]),
  cover("비교", ["월급 | 500만 | 750만", "연금 | 516만 | 812만"], ["머리: 소득 | 전 | 후", "아래: 내년부터"]),
  cover("OX", ["된다? | X | 안 돼요"]),
  cover("OX", ["된다. | O", "안 된다. | X | 돼요"]),
  cover("날짜", [], ["날짜: 2027-01-01", "크게: 1,400만 원"]),
  cover("풀이", ["소득이 [300만 원 이하]면 된다."]),
];

describe("covers written by hand", () => {
  it("draws every look inside the picture", () => {
    const seen = new Set<string>();
    for (const card of ALL)
      for (const scene of looksFor(card)) {
        const l = layoutCard(card, { tone: 0, form: 0, scene }, measure);
        expect(l.problem, scene).toBeNull();
        if (l.problem !== null) continue;
        seen.add(scene);
        for (const s of l.shapes) {
          if (s.kind === "path") expect(s.d, scene).not.toMatch(/NaN|undefined|Infinity/);
          if (s.kind !== "text") continue;
          const w = measure(s.text, s.font, s.size);
          const left = s.align === "center" ? s.x - w / 2 : s.align === "right" ? s.x - w : s.x;
          expect(left, `${scene}: ${s.text}`).toBeGreaterThanOrEqual(0);
          expect(left + w, `${scene}: ${s.text}`).toBeLessThanOrEqual(1080);
          expect(s.y + s.size / 2, `${scene}: ${s.text}`).toBeLessThanOrEqual(1080);
        }
      }
    expect(seen.size).toBe(SCENES.length);
  });
  it("never cuts words: too long is told", () => {
    const long = cover("목록", ["가나다 ".repeat(40), "나"]);
    expect(fitting(long, measure)).toEqual([]);
    for (const card of ALL) expect(fitting(card, measure)).toEqual(looksFor(card));
  });
  it("offers only looks that suit how much there is to say", () => {
    expect(looksFor(cover("문답", ["되나요? | 네"]))).toEqual(["대화", "문자"]);
    expect(looksFor(cover("목록", ["가", "나"]))).toContain("붙임쪽지");
    expect(looksFor(cover("목록", ["가", "나"], ["아래: 다"]))).not.toContain("붙임쪽지");
    expect(looksFor(cover("OX", ["가 | O"]))).toEqual(["퀴즈"]);
  });
  it("falls back to the plain cover and says why", () => {
    for (const [kind, items, more] of [
      ["그림", ["가"], []],
      ["갈림길", ["예 | 가"], []],
      ["흐름", ["2027 | 많이", "2028 | 3"], []],
      ["날짜", [], ["날짜: 2027-02-30"]],
      ["OX", ["가 | 몰라"], []],
      ["계산", ["1 + 1"], []],
    ] as [string, string[], string[]][]) {
      const card = cover(kind, items, more);
      expect(card.scene, kind).toBeUndefined();
      expect(cardWarnings(card, "2027 2028 3 1 2 30")[0], kind).toContain("기본 표지로 그렸어요");
      expect(layoutCard(card, { tone: 0, form: 0 }, measure).problem).toBeNull();
    }
  });
  it("checks the numbers on it, and tells what it doesn't show", () => {
    expect(cardWarnings(cover("목록", ["가 | 999만 원", "나"]), "")).toEqual(["본문에 없는 숫자예요: 9,990,000"]);
    expect(cardWarnings(cover("날짜", [], ["날짜: 2027-03-05"]), "1월 1일")).toEqual(["본문에 없는 숫자예요: 3 · 5"]);
    expect(cardWarnings(cover("흐름", ["1월 | 10 | 10%", "2월 | 11 | 11%", "3월 | 30 | 13%"]), "1 2 3 10 11 13")).toEqual(["선 높이와 적힌 숫자가 달라요: 3월"]);
    expect(cardWarnings(cover("문답", ["가 | 나"], ["크게: 다", "아래: 라"]), "")).toEqual(["이 꼴의 표지에는 보이지 않아요: 크게 · 아래"]);
  });
  it("says all of it to a screen reader, without the marks", () => {
    expect(cardWords(ALL[9])).toContain("소득이 300만 원 이하면 된다.");
    expect(cardWords(ALL[7])).toContain("안 된다. 아니에요 돼요");
  });
  it("puts points of a line as far apart as their times", () => {
    const l = layoutCard(ALL[4], { tone: 0, form: 0, scene: "화이트보드" }, measure);
    const at = (t: string) => (l.problem === null ? l.shapes.find((s) => s.kind === "text" && s.text === t) : undefined) as { x: number };
    expect((at("2033년").x - at("2029년").x) / (at("2029년").x - at("2027년").x)).toBeCloseTo(2);
  });
  it("writes the other pictures by hand too, or as before when they don't fit so", () => {
    const { card } = readCard(["모양: 표", "제목: 가", "머리: 나 | 다", "- 1 | 2", "- 3 | 4", "출처: 라"]);
    const look = { tone: 0, form: 0, scene: "공책" } as const;
    const l = layoutCard(card!, look, measure);
    expect(l.problem === null && l.shapes.every((s) => s.kind !== "text" || s.font === "hand")).toBe(true);
    const m = layoutCard(card!, look, (t, f, size) => (f === "hand" ? 9999 : measure(t, f, size)));
    expect(m).toEqual(layoutCard(card!, { tone: 0, form: 0 }, measure));
    expect(layoutCard(card!, { ...look, scene: "대화" }, measure)).toEqual(m);
  });
});

describe("found in review", () => {
  const flow = (points: string[], more: string[] = []) => cover("흐름", points, more);
  const texts = (card: Cover, scene: "화이트보드" | "퀴즈" | "붙임쪽지") => {
    const l = layoutCard(card, { tone: 0, form: 0, scene }, measure);
    return l.problem === null ? l.shapes.filter((s) => s.kind === "text") : [];
  };
  it("keeps the labels of a line apart", () => {
    for (const values of [[1, 6, 8, 28], [27, 15, 13, 12], [1, 30, 2, 28], [5, 5, 5, 5], [10, 11, 12, 13]]) {
      const card = flow(values.map((v, i) => `${2030 + i * 2}년 | ${v} | ${v}만 원`));
      const boxes = texts(card, "화이트보드").filter((t) => t.text.endsWith("만 원"));
      expect(boxes, String(values)).toHaveLength(4);
      for (const a of boxes)
        for (const b of boxes) {
          const [wa, wb] = [a, b].map((t) => measure(t.text, t.font, t.size) / 2);
          if (a !== b) expect(Math.abs(a.x - b.x) >= wa + wb || Math.abs(a.y - b.y) >= (a.size + b.size) / 2, `${values}: ${a.text} ${b.text}`).toBe(true);
        }
    }
  });
  it("reads a year with a month as one time", () => {
    const at = (names: string[]) => names.map((n) => texts(flow(names.map((x, i) => `${x} | ${i + 1} | ${i + 1}%`)), "화이트보드").find((t) => t.text === n)!.x);
    const [a, b, c] = at(["2026년 12월", "2027년 3월", "2027년 9월"]);
    expect((c - b) / (b - a)).toBeCloseTo(2);
    const [d, e, f] = at(["2027년 1분기", "2027년 2분기", "2027년 4분기"]);
    expect((f - e) / (e - d)).toBeCloseTo(2);
  });
  it("tells of a line that goes another way than its words, and of heights the post doesn't have", () => {
    expect(cardWarnings(flow(["1월 | 5 | 5%", "2월 | -10 | 10%", "3월 | 15 | 15%"]), "1 2 3 5 10 15")).toEqual(["선의 오르내림과 적힌 글이 달라요: 2월"]);
    expect(cardWarnings(flow(["1월 | 5 | 조금", "2월 | 99 | 많이"]), "1 2")).toEqual(["본문에 없는 숫자예요: 5 · 99"]);
  });
  it("tells of another year than the post's, and of items beside a day", () => {
    const day = cover("날짜", [], ["날짜: 2026-01-01"]);
    expect(cardWarnings(day, "2027년 1월 1일부터")).toEqual(["본문과 다른 해예요: 2026년"]);
    expect(cardWarnings(day, "1월 1일부터")).toEqual([]);
    expect(cover("날짜", ["준비물 | 신분증"], ["날짜: 2027-01-01"]).sceneProblem).toContain("항목");
  });
  it("keeps the two notes apart, and the title on the quiz", () => {
    const notes = layoutCard(cover("목록", ["신청은 | 가입자 신청은 300만", "네 | 2027년부터"]), { tone: 0, form: 0, scene: "붙임쪽지" }, measure);
    const boxes = notes.problem === null ? notes.shapes.filter((s) => s.kind === "box") : [];
    expect(boxes[0].x + boxes[0].w).toBeLessThan(boxes[1].x);
    expect(texts(cover("OX", ["된다? | X"]), "퀴즈").map((t) => t.text).join(" ")).toContain("월세 공제");
  });
  it("reads 날짜 and 꼴 as names only on a cover with a 꼴", () => {
    const old = readCard(["모양: 표지", "제목: 가", "아래: 신청 기간", "날짜: 1월 1일부터"]).card;
    expect(old).toMatchObject({ bottom: "신청 기간 날짜: 1월 1일부터" });
    expect(isCardLine("날짜: 2027년 1월", ["모양: 표지", "제목: 가"])).toBe(false);
    expect(isCardLine("날짜: 2027-01-01", ["모양: 표지", "꼴: 날짜"])).toBe(true);
  });
  it("draws another kind of cover in a look of its own", () => {
    const card = cover("목록", ["가", "나"]);
    expect(layoutCard(card, { tone: 0, form: 0, scene: "대화" }, measure)).toEqual(layoutCard(card, { tone: 0, form: 0, scene: "공책" }, measure));
  });
});

describe("which look", () => {
  const fits = ["공책", "수첩", "냉장고 메모"] as const;
  const k = (now: SceneLook): Kept => ({ first: now, now });
  it("takes the one not used for the longest, and keeps it", () => {
    expect(pickLook(9, fits, { 6: k("공책"), 7: k("수첩"), 8: k("냉장고 메모") })).toEqual(k("공책"));
    expect(pickLook(9, fits, { 7: k("공책"), 8: k("수첩") })).toEqual(k("냉장고 메모"));
    expect(pickLook(9, fits, { 8: k("공책"), 9: k("공책") })).toEqual(k("공책"));
    expect(pickLook(9, [], {})).toBeNull();
  });
  it("keeps what the owner picked while it fits", () => {
    const mine: Kept = { first: "공책", now: PLAIN_COVER };
    expect(pickLook(9, fits, { 9: mine })).toBe(mine);
    expect(pickLook(9, fits, { 9: mine }, false)?.now).not.toBe(PLAIN_COVER);
    expect(pickLook(9, ["수첩"], { 9: k("공책") })).toEqual(k("수첩"));
  });
  it("goes through all of them before one comes again", () => {
    const used: Record<string, Kept> = {};
    for (let run = 1; run <= 9; run++) used[run] = pickLook(run, fits, used)!;
    for (let run = 1; run <= 7; run++) expect(new Set([used[run].now, used[run + 1].now, used[run + 2].now]).size).toBe(3);
  });
  it("reads only what it wrote", () => {
    const good = { 3: k("공책"), 4: { first: "수첩", now: PLAIN_COVER } };
    expect(readUsed(JSON.stringify({ ...good, 5: { first: "없는 것", now: "공책" }, 6: null, 7: "공책", x: k("공책") }))).toEqual(good);
    for (const bad of [null, "", "[", "null", "3"]) expect(readUsed(bad)).toEqual({});
  });
});
