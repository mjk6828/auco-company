import { describe, expect, it } from "vitest";
import { ART_NAMES, CARD_WIDTH, FORMS, MIN_TEXT, TONES, cardWarnings, cardWords, layoutCard, lookOf, numbersIn, readCard, readChoice, tonesFor, NO_CHOICE, FITTING, type Card, type Look, type Measure, type Shape } from "./blogCard";

const lines = (s: string) => s.trim().split("\n");
const BARS = `
모양: 막대
위: 얼마나 오를까
제목: 최저임금으로 일하면 이만큼 올라요
- 주 40시간 | 18240 | +18,240원
- 주 20시간 | 9,120 | +9,120원
- 주 14시간 | 0 | 그대로
출처: 고용노동부 고시 금액으로 계산`;
const CONDITIONS = `
모양: 조건
제목: 90%만 받을 수도 있나요?
- 1년 이상 일하기로 계약했나요?
- 수습을 시작한 지 3개월 이내인가요?
모두: 9,630원부터
아니면: 10,700원 이상
출처: 최저임금법 제5조`;
const COVER = "모양: 표지\n위: 1월 1일부터\n제목: 2027년 최저임금\n크게: 1만700원\n아래: 내 월급은\n그림: 돈";
const card = (s: string): Card => {
  const r = readCard(lines(s));
  if (!r.card) throw new Error(r.problem);
  return r.card;
};
const problem = (s: string) => readCard(lines(s)).problem;
/** Every letter as wide as it is high, spaces and ASCII half. */
const measure: Measure = (t, _f, size) => Array.from(t).reduce((n, c) => n + (c.charCodeAt(0) < 256 ? 0.5 : 1), 0) * size;

describe("readCard", () => {
  it("reads the three forms", () => {
    expect(card(COVER)).toEqual({ kind: "cover", top: "1월 1일부터", title: "2027년 최저임금", caption: "2027년 최저임금", big: "1만700원", bottom: "내 월급은", art: "돈" });
    expect(card(BARS)).toMatchObject({ kind: "bars", bars: [{ name: "주 40시간", value: 18240, label: "+18,240원" }, { value: 9120 }, { value: 0 }] });
    expect(card(CONDITIONS)).toMatchObject({ kind: "conditions", all: "9,630원부터", otherwise: "10,700원 이상" });
  });
  it("takes a drawing it doesn't know as the plain one, and drops marks and hidden characters", () => {
    expect(card("모양: 표지\n제목: **굵\u202e은** `제목`\n그림: http://a.com/x.png")).toMatchObject({ art: "기본", title: "굵 은 제목" });
  });
  it("says why a card can't be drawn", () => {
    expect(problem("모양: 표지")).toBe("제목이 없어요");
    expect(problem("제목: 가")).toBe("모양이 없어요");
    expect(problem("제목: 가\n모양: 원")).toBe("모르는 모양이에요");
    for (const bad of ["많이", "-3", "1e9", "0x10", "", "Infinity", "1".repeat(16)])
      expect(problem(BARS.replace("18240", bad)), bad).toBe("막대의 숫자가 이상해요");
    expect(problem("모양: 막대\n제목: 가\n- 가 | 1\n출처: 나")).toBe("막대는 2~5개여야 해요");
    expect(problem("모양: 막대\n제목: 가\n- 가 | 0\n- 나 | 0\n출처: 나")).toBe("막대의 숫자가 모두 0이에요");
    expect(problem(BARS.replace(/출처.*/, ""))).toBe("출처가 없어요");
    expect(problem(CONDITIONS.replace(/아니면.*/, ""))).toBe("'모두'나 '아니면'이 없어요");
    expect(problem(`${COVER}\n${"가: 나\n".repeat(30)}`)).toBe("내용이 너무 길어요");
    expect(problem(`모양: 표지\n제목: ${"가".repeat(1001)}`)).toBe("내용이 너무 길어요");
  });
  it("goes on with a line that has no name, and never drops one", () => {
    expect(card(`${BARS}\n세금 빼기 전: 금액이에요`)).toMatchObject({ source: "고용노동부 고시 금액으로 계산 세금 빼기 전: 금액이에요" });
    expect(card(BARS.replace("- 주 40시간", "-주 40시간"))).toMatchObject({ bars: [{ name: "주 40시간" }, {}, {}] });
    expect(problem("뭔가 있어요\n모양: 표지\n제목: 가")).toBe("알 수 없는 줄이 있어요");
    expect(problem("모양: 표지\n제목: 가\n제목: 나")).toBe("'제목'이 두 번 나와요");
  });
  it("gives all its words to a screen reader", () => {
    expect(cardWords(card(BARS))).toContain("주 40시간 +18,240원");
    expect(cardWords(card(CONDITIONS))).toContain("모두 맞으면 9,630원부터");
  });
});

describe("numbers", () => {
  it("reads Korean units as the same number", () => {
    expect(numbersIn("1만700원 10,700원 2억 3,000만원 1억2000만 3.7% 5조")).toEqual([10700, 10700, 230000000, 120000000, 3.7, 5e12]);
    expect(numbersIn("1월 1일, 40시간 20시간")).toEqual([1, 1, 40, 20]);
    expect(numbersIn("1만 원, 700원")).toEqual([10000, 700]);
  });
  it("is sharp with fractions and doesn't join years", () => {
    expect(numbersIn("2.3억, 0.07만 2025,2026 1만7백원")).toEqual([230000000, 700, 2025, 2026, 10700]);
  });
  it("checks the caption, and a value whose words have no number", () => {
    expect(cardWarnings(card("모양: 표지\n제목: 가\n설명: 999명"), "")).toEqual(["본문에 없는 숫자예요: 999"]);
    expect(cardWarnings(card("모양: 막대\n제목: 가\n- 서울 | 999 | 많음\n- 부산 | 2 | 적음\n출처: 나"), "2")).toEqual(["본문에 없는 숫자예요: 999"]);
  });
  it("reads 천 and 천만 too", () => {
    expect(numbersIn("1만 8천원, 3천만원, 1억 5천만원, 2만 700원")).toEqual([18000, 3e7, 1.5e8, 20700]);
  });
  it("tells of a number the post doesn't have", () => {
    expect(cardWarnings(card(COVER), "2027년 1월 1일부터 10,700원")).toEqual([]);
    expect(cardWarnings(card(BARS), "40시간 20시간 14시간 9,120원")).toEqual(["본문에 없는 숫자예요: 18,240"]);
  });
  it("knows a difference of two numbers of the post, unless it is small", () => {
    expect(cardWarnings(card(BARS), "40 20 14 495,360원 513,600원 247,680원 256,800원")).toEqual([]);
    expect(cardWarnings(card("모양: 표지\n제목: 30명"), "50명 20명")).toEqual(["본문에 없는 숫자예요: 30"]);
  });
  it("takes values in another unit than the words", () => {
    const c = "모양: 막대\n제목: 가\n- 기존 | 30000 | 3억원\n- 변경 | 40000 | 4억원\n출처: 나";
    expect(cardWarnings(card(c), "3억원에서 4억원")).toEqual([]);
    expect(cardWarnings(card(c.replace("40000", "50000")), "3억원에서 4억원")).toEqual(["막대 길이와 적힌 숫자가 달라요: 기존 · 변경"]);
  });
  it("tells of a bar whose words say another number", () => {
    expect(cardWarnings(card(BARS.replace("+18,240원", "+81,240원").replace("0 | 그대로", "5320 | +5,320원")), "40 20 14 81,240 9,120 5,320")).toEqual(["막대 길이와 적힌 숫자가 달라요: 주 40시간"]);
    expect(cardWarnings(card(BARS.replace("18240", "18000").replace("+18,240원", "1만 8천원")), "18,000 40 20 14 9120")).toEqual([]);
  });
});

describe("layoutCard", () => {
  const plain = { tone: 0, form: 0, art: null };
  const draw = (c: Card, look: Look = plain, m = measure) => {
    const l = layoutCard(c, look, m);
    if (l.problem !== null) throw new Error(l.problem);
    return l;
  };
  const texts = (s: Shape[]) => s.filter((x) => x.kind === "text");
  const inside = (l: ReturnType<typeof draw>) => {
    for (const s of l.shapes) {
      if (s.kind === "hill" || s.kind === "thing") continue;
      if (s.kind === "box") {
        expect(s.x).toBeGreaterThanOrEqual(0);
        expect(s.x + s.w).toBeLessThanOrEqual(CARD_WIDTH);
        expect(s.y + s.h).toBeLessThanOrEqual(l.height);
        continue;
      }
      const w = measure(s.text, s.font, s.size);
      const left = s.align === "left" ? s.x : s.align === "center" ? s.x - w / 2 : s.x - w;
      expect(left).toBeGreaterThanOrEqual(0);
      expect(left + w, s.text).toBeLessThanOrEqual(CARD_WIDTH);
      expect(s.y + s.size / 2).toBeLessThanOrEqual(l.height);
      expect(s.size).toBeGreaterThanOrEqual(MIN_TEXT);
    }
  };
  it("keeps everything inside, also with long words", () => {
    for (const form of FORMS.keys()) for (const c of [COVER, BARS, CONDITIONS, CONDITIONS.replace("1년 이상 일하기로 계약했나요?", "가".repeat(40)), COVER.replace("1만700원", "1억 2,345만 6,789원")]) inside(draw(card(c), { ...plain, form }));
  });
  it("draws bars to scale from 0", () => {
    const w = draw(card(BARS)).shapes.filter((s) => s.kind === "box" && s.fill === TONES[0].bar).map((s) => (s.kind === "box" ? s.w : 0));
    expect(w).toHaveLength(2); // 0 has no bar
    expect(w[0] / w[1]).toBeCloseTo(2);
  });
  it("keeps every word or refuses the card", () => {
    const said = texts(draw(card(CONDITIONS)).shapes).map((t) => t.text).join("");
    for (const w of ["1년", "계약했나요?", "9,630원부터", "10,700원", "제5조"]) expect(said).toContain(w);
    expect(layoutCard(card(COVER.replace("2027년 최저임금", "가나다 ".repeat(60))), plain, measure).problem).toBe("글이 너무 길어 다 들어가지 않아요");
    expect(layoutCard(card(BARS.replace("+18,240원", "가".repeat(30))), plain, measure).problem).toBe("글이 너무 길어 다 들어가지 않아요");
  });
  it("makes a full cover smaller instead of refusing it", () => {
    const full = "모양: 표지\n위: 1월 1일부터\n제목: 청년 월세 지원 신청 방법과 대상 정리\n크게: 월 20만원\n아래: 최대 12개월까지 받을 수 있어요 그리고 조금 더 긴 줄이에요";
    inside(draw(card(full)));
  });
  it("is square for a cover, with the drawing under the words", () => {
    const l = draw(card(COVER));
    expect(l.height).toBe(CARD_WIDTH);
    expect(l.shapes[0]).toEqual({ kind: "hill", y: 520, fill: TONES[0].hill });
    expect(l.shapes[1]).toMatchObject({ kind: "thing", name: "coins" });
  });
  it("draws every cover form with every drawing and inside the picture", () => {
    for (const form of FORMS.keys())
      for (const art of ART_NAMES) {
        const l = draw(card(COVER), { tone: 1, form, art });
        inside(l);
        expect(l.back).toBe(TONES[1].back);
        expect(l.shapes.filter((s) => s.kind === "thing").length > 1).toBe(form === 0);
      }
  });
  it("goes back to the hill when a word is too wide for the form", () => {
    // at the smallest letters 34 fit beside the hill (920), not on the white panel (848)
    const c = card(`모양: 표지\n제목: 가\n크게: ${"가".repeat(34)}`);
    const l = draw(c, { ...plain, form: 1 });
    expect(l.shapes[0].kind).toBe("hill");
    expect(draw(card(COVER), { ...plain, form: 1 }).shapes[0].kind).toBe("box");
  });
  it("draws the other cards in the post's tone", () => {
    for (const c of [BARS, CONDITIONS]) expect(draw(card(c), { ...plain, tone: 2 }).back).toBe(TONES[2].back);
  });
});

describe("the look of a post", () => {
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
    return (x + 0.05) / (y + 0.05);
  };
  it("has letters that can be read in every tone", () => {
    for (const t of TONES)
      for (const [ink, on] of [[t.deep, t.back], [t.deep, "#ffffff"], ["#3d3a50", t.hill], ["#6f6b80", t.back]])
        expect(contrast(ink, on), `${t.name} ${ink} ${on}`).toBeGreaterThanOrEqual(ink === "#6f6b80" ? 4 : 4.5);
  });
  it("suits the drawing, and differs between runs in a row about the same thing", () => {
    for (const art of ART_NAMES) {
      const looks = Array.from({ length: 9 }, (_, i) => lookOf(i + 14, art));
      for (const l of looks) expect(FITTING[art]).toContain(TONES[l.tone].name);
      expect(new Set(looks.map((l) => `${l.tone} ${l.form}`)).size).toBe(9);
      looks.slice(1).forEach((l, i) => expect(l.tone).not.toBe(looks[i].tone));
      expect([...tonesFor(art)].sort()).toEqual([...TONES.keys()]);
    }
  });
  it("takes the owner's choice, and the colors of the drawing chosen", () => {
    expect(lookOf(14, "돈", { tone: 6, form: 2, art: null })).toEqual({ tone: 6, form: 2, art: null });
    const l = lookOf(14, "돈", { ...NO_CHOICE, art: "로켓" });
    expect(FITTING.로켓).toContain(TONES[l.tone].name);
    expect(l.art).toBe("로켓");
    expect(lookOf(NaN, "돈")).toEqual(lookOf(0, "돈"));
  });
  it("reads a kept choice, and nothing odd", () => {
    for (const c of [{ tone: 7, form: 2, art: "로켓" }, { tone: null, form: 1, art: null }]) expect(readChoice(JSON.stringify(c))).toEqual(c);
    for (const bad of [null, "", "{", "null", "3", '{"tone":8,"form":0,"art":null}', '{"tone":0,"form":-1,"art":null}', '{"tone":"0","form":0,"art":null}', '{"tone":0,"form":0,"art":"x"}', '{"tone":0,"form":0}'])
      expect(readChoice(bad), String(bad)).toEqual(NO_CHOICE);
  });
});
