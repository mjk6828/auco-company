import { describe, expect, it } from "vitest";
import { MAX_EDIT, editProblem, shownText } from "./resultEdit";

describe("editProblem", () => {
  it("lets a changed text through", () => expect(editProblem("새 글", "글")).toBeNull());
  it("stops an empty, an unchanged and a too long one", () => {
    expect(editProblem(" \n", "글")).toContain("비어");
    expect(editProblem("글", "글")).toContain("바뀐 곳");
    expect(editProblem("가".repeat(MAX_EDIT + 1), "글")).toContain("30,000");
  });
  it("counts an emoji as one", () => expect(editProblem("🎁".repeat(MAX_EDIT), "글")).toBeNull());
});

describe("shownText", () => {
  it("prefers the owner's version", () => {
    expect(shownText("원래", { text: "고친", edited_at: "2026-12-26T00:00:00Z" })).toBe("고친");
    expect(shownText("원래", null)).toBe("원래");
    expect(shownText("원래", undefined)).toBe("원래"); // an older backend
  });
  it("shows nothing for a run without a result", () => expect(shownText(null, null)).toBeNull());
  it("evens out line ends", () => expect(shownText("a\r\nb\rc", null)).toBe("a\nb\nc"));
});
