import { describe, expect, it } from "vitest";
import { ART_NAMES, FITTING, FORMS, NO_CHOICE, TONES, cardWarnings, cardWords, lookOf, numbersIn, readCard, readChoice, tonesFor, type Card, type Look } from "./blogCard";
import { CARD_WIDTH, DOWN, DOWN_DARK, GOLD, INK, MIN_TEXT, PALE, SOFT, UP, UP_DARK, layoutCard, type Measure, type Shape } from "./cardLayout";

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
const CELLS = `${COVER}
- 낸드 계약가 | ▼ 약 8%
- D램 계약가 | ▲ 1.8%
- D램 현물가 | ▼ 16%`;
const SIGNED = `
모양: 막대
제목: 낸드 계약가 전망
- 2026년 4분기 | 8~13 | +8~13%
- 2027년 1분기 | -5~0 | −5~0%
- 견줌 | -3 | ▼ 3%
출처: 트렌드포스`;
const NUMBERS = `
모양: 숫자
제목: 무엇이 내렸나
- 낸드 | ▼ 약 8% | 23개월 만의 첫 하락
- D램 | ▲ 1.8%
출처: 트렌드포스`;
const TABLE = `
모양: 표
제목: 무엇이 내리고 무엇이 올랐나
머리: 칩 | 거래 | 값 | 변화
- 128Gb MLC 낸드 | 계약가 | 28.20달러 | ▼ 약 8%
- DDR5 2Gx8 D램 | 현물가 |  | ▼ 16%
- | DDR4 8Gb D램 | 계약가 | 28달러 | ▲ 1.8% |
출처: 트렌드포스`;
const ALL = [COVER, CELLS, BARS, SIGNED, NUMBERS, TABLE, CONDITIONS];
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
    expect(card(COVER)).toEqual({ kind: "cover", top: "1월 1일부터", title: "2027년 최저임금", caption: "2027년 최저임금", big: "1만700원", bottom: "내 월급은", art: "돈", cells: [] });
    expect(card(BARS)).toMatchObject({ kind: "bars", bars: [{ name: "주 40시간", from: 18240, to: 18240, label: "+18,240원" }, { to: 9120 }, { to: 0 }] });
    expect(card(CONDITIONS)).toMatchObject({ kind: "conditions", all: "9,630원부터", otherwise: "10,700원 이상" });
  });
  it("reads number cells, tables, and bars that go down or span a range", () => {
    expect(card(CELLS)).toMatchObject({ cells: [{ name: "낸드 계약가", value: "▼ 약 8%", note: "" }, {}, {}] });
    expect(card(NUMBERS)).toMatchObject({ kind: "numbers", cells: [{ note: "23개월 만의 첫 하락" }, { note: "" }] });
    expect(card(TABLE)).toMatchObject({ kind: "table", head: ["칩", "거래", "값", "변화"], rows: [{}, ["DDR5 2Gx8 D램", "현물가", "–", "▼ 16%"], ["DDR4 8Gb D램", "계약가", "28달러", "▲ 1.8%"]] });
    expect(card(SIGNED)).toMatchObject({ bars: [{ from: 8, to: 13 }, { from: -5, to: 0 }, { from: -3, to: -3 }] });
    expect(card(SIGNED.replace("-5~0", "0 ~ −5"))).toMatchObject({ bars: [{}, { from: -5, to: 0 }, {}] });
  });
  it("keeps empty cells at the edges of a table, and draws a cover with a plain list as before", () => {
    const t = (rows: string) => card(`모양: 표\n제목: 가\n머리: | 값 | 변화\n${rows}\n출처: 나`);
    expect(t("- | 28 |\n- DDR5 | 30 | \n- | 가 | 1 | 2 |")).toMatchObject({ head: ["", "값", "변화"], rows: [["–", "28", "–"], ["DDR5", "30", "–"], ["가", "1", "2"]] });
    expect(card(`${COVER}\n- 반도체 이야기`)).toMatchObject({ kind: "cover", cells: [] });
  });
  it("says what is wrong with them", () => {
    expect(problem(`${COVER}\n- 하나 | 1`)).toBe("숫자 칸은 2~4개여야 해요");
    expect(problem(`${COVER}\n- 하나 | 1\n- 둘`)).toBe("숫자 칸에 이름이나 값이 없어요");
    expect(problem(NUMBERS.replace("출처: 트렌드포스", ""))).toBe("출처가 없어요");
    expect(problem(TABLE.replace("머리: 칩 | 거래 | 값 | 변화", ""))).toBe("표의 머리가 없어요");
    expect(problem(TABLE.replace(" | 변화", ""))).toBe("표의 칸 수가 머리와 달라요");
    expect(problem(TABLE.replace("머리: 칩 | 거래 | 값 | 변화", "머리: 칩"))).toBe("표는 2~5칸이어야 해요");
    for (const bad of ["1~2~3", "~3", "1e9", "8%", "--3"]) expect(problem(SIGNED.replace("8~13 |", `${bad} |`)), bad).toBe("막대의 숫자가 이상해요");
  });
  it("takes a drawing it doesn't know as the plain one, and drops marks and hidden characters", () => {
    expect(card("모양: 표지\n제목: **굵\u202e은** `제목`\n그림: http://a.com/x.png")).toMatchObject({ art: "기본", title: "굵 은 제목" });
  });
  it("says why a card can't be drawn", () => {
    expect(problem("모양: 표지")).toBe("제목이 없어요");
    expect(problem("제목: 가")).toBe("모양이 없어요");
    expect(problem("제목: 가\n모양: 원")).toBe("모르는 모양이에요");
    for (const bad of ["많이", "1e9", "0x10", "", "Infinity", "1".repeat(16)])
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
  it("checks the numbers of cells, tables and ranges against the post", () => {
    const post = "낸드 8% D램 1.8% 16% 128Gb 28.20달러 DDR5 2Gx8 DDR4 8Gb 28달러 23개월 2027년 1월 1일 10,700원";
    for (const c of [CELLS, NUMBERS, TABLE]) expect(cardWarnings(card(c), post)).toEqual([]);
    expect(cardWarnings(card(CELLS.replace("1.8%", "9.9%")), post)).toEqual(["본문에 없는 숫자예요: 9.9"]);
    expect(cardWarnings(card(TABLE.replace("28.20달러", "77달러")), post)).toEqual(["본문에 없는 숫자예요: 77"]);
    const fore = "2026년 4분기 8~13% 2027년 1분기 0~5% 3%";
    expect(cardWarnings(card(SIGNED), fore)).toEqual([]);
    expect(cardWarnings(card(SIGNED.replace("8~13 |", "8~31 |")), fore)).toEqual(["막대 길이와 적힌 숫자가 달라요: 2026년 4분기"]);
  });
  it("reads a range with one unit, and says nothing about one over 0", () => {
    expect(numbersIn("8~13만원, 1만~2만원, 2026~2027년")).toEqual([80000, 130000, 10000, 20000, 2026, 2027]);
    const c = (a: string) => card(`모양: 막대\n제목: 가\n- 가 | ${a}\n- 나 | 50000 | 5만원\n- 다 | 70000 | 7만원\n출처: 라`);
    expect(cardWarnings(c("80000~130000 | 8~13만원"), "8~13만원 5만원 7만원")).toEqual([]);
    expect(cardWarnings(card(SIGNED.replace("8~13 | +8~13%", "-5~3 | −5~3%")), "2026 4 5 3 2027 1 0")).toEqual([]);
  });
  it("tells of a bar whose words have a number and it has none", () => {
    expect(cardWarnings(card("모양: 막대\n제목: 가\n- 가 | 0 | 8%\n- 나 | 5 | 5%\n- 다 | 3 | 3%\n출처: 라"), "8 5 3")).toEqual(["막대 길이와 적힌 숫자가 달라요: 가"]);
  });
  it("tells of a bar that goes the other way than its words", () => {
    for (const label of ["–3%", "약 -3%", "▼ 3%", "값 ▼3%"]) expect(cardWarnings(card(SIGNED.replace("-3 | ▼ 3%", `3 | ${label}`)), "2026 4 8 13 2027 1 5 0 3"), label).toEqual(["막대 방향과 적힌 글의 오르내림이 달라요: 견줌"]);
    expect(cardWarnings(card(SIGNED.replace("▼ 3%", "+3%")), "2026 4 8 13 2027 1 5 0 3")).toEqual(["막대 방향과 적힌 글의 오르내림이 달라요: 견줌"]);
    expect(cardWarnings(card(SIGNED.replace("-3 |", "3 |")), "2026 4 8 13 2027 1 5 0 3")).toEqual(["막대 방향과 적힌 글의 오르내림이 달라요: 견줌"]);
  });
});

describe("layoutCard", () => {
  const plain: Look = { tone: 0, form: 0 };
  const draw = (c: Card, look = plain) => {
    const l = layoutCard(c, look, measure);
    if (l.problem !== null) throw new Error(l.problem);
    return l;
  };
  const texts = (s: Shape[]) => s.flatMap((x) => (x.kind === "text" ? [x] : []));
  const boxes = (s: Shape[], fill: string) => s.flatMap((x) => (x.kind === "box" && x.fill === fill ? [x] : []));
  const placed = (l: ReturnType<typeof draw>) =>
    texts(l.shapes).map((s) => {
      const w = measure(s.text, s.font, s.size);
      const left = s.align === "left" ? s.x : s.align === "center" ? s.x - w / 2 : s.x - w;
      return { text: s.text, size: s.size, left, right: left + w, top: s.y - s.size / 2, bottom: s.y + s.size / 2 };
    });
  const tidy = (l: ReturnType<typeof draw>) => {
    for (const s of l.shapes)
      if (s.kind === "box") {
        expect(Math.min(s.x, s.y, s.w, s.h)).toBeGreaterThanOrEqual(0);
        expect(s.x + s.w).toBeLessThanOrEqual(CARD_WIDTH);
        expect(s.y + s.h).toBeLessThanOrEqual(l.height);
      }
    const words = placed(l);
    words.forEach((a, i) => {
      expect(Math.min(a.left, a.top), a.text).toBeGreaterThanOrEqual(0);
      expect(a.right, a.text).toBeLessThanOrEqual(CARD_WIDTH);
      expect(a.bottom, a.text).toBeLessThanOrEqual(l.height);
      expect(a.size).toBeGreaterThanOrEqual(MIN_TEXT);
      for (const b of words.slice(i + 1))
        expect(a.right <= b.left + 0.01 || b.right <= a.left + 0.01 || a.bottom <= b.top + 0.01 || b.bottom <= a.top + 0.01, `${a.text} / ${b.text}`).toBe(true);
    });
  };
  it("keeps everything inside and no words on each other, in every form", () => {
    const long = [
      CONDITIONS.replace("1년 이상 일하기로 계약했나요?", "가".repeat(40)),
      COVER.replace("1만700원", "1억 2,345만 6,789원"),
      COVER.replace("2027년 최저임금", "청년 월세 지원 신청 방법과 대상 정리"),
      CELLS.replace("D램 계약가", "아주 긴 이름을 가진 D램 계약가").replace("▼ 16%", "약 2조 5천억원"),
      `${CELLS}\n- 넷째 칸 이름 | 1,234,567원`,
      "모양: 막대\n제목: 가\n- 하나 | 0 | 하락 28.20달러\n- 둘 | 1 | 1\n- 셋 | -9 | -9\n- 넷 | 2 | 2\n- 다섯 | 3 | 3\n출처: 나",
      NUMBERS.replace("23개월 만의 첫 하락", "삼성전자 최저임금으로 스물세 달 만에 처음으로 내렸어요"),
      SIGNED.replace("2026년 4분기", "2026년 마지막 분기 전망"),
      TABLE.replace("128Gb MLC 낸드", "128Gb MLC 낸드 플래시 메모리 카드와 USB에 쓰는 칩").replace("| 계약가 | 28.20달러", "| 큰 업체끼리 정하는 값 | 28.20달러에서 조금 더"),
    ];
    for (const form of FORMS.keys()) for (const c of [...ALL, ...long]) tidy(draw(card(c), { ...plain, form }));
  });
  it("draws bars to scale from 0", () => {
    const w = boxes(draw(card(BARS)).shapes, TONES[0].deep).filter((s) => s.h === 40).map((s) => s.w);
    expect(w).toHaveLength(2); // 0 has no bar
    expect(w[0] / w[1]).toBeCloseTo(2);
  });
  it("hangs columns from one line at 0, ranges where they are", () => {
    const s = draw(card(SIGNED)).shapes;
    const [up] = boxes(s, UP);
    const [range, down] = boxes(s, DOWN);
    const zero = up.y + up.h * (13 / 5);
    expect(up.h / range.h).toBeCloseTo(1);
    expect(range.y).toBeCloseTo(zero);
    expect(down.y).toBeCloseTo(zero);
    expect(down.h / range.h).toBeCloseTo(3 / 5);
    expect(texts(s).some((t) => t.text.includes("범위"))).toBe(true);
    expect(texts(draw(card(SIGNED.replace("8~13 |", "8 |").replace("-5~0", "-5"))).shapes).some((t) => t.text.includes("범위"))).toBe(false);
  });
  it("draws a range over 0 without a color for up or down", () => {
    const s = draw(card(SIGNED.replace("8~13 | +8~13%", "-4~4 | −4~4%"))).shapes;
    expect(boxes(s, UP)).toHaveLength(0);
  });
  it("colors only the words with ▲ or ▼", () => {
    const color = (c: string, text: string) => texts(draw(card(c)).shapes).find((t) => t.text === text)?.color;
    expect(color(TABLE, "▲ 1.8%")).toBe(UP);
    expect(color(TABLE, "▼ 16%")).toBe(DOWN);
    expect(color(TABLE, "28달러")).toBe(INK);
    expect(color(CELLS, "▲ 1.8%")).toBe(UP_DARK);
    expect(color(BARS, "+18,240원")).toBe(INK);
  });
  it("leaves no word alone on the last line of a title", () => {
    const l = draw(card("모양: 표지\n제목: 통신비 줄이기, 내게 맞는 요금제를 고르는 법"));
    expect(texts(l.shapes).filter((t) => t.font === "heavy").at(-1)?.text).not.toBe("법");
  });
  it("keeps every word or refuses the card", () => {
    for (const c of ALL) {
      const said = texts(draw(card(c)).shapes).map((t) => t.text).join(" ").replace(/\s/g, "");
      const read = card(c);
      const all = read.kind === "table" ? read.rows.flat() : read.kind === "bars" ? read.bars.map((b) => b.label) : read.kind === "conditions" ? [...read.items, read.all, read.otherwise] : read.cells.flatMap((x) => [x.name, x.value, x.note]);
      for (const w of [read.title, ...all]) expect(said).toContain(w.replace(/\s/g, ""));
    }
    const tooLong = "글이 너무 길어 다 들어가지 않아요";
    expect(layoutCard(card(COVER.replace("2027년 최저임금", "가나다 ".repeat(90))), plain, measure).problem).toBe(tooLong);
    expect(layoutCard(card(BARS.replace("+18,240원", "가".repeat(30))), plain, measure).problem).toBe(tooLong);
    expect(layoutCard(card(TABLE.replace("계약가", "가".repeat(60))), plain, measure).problem).toBe(tooLong);
  });
  it("gives up soon on a title without end", () => {
    let calls = 0;
    const count: Measure = (t, f, s) => (calls++, measure(t, f, s));
    for (const c of [`모양: 표지\n제목: ${"가".repeat(950)}`, `모양: 표지\n제목: 가\n크게: ${"가".repeat(940)}`, `모양: 표지\n제목: ${"가 ".repeat(470)}`]) {
      calls = 0;
      expect(layoutCard(card(c), plain, count).problem).not.toBeNull();
      expect(calls).toBeLessThan(500_000);
    }
  });
  it("is square for a cover, in the post's tone", () => {
    for (const form of FORMS.keys())
      for (const c of [COVER, CELLS]) {
        const l = draw(card(c), { tone: 1, form });
        expect(l.height).toBe(CARD_WIDTH);
        expect(l.back).toBe(form ? TONES[1].back : TONES[1].dark);
      }
    for (const c of [BARS, SIGNED, NUMBERS, TABLE, CONDITIONS]) expect(draw(card(c), { ...plain, tone: 2 }).back).toBe(TONES[2].back);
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
      for (const [ink, on] of [[t.deep, t.back], [t.deep, "#ffffff"], [INK, t.back], [SOFT, t.back], [SOFT, "#ffffff"], [UP, "#ffffff"], [DOWN, "#ffffff"], ["#ffffff", t.dark], [GOLD, t.dark], [PALE, t.dark], [UP_DARK, t.dark], [DOWN_DARK, t.dark]])
        expect(contrast(ink, on), `${t.name} ${ink} ${on}`).toBeGreaterThanOrEqual(4.5);
  });
  it("suits what the post is about, and differs between runs in a row about the same thing", () => {
    for (const art of ART_NAMES) {
      const looks = Array.from({ length: 9 }, (_, i) => lookOf(i + 14, art));
      for (const l of looks) expect(FITTING[art]).toContain(TONES[l.tone].name);
      expect(new Set(looks.map((l) => `${l.tone} ${l.form}`)).size).toBe(9);
      looks.slice(1).forEach((l, i) => expect(l.tone).not.toBe(looks[i].tone));
      expect([...tonesFor(art)].sort()).toEqual([...TONES.keys()]);
    }
  });
  it("takes the owner's choice", () => {
    expect(lookOf(14, "돈", { tone: 6, form: 2 })).toEqual({ tone: 6, form: 2 });
    expect(lookOf(NaN, "돈")).toEqual(lookOf(0, "돈"));
  });
  it("reads a kept choice, also one from before with a drawing, and nothing odd", () => {
    expect(readChoice('{"tone":7,"form":2,"art":"로켓"}')).toEqual({ tone: 7, form: 2 });
    expect(readChoice('{"tone":null,"form":1}')).toEqual({ tone: null, form: 1 });
    for (const bad of [null, "", "{", "null", "3", '{"tone":8,"form":0}', '{"tone":0,"form":-1}', '{"tone":"0","form":0}', '{"tone":0}'])
      expect(readChoice(bad), String(bad)).toEqual(NO_CHOICE);
  });
});
