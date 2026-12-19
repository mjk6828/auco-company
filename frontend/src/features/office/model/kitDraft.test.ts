import { describe, expect, it } from "vitest";
import type { KitDoc } from "../types";
import {
  docToInstall,
  draftProblem,
  roleTitle,
  goalProblem,
  idleRoles,
  recipeBlanks,
  scheduleInputs,
  scheduleInputsProblem,
  scheduleLabel,
  setGuide,
  setRole,
  setStep,
  stepsInOrder,
} from "./kitDraft";

const look = { skin: "#FFD9B8", hair: "#5B3A29", hair_style: 0, shirt: "#7CC6FE" };
const doc: KitDoc = {
  id: "draft",
  icon: "🏕️",
  name: "캠핑 블로그",
  goal: "캠핑 글",
  brief: "",
  theme: "mint",
  own_folder: false,
  roles: [
    { key: "finder", name: "하나", role: "자료 조사", emoji: "🔎", persona: "찾기", model: "haiku", access: "research", look },
    { key: "writer", name: "두리", role: "작가", emoji: "✍️", persona: "쓰기", model: "sonnet", access: "write", look },
  ],
  recipes: [
    {
      title: "글 쓰기",
      about: "",
      fields: { 주제: { hint: "무엇을", example: "봄 캠핑" }, 길이: { hint: "몇 자", example: "1500" } },
      // the picture order is not the run order
      nodes: [
        { id: "n2", role: "writer", prompt: "{주제}로 {길이}자 글", confirm: true, x: 300, y: 0 },
        { id: "n1", role: "finder", prompt: "{주제} 자료 찾기", confirm: false, x: 0, y: 0 },
      ],
      edges: [{ source: "n1", target: "n2" }],
      deliverable: "n2",
    },
  ],
};

describe("goalProblem", () => {
  it("needs words, up to 300 after trimming", () => {
    expect(goalProblem("  ")).not.toBeNull();
    expect(goalProblem(` ${"가".repeat(300)} `)).toBeNull();
    expect(goalProblem("가".repeat(301))).not.toBeNull();
  });
});

describe("steps and blanks", () => {
  it("orders steps along the arrows", () => {
    expect(stepsInOrder(doc.recipes[0]).map((n) => n.id)).toEqual(["n1", "n2"]);
  });
  it("lists blanks in step order", () => {
    expect(recipeBlanks(doc.recipes[0])).toEqual(["주제", "길이"]);
  });
});

describe("edits", () => {
  it("changes one role, keeping its key", () => {
    const d = setRole(doc, "writer", { name: "세리", access: "research" });
    expect(d.roles[1]).toMatchObject({ key: "writer", name: "세리", access: "research" });
    expect(d.roles[0]).toBe(doc.roles[0]);
  });
  it("changes one step, keeping its id", () => {
    const d = setStep(doc, 0, "n2", { role: "finder", confirm: false });
    expect(d.recipes[0].nodes[0]).toMatchObject({ id: "n2", role: "finder", confirm: false, prompt: "{주제}로 {길이}자 글" });
  });
  it("adds a guide for a new blank", () => {
    const d = setGuide(doc, 0, "말투", { hint: "어떤 말투" });
    expect(d.recipes[0].fields["말투"]).toEqual({ hint: "어떤 말투", example: "" });
  });
});

describe("idleRoles", () => {
  it("finds employees no step points at", () => {
    expect(idleRoles(doc)).toEqual([]);
    expect(idleRoles(setStep(doc, 0, "n1", { role: "writer" })).map((r) => r.key)).toEqual(["finder"]);
  });
});

describe("docToInstall", () => {
  it("drops guides of blanks no step uses any more, keeps the rest as is", () => {
    const d = docToInstall(setStep(doc, 0, "n2", { prompt: "{주제}로 글" }));
    expect(Object.keys(d.recipes[0].fields)).toEqual(["주제"]);
    expect(d.recipes[0].nodes.map((n) => n.id)).toEqual(["n2", "n1"]);
    expect(d.roles).toBe(doc.roles);
  });
});

describe("schedule", () => {
  it("says the time in Korean", () => {
    expect(scheduleLabel({ days: [1], at: "09:00" })).toBe("매주 화 9:00");
    expect(scheduleLabel({ days: [1, 3], at: "18:30" })).toBe("매주 화·목 18:30");
    expect(scheduleLabel({ days: [0, 1, 2, 3, 4], at: "07:05" })).toBe("평일 7:05");
    expect(scheduleLabel({ days: [0, 1, 2, 3, 4, 5, 6], at: "10:00" })).toBe("매일 10:00");
  });
  it("needs every blank filled", () => {
    expect(scheduleInputsProblem(["주제"], { 주제: " " })).toContain("주제");
    expect(scheduleInputsProblem(["주제"], { 주제: "가".repeat(1001) })).toContain("1000");
    expect(scheduleInputsProblem(["주제"], { 주제: "봄" })).toBeNull();
    expect(scheduleInputsProblem([], {})).toBeNull();
  });
  it("sends exactly the blanks now", () => {
    expect(scheduleInputs(["주제"], { 주제: " 봄 ", 옛칸: "x" })).toEqual({ 주제: "봄" });
  });
});

describe("what the staff and work rules would refuse", () => {
  it("keeps role titles short and without quotes", () => {
    const title = roleTitle('"아주" 긴 `직무` 이름이 스무 글자를 훌쩍 넘어요');
    expect(title.startsWith("아주 긴 직무 이름이")).toBe(true);
    expect(title.length).toBe(20);
    expect(title).not.toMatch(/['"`]/);
  });
  it("names the first empty thing to write", () => {
    const doc: KitDoc = {
      id: "draft", icon: "✨", name: "팀", goal: "", brief: "", theme: "mint", own_folder: false,
      roles: [{ key: "a", name: "도토리", role: "", emoji: "", persona: "", model: "sonnet", access: "research", look: { skin: "#FFD9B8", hair: "#5B3A29", hair_style: 0, shirt: "#7CC6FE" } }],
      recipes: [{ title: "레시피", about: "", fields: {}, nodes: [{ id: "n1", role: "a", prompt: "일", confirm: false, x: 0, y: 0 }], edges: [], deliverable: null }],
    };
    expect(draftProblem(doc)).toBe("도토리의 직무를 적어 주세요.");
    doc.roles[0].role = "조사원";
    expect(draftProblem(doc)).toBeNull();
    doc.recipes[0].nodes[0].prompt = " ";
    expect(draftProblem(doc)).toBe("비어 있는 단계 지시가 있어요.");
  });
});
