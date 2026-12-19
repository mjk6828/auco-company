import { describe, expect, it } from "vitest";
import type { Approval } from "../types";
import { askNotice, freshAsks, notifyState, titleWithAsks } from "./alerts";

const ask = (id: number, summary = "Bash: npm test", status: Approval["status"] = "pending"): Approval => ({
  id,
  task_id: 1,
  employee_id: 1,
  office_id: 1,
  tool: "Bash",
  summary,
  detail: "",
  can_remember: true,
  rule: null,
  status,
  created_at: "",
  expires_at: "",
  decided_at: null,
});

describe("approval alerts", () => {
  it("puts the count in front of the title only when something waits", () => {
    expect(titleWithAsks("auco-company", 2)).toBe("🙋2 · auco-company");
    expect(titleWithAsks("auco-company", 0)).toBe("auco-company");
  });

  it("reports each pending request once", () => {
    const seen = new Set<number>();
    expect(freshAsks(seen, [ask(1), ask(2, "x", "approved")]).map((a) => a.id)).toEqual([1]);
    expect(freshAsks(seen, [ask(1), ask(3)]).map((a) => a.id)).toEqual([3]);
    expect(freshAsks(seen, [ask(1), ask(3)])).toEqual([]);
  });

  it("writes a short plain notice", () => {
    const n = askNotice(ask(1, `Bash:   ${"a".repeat(300)}\n<b>`), "모찌");
    expect(n.title).toBe("🙋 모찌이(가) 허락을 기다려요");
    expect(n.body.length).toBe(120);
    expect(n.body.endsWith("…")).toBe(true);
    expect(askNotice(ask(1, "Bash:\n npm test"), "a").body).toBe("Bash: npm test");
  });

  it("is on only when wanted and allowed", () => {
    expect(notifyState(false, "granted", true)).toBe("unsupported");
    expect(notifyState(true, "denied", true)).toBe("denied");
    expect(notifyState(true, "default", true)).toBe("off");
    expect(notifyState(true, "granted", false)).toBe("off");
    expect(notifyState(true, "granted", true)).toBe("on");
  });
});
