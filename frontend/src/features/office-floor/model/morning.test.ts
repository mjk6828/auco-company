import { describe, expect, it } from "vitest";
import type { Employee } from "@/features/staff";
import { previewMorning } from "./morning";

const emp = (id: number, routine: string, status: Employee["status"] = "idle"): Employee => ({
  id, office_id: 1, name: `직원${id}`, role: "QA", role_emoji: "🔍", persona: "", routine, allowed_tools: [],
  skills: [], model: "haiku", permission_mode: "acceptEdits",
  desk: id, is_lead: false, status, session_id: null, created_at: "", skin: "#FFFFFF", hair: "#000000", hair_style: 0, shirt: "#7CC6FE",
});

describe("previewMorning", () => {
  it("starts free employees that have a routine and explains the rest", () => {
    const { ready, waiting } = previewMorning([emp(1, "점검"), emp(2, "   "), emp(3, "정리", "working"), emp(4, "보고", "error")]);
    expect(ready.map((e) => e.id)).toEqual([1, 4]);
    expect(waiting.map((w) => [w.employee.id, w.reason])).toEqual([
      [2, "기본 업무가 없어요"],
      [3, "일하는 중이에요"],
    ]);
  });
});
