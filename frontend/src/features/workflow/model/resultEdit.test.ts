import { describe, expect, it } from "vitest";
import { MAX_EDIT, editProblem, keepUnsaved, readUnsaved, shownText } from "./resultEdit";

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

describe("unsaved words", () => {
  const run = { id: 8, created_at: "2026-12-26T05:00:00Z" };
  const edit = { words: "고치던 글", from: "글", base: null };
  function shelf() {
    const m = new Map<string, string>();
    return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  }
  it("come back until they are let go", () => {
    const s = shelf();
    expect(readUnsaved(run, s)).toBeNull();
    keepUnsaved(run, edit, s);
    expect(readUnsaved(run, s)).toEqual(edit);
    expect(readUnsaved({ ...run, created_at: "2027-01-01T00:00:00Z" }, s)).toBeNull(); // the number, used again
    keepUnsaved(run, null, s);
    expect(s.m.size).toBe(0);
  });
  it("ignores what it did not write", () => {
    const s = shelf();
    keepUnsaved(run, edit, s);
    for (const bad of ["{", "3", '{"words":1,"from":"","base":null}']) {
      s.m.set([...s.m.keys()][0], bad);
      expect(readUnsaved(run, s)).toBeNull();
    }
  });
  it("does without a storage that refuses", () => {
    const no = () => {
      throw new Error("denied");
    };
    const s = { getItem: no, setItem: no, removeItem: no };
    expect(() => keepUnsaved(run, edit, s)).not.toThrow();
    expect(readUnsaved(run, s)).toBeNull();
  });
});
