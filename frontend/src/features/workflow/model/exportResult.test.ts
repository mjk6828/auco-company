import { describe, expect, it } from "vitest";
import { blogFields, blogHtml, blogPieces, charCount, escapeHtml, fileName, formatOf, hashTags, plainText, tagLine, youtubeFields } from "./exportResult";
import type { BlogPiece } from "./exportResult";

/** Every tag the blog HTML may hold. */
const ALLOWED = new Set(["h2", "h3", "p", "strong", "em", "ul", "ol", "li", "blockquote", "br", "a", "table", "tbody", "tr", "th", "td", "span", "hr"]);

/** The only other attributes: constants. */
const CELL = 'style="border:1px solid #d5d5d5"';
const TABLE = 'table border="1" style="border-collapse:collapse"';
const STYLES = new Set([`td ${CELL}`, `th ${CELL}`, TABLE, 'span style="font-size:21pt"', 'span style="font-size:19pt"', 'span style="font-size:19px;color:#1f7a55"', 'span style="font-size:19px;color:#000000"', 'span style="font-size:15px;color:#000000"', 'span style="font-size:15px;color:#000000;font-weight:normal"', 'span style="font-size:16px;color:#1f7a55"', 'span style="font-size:13px;color:#666666;font-weight:normal"', 'p style="text-align:center"']);
const GAP = "<p><br></p>";
/** An ordinary line of the 📝 pieces. */
const own = (t: string) => `<span style="font-size:15px;color:#000000;font-weight:normal">${t}</span>`;
const h2 = (t: string) => `<h2><span style="font-size:21pt"><strong>${t}</strong></span></h2>`;
const h3 = (t: string) => `<h3><span style="font-size:19pt"><strong>${t}</strong></span></h3>`;

function tagsIn(html: string): string[] {
  return [...html.matchAll(/<\/?([a-zA-Z][\w-]*)/g)].map((m) => m[1].toLowerCase());
}

/** Only allowed tags, and the only attributes are an http(s) href and rel on <a>. */
function expectSafe(html: string) {
  for (const t of tagsIn(html)) expect(ALLOWED.has(t), `tag <${t}> in ${html}`).toBe(true);
  for (const m of html.matchAll(/<([a-z0-9]+)([^>]*)>/g)) {
    const attrs = m[2].trim();
    if (!attrs || STYLES.has(`${m[1]} ${attrs}`)) continue;
    expect(m[1]).toBe("a");
    expect(attrs).toMatch(/^href="https?:\/\/[^"<>]*" rel="noopener noreferrer"$/);
  }
}

describe("escapeHtml", () => {
  it("escapes the five characters", () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe(
      "&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;",
    );
  });
});

describe("blogHtml", () => {
  it("turns the small markdown subset into fixed tags", () => {
    const md = [
      "# 캠핑 초보 가이드",
      "",
      "처음 가는 캠핑, **이것만** 챙기세요.",
      "둘째 줄이에요.",
      "",
      "## 준비물",
      "- 텐트",
      "- *침낭*",
      "",
      "### 순서",
      "1. 자리 잡기",
      "2. 텐트 치기",
      "",
      "> 날씨를 꼭 확인해요",
    ].join("\n");
    expect(blogHtml(md)).toBe(
      [
        h2("캠핑 초보 가이드"),
        "<p>처음 가는 캠핑, <strong>이것만</strong> 챙기세요.<br>둘째 줄이에요.</p>",
        h2("준비물"),
        "<ul><li>텐트</li><li><em>침낭</em></li></ul>",
        h3("순서"),
        "<ol><li>자리 잡기</li><li>텐트 치기</li></ol>",
        "<blockquote>날씨를 꼭 확인해요</blockquote>",
      ].join(`\n${GAP}\n`),
    );
  });

  it("keeps a script tag as text", () => {
    const html = blogHtml("안녕 <script>alert(1)</script> 끝");
    expect(html).toBe("<p>안녕 &lt;script&gt;alert(1)&lt;/script&gt; 끝</p>");
    expectSafe(html);
  });

  it("keeps event-handler attributes as text", () => {
    const html = blogHtml(`<img src=x onerror="alert(1)">\n**<b onmouseover=alert(1)>굵게</b>**`);
    expect(html).not.toMatch(/<img|<b /);
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expectSafe(html);
  });

  it("makes links only for http(s) addresses", () => {
    expect(blogHtml("[블로그](https://example.com/a?b=1&c=2)")).toBe(
      '<p><a href="https://example.com/a?b=1&amp;c=2" rel="noopener noreferrer">블로그</a></p>',
    );
    for (const bad of ["javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "//evil.com", "vbscript:x", "mailto:a@b.c"]) {
      const html = blogHtml(`[눌러요](${bad})`);
      expect(html).not.toContain("<a");
      expect(html).toContain("눌러요");
      expectSafe(html);
    }
  });

  it("can't break out of the href attribute", () => {
    const html = blogHtml(`[x](https://a.com/"onmouseover="alert(1))`);
    expectSafe(html);
    expect(html).not.toContain('"onmouseover');
    const quote = blogHtml(`[x](https://a.com/'><script>alert(1)</script>)`);
    expect(quote).not.toContain("<script");
    expectSafe(quote);
  });

  it("formats nested markdown in headings and list items, still escaped", () => {
    const html = blogHtml("## **굵은** 제목 <i>기울임</i> ##\n- [링크 **굵게**](http://a.com)");
    expect(html).toBe(
      [
        h2("<strong>굵은</strong> 제목 &lt;i&gt;기울임&lt;/i&gt;"),
        '<ul><li><a href="http://a.com" rel="noopener noreferrer">링크 <strong>굵게</strong></a></li></ul>',
      ].join(`\n${GAP}\n`),
    );
    expectSafe(blogHtml("# <svg onload=alert(1)> **[x](javascript:alert(1))**"));
  });

  it("keeps code blocks as plain lines and drops rules", () => {
    const html = blogHtml("```\n<b>코드</b> **그대로**\n```\n---\n끝");
    expect(html).toBe("<p>&lt;b&gt;코드&lt;/b&gt; **그대로**</p>\n<p><br></p>\n<p>끝</p>");
  });

  it("handles Windows line ends and empty input", () => {
    expect(blogHtml("가\r\n\r\n나")).toBe("<p>가</p>\n<p><br></p>\n<p>나</p>");
    expect(blogHtml("")).toBe("");
  });

  it("keeps the parts of a nested list together", () => {
    expect(blogHtml("1. a\n   - x\n2. b")).not.toContain("<br>");
  });

  it("leaves lone stars and underscores in words alone", () => {
    expect(blogHtml("2 * 3 = 6, snake_case_name")).toBe("<p>2 * 3 = 6, snake_case_name</p>");
  });
});

describe("plainText", () => {
  it("drops the marks", () => {
    const md = "# 제목\n\n**굵게** 와 *기울임* `코드`\n\n- 하나\n- 둘\n\n1. 첫째\n1. 둘째\n\n> 인용\n\n---\n[글](https://a.com) [나쁨](javascript:x)";
    expect(plainText(md)).toBe("제목\n\n굵게 와 기울임 코드\n\n• 하나\n• 둘\n\n1. 첫째\n2. 둘째\n\n인용\n\n글 (https://a.com) 나쁨");
  });

  it("keeps html-looking text as it is (plain text is never markup)", () => {
    expect(plainText("<script>x</script>")).toBe("<script>x</script>");
  });
});

describe("youtubeFields", () => {
  it("finds the 칸 from ## headings", () => {
    const md = [
      "## 제목",
      "초보 캠핑 장비 5가지",
      "",
      "## 설명",
      "처음 캠핑을 떠나는 분을 위한 영상이에요.",
      "**꼭** 끝까지 봐 주세요.",
      "",
      "## 태그",
      "#캠핑 #초보캠핑 #캠핑장비 #캠핑",
      "",
      "## 썸네일 문구",
      "이것만 사면 끝!",
      "",
      "## 대본",
      "### 인트로",
      "안녕하세요.",
      "### 본론",
      "텐트부터 볼게요.",
    ].join("\n");
    const f = youtubeFields(md);
    expect(f.map((x) => x.name)).toEqual(["제목", "설명", "태그", "썸네일 문구", "대본"]);
    expect(f[0]).toEqual({ name: "제목", text: "초보 캠핑 장비 5가지", limit: 100, over: false });
    expect(f[1].text).toBe("처음 캠핑을 떠나는 분을 위한 영상이에요.\n꼭 끝까지 봐 주세요.");
    expect(f[2]).toEqual({ name: "태그", text: "캠핑, 초보캠핑, 캠핑장비", limit: 500, over: false });
    expect(f[3].limit).toBeNull();
    expect(f[4].text).toBe("인트로\n\n안녕하세요.\n\n본론\n\n텐트부터 볼게요.");
  });

  it("reads **제목** and 제목: forms, with the value on the same line", () => {
    const md = [
      "**제목**: 텐트 치는 법",
      "**설명:** 5분 만에 텐트 치기",
      "태그: 캠핑, 텐트, #야영",
      "썸네일 문구 (10자 이내): 5분 텐트",
      "**대본**",
      "- 오프닝",
      "- 본론",
    ].join("\n");
    const f = youtubeFields(md);
    expect(f.map((x) => [x.name, x.text])).toEqual([
      ["제목", "텐트 치는 법"],
      ["설명", "5분 만에 텐트 치기"],
      ["태그", "캠핑, 텐트, 야영"],
      ["썸네일 문구", "5분 텐트"],
      ["대본", "• 오프닝\n• 본론"],
    ]);
  });

  it("allows numbering and emoji before the label, and **제목: 값**", () => {
    const f = youtubeFields("## 1. 📌 제목\n가\n\n**제목: 나**\n### 🏷️ 태그\n- 하나\n- 둘");
    expect(f.map((x) => [x.name, x.text])).toEqual([
      ["제목", "가\n\n제목: 나"],
      ["태그", "하나, 둘"],
    ]);
  });

  it("does not take a heading that only starts with a label", () => {
    expect(youtubeFields("## 제목 짓는 팁\n짧게 써요\n\n설명하는 법은 이래요")).toEqual([]);
  });

  it("ends a 칸 at a heading as big as its own", () => {
    const f = youtubeFields("## 제목\n가\n## 마무리\n이건 제목이 아니에요");
    expect(f).toEqual([{ name: "제목", text: "가", limit: 100, over: false }]);
  });

  it("marks a 칸 over YouTube's limit", () => {
    const f = youtubeFields(`제목: ${"가".repeat(101)}\n설명: 짧아요`);
    expect(f[0]).toMatchObject({ name: "제목", limit: 100, over: true });
    expect(charCount(f[0].text)).toBe(101);
    expect(f[1].over).toBe(false);
    const tags = youtubeFields(`## 태그\n${Array.from({ length: 80 }, (_, i) => `태그${i}번째`).join(", ")}`);
    expect(tags[0].over).toBe(true);
  });

  it("returns nothing when no 칸 is there", () => {
    expect(youtubeFields("그냥 글이에요.\n제목이 없어요.")).toEqual([]);
    expect(youtubeFields("## 제목\n\n")).toEqual([]);
  });
});

describe("tagLine", () => {
  it("joins tags with commas, without # and doubles", () => {
    expect(tagLine("#a #b #a")).toBe("a, b");
    expect(tagLine("캠핑 장비, 초보")).toBe("캠핑 장비, 초보");
    expect(tagLine("1. 하나\n2. 둘\n")).toBe("하나, 둘");
  });
});

describe("charCount", () => {
  it("counts an emoji as one", () => {
    expect(charCount("가😀")).toBe(2);
  });
});

describe("fileName", () => {
  const day = new Date(2026, 11, 21, 9, 0);

  it("puts the recipe name and the date", () => {
    expect(fileName("블로그 글 한 편", day, "md")).toBe("블로그 글 한 편 2026-12-21.md");
    expect(fileName("블로그", day, "txt")).toBe("블로그 2026-12-21.txt");
  });

  it("takes out characters files can't have", () => {
    expect(fileName('a/b\\c:d*e?f"g<h>i|j\u0000k\nl', day, "md")).toBe("abcdefghij k l 2026-12-21.md");
    expect(fileName("../../etc/passwd", day, "md")).toBe("etcpasswd 2026-12-21.md");
  });

  it("falls back to 결과물 and keeps at most 80 characters", () => {
    expect(fileName(' / : ', day, "md")).toBe("결과물 2026-12-21.md");
    const long = fileName("가".repeat(200), day, "md");
    expect(Array.from(long.replace(/\.md$/, "")).length).toBe(80);
    expect(fileName("x", new Date("nope"), "txt")).toBe("x.txt");
    expect(fileName("x", null, "txt")).toBe("x.txt");
  });
});

describe("formatOf", () => {
  it("knows blog and youtube, anything else is plain", () => {
    expect(formatOf("blog")).toBe("blog");
    expect(formatOf("youtube")).toBe("youtube");
    expect(formatOf(undefined)).toBe("plain");
    expect(formatOf("<x>")).toBe("plain");
  });
});

describe("headings keep a # that is part of the words", () => {
  it("strips only a spaced closing sequence", () => {
    expect(blogHtml("## 언어: C#")).toContain(h2("언어: C#"));
    expect(blogHtml("## 제목 ##")).toContain(h2("제목"));
    expect(plainText("## 언어: C#")).toBe("언어: C#");
  });
});


describe("blogFields", () => {
  const post = (md: string) => {
    const f = blogFields(md);
    return f && [f.title, f.body, f.tags];
  };
  it("reads title, body and tags, and leaves the owner's checklist out", () => {
    const md = "앞말\n## 제목\n캠핑\n## 본문\n### 준비\n글이에요\n## 태그\n캠핑, 초보\n## 올리기 전에 볼 것\n- 사진";
    expect(blogFields(md)).toEqual({ title: "캠핑", body: "### 준비\n글이에요", tags: "캠핑, 초보", hasCheck: true });
    expect(blogFields("## 본문\n글")).toEqual({ title: "", body: "글", tags: "", hasCheck: false });
  });
  it("does not repeat a title the body already starts with", () => {
    for (const first of ["# 캠핑", "**캠핑**", "캠핑"])
      expect(post(`## 제목\n**캠핑**\n## 본문\n${first}\n글`)).toEqual(["캠핑", "글", ""]);
  });
  it("knows the 칸 with marks around their names, and leaves out what comes after the tags", () => {
    for (const check of ["## ✅ 올리기 전에 볼 것", "## 올리기 전에 볼 것 (3개)", "## **올리기 전에 볼 것**:", "## 고친 것"])
      expect(post(`## 1. 제목\n캠핑\n## 📝 본문:\n글\n## 태그\n태그1\n${check}\n- 금리 확인 필요\n## 참고\n메모`)).toEqual(["캠핑", "글", "태그1"]);
  });
  it("code blocks: a longer fence and one that is never closed hide no 칸", () => {
    expect(post("## 본문\n````\n```\n## 태그\n````\n글\n## 올리기 전에 볼 것\n- 메모")?.[1]).toBe("````\n```\n## 태그\n````\n글");
    expect(post("## 본문\n```\n글\n## 올리기 전에 볼 것\n- 메모")?.[1]).toBe("```\n글");
  });
  it("keeps other headings and code in the body, and knows a result without 본문", () => {
    expect(post("## 본문\n## 준비물\n글\n```\n## 태그\n```\n끝")?.[1]).toBe("## 준비물\n글\n```\n## 태그\n```\n끝");
    expect(blogFields("# 글\n본문만")).toBeNull();
    expect(blogFields("## 제목\n글\n## 본문\n")).toBeNull();
  });
});

describe("blogFields: titles written another way", () => {
  it("takes a title that is a heading, a list item or on the same line", () => {
    for (const t of ["## 제목\n# 캠핑", "## 제목\n\n## 캠핑", "## 제목: 캠핑", "## 제목\n- 캠핑", "## 제목\n> 캠핑"])
      expect(blogFields(`${t}\n## 본문\n글`)).toMatchObject({ title: "캠핑", body: "글" });
  });
  it("keeps a body that is only the title", () => {
    expect(blogFields("## 제목\n캠핑\n## 본문\n캠핑")?.body).toBe("캠핑");
  });
  it("stays quick on broken fences and brackets", () => {
    const start = performance.now();
    blogFields("## 본문\n" + "```x\n".repeat(20000));
    plainText("[".repeat(100000));
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("blogPieces: tags", () => {
  const f = (body: string, tags: string) => ({ title: "", body, tags, hasCheck: false });
  it("puts the tags in a paragraph of their own, whatever the body ends with", () => {
    for (const body of ["글", "| a | b |\n|---|---|\n| 1 | 2 |", "> 인용", "- 목록", "```\nnpm i"]) {
      const { pieces } = blogPieces(f(body, "가, 나 다, a__b, c__d"));
      expect(pieces).toHaveLength(1);
      const c = pieces[0] as Extract<BlogPiece, { kind: "text" }>;
      expectSafe(c.html);
      expect(c.html.endsWith(`\n${GAP}\n<p>${own("#가 #나다 #a__b #c__d")}</p>`)).toBe(true);
      expect(c.plain).toMatch(/\n\n#가 #나다 #a__b #c__d$/);
    }
  });
  it("adds nothing without tags, or when the body already ends with them", () => {
    expect(blogPieces(f("글", ""))).toEqual({ pieces: [{ kind: "text", html: `<p>${own("글")}</p>`, plain: "글", start: "글" }], tags: "", problems: [] });
    expect(blogPieces(f("글\n\n#가 #나", "가, 나")).pieces).toMatchObject([{ plain: "글\n\n#가 #나" }]);
  });
});

describe("hashTags", () => {
  it("keeps notes and signs out of the post", () => {
    expect(hashTags("추천 태그예요:\n#홈카페 #원두 (총 2개)\n\n네이버 태그 칸에 넣어 주세요.")).toBe("#홈카페 #원두");
    expect(hashTags("추천 태그: 홈카페, 원두.")).toBe("#홈카페 #원두");
    expect(hashTags("없음")).toBe("");
    expect(hashTags("Q&A, 가/나, 2027년")).toBe("#QA #가나 #2027년");
  });
  it("leaves rules, fences and marks out", () => {
    expect(hashTags("#a #b\n\n---")).toBe("#a #b");
    for (const t of ["`#a` `#b`", "**#a** **#b**", "- #a #b", "```\n#a #b\n```", "#a#b", "1. a\n2. b", "#a, #b"]) expect(hashTags(t), t).toBe("#a #b");
  });
  it("joins with #, without spaces inside a tag or doubles, at most 30", () => {
    expect(hashTags("홈카페, 원두 추천, 원두추천\n- 핸드드립")).toBe("#홈카페 #원두추천 #핸드드립");
    expect(hashTags("#a #b")).toBe("#a #b");
    expect(hashTags("")).toBe("");
    expect(hashTags(Array.from({ length: 40 }, (_, i) => `t${i}`).join(",")).split(" ")).toHaveLength(30);
  });
});

describe("tables", () => {
  const md = "앞\n| 내 상황 | 가능한 것 |\n|---|:--:|\n| **집** <b>x</b> | [링크](https://a.com) |\n| 하나만 |\n| 가 | 나 | 다 |\n\n뒤";
  it("become fixed table tags, escaped, each row as wide as the first", () => {
    const html = blogHtml(md);
    expectSafe(html);
    expect(html).toBe(
      [
        "<p>앞</p>",
        `<${TABLE}><tbody><tr><th ${CELL}>내 상황</th><th ${CELL}>가능한 것</th></tr>` +
          `<tr><td ${CELL}><strong>집</strong> &lt;b&gt;x&lt;/b&gt;</td><td ${CELL}><a href="https://a.com" rel="noopener noreferrer">링크</a></td></tr>` +
          `<tr><td ${CELL}>하나만</td><td ${CELL}></td></tr><tr><td ${CELL}>가</td><td ${CELL}>나 | 다</td></tr></tbody></table>`,
        "<p>뒤</p>",
      ].join("\n"),
    );
  });
  it("lose the |---| line in plain text, and keep a written \\|", () => {
    expect(plainText("| a | b |\n|---|---|\n| 1 \\| 2 | |")).toBe("a | b\n1 | 2 | ");
  });
  it("end where something else starts, and keep a | inside code and links", () => {
    const t = "| a | b |\n|---|---|\n| 1 | 2 |\n";
    expect(plainText(t + "## 준비 | 끝")).toBe("a | b\n1 | 2\n\n준비 | 끝");
    expect(plainText(t + "- 하나 | 둘")).toBe("a | b\n1 | 2\n\n• 하나 | 둘");
    expect(blogHtml("| a | b |\n|---|---|\n| `x|y` | [가|나](https://a.com/?q=1|2) |")).toContain(
      `<td ${CELL}>x|y</td><td ${CELL}><a href="https://a.com/?q=1|2" rel="noopener noreferrer">가|나</a></td>`,
    );
  });
  it("are not made from other lines with |, rules or code", () => {
    expect(blogHtml("가 | 나\n다 | 라")).toBe("<p>가 | 나<br>다 | 라</p>");
    expect(blogHtml("가 | 나\n---")).toBe("<p>가 | 나</p>");
    expect(blogHtml("| 가 | 나 |\n|---|")).not.toContain("<table");
    expect(blogHtml("```\n| a | b |\n|---|---|\n```")).not.toContain("<table");
  });
});

describe("blogPieces: pictures and the look", () => {
  it("colors headings and key lines as the pictures", () => {
    const p = blogPieces(f("**처음**\n\n### 1. 하나\n**핵심**"), undefined, "#1c5f96").pieces[0];
    const html = p.kind === "text" ? p.html : "";
    expect(html.match(/color:#1c5f96/g)).toHaveLength(3);
    expect(html).not.toContain("#1f7a55");
  });
  const f = (body: string, tags = "") => ({ title: "2027년 최저임금", body, tags, hasCheck: false });
  const cover = "```카드\n모양: 표지\n제목: 2027년 최저임금\n크게: 1만700원\n설명: 표지 <b>설명</b>\n```";
  const bars = "```카드\n모양: 막대\n제목: 오르는 돈\n- 40시간 | 18240 | +18,240원\n- 20시간 | 9120 | +9,120원\n출처: 고시\n```";
  const shape = (b: ReturnType<typeof blogPieces>) => b.pieces.map((p) => (p.kind === "image" ? `그림${p.n}` : p.plain.replace(/\n+/g, "/")));

  it("cuts the words where a picture goes, with its caption first in the words after it", () => {
    const b = blogPieces(f(`처음 1만700원\n\n${cover}\n\n### 1. 하나\n가운데 18,240 9,120 40 20\n${bars}\n끝`, "가, 나"));
    expect(shape(b)).toEqual(["처음 1만700원", "그림1", "표지 <b>설명</b>/1. 하나/가운데 18,240 9,120 40 20", "그림2", "오르는 돈/끝/#가 #나"]);
    expect(b.problems).toEqual([]);
    for (const p of b.pieces) if (p.kind === "text") expectSafe(p.html);
    expect(b.pieces[1]).toMatchObject({ warnings: [] });
    expect(b.pieces[2]).toMatchObject({ start: expect.stringMatching(/^1\. 하나/) });
    expect(b.pieces[3]).toMatchObject({ warnings: [], index: 1 });
  });
  it("puts the caption and tags after a picture that ends the post, and between two pictures", () => {
    expect(shape(blogPieces(f(`${cover}\n${bars}`, "가")))).toEqual(["그림1", "표지 <b>설명</b>", "그림2", "오르는 돈/#가"]);
  });
  it("leaves out only the card that can't be drawn", () => {
    const bad = "```카드\n모양: 막대\n제목: 가\n- 가 | 많이\n- 나 | 2\n출처: 다\n```";
    const b = blogPieces(f(`앞\n\n${bad}\n\n뒤\n\n${cover}`));
    expect(shape(b)).toEqual(["앞/뒤", "그림2", "표지 <b>설명</b>"]);
    expect(b.problems).toEqual(["만들지 못한 그림 1: 막대의 숫자가 이상해요"]);
    expect(blogPieces(f(`앞\n${cover}`), () => "글이 너무 길어요").problems).toEqual(["만들지 못한 그림 1: 글이 너무 길어요"]);
  });
  it("draws four at most and says so", () => {
    const b = blogPieces(f(Array(6).fill(cover).join("\n")));
    expect(b.pieces.filter((p) => p.kind === "image")).toHaveLength(4);
    expect(b.problems).toEqual([5, 6].map((n) => `만들지 못한 그림 ${n}: 그림은 4장까지 만들어요`));
  });
  it("a card that is never closed doesn't hide the words after it", () => {
    const open = cover.replace(/\n```$/, "");
    expect(shape(blogPieces(f(`앞\n${open}\n\n뒤`)))).toEqual(["앞", "그림1", "표지 <b>설명</b>/뒤"]);
    expect(shape(blogPieces(f(`${open}\n\n사이\n${bars}`)))).toEqual(["그림1", "표지 <b>설명</b>/사이", "그림2", "오르는 돈"]);
    const start = performance.now();
    blogPieces(f("```카드\n가".repeat(20000)));
    blogPieces(f("```카드\n" + "가\n\n".repeat(20000)));
    expect(performance.now() - start).toBeLessThan(1500);
  });
  it("a forgotten end loses no words when another ``` comes later", () => {
    const open = cover.replace(/\n```$/, "");
    for (const later of ["```bash\nls\n```", "```\nls\n```"]) {
      const b = blogPieces(f(`${open}\n\n중요한 문장\n\n${later}\n\n끝`));
      expect(shape(b)).toEqual(["그림1", "표지 <b>설명</b>/중요한 문장/ls/끝"]);
    }
    expect(blogFields(`## 본문\n${open}\n\n뒤 문장\n\n## 태그\n\`\`\`\n가, 나\n\`\`\``)).toMatchObject({ tags: expect.stringContaining("가, 나"), body: expect.stringMatching(/뒤 문장$/) });
  });
  it("takes the shape from the opening line too", () => {
    expect(blogPieces(f("```카드 표지\n제목: 가\n```")).pieces[0]).toMatchObject({ kind: "image", card: { kind: "cover", title: "가" } });
  });
  it("drops a line that only parts the 칸 or touches a picture", () => {
    const b = blogPieces(f(`---\n글\n\n---\n\n${cover}\n---\n\n${cover}\n\n---`, "가"));
    expect(shape(b)).toEqual(["글", "그림1", "표지 <b>설명</b>", "그림2", "표지 <b>설명</b>/#가"]);
    for (const p of b.pieces) if (p.kind === "text") expect(p.html).not.toContain("<hr>");
  });
  it("makes the bold first line under a heading green, and only there", () => {
    const html = (body: string) => (blogPieces(f(body)).pieces[0] as Extract<BlogPiece, { kind: "text" }>).html;
    const green = (t: string) => `<span style="font-size:16px;color:#1f7a55"><strong>${t}</strong></span>`;
    expect(html("**처음**\n다음")).toBe(`<p>${green("처음")}<br>${own("다음")}</p>`);
    expect(html("### 1. 소제목\n**핵심**\n\n**아님**")).toBe(
      `<p><span style="font-size:19px;color:#1f7a55"><strong>▌</strong></span><span style="font-size:19px;color:#000000"><strong> 1. 소제목</strong></span></p>\n<p><br></p>\n<p>${green("핵심")}</p>\n<p><br></p>\n<p>${own("<strong>아님</strong>")}</p>`,
    );
    expect(html("**일부**만")).toBe(`<p>${own("<strong>일부</strong>만")}</p>`);
    expect(html("가\n\n---\n\n나")).toBe(`<p>${own("가")}</p>\n<hr>\n<p><br></p>\n<p>${own("나")}</p>`);
    expect(html(`글\n\n${"### <img src=x onerror=alert(1)>"}`)).not.toContain("<img");
  });
  it("gives every ordinary line its own look, so Naver doesn't carry on the one before it", () => {
    const b = blogPieces(f(`${cover}\n가 <b>\n나\n\n- [링크](https://a.com)\n\n> 인용\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n\`\`\`\n<ls>\n\`\`\``, "가"));
    const html = (b.pieces[1] as Extract<BlogPiece, { kind: "text" }>).html;
    expectSafe(html);
    for (const t of ["가 &lt;b&gt;", "나", '<a href="https://a.com" rel="noopener noreferrer">링크</a>', "인용", "1", "2", "&lt;ls&gt;", "#가"]) expect(html, t).toContain(own(t));
    for (const t of ["a", "b"]) expect(html).toContain(`<th ${CELL}>${own(t).replace(";font-weight:normal", "")}</th>`);
    const bare = html.replace(/<span [^>]*>.*?<\/span>/g, "").replace(/<[^>]*>/g, "").trim();
    expect(bare).toBe("");
  });
  it("ends with a plain empty line only when a picture comes right after a key line or a heading", () => {
    const first = (body: string) => (blogPieces(f(body)).pieces[0] as Extract<BlogPiece, { kind: "text" }>).html;
    const ends = (body: string) => first(body).endsWith(`\n${GAP}`);
    expect(ends(`### 1. 가\n**핵심**\n\n${cover}\n뒤`)).toBe(true);
    expect(ends(`**처음**\n${cover}\n뒤`)).toBe(true);
    expect(ends(`글\n\n### 1. 가\n${cover}\n뒤`)).toBe(true);
    expect(ends(`### 1. 가\n**핵심**\n보통\n${cover}\n뒤`)).toBe(false);
    expect(ends(`글\n\n**강조**\n\n${cover}\n뒤`)).toBe(false);
    expect(ends("### 1. 가\n**핵심**")).toBe(false);
  });
  it("is one line of words where there are no pictures", () => {
    expect(plainText(`앞\n${cover}\n뒤`)).toBe("앞\n\n[그림: 표지 <b>설명</b>]\n\n뒤");
    expect(blogHtml(cover)).toBe("<p>[그림: 표지 &lt;b&gt;설명&lt;/b&gt;]</p>");
  });
});
